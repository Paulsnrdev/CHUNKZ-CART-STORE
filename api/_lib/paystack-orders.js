'use strict';

// Confirms Paystack orders without anyone touching the dashboard. Used by:
//   - api/save-order.js verify(): straight after the Paystack popup reports success
//   - api/cron.js: every ~15 minutes, for customers who paid but closed the page first
//
// Only money Paystack says it received can confirm an order, and only against a price the
// server worked out. The order document itself is NOT trusted for that: Firestore rules let
// a browser create an awaiting-payment order with any contents. So place() signs the total it
// saved (payment.quoteSig), and anything unsigned is priced again from the catalog.
//
// Firebase is loaded on first use, so the WhatsApp and fallback paths never depend on it.

const crypto = require('crypto');
const { sendOrderWhatsApp } = require('./whatsapp');
const firebase   = () => require('./firebase-admin');
const orders     = () => firebase().db.collection('orders');
const priceOrder = (...a) => require('./pricing').priceOrder(...a);

const ORDER_REF = /^CKZ-\d{8}-\d{4}$/;
const HOUR = 60 * 60 * 1000;

const RECONCILE_MAX_AGE  = 72 * HOUR;   // how far back the cron job looks for paid orders
const RECONCILE_LIMIT    = 60;          // orders checked per run
const RECONCILE_WORKERS  = 6;
const RECONCILE_BUDGET   = 20 * 1000;   // the cron caller gives up after 60 s
const EMAIL_LEASE        = 3 * 60 * 1000;
const EMAIL_MAX_ATTEMPTS = 8;

const clipStr = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

function customerFields(c) {
  c = c || {};
  return {
    customerName:     clipStr(c.name, 120),
    customerEmail:    clipStr(c.email, 200),
    customerPhone:    clipStr(c.phone, 40),
    deliveryAddress:  clipStr(c.address, 500),
    colourPreference: clipStr(c.colour, 200),
    descriptionNote:  clipStr(c.desc, 1000),
  };
}

function orderDoc(ref, priced, customer, extra) {
  return Object.assign({
    orderRef:         ref,
    trackingNumber:   '',
  }, customerFields(customer), {
    deliveryZone:     priced.deliveryZone,
    deliveryFeeNGN:   priced.deliveryFeeNGN,
    items:            priced.items,
    subtotal:         priced.subtotal,
    total:            priced.total,
    currency:         priced.currency,
    totalNGN:         priced.totalNGN,
    promoCode:        priced.promoCode,
    promoDiscountNGN: priced.promoDiscountNGN,
    pricedBy:         'server',
    timestamp:        new Date().toISOString(),
  }, extra);
}

function alertOrder(doc, note) {
  return {
    orderRef: doc.orderRef, name: doc.customerName, phone: doc.customerPhone,
    address: doc.deliveryAddress, deliveryZone: doc.deliveryZone,
    currency: doc.currency, total: doc.total, items: doc.items, paymentNote: note || '',
    chargeTotal: doc.payment && doc.payment.chargeTotal, chargeCurrency: doc.payment && doc.payment.chargeCurrency,
  };
}

// "GBP 45 (charged as NGN 81,900)"
function amountLabel(total, currency, rates) {
  const c = require('./pricing').chargeFor(total, currency, rates);
  return currency + ' ' + total.toLocaleString('en-US') +
    (c.currency !== currency ? ' (charged as ' + c.currency + ' ' + c.total.toLocaleString('en-US') + ')' : '');
}

/* ── Signed price ── */
function quoteSig(ref, o) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return null;
  const items = (o.items || []).map(i => [i.collection, i.src, i.size, i.qty, i.price]);
  return crypto.createHmac('sha256', secret)
    // The naira amount is signed too, so an order keeps its rate if the rates change before it's paid.
    .update(JSON.stringify(['chunkz-quote', ref, o.currency, o.total, items].concat(
      o.payment && o.payment.chargeTotal ? [o.payment.chargeTotal, o.payment.chargeCurrency] : []))).digest('hex');
}

