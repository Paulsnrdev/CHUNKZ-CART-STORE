'use strict';

const crypto                  = require('crypto');
const { db }                  = require('./_lib/firebase-admin');
const { guard, isValidToken } = require('./_lib/guard');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ALLOWED_SOURCES = new Set(['footer', 'checkout', 'popup', 'storefront']);

function statusPage({ title, heading, message, icon, color }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} — Chunkz</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0a0a;font-family:'Segoe UI',system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
  .card{max-width:400px;width:100%;text-align:center;padding:48px 32px}
  .check{font-size:48px;margin-bottom:20px;color:${color || '#2a9d8f'}}
  h1{font-size:26px;font-weight:900;letter-spacing:3px;color:#ffffff;text-transform:uppercase;margin-bottom:14px}
  p{font-size:15px;color:#888888;line-height:1.6;margin-bottom:28px}
  a{display:inline-block;color:#e63946;text-decoration:none;font-size:14px;font-weight:700;letter-spacing:1px}
  a:hover{text-decoration:underline}
</style>
</head>
<body>
<div class="card">
  ${icon ? `<div class="check">${icon}</div>` : ''}
  <h1>${heading}</h1>
  <p>${message}</p>
  <a href="/">&#8592; Back to Chunkz</a>
</div>
</body>
</html>`;
}

const PAGE_SUCCESS = statusPage({
  title: 'Unsubscribed',
  heading: 'Unsubscribed',
  message: "You won't receive any more follow-up emails from us.<br>Your order history is unaffected.",
  icon: '&#10003;',
});

const PAGE_NEWSLETTER_UNSUB = statusPage({
  title: 'Unsubscribed',
  heading: 'Unsubscribed',
  message: "You've been removed from the Chunkz newsletter.<br>You'll still receive updates for any orders you place.",
  icon: '&#10003;',
});

const PAGE_ERROR = statusPage({
  title: 'Invalid Link',
  heading: 'Invalid Link',
  message: 'This unsubscribe link is invalid or has already been used.',
});

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (guard(req, res, { name: 'opt-out', methods: 'GET, POST', max: 15 })) return;

  const action = String((req.query && req.query.action) || '').toLowerCase();

  // ── Newsletter: public subscribe ───────────────────────────────────────────
  if (action === 'subscribe') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const body = req.body || {};
    const email = String(body.email || '').trim().toLowerCase();
    const name = String(body.name || '').trim().slice(0, 80);
    const source = ALLOWED_SOURCES.has(body.source) ? body.source : 'footer';

    if (!email || email.length > 254 || email.includes('/') || !EMAIL_RE.test(email)) {
      return res.status(400).json({ ok: false, error: 'Please enter a valid email address.' });
    }

    try {
      const ref = db.collection('newsletterSubscribers').doc(email);
      const snap = await ref.get();
      const now = new Date().toISOString();

      if (snap.exists) {
        const data = snap.data() || {};
        if (data.status === 'subscribed') {
          return res.status(200).json({
            ok: true,
            alreadySubscribed: true,
            message: "You're already on the list.",
          });
        }
        await ref.set({
          status: 'subscribed',
          name: name || data.name || '',
          unsubToken: isValidToken(data.unsubToken) ? data.unsubToken : crypto.randomBytes(32).toString('hex'),
          resubscribedAt: now,
          updatedAt: now,
        }, { merge: true });
        return res.status(200).json({
          ok: true,
          message: 'Welcome back — you’re on the list.',
        });
      }

      await ref.set({
        email,
        name,
        status: 'subscribed',
        source,
        unsubToken: crypto.randomBytes(32).toString('hex'),
        createdAt: now,
        updatedAt: now,
      });

      return res.status(200).json({
        ok: true,
        message: "You're in — watch your inbox for new drops.",
      });
    } catch (err) {
      console.error('[newsletter subscribe]', err);
      return res.status(500).json({ ok: false, error: 'Could not subscribe right now. Please try again.' });
    }
  }

  // ── Newsletter: one-click unsubscribe ──────────────────────────────────────
  if (action === 'newsletter-unsub') {
    const token = req.query.token || (req.body && req.body.token);
    if (req.method === 'GET') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!isValidToken(token)) return res.status(400).send(PAGE_ERROR);
      try {
        const snap = await db.collection('newsletterSubscribers').where('unsubToken', '==', token).limit(1).get();
        if (snap.empty) return res.status(404).send(PAGE_ERROR);
        await snap.docs[0].ref.update({
          status: 'unsubscribed',
          unsubscribedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        return res.status(200).send(PAGE_NEWSLETTER_UNSUB);
      } catch (err) {
        console.error('[newsletter unsub GET]', err);
        return res.status(500).send(PAGE_ERROR);
      }
    }

    if (req.method === 'POST') {
      if (!isValidToken(token)) return res.status(400).json({ error: 'invalid_token' });
      try {
        const snap = await db.collection('newsletterSubscribers').where('unsubToken', '==', token).limit(1).get();
        if (snap.empty) return res.status(404).json({ error: 'invalid_token' });
        await snap.docs[0].ref.update({
          status: 'unsubscribed',
          unsubscribedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        return res.status(200).json({ ok: true });
      } catch (err) {
        console.error('[newsletter unsub POST]', err);
        return res.status(500).json({ error: 'server_error' });
      }
    }

    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ── Follow-up GET — unsubscribe confirmation page (linked from emails) ─────
  if (req.method === 'GET') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const { token } = req.query;
    if (!isValidToken(token)) return res.status(400).send(PAGE_ERROR);

    try {
      const snap = await db.collection('followUps').where('token', '==', token).limit(1).get();
      if (snap.empty) return res.status(404).send(PAGE_ERROR);
      await snap.docs[0].ref.update({ optedOut: true });
      return res.status(200).send(PAGE_SUCCESS);
    } catch (err) {
      console.error('[opt-out GET]', err);
      return res.status(500).send(PAGE_ERROR);
    }
  }

  // ── Follow-up POST — called from follow-up page JS, returns JSON ───────────
  if (req.method === 'POST') {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ error: 'token is required' });
    if (!isValidToken(token)) return res.status(404).json({ error: 'invalid_token' });

    try {
      const snap = await db.collection('followUps').where('token', '==', token).limit(1).get();
      if (snap.empty) return res.status(404).json({ error: 'invalid_token' });
      await db.collection('followUps').doc(snap.docs[0].id).update({ optedOut: true });
      return res.status(200).json({ ok: true });
    } catch (err) {
      console.error('[opt-out POST]', err);
      return res.status(500).json({ error: 'server_error' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
