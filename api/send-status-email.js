'use strict';

const { db }         = require('./_lib/firebase-admin');
const { sendEmail }  = require('./_lib/resend');
const { buildConfirmed, buildProcessing, buildDispatched } = require('./_lib/emails');
const { verifyAdmin } = require('./_lib/admin-auth');
const { redeemOnPaid } = require('./_lib/promo');
const { isFakeFreeOrder } = require('./_lib/paystack-orders');

const BUILDERS = {
  confirmed:  buildConfirmed,
  processing: buildProcessing,
  dispatched: buildDispatched,
};

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST')   return res.status(405).json({ error: 'Method not allowed' });

  if (!(await verifyAdmin(req))) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const { orderId, status, trackingNumber } = req.body || {};
  if (!orderId) return res.status(400).json({ error: 'orderId is required' });
  if (!BUILDERS[status]) return res.status(400).json({ error: 'Invalid status' });

  try {
    const orderRef  = db.collection('orders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) return res.status(404).json({ error: 'Order not found' });

    const order = orderSnap.data();

    if (isFakeFreeOrder(orderId, order)) {
      return res.status(409).json({ error: 'This order says it is free, but our server did not price it, so it may be fake. The status was not changed.' });
    }

    // Update order status
    const update = { orderStatus: status };
    if (trackingNumber) update.trackingNumber = trackingNumber;
    await orderRef.update(update);

    const promoClash = await redeemOnPaid(orderSnap);

    // Send status email — best-effort
    if (order.customerEmail) {
      try {
        const alreadySent = (order.statusEmailsSent || {})[status];
        if (!alreadySent) {
          const email = BUILDERS[status]({
            customerName:   order.customerName  || '',
            orderRef:       order.orderRef       || orderId,
            items:          order.items          || [],
            totalNGN:       order.totalNGN       || order.total || 0,
            trackingNumber: trackingNumber || order.trackingNumber || '',
            deliveryZone:   order.deliveryZone   || '',
            free:           order.paymentMethod === 'free',
          });
          await sendEmail({ to: order.customerEmail, subject: email.subject, html: email.html });
          await orderRef.update({ [`statusEmailsSent.${status}`]: true });
        }
      } catch (emailErr) {
        console.error('[send-status-email] email failed:', status, emailErr.message);
      }
    }

    return res.status(200).json({ ok: true, promoClash });
  } catch (err) {
    console.error('[send-status-email]', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
};
