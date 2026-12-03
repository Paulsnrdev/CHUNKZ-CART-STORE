'use strict';

const FROM_ADDRESS = process.env.EMAIL_FROM || 'Chunkz <orders@chunkzthebrand.com>';
const REPLY_TO     = process.env.EMAIL_REPLY_TO || 'orders@chunkzthebrand.com';
const DRY_RUN      = process.env.DRY_RUN === 'true';

function htmlToText(html) {
  return (html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/td>/gi, ' ')
    .replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#8358;/g, '₦').replace(/&middot;/g, '·').replace(/&mdash;/g, '—')
    .replace(/&rsquo;/g, "'").replace(/&lsquo;/g, "'").replace(/&ndash;/g, '–')
    .replace(/&zwnj;/g, '').replace(/&nbsp;/g, ' ').replace(/&#x[0-9a-f]+;/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// idempotencyKey: Resend sends only one email per key (24 h), so a retry can't send it twice.
async function sendEmail({ to, subject, html, idempotencyKey, timeoutMs }) {
  if (DRY_RUN) {
    console.log('[DRY_RUN] sendEmail', JSON.stringify({ to, subject, htmlLength: html ? html.length : 0 }));
    return { id: 'dry-run-' + Date.now() };
  }

  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY not configured');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: Object.assign({
      'Authorization': 'Bearer ' + key,
      'Content-Type': 'application/json',
    }, idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    body: JSON.stringify({
      from:     FROM_ADDRESS,
      reply_to: REPLY_TO,
      to:       Array.isArray(to) ? to : [to],
      subject,
      html,
      text:     htmlToText(html),
    }),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => res.status.toString());
    throw new Error('Resend ' + res.status + ': ' + text);
  }

  return res.json();
}

module.exports = { sendEmail };
