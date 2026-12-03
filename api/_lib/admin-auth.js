'use strict';

// Admin check for the dashboard APIs.
//
// The dashboard sends the signed-in user's Firebase ID token as "Authorization: Bearer <token>".
// verifyIdToken() checks Google's signature, expiry, audience and issuer, so a token
// can't be hand-made or reused after it expires. We then require the admin's email.
// (Reading the token's payload without checking its signature, as this code used to,
// let anyone forge one.)
//
// Admin emails can be changed without a code change via the ADMIN_EMAILS env var
// (comma-separated). Keep firestore.rules → isAdmin() in step with it.

const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'brodahsegunofib@gmail.com')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

function bearerToken(req) {
  const h = String(req.headers.authorization || '').trim();
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

/**
 * @returns {Promise<object|null>} the decoded token for an admin, otherwise null
 */
async function verifyAdmin(req) {
  const token = bearerToken(req);
  if (!token) return null;
  try {
    // Required here rather than at the top so endpoints that only sometimes need
    // an admin (upload.js serves public image GETs) don't load Firebase for every call.
    const { admin } = require('./firebase-admin');
    const decoded   = await admin.auth().verifyIdToken(token);
    const email     = String(decoded.email || '').toLowerCase();
    return ADMIN_EMAILS.includes(email) ? decoded : null;
  } catch (e) {
    if (e && e.code && String(e.code).startsWith('auth/')) return null; // bad / expired / forged token
    console.error('[admin-auth] verification failed:', e && e.message);
    return null;
  }
}

module.exports = { verifyAdmin, ADMIN_EMAILS };