function hasValidQuote(ref, o) {
  const given = o && o.payment && o.payment.quoteSig;
  const want  = o ? quoteSig(ref, o) : null;
  if (typeof given !== 'string' || !want || given.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
}

// An unpaid order claiming there is nothing to pay. Real ones are priced and signed by place();
// a browser can write one too, so the dashboard must not confirm it without this check.
function isFakeFreeOrder(ref, o) {
  return o.orderStatus === 'awaiting_payment' && o.paymentMethod === 'free' && !(o.total === 0 && hasValidQuote(ref, o));
}

/* ── Paystack ── */
async function paystackVerify(reference, attempts = 3) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return { ok: false, error: 'not_configured' };
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const r = await fetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(reference), {
        headers: { Authorization: 'Bearer ' + secret },
        signal: AbortSignal.timeout(8000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) continue;
      if (r.status === 404 || (j && j.status === false && r.status < 500)) return { ok: false, error: 'not_found' };
      if (r.ok && j && j.data) return { ok: true, data: j.data };
    } catch (e) {
      console.error('[verify] Paystack call failed', reference, e.message);
    }
  }
  return { ok: false, error: 'unreachable' };
}

// Still waiting for Paystack? Anything already checked, moved on by the admin, or paid by
// Moniepoint transfer is never touched.
function canSettle(o) {
  const check = o.payment && o.payment.check;
  return o.orderStatus === 'awaiting_payment' && o.paymentMethod !== 'moniepoint' &&
         (!check || check === 'unverified' || check === 'awaiting_paystack');
}

// The stored order in the shape priceOrder() takes.
function cartFromOrder(o) {
  const { ZONES } = require('./pricing');
  return {
    currency: o.currency, promoCode: o.promoCode || null,
    zone: Object.keys(ZONES).find(k => ZONES[k].label === o.deliveryZone) || '',
    items: (Array.isArray(o.items) ? o.items : []).map(i => ({
      pid: i && i.collection, src: i && i.src, size: i && i.size, qty: i && i.qty, name: i && i.name,
    })),
  };
}

function customerFromOrder(o) {
  return { name: o.customerName, email: o.customerEmail, phone: o.customerPhone, address: o.deliveryAddress,
           colour: o.colourPreference, desc: cleanNote(o) };
}

// The customer's own note, without the warning an earlier check put in front of it.
function cleanNote(o) {
  const note   = String(o.descriptionNote || '');
  const prefix = '⚠️ PAYMENT CHECK: ' + ((o.payment && o.payment.note) || '');
  return o.payment && o.payment.note && note.startsWith(prefix) ? note.slice(prefix.length).trim() : note;
}

/**
 * Asks Paystack about one order and records the answer.
 * @param {string} orderRef
 * @param {object} [browser]  { customer, cart } from checkout; absent when the cron job calls.
 *                            Without it an order Paystack has no payment for is left alone.
 * @returns {Promise<{won:boolean, doc:object, check:string}>}  won: this call recorded the result
 */
