'use strict';

// Sends the "new order" WhatsApp message to the merchant through GreenAPI.
//
// This used to run in the browser with the GreenAPI token inside index.html, which
// let anyone send (or read) messages as the shop's WhatsApp number. The token now
// lives only in Vercel env vars, and the recipient is fixed to the merchant's chat.
//
// Env vars (Vercel → Project → Settings → Environment Variables):
//   GREENAPI_API_TOKEN    required: the instance's apiTokenInstance (regenerate the old leaked one first)
//   GREENAPI_INSTANCE_ID  optional, defaults to the current instance
//   GREENAPI_API_URL      optional, defaults to the instance's host
//   GREENAPI_CHAT_ID      optional, defaults to the merchant's WhatsApp chat

const API_URL     = (process.env.GREENAPI_API_URL || 'https://7107.api.greenapi.com').replace(/\/+$/, '');
const INSTANCE_ID = process.env.GREENAPI_INSTANCE_ID || '7107647378';
const CHAT_ID     = process.env.GREENAPI_CHAT_ID     || '2348143828445@c.us';

const STATUSES = new Set(['pending', 'paid', 'moniepoint']);

const clip = (v, n) => String(v == null ? '' : v).slice(0, n);

// Same wording as the message the browser used to build, so the merchant sees no change.
function buildMessage(o, status) {
  const items  = Array.isArray(o.items) ? o.items.slice(0, 50) : [];
  const itemList = items.map(i => {
    i = i || {};
    return clip(i.name, 120) + (i.size ? ' (' + clip(i.size, 20) + ')' : '') + ' x' + (parseInt(i.qty, 10) || 1);
  }).join('\n');
  // 'paid' and 'flagged' are only ever sent by the server after it has checked the
  // payment with Paystack (api/save-order.js verify). 'paid_unverified' is what a browser
  // claiming "paid" gets downgraded to: it proves nothing.
  const header = status === 'paid'            ? '✅ PAYMENT CONFIRMED - CHUNKZ (verified with Paystack)'
               : status === 'flagged'         ? '⚠️ PAYMENT PROBLEM - DO NOT DISPATCH - CHUNKZ'
               : status === 'paid_unverified' ? '❓ CUSTOMER SAYS PAID (NOT verified) - check Paystack before dispatch - CHUNKZ'
               : status === 'free'            ? '🎁 FREE ORDER (code covers the full total) - CHUNKZ'
               : status === 'moniepoint'      ? '💳 MONIEPOINT TRANSFER ORDER - CHUNKZ (Awaiting Transfer)'
               :                                '📋 ORDER PLACED (Awaiting Payment) - CHUNKZ';
  return header + '\n'
    + (o.paymentNote ? clip(o.paymentNote, 400) + '\n' : '')
    + 'Ref: '      + clip(o.orderRef, 40)      + '\n'
    + 'Customer: ' + clip(o.name, 120)         + '\n'
    + 'Phone: '    + clip(o.phone, 40)         + '\n'
    + 'Address: '  + clip(o.address, 400)      + '\n'
    + 'Zone: '     + clip(o.deliveryZone, 120) + '\n'
    + 'Total: '    + clip(o.currency, 8) + ' ' + Number(o.total || 0).toLocaleString('en-US')
      + (o.chargeTotal && o.chargeCurrency ? ' (charged as ' + clip(o.chargeCurrency, 8) + ' ' + Number(o.chargeTotal).toLocaleString('en-US') + ')' : '') + '\n'
    + 'Items:\n'   + itemList;
}

/**
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
async function sendOrderWhatsApp(order, status) {
  const token = process.env.GREENAPI_API_TOKEN;
  if (!token) {
    console.error('[whatsapp] GREENAPI_API_TOKEN is not set — order notification not sent for', order && order.orderRef);
    return { ok: false, error: 'not_configured' };
  }
  const url = `${API_URL}/waInstance${encodeURIComponent(INSTANCE_ID)}/sendMessage/${encodeURIComponent(token)}`;
  try {
    const r = await fetch(url, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ chatId: CHAT_ID, message: buildMessage(order, status) }),
      signal:  AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      console.error('[whatsapp] GreenAPI responded', r.status, 'for', order.orderRef);
      return { ok: false, error: 'upstream_' + r.status };
    }
    return { ok: true };
  } catch (e) {
    console.error('[whatsapp] send failed for', order && order.orderRef, e.message);
    return { ok: false, error: 'send_failed' };
  }
}

module.exports = { sendOrderWhatsApp, buildMessage, STATUSES };
