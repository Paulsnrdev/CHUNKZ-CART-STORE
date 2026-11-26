'use strict';

// Front-door abuse protection for the public (no-login) API functions.
//
// Vercel's platform firewall absorbs network-level floods before they reach us.
// What it can't see is one client hammering a single endpoint, where every request
// costs Firestore reads/writes, a Resend email or a Cloudinary upload. This module
// rejects those requests before any of that work starts.
//
// Counters live in the function instance's memory: checking them is free, and a
// rejected request never touches Firestore. Each warm instance keeps its own
// counters, so this stops single-source floods; distributed floods are the job
// of Vercel's automatic DDoS mitigation and the Firewall rate-limit rule set in
// the Vercel dashboard (Project → Firewall).

const MAX_TRACKED = 5000;    // most clients remembered at once; bounds memory
const buckets     = new Map(); // "endpoint:ip" -> { count, resetAt }

// Origins allowed to call the API from a browser. Requests with no Origin header
// (email links, <img> tags, server-to-server calls like the GitHub cron) are allowed.
// Add more origins without a code change via the ALLOWED_ORIGINS env var
// (comma-separated, e.g. "https://shop.example.com,https://example.org").
const EXTRA_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',').map(s => s.trim()).filter(Boolean);
const VERCEL_TEAM_SUFFIX = '-pauls-projects-3347d65b.vercel.app'; // preview + deployment URLs
const VERCEL_ALIASES     = new Set(['chunkzcart.vercel.app', 'chunkz-store.vercel.app']);

function isAllowedOrigin(origin) {
  if (!origin) return true;
  if (EXTRA_ORIGINS.includes(origin)) return true;
  let host;
  try { host = new URL(origin).hostname; } catch (e) { return false; } // includes the literal "null"
  return host === 'chunkzthebrand.com'
      || host.endsWith('.chunkzthebrand.com')
      || host.endsWith(VERCEL_TEAM_SUFFIX)
      || VERCEL_ALIASES.has(host)
      || host === 'localhost'
      || host === '127.0.0.1';
}

// Vercel overwrites x-real-ip / x-forwarded-for with the real client address,
// so callers can't spoof these to dodge the limiter.
function clientIp(req) {
  const ip = req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0];
  return String(ip || 'unknown').trim();
}

function evictIfFull(now) {
  if (buckets.size < MAX_TRACKED) return;
  for (const [key, b] of buckets) if (now >= b.resetAt) buckets.delete(key);
  // Still full (a wide flood): drop the oldest tenth. Map iterates in insertion order.
  let toDrop = buckets.size >= MAX_TRACKED ? Math.ceil(MAX_TRACKED / 10) : 0;
  for (const key of buckets.keys()) {
    if (toDrop-- <= 0) break;
    buckets.delete(key);
  }
}

// Fixed-window counter. Returns 0 while `key` is within `max` hits per window,
// otherwise the number of seconds until the window resets.
function hit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || now >= b.resetAt) {
    buckets.delete(key);
    evictIfFull(now);
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count++;
  return b.count > max ? Math.ceil((b.resetAt - now) / 1000) : 0;
}

/**
 * Run at the top of a public handler. Handles CORS and preflight, and rejects
 * foreign-origin, too-frequent and oversized requests.
 *
 * @param {object}  opts
 * @param {string}  opts.name      endpoint label; counters are per endpoint per IP
 * @param {string}  opts.methods   allowed methods for CORS, e.g. 'POST' or 'GET, POST'
 * @param {number}  opts.max       requests allowed per IP per window
 * @param {number}  [opts.windowMs=60000]
 * @param {number}  [opts.maxBytes=16384]  largest request body accepted
 * @param {string}  [opts.allowHeaders='Content-Type']  request headers allowed cross-origin
 * @returns {boolean} true when a response has already been sent and the handler must return
 */
function guard(req, res, { name, methods, max, windowMs = 60 * 1000, maxBytes = 16 * 1024, allowHeaders = 'Content-Type' }) {
  const origin = req.headers.origin;
  if (!isAllowedOrigin(origin)) {
    res.status(403).json({ error: 'forbidden_origin' });
    return true;
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', methods + ', OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', allowHeaders);

  const retryAfter = hit(name + ':' + clientIp(req), max, windowMs);
  if (retryAfter) {
    res.setHeader('Retry-After', String(retryAfter));
    res.status(429).json({ error: 'rate_limited', message: 'Too many requests. Please wait a moment and try again.' });
    return true;
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }

  if (Number(req.headers['content-length'] || 0) > maxBytes) {
    res.status(413).json({ error: 'payload_too_large' });
    return true;
  }
  return false;
}

// Follow-up tokens are crypto.randomBytes(32).toString('hex') — see mark-delivered.js.
// Checking the shape first means junk tokens never cost a Firestore query.
function isValidToken(token) {
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
}

module.exports = { guard, isValidToken, clientIp, isAllowedOrigin };