async function settle(orderRef, browser) {
  const docRef = orders().doc(orderRef);
  const snap   = await docRef.get();
  const before = snap.exists ? snap.data() : null;
  if (before && !canSettle(before)) return { won: false, doc: before, check: before.payment && before.payment.check };
  if (!before && !browser)          return { won: false, doc: null, check: 'missing' };

  const pay  = await paystackVerify(orderRef, browser ? 3 : 1);
  const d    = pay.ok ? pay.data : null;
  const paid = !!d && d.status === 'success' && (!d.reference || d.reference === orderRef);
  if (!paid && !browser) return { won: false, doc: before, check: pay.ok ? 'unpaid' : pay.error };

  const paidAmount   = d ? Number(d.amount) / 100 : 0;
  const paidCurrency = d ? String(d.currency || '').toUpperCase() : '';
  // Paystack passes its fee on to customers (dashboard setting), so `amount` includes the fee and
  // `requested_amount` is what checkout asked for. Only that part pays for the order. On a part
  // payment it's `amount` that is lower, so take whichever is less.
  const requested  = d ? Number(d.requested_amount) / 100 : 0;
  const goodsPaid  = requested > 0 ? Math.min(requested, paidAmount) : paidAmount;
  const paidLabel  = paidCurrency + ' ' + paidAmount.toLocaleString('en-US') + (goodsPaid < paidAmount
    ? ' (' + paidCurrency + ' ' + goodsPaid.toLocaleString('en-US') + " for the order, the rest is Paystack's fee)" : '');
  const paidAtLeast = (total, currency) => paidCurrency === currency && goodsPaid > 0 &&
                                           Math.round(goodsPaid * 100) >= Math.round(total * 100) - 100;
  // Orders in some currencies are charged in naira (chargeFor); paying in the order's own also counts.
  const { chargeFor } = require('./pricing');
  const covers = (total, currency, agreed, rates) => {
    const c = agreed || chargeFor(total, currency, rates);
    return paidAtLeast(c.total, c.currency) || paidAtLeast(total, currency);
  };

  // Price: the one this server signed when the order was placed. If that isn't there, or the
  // payment doesn't cover it, work it out again as it stood when the customer paid.
  const signed = !!before && hasValidQuote(orderRef, before);
  const agreed = signed && before.payment.chargeTotal
    ? { total: before.payment.chargeTotal, currency: before.payment.chargeCurrency } : null;
  let priced = null, useStored = signed && (!paid || covers(before.total, before.currency, agreed));
  if (!useStored) {
    const at = paid ? Date.parse(d.paid_at || d.paidAt || '') : NaN;
    const cart = browser && browser.cart ? browser.cart : cartFromOrder(before);
    priced = await priceOrder(cart, { lenient: true, at: at > 0 ? at : undefined });
  }
  const expected = useStored ? { total: before.total, currency: before.currency } : priced.ok ? priced : null;
  const activeRates = priced && priced.ok ? priced.rates : null;

  let check, note = '';
  if (!paid) {
    check = 'unverified';
    note = 'Paystack has no successful payment for this ref (' + (pay.ok ? d.status : pay.error) + '). Check the Paystack dashboard.';
  } else if (!expected) {
    check = 'unpriced';
    note = 'Paid ' + paidLabel + ' but the server could not price the cart (' + priced.error + '). Check the items by hand.';
  } else if (!covers(expected.total, expected.currency, useStored ? agreed : null, activeRates)) {
    check = 'underpaid';
    note = 'PAID ' + paidLabel + ' but the correct total is ' +
           amountLabel(expected.total, expected.currency, activeRates) + '. Do not dispatch.';
  } else {
    check = 'ok';
  }

  const payment = {
    check, reference: orderRef, gateway: 'paystack',
    paidAmount, goodsPaid, paidCurrency, paidAt: d && d.paid_at || null,
    expectedTotal: expected ? expected.total : null, expectedCurrency: expected ? expected.currency : null,
    checkedAt: new Date().toISOString(), note,
  };
  const charge = useStored && agreed ? agreed : useStored || !expected ? null : chargeFor(expected.total, expected.currency, activeRates);
  if (charge && charge.currency !== expected.currency) { payment.chargeTotal = charge.total; payment.chargeCurrency = charge.currency; }
  if (useStored) payment.quoteSig = before.payment.quoteSig;
  const status = check === 'ok' ? 'confirmed' : 'awaiting_payment';

  function build(fresh) {
    const extra = { orderStatus: status, paymentMethod: 'paystack', payment };
    const customer = browser && browser.customer ? browser.customer : customerFromOrder(fresh || {});
    let doc;
    if (useStored) {
      doc = Object.assign({}, fresh, extra, { descriptionNote: cleanNote(fresh) });
    } else if (priced.ok) {
      doc = orderDoc(orderRef, priced, customer, extra);
    } else {
      // Couldn't price it: keep what the browser sent, clearly marked, for a manual check.
      const c = browser && browser.cart ? browser.cart : cartFromOrder(fresh);
      const items = (Array.isArray(c.items) ? c.items.slice(0, 50) : []).map(i => ({
        name: clipStr(i && i.name, 200), collection: clipStr(i && i.pid, 100), src: i && i.src ? clipStr(i.src, 500) : null,
        size: clipStr(i && i.size, 20), qty: parseInt(i && i.qty, 10) || 1, price: null, currency: clipStr(c.currency, 3),
      }));
      doc = Object.assign({ orderRef, trackingNumber: '' }, customerFields(customer), {
        deliveryZone: clipStr(browser ? c.zone : fresh.deliveryZone, 60), deliveryFeeNGN: 0, items, total: goodsPaid,
        currency: paidCurrency || clipStr(c.currency, 3),
        totalNGN: 0, promoCode: c.promoCode ? clipStr(c.promoCode, 60) : null, promoDiscountNGN: 0,
        pricedBy: 'unpriced', timestamp: new Date().toISOString(),
      }, extra);
    }
    if (fresh && !useStored) {   // keep the order time and what has already been sent
      ['timestamp', 'awaitingReminders', 'statusEmailsSent'].forEach(k => { if (fresh[k]) doc[k] = fresh[k]; });
    }
    if (check === 'ok') {
      doc.confirmEmailPending = true;   // cleared once the customer's confirmation email is out
      if (doc.promoCode) doc.promoRedeemPending = true;   // cleared once the code's use is counted
    } else {
      doc.descriptionNote = ('⚠️ PAYMENT CHECK: ' + note + (doc.descriptionNote ? '\n\n' + doc.descriptionNote : '')).slice(0, 2000);
    }
    return doc;
  }

  // Re-check at the moment of writing, so the browser, the cron job and the dashboard can't
  // overwrite each other or alert and email twice.
  const result = await firebase().db.runTransaction(async tx => {
    const cur = await tx.get(docRef);
    const fresh = cur.exists ? cur.data() : null;
    if (fresh && !canSettle(fresh)) return { won: false, doc: fresh, check: fresh.payment && fresh.payment.check };
    if (!fresh && before)           return { won: false, doc: before, check: 'missing' };   // deleted meanwhile
    if (useStored && !hasValidQuote(orderRef, fresh)) return { won: false, doc: fresh, check: 'changed' };
    const doc = build(fresh);
    tx.set(docRef, doc);
    return { won: true, doc, check };
  });

  if (result.won) {
    if (check !== 'ok') console.warn('[paystack] payment check failed', orderRef, check, note);
    await Promise.all([
      sendOrderWhatsApp(alertOrder(result.doc, check === 'ok' ? '' : note), check === 'ok' ? 'paid' : 'flagged').catch(() => {}),
      check === 'ok' ? sendConfirmedEmail(orderRef) : null,
      check === 'ok' ? redeemOrderPromo(orderRef, result.doc) : null,
    ]);
  }
  return result;
}

