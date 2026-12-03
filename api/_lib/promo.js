'use strict';

const { db } = require('./firebase-admin');

const CHARS      = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous 0/O/1/I/l
const CODE_LEN   = 6;
const DISC_PCT   = 10;
const EXPIRY_HRS = 72;
const RL_WINDOW  = 10 * 60 * 1000; // 10 minutes
const RL_MAX     = 5;

function generateCode() {
  let code = 'CHUNKZ-';
  for (let i = 0; i < CODE_LEN; i++) {
    code += CHARS[Math.floor(Math.random() * CHARS.length)];
  }
  return code;
}

async function getPromoSettings() {
  try {
    const snap = await db.collection('settings').doc('promoConfig').get();
    if (snap.exists) {
      const d = snap.data();
      return {
        discPct:   d.promoDiscountPct != null ? d.promoDiscountPct : DISC_PCT,
        expiryHrs: d.promoExpiryHrs   != null ? d.promoExpiryHrs   : EXPIRY_HRS,
      };
    }
  } catch (e) {}
  return { discPct: DISC_PCT, expiryHrs: EXPIRY_HRS };
}

async function createPromo({ followUpId }) {
  const { discPct, expiryHrs } = await getPromoSettings();
  const code      = generateCode();
  const now       = new Date();
  const expiresAt = new Date(now.getTime() + expiryHrs * 3600 * 1000).toISOString();

  const data = {
    code,
    followUpId,
    referredBy:      followUpId,
    discountPct:     discPct,
    expiresAt,
    createdAt:       now.toISOString(),
    redeemed:        false,
    redeemedAt:      null,
    redeemedByEmail: null,
    redeemedOrderId: null,
    isReferral:      null,
  };

  await db.collection('promoCodes').doc(code).set(data);
  return data;
}

// Rate limit: max 5 validate attempts per device per 10-minute window
async function checkRateLimit(identifier) {
  if (!identifier) return false;
  const safeId = identifier.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 80);
  const ref    = db.collection('rateLimits').doc('promo_v_' + safeId);
  const snap   = await ref.get();
  const now    = Date.now();

  if (!snap.exists) {
    await ref.set({ attempts: 1, windowStart: now });
    return false;
  }

  const d = snap.data();
  if (now - d.windowStart > RL_WINDOW) {
    await ref.set({ attempts: 1, windowStart: now });
    return false;
  }

  if (d.attempts >= RL_MAX) return true;

  await ref.update({ attempts: d.attempts + 1 });
  return false;
}

// Can this code no longer be used?
//   usageLimit N     → after N uses
//   usageLimit null  → made in the dashboard with a blank limit: reusable, never used up
//                      (even if it once had a limit and was marked redeemed)
//   no usageLimit    → Day 8 auto code: one use
function isUsedUp(promo) {
  if (promo.usageLimit > 0) return (promo.usedCount || 0) >= promo.usageLimit;
  if (promo.usageLimit === null && promo.manualCode) return false;
  return !!promo.redeemed;
}

// Counts one use of a code for one order. Safe to call any number of times for the same order
// (the server does it when it confirms a Paystack payment, and the browser also reports it):
// promoRedemptions/<code>__<orderId> records what has been counted. It has no Firestore rule,
// so only the server can touch it.
// @returns {Promise<{result: 'ok'|'already'|'not_found'|'used', isReferral?: boolean, overLimit?: boolean}>}
async function redeemCode({ code, orderId, email }) {
  const normalised = String(code || '').trim().toUpperCase();
  if (!normalised || normalised.includes('/')) return { result: 'not_found' };
  const promoRef  = db.collection('promoCodes').doc(normalised);
  const markerRef = db.collection('promoRedemptions').doc(normalised + '__' + orderId);

  return db.runTransaction(async tx => {
    const marker = await tx.get(markerRef);
    const snap   = await tx.get(promoRef);
    if (!snap.exists) return { result: 'not_found' };
    const promo = snap.data();
    // redeemedOrderId: uses counted before the markers existed
    if (marker.exists || promo.redeemedOrderId === orderId) return { result: 'already' };
    if (!promo.usageLimit && isUsedUp(promo)) return { result: 'used' };

    let isReferral = false, fuRef = null;
    const cancels = {};
    if (promo.followUpId) {
      const origSnap = await tx.get(db.collection('orders').doc(promo.followUpId));
      if (origSnap.exists) {
        const origEmail  = (origSnap.data().customerEmail || '').trim().toLowerCase();
        const buyerEmail = (email || '').trim().toLowerCase();
        isReferral = !!(origEmail && buyerEmail && origEmail !== buyerEmail);
      }
      fuRef = db.collection('followUps').doc(promo.followUpId);
      const fuSnap = await tx.get(fuRef);
      if (fuSnap.exists) {
        ['day3', 'day6', 'day8'].forEach(k => { if (fuSnap.data()[k] === 'pending') cancels[k] = 'cancelled'; });
      }
    }

    const now          = new Date().toISOString();
    const newUsedCount = (promo.usedCount || 0) + 1;
    // null  = admin "unlimited" code  → never mark fully redeemed
    // undefined = Day 8 auto code     → single-use (mark redeemed after 1st use)
    // N > 0 = limited admin code      → mark redeemed when count hits limit
    const limitReached = promo.usageLimit > 0
      ? newUsedCount >= promo.usageLimit
      : promo.usageLimit !== null;

    const update = {
      usedCount:       newUsedCount,
      redeemedAt:      now,
      redeemedByEmail: email || null,
      redeemedOrderId: orderId,
      isReferral,
    };
    if (limitReached) update.redeemed = true;
    tx.update(promoRef, update);
    tx.set(markerRef, { code: normalised, orderId, createdAt: now });
    if (Object.keys(cancels).length > 0) tx.update(fuRef, cancels);
    tx.set(db.collection('events').doc(), {
      orderId,
      type:      'upsell_purchased',
      metadata:  { code: normalised, isReferral, followUpId: promo.followUpId || null },
      createdAt: now,
    });
    return { result: 'ok', isReferral, overLimit: promo.usageLimit > 0 && newUsedCount > promo.usageLimit };
  });
}

// Codes on orders placed before this were counted when the order was placed, some without a marker.
const COUNT_ON_PAYMENT_SINCE = Date.parse('2026-12-03T10:00:00Z');

// The admin marked an order paid (or further along): count its code now. Never throws.
// Returns the code if another order had already used it up, so the dashboard can say so.
async function redeemOnPaid(orderSnap) {
  const order = orderSnap.data();
  if (!order.promoCode) return null;
  if (!orderSnap.createTime || orderSnap.createTime.toMillis() < COUNT_ON_PAYMENT_SINCE) return null;
  try {
    const r = await redeemCode({ code: order.promoCode, orderId: orderSnap.id, email: order.customerEmail });
    const clash = r.result === 'used' || !!r.overLimit;
    return clash && order.orderStatus === 'awaiting_payment' ? String(order.promoCode) : null;
  } catch (e) {   // the next status change tries again
    console.error('[promo] redeem on payment failed', orderSnap.id, e.message);
    return null;
  }
}

module.exports = { createPromo, checkRateLimit, isUsedUp, redeemCode, redeemOnPaid, DISC_PCT, EXPIRY_HRS };
