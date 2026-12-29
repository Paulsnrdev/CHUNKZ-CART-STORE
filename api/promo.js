'use strict';

const { db }             = require('./_lib/firebase-admin');
const { checkRateLimit, isUsedUp, redeemCode } = require('./_lib/promo');
const { loadCurrencyRates } = require('./_lib/pricing');

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const action = (req.query.action || '').toLowerCase();

  // ── validate ──────────────────────────────────────────────────────────────────
  if (action === 'validate') {
    const { deviceId } = req.body || {};
    const ip           = ((req.headers['x-forwarded-for'] || '').split(',')[0] || '').trim();
    const identifier   = deviceId ? String(deviceId).slice(0, 100) : ip;
    const limited = await checkRateLimit(identifier).catch(() => false);
    if (limited) {
      return res.status(429).json({ valid: false, message: 'Too many attempts — please wait a few minutes.' });
    }

    const { code, cartItems } = req.body || {};
    if (!code || typeof code !== 'string') {
      return res.status(400).json({ valid: false, message: 'No code provided.' });
    }

    const normalised = code.trim().toUpperCase();

    try {
      const snap = await db.collection('promoCodes').doc(normalised).get();
      if (!snap.exists) {
        return res.status(200).json({ valid: false, message: "This code doesn't exist. Double-check and try again." });
      }

      const promo = snap.data();
      const now   = new Date();

      if (promo.active === false) {
        return res.status(200).json({ valid: false, message: 'This code is not active.' });
      }
      if (promo.startsAt && new Date(promo.startsAt) > now) {
        return res.status(200).json({ valid: false, message: 'This code is not valid yet.' });
      }
      if (new Date(promo.expiresAt) < now) {
        return res.status(200).json({ valid: false, message: 'This code has expired.' });
      }
      if (promo.usageLimit && isUsedUp(promo)) {
        return res.status(200).json({ valid: false, message: 'This code has reached its usage limit.' });
      }
      if (isUsedUp(promo)) {
        return res.status(200).json({ valid: false, message: 'This code has already been used.' });
      }

      let applicableNGN = 0;
      if (Array.isArray(cartItems) && cartItems.length > 0) {
        const rates = await loadCurrencyRates();
        applicableNGN = cartItems.reduce(function(sum, i) {
          const rate = rates[String(i.currency || 'NGN').toUpperCase()] || 1;
          return sum + (Number(i.price) * Number(i.qty || 1) * rate);
        }, 0);
      }

      if (promo.minimumOrderNGN && applicableNGN < promo.minimumOrderNGN) {
        return res.status(200).json({ valid: false, message: 'Minimum order of ₦' + Number(promo.minimumOrderNGN).toLocaleString() + ' required for this code.' });
      }

      let discountAmountNGN;
      let message;
      if (promo.type === 'fixed') {
        discountAmountNGN = Math.min(Math.round(promo.fixedAmountNGN || 0), Math.round(applicableNGN));
        message = '₦' + Number(discountAmountNGN).toLocaleString() + ' off applied!';
      } else {
        discountAmountNGN = Math.round(applicableNGN * (promo.discountPct || 0) / 100);
        message = (promo.discountPct || 0) + '% off applied!';
      }

      return res.status(200).json({
        valid:            true,
        code:             normalised,
        type:             promo.type === 'fixed' ? 'fixed' : 'percentage',
        discountPct:      promo.type === 'fixed' ? 0 : promo.discountPct || 0,
        fixedAmountNGN:   promo.type === 'fixed' ? Number(promo.fixedAmountNGN) || 0 : 0,
        discountAmountNGN,
        expiresAt:        promo.expiresAt,
        message,
      });
    } catch (err) {
      console.error('[promo validate]', err);
      return res.status(500).json({ valid: false, message: 'Something went wrong. Try again.' });
    }
  }

  // ── redeem ────────────────────────────────────────────────────────────────────
  if (action === 'redeem') {
    const { code, orderId, email } = req.body || {};
    if (!code || !orderId) return res.status(400).json({ error: 'Missing code or orderId' });

    try {
      const orderSnap = await db.collection('orders').doc(String(orderId)).get();
      if (!orderSnap.exists) return res.status(400).json({ error: 'Invalid order' });

      // Not paid yet (e.g. a Moniepoint transfer): the code counts when the order is marked paid.
      if (orderSnap.data().orderStatus === 'awaiting_payment') return res.status(200).json({ ok: true, deferred: true });

      const r = await redeemCode({ code, orderId: String(orderId), email });
      if (r.result === 'not_found') return res.status(404).json({ error: 'Code not found' });
      if (r.result === 'used')      return res.status(409).json({ error: 'Code already redeemed' });
      if (r.result === 'already')   return res.status(200).json({ ok: true });
      return res.status(200).json({ ok: true, isReferral: r.isReferral });
    } catch (err) {
      console.error('[promo redeem]', err);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(400).json({ error: 'action must be validate or redeem' });
};