/* ── The customer's "Order confirmed" email ── */
// Sends it once. If it can't be sent now, confirmEmailPending stays on and the cron job retries.
// Never throws: the payment is already recorded and must not look failed because of an email.
async function sendConfirmedEmail(orderRef) {
  const docRef = orders().doc(orderRef);
  try {
    const order = await firebase().db.runTransaction(async tx => {
      const snap = await tx.get(docRef);
      const o = snap.exists ? snap.data() : null;
      if (!o || !o.confirmEmailPending) return null;
      const attempts = o.confirmEmailAttempts || 0;
      if (o.orderStatus !== 'confirmed' || !o.customerEmail || (o.statusEmailsSent || {}).confirmed || attempts >= EMAIL_MAX_ATTEMPTS) {
        if (attempts >= EMAIL_MAX_ATTEMPTS) console.error('[confirm-email] giving up on', orderRef);
        tx.update(docRef, { confirmEmailPending: false });
        return null;
      }
      if (o.confirmEmailClaimedAt && Date.now() - o.confirmEmailClaimedAt < EMAIL_LEASE) return null; // being sent now
      tx.update(docRef, { confirmEmailClaimedAt: Date.now(), confirmEmailAttempts: attempts + 1 });
      return o;
    });
    if (!order) return 'skipped';

    const { buildConfirmed } = require('./emails');
    const { sendEmail }      = require('./resend');
    const email = buildConfirmed({
      customerName: order.customerName || '',
      orderRef:     order.orderRef     || orderRef,
      items:        order.items        || [],
      totalNGN:     order.totalNGN     || order.total || 0,
      deliveryZone: order.deliveryZone || '',
    });
    await sendEmail({ to: order.customerEmail, subject: email.subject, html: email.html,
                      idempotencyKey: 'confirmed-' + orderRef, timeoutMs: 10000 });
    await docRef.update({ 'statusEmailsSent.confirmed': true, confirmEmailPending: false });
    return 'sent';
  } catch (e) {
    console.error('[confirm-email] failed, will retry', orderRef, e.message);
    return 'failed';
  }
}

