'use strict';
// POST /api/save-order                 — checkout fallback: saves the order if the browser's own Firestore write failed
// POST /api/save-order?action=notify   — sends the merchant's WhatsApp order alert (token stays server-side)
const { sendEmail } = require('./_lib/resend');
const { guard }                       = require('./_lib/guard');
const { sendOrderWhatsApp, STATUSES } = require('./_lib/whatsapp');
// Loaded on first use, so the WhatsApp alert and fallback paths never depend on Firebase Admin.
const priceOrder = (...a) => require('./_lib/pricing').priceOrder(...a);
const orders     = () => require('./_lib/firebase-admin').db.collection('orders');

const PROJECT_ID   = 'chunkz-store';
const ADMIN_EMAIL  = process.env.ADMIN_EMAIL  || 'jibadepaul@gmail.com';
const SITE_URL     = process.env.SITE_URL     || 'https://chunkzthebrand.com';

/* ── Firestore helpers ── */
function toFsValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean')          return { booleanValue: val };
  if (typeof val === 'number')           return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  if (typeof val === 'string')           return { stringValue: val };
  if (Array.isArray(val))               return { arrayValue: { values: val.map(toFsValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = toFsValue(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

/* ── Admin email builder ── */
function esc(str) {
  return String(str || '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildAdminEmail(o) {
  const items       = o.items || [];
  const symbol      = o.symbol || (o.currency === 'NGN' ? '₦' : o.currency === 'GBP' ? '£' : o.currency === 'CAD' ? 'CA$' : '$');
  const statusBg    = o.paymentStatus === 'paid' ? '#2a9d8f' : '#e63946';
  const statusLabel = o.paymentStatus === 'paid' ? '&#x2705; PAYMENT CONFIRMED' : '&#x23F3; AWAITING PAYMENT';
  const total       = o.total || o.totalNGN || 0;
  const subtotal    = o.subtotal || items.reduce((s, i) => s + (i.price || 0) * (i.qty || 1), 0);
  const deliveryFee = o.deliveryFee || (o.deliveryFeeNGN ? '₦' + Number(o.deliveryFeeNGN).toLocaleString() : 'Free');
  const orderDate   = o.orderDate || o.timestamp || new Date().toISOString();

  const itemRows = items.map(item => {
    const lineTotal = (item.price || 0) * (item.qty || 1);
    const imgBlock  = item.src
      ? `<img src="${esc(item.src)}" width="72" height="72"
             style="width:72px;height:72px;object-fit:cover;border-radius:8px;
                    display:block;border:1px solid #2a2a2a;" alt="${esc(item.name)}">`
      : `<div style="width:72px;height:72px;background:#1e1e1e;border-radius:8px;
                    text-align:center;line-height:72px;border:1px solid #2a2a2a;
                    font-size:28px;">&#x1F455;</div>`;
    return `
<tr style="border-bottom:1px solid #1e1e1e;">
  <td style="padding:10px 8px;width:88px;vertical-align:top;">${imgBlock}</td>
  <td style="padding:10px 8px;vertical-align:top;">
    <p style="margin:0 0 4px;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;font-weight:700;color:#ffffff;line-height:1.3;">${esc(item.name)}</p>
    ${item.size ? `<p style="margin:0 0 3px;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#888888;">Size: <strong style="color:#cccccc;">${esc(item.size)}</strong></p>` : ''}
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Qty: ${item.qty || 1}</p>
  </td>
  <td style="padding:10px 8px;vertical-align:top;text-align:right;white-space:nowrap;">
    <p style="margin:0 0 3px;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">${esc(symbol)}${Number(item.price || 0).toLocaleString()} each</p>
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;font-weight:700;color:#e63946;">${esc(symbol)}${Number(lineTotal).toLocaleString()}</p>
  </td>
</tr>`;
  }).join('');

  const promoCode    = o.promoCode || o.appliedPromo;
  const promoDiscount = o.promoDiscount || (o.promoDiscountNGN ? '₦' + Number(o.promoDiscountNGN).toLocaleString() : '');
  const promoRow = promoCode ? `
<tr>
  <td colspan="2" style="padding:4px 0;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#888888;">Promo (${esc(promoCode)})</td>
  <td style="padding:4px 0;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#2a9d8f;text-align:right;">- ${esc(promoDiscount)}</td>
</tr>` : '';

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#0a0a0a;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#0a0a0a;">
<tr><td align="center" style="padding:24px 16px;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">

<tr><td bgcolor="#e63946" style="border-radius:10px 10px 0 0;padding:16px 24px;text-align:center;">
  <span style="font-family:'Segoe UI',Arial,sans-serif;font-size:20px;font-weight:900;letter-spacing:6px;color:#ffffff;text-transform:uppercase;">CHUNKZ &mdash; NEW ORDER</span>
</td></tr>

<tr><td bgcolor="${statusBg}" style="padding:10px 24px;text-align:center;">
  <span style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;font-weight:800;letter-spacing:2px;color:#ffffff;">${statusLabel} &nbsp;&middot;&nbsp; ${esc(o.orderRef)}</span>
</td></tr>

<tr><td bgcolor="#111111" style="border-radius:0 0 10px 10px;padding:24px;">

  <!-- Customer -->
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#181818;border-radius:8px;margin-bottom:20px;">
    <tr><td style="padding:12px 16px;border-bottom:1px solid #222222;">
      <span style="font-family:'Segoe UI',Arial,sans-serif;font-size:9px;font-weight:800;letter-spacing:3px;text-transform:uppercase;color:#555555;">CUSTOMER INFO</span>
    </td></tr>
    <tr><td style="padding:14px 16px;">
      <table cellpadding="0" cellspacing="5" border="0">
        <tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;width:90px;">Name</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#ffffff;font-weight:600;">${esc(o.customerName)}</td></tr>
        <tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Phone</td><td><a href="tel:${esc(o.customerPhone)}" style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#e63946;text-decoration:none;font-weight:600;">${esc(o.customerPhone)}</a></td></tr>
        ${o.customerEmail ? `<tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Email</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#cccccc;">${esc(o.customerEmail)}</td></tr>` : ''}
        <tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Address</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#cccccc;">${esc(o.deliveryAddress || 'Self Pickup')}</td></tr>
        <tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Zone</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#cccccc;">${esc(o.deliveryZone || '')}</td></tr>
        ${o.colourPreference ? `<tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Colour</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#cccccc;">${esc(o.colourPreference)}</td></tr>` : ''}
        ${o.descriptionNote ? `<tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Note</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#cccccc;">${esc(o.descriptionNote)}</td></tr>` : ''}
        <tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#666666;">Date</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#666666;">${esc(String(orderDate))}</td></tr>
      </table>
    </td></tr>
  </table>

  <!-- Items -->
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#181818;border-radius:8px;margin-bottom:20px;">
    <tr><td colspan="3" style="padding:12px 16px;border-bottom:1px solid #222222;">
      <span style="font-family:'Segoe UI',Arial,sans-serif;font-size:9px;font-weight:800;letter-spacing:3px;text-transform:uppercase;color:#555555;">ORDER ITEMS &mdash; ${items.length} item${items.length !== 1 ? 's' : ''}</span>
    </td></tr>
    ${itemRows}
    <tr><td colspan="3" style="padding:14px 16px;border-top:1px solid #222222;">
      <table width="100%" cellpadding="0" cellspacing="4" border="0">
        <tr><td colspan="2" style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#666666;">Subtotal</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#aaaaaa;text-align:right;">${esc(symbol)}${Number(subtotal).toLocaleString()}</td></tr>
        <tr><td colspan="2" style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#666666;">Delivery</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#aaaaaa;text-align:right;">${esc(String(deliveryFee))}</td></tr>
        ${promoRow}
        <tr><td colspan="2" style="font-family:'Segoe UI',Arial,sans-serif;font-size:15px;font-weight:800;color:#ffffff;padding-top:10px;border-top:1px solid #2a2a2a;">TOTAL</td><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:15px;font-weight:800;color:#e63946;text-align:right;padding-top:10px;border-top:1px solid #2a2a2a;">${esc(symbol)}${Number(total).toLocaleString()} <span style="font-size:11px;color:#555555;font-weight:400;">${esc(o.currency || '')}</span></td></tr>
      </table>
    </td></tr>
  </table>

  <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#444444;text-align:center;">
    <a href="${SITE_URL}/admin" style="color:#e63946;text-decoration:none;font-weight:700;">Open Admin Dashboard &rarr;</a>
  </p>

</td></tr>
</table>
</td></tr>
</table>
</body></html>`;

  const totalStr = `${symbol}${Number(total).toLocaleString()} ${o.currency || ''}`;
  return {
    subject: `New Order ${o.orderRef} — ${o.customerName} · ${totalStr}`,
    html,
  };
}

/* ── WhatsApp alert ── */
// Refs come from generateOrderRef() in index.html: CKZ-YYYYMMDD-NNNN
const ORDER_REF = /^CKZ-\d{8}-\d{4}$/;
async function notify(req, res) {
  // One checkout sends at most two alerts (placed + paid). The limit is loose because many
  // shoppers on the same mobile network can share one IP; it only stops floods.
  if (guard(req, res, { name: 'order-notify', methods: 'POST', max: 60, windowMs: 10 * 60 * 1000, maxBytes: 32 * 1024 })) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { status, order } = req.body || {};
  const items = order && order.items;
  if (!STATUSES.has(status) || !order || !ORDER_REF.test(String(order.orderRef)) ||
      !Array.isArray(items) || items.length === 0 || items.length > 50) {
    return res.status(400).json({ error: 'Invalid notification' });
  }
  // A browser can't prove a payment. Real "paid" alerts are sent by verify() below.
  const safeOrder = Object.assign({}, order, { paymentNote: '' });
  const result = await sendOrderWhatsApp(safeOrder, status === 'paid' ? 'paid_unverified' : status);
  return res.status(result.ok ? 200 : result.error === 'not_configured' ? 503 : 502).json(result);
}

/* ═══════════════════════════════════════════════════
   SERVER-PRICED CHECKOUT
   The browser sends what is in the cart; the server prices it (api/_lib/pricing.js),
   and only the server marks an order paid, after asking Paystack what was paid.
═══════════════════════════════════════════════════ */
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
  };
}

function priceError(res, priced) {
  return res.status(400).json({ ok: false, error: priced.error, item: priced.item || null });
}

// POST ?action=quote — the amount to charge, priced by the server. No writes.
async function quote(req, res) {
  if (guard(req, res, { name: 'order-quote', methods: 'POST', max: 60, windowMs: 10 * 60 * 1000, maxBytes: 32 * 1024 })) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const priced = await priceOrder((req.body || {}).cart);
  if (!priced.ok) return priceError(res, priced);
  return res.status(200).json({
    ok: true, total: priced.total, currency: priced.currency, subtotal: priced.subtotal,
    deliveryFee: priced.deliveryFee, promoDiscount: priced.promoDiscount, promoCode: priced.promoCode,
    items: priced.items.map(i => ({ src: i.src, size: i.size, price: i.price })),
  });
}

// POST ?action=place — saves the order as awaiting payment the moment the customer clicks
// Place Order, priced by the server, so it shows on the admin dashboard straight away.
//   method 'moniepoint' (default): the server's total is the amount the customer transfers.
//   method 'paystack': the server's total is what the Paystack popup charges; verify()
//                      later flips this same order to confirmed once Paystack has the money.
async function place(req, res) {
  if (guard(req, res, { name: 'order-place', methods: 'POST', max: 60, windowMs: 10 * 60 * 1000, maxBytes: 32 * 1024 })) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { orderRef, customer, cart } = req.body || {};
  const isPaystack = (req.body || {}).method === 'paystack';
  if (!ORDER_REF.test(String(orderRef))) return res.status(400).json({ ok: false, error: 'bad_ref' });

  const docRef = orders().doc(orderRef);
  const existing = await docRef.get();
  if (existing.exists) {   // a retry of the same checkout
    const e = existing.data();
    return res.status(200).json({ ok: true, total: e.total, currency: e.currency });
  }
  const priced = await priceOrder(cart);
  if (!priced.ok) return priceError(res, priced);

  const doc = orderDoc(orderRef, priced, customer, {
    orderStatus: 'awaiting_payment', paymentMethod: isPaystack ? 'paystack' : 'moniepoint',
    payment: { check: isPaystack ? 'awaiting_paystack' : 'awaiting_transfer', expectedTotal: priced.total, expectedCurrency: priced.currency },
  });
  await docRef.set(doc);
  await sendOrderWhatsApp(alertOrder(doc), isPaystack ? 'pending' : 'moniepoint').catch(() => {});
  return res.status(200).json({ ok: true, total: priced.total, currency: priced.currency });
}

async function paystackVerify(reference) {
  const secret = process.env.PAYSTACK_SECRET_KEY;
  if (!secret) return { ok: false, error: 'not_configured' };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch('https://api.paystack.co/transaction/verify/' + encodeURIComponent(reference), {
        headers: { Authorization: 'Bearer ' + secret },
        signal: AbortSignal.timeout(8000),
      });
      const j = await r.json().catch(() => ({}));
      if (r.status === 404 || (j && j.status === false && r.status < 500)) return { ok: false, error: 'not_found' };
      if (r.ok && j && j.data) return { ok: true, data: j.data };
    } catch (e) {
      console.error('[verify] Paystack call failed', reference, e.message);
    }
  }
  return { ok: false, error: 'unreachable' };
}

// POST ?action=verify — called after the Paystack popup reports success. Checks with
// Paystack how much was actually paid and compares it with the server's own price.
async function verify(req, res) {
  if (guard(req, res, { name: 'order-verify', methods: 'POST', max: 60, windowMs: 10 * 60 * 1000, maxBytes: 32 * 1024 })) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const { orderRef, customer, cart } = req.body || {};
  if (!ORDER_REF.test(String(orderRef))) return res.status(400).json({ ok: false, error: 'bad_ref' });

  const docRef = orders().doc(orderRef);
  const existing = await docRef.get();
  if (existing.exists) {
    const e = existing.data();
    // Already checked (a retry, or the same reference reused), or a Moniepoint order:
    // never overwrite it. Placed-but-unpaid Paystack orders and old browser-saved ones go on.
    const check = e.payment && e.payment.check;
    if (e.orderStatus !== 'awaiting_payment' || e.paymentMethod === 'moniepoint' ||
        (check && check !== 'unverified' && check !== 'awaiting_paystack')) {
      return res.status(200).json({ ok: true, status: e.orderStatus, check: e.payment && e.payment.check, total: e.total, currency: e.currency });
    }
  }

  const [pay, priced] = await Promise.all([paystackVerify(orderRef), priceOrder(cart, { lenient: true })]);

  let check, note = '';
  const d = pay.ok ? pay.data : null;
  const paidAmount = d ? Number(d.amount) / 100 : 0;
  const paidCurrency = d ? String(d.currency || '').toUpperCase() : '';
  if (!pay.ok || d.status !== 'success') {
    check = 'unverified';
    note = 'Paystack has no successful payment for this ref (' + (pay.ok ? d.status : pay.error) + '). Check the Paystack dashboard.';
  } else if (!priced.ok) {
    check = 'unpriced';
    note = 'Paid ' + paidCurrency + ' ' + paidAmount.toLocaleString('en-US') + ' but the server could not price the cart (' + priced.error + '). Check the items by hand.';
  } else if (paidCurrency !== priced.currency || Number(d.amount) < Math.round(priced.total * 100) - 100) {
    check = 'underpaid';
    note = 'PAID ' + paidCurrency + ' ' + paidAmount.toLocaleString('en-US') + ' but the correct total is ' +
           priced.currency + ' ' + priced.total.toLocaleString('en-US') + '. Do not dispatch.';
  } else {
    check = 'ok';
  }

  const payment = {
    check, reference: orderRef, gateway: 'paystack',
    paidAmount, paidCurrency, paidAt: d && d.paid_at || null,
    expectedTotal: priced.ok ? priced.total : null, expectedCurrency: priced.ok ? priced.currency : null,
    checkedAt: new Date().toISOString(), note,
  };
  const status = check === 'ok' ? 'confirmed' : 'awaiting_payment';

  let doc;
  if (priced.ok) {
    doc = orderDoc(orderRef, priced, customer, { orderStatus: status, paymentMethod: 'paystack', payment });
    if (existing.exists && existing.data().timestamp) doc.timestamp = existing.data().timestamp; // keep the order time
  } else {
    // Couldn't price it: keep what the browser sent, clearly marked, for a manual check.
    const c = cart || {};
    const items = (Array.isArray(c.items) ? c.items.slice(0, 50) : []).map(i => ({
      name: clipStr(i && i.name, 200), collection: clipStr(i && i.pid, 100), src: i && i.src ? clipStr(i.src, 500) : null,
      size: clipStr(i && i.size, 20), qty: parseInt(i && i.qty, 10) || 1, price: null, currency: clipStr(c.currency, 3),
    }));
    doc = Object.assign({ orderRef, trackingNumber: '' }, customerFields(customer), {
      deliveryZone: clipStr(c.zone, 40), deliveryFeeNGN: 0, items, total: paidAmount, currency: paidCurrency || clipStr(c.currency, 3),
      totalNGN: 0, promoCode: c.promoCode ? clipStr(c.promoCode, 60) : null, promoDiscountNGN: 0,
      pricedBy: 'unpriced', timestamp: new Date().toISOString(),
      orderStatus: status, paymentMethod: 'paystack', payment,
    });
  }
  if (check !== 'ok') doc.descriptionNote = ('⚠️ PAYMENT CHECK: ' + note + (doc.descriptionNote ? '\n\n' + doc.descriptionNote : '')).slice(0, 2000);

  await docRef.set(doc);
  await sendOrderWhatsApp(alertOrder(doc, check === 'ok' ? '' : note), check === 'ok' ? 'paid' : 'flagged').catch(() => {});
  if (check !== 'ok') console.warn('[verify] payment check failed', orderRef, check, note);

  return res.status(200).json({ ok: true, status, check, total: doc.total, currency: doc.currency });
}

/* ── Fallback save ── */
// Server key first: it still works once App Check is enforced. If that is unavailable, use the
// public REST API, so this path never depends on Firebase Admin alone. Neither can overwrite an
// existing order: create() refuses, and the Firestore rules deny a public update.
async function createOrder(order) {
  try {
    await orders().doc(order.orderRef).create(order);
    return 'ok';
  } catch (e) {
    if (e && e.code === 6) return 'exists'; // ALREADY_EXISTS
    console.error('[save-order] Admin SDK save failed, trying REST:', e && e.message);
  }
  const fields = {};
  for (const [key, val] of Object.entries(order)) fields[key] = toFsValue(val);
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/orders/${order.orderRef}`;
  try {
    const r = await fetch(url, {
      method:  'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ fields })
    });
    if (r.ok) return 'ok';
    console.error('[save-order] Firestore error:', JSON.stringify(await r.json()));
  } catch (e) {
    console.error('[save-order] fetch error:', e.message);
  }
  return 'failed';
}

/* ── Handler ── */
module.exports = async (req, res) => {
  const action = String((req.query && req.query.action) || '');
  if (action === 'notify') return notify(req, res);
  try {
    if (action === 'quote')  return await quote(req, res);
    if (action === 'place')  return await place(req, res);
    if (action === 'verify') return await verify(req, res);
  } catch (e) {
    console.error('[save-order ' + action + ']', e);
    if (!res.headersSent) return res.status(500).json({ ok: false, error: 'server_error' });
    return;
  }

  // Each call writes to Firestore and emails the admin. The limit is loose for shared mobile IPs.
  if (guard(req, res, { name: 'save-order', methods: 'POST', max: 60, windowMs: 10 * 60 * 1000, maxBytes: 100 * 1024 })) return;
  if (req.method !== 'POST')   return res.status(405).json({ error: 'Method not allowed' });

  const order = req.body;
  if (!order || !ORDER_REF.test(String(order.orderRef))) return res.status(400).json({ error: 'Missing orderRef' });
  if (!Array.isArray(order.items) || order.items.length === 0 || order.items.length > 50) {
    return res.status(400).json({ error: 'Invalid items' });
  }
  // This fallback takes the browser's word for everything, so it can never mark an order paid.
  order.orderStatus = 'awaiting_payment';
  delete order.payment;
  order.pricedBy = 'browser';

  /* Save to Firestore */
  const saved = await createOrder(order);
  if (saved === 'exists') return res.status(409).json({ error: 'Order already exists' });
  if (saved !== 'ok')     return res.status(500).json({ error: 'Could not save order' });

  /* Send admin email (fire-and-forget — never block the response) */
  try {
    const { subject, html } = buildAdminEmail(order);
    await sendEmail({ to: ADMIN_EMAIL, subject, html });
  } catch (e) {
    console.error('[save-order] admin email error:', e.message);
  }

  return res.status(200).json({ success: true });
};