/* ── Promo code used on the order ── */
// Counts it here, so it doesn't depend on the customer's browser coming back. Never throws;
// if it fails, promoRedeemPending stays on and the cron job retries (each order counts once).
async function redeemOrderPromo(orderRef, o) {
  if (!o.promoRedeemPending || !o.promoCode) return 'skipped';
  try {
    const { redeemCode } = require('./promo');
    const r = await redeemCode({ code: o.promoCode, orderId: orderRef, email: o.customerEmail });
    if (r.result === 'used') console.warn('[paystack] promo code was already used by another order', o.promoCode, orderRef);
    await orders().doc(orderRef).update({ promoRedeemPending: false });
    return r.result;
  } catch (e) {
    console.error('[paystack] promo redeem failed, will retry', orderRef, e.message);
    return 'failed';
  }
}

/* ── Cron ── */
async function eachLimited(list, workers, fn) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(workers, list.length) }, async () => {
    while (next < list.length) await fn(list[next++]);
  }));
}

// Finds Paystack orders that were paid but never confirmed (the customer closed the page, or
// Paystack was slow), then retries confirmation emails and promo codes that didn't go through.
async function reconcilePaystack(now = Date.now()) {
  const out = { checked: 0, confirmed: 0, flagged: 0, errors: 0, emailsRetried: 0 };
  const stopAt = now + RECONCILE_BUDGET;

  const snap = await orders().where('orderStatus', '==', 'awaiting_payment').get();
  const created = doc => doc.createTime ? doc.createTime.toMillis() : Date.parse(doc.data().timestamp) || 0;
  const due = snap.docs
    .filter(doc => ORDER_REF.test(doc.id) && doc.data().paymentMethod === 'paystack' && canSettle(doc.data()))
    .filter(doc => now - created(doc) < RECONCILE_MAX_AGE)
    .sort((a, b) => created(b) - created(a))
    .slice(0, RECONCILE_LIMIT);

  await eachLimited(due, RECONCILE_WORKERS, async doc => {
    if (Date.now() > stopAt) return;
    out.checked++;
    try {
      const r = await settle(doc.id);
      if (r.won && r.check === 'ok') out.confirmed++;
      else if (r.won) out.flagged++;
    } catch (e) {
      out.errors++;
      console.error('[paystack] reconcile failed', doc.id, e.message);
    }
  });

  const pending = await orders().where('confirmEmailPending', '==', true).get();
  await eachLimited(pending.docs.slice(0, 20), 3, async doc => {
    if (Date.now() > stopAt + 5000) return;
    // Only orders the server confirmed: a browser can set this flag, but not this status.
    if (doc.data().orderStatus === 'awaiting_payment') return;
    if (await sendConfirmedEmail(doc.id) === 'sent') out.emailsRetried++;
  });

  const promos = await orders().where('promoRedeemPending', '==', true).get();
  await eachLimited(promos.docs.slice(0, 20), 3, async doc => {
    if (Date.now() > stopAt + 5000) return;
    if (doc.data().orderStatus === 'awaiting_payment') return;
    await redeemOrderPromo(doc.id, doc.data());
  });
  return out;
}

module.exports = {
  ORDER_REF, clipStr, orderDoc, alertOrder, quoteSig, isFakeFreeOrder, settle, sendConfirmedEmail, reconcilePaystack,
};
