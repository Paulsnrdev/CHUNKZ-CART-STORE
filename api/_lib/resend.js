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
async function sendEmail({ to, subject, html, headers, idempotencyKey, timeoutMs }) {
  if (DRY_RUN) {
    console.log('[DRY_RUN] sendEmail', JSON.stringify({ to, subject, htmlLength: html ? html.length : 0 }));
    return { id: 'dry-run-' + Date.now() };
  }

  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY not configured');

  const payload = {
    from:     FROM_ADDRESS,
    reply_to: REPLY_TO,
    to:       Array.isArray(to) ? to : [to],
    subject,
    html,
    text:     htmlToText(html),
  };
  if (headers && typeof headers === 'object') payload.headers = headers;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: Object.assign({
      'Authorization': 'Bearer ' + key,
      'Content-Type': 'application/json',
    }, idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => res.status.toString());
    throw new Error('Resend ' + res.status + ': ' + text);
  }

  return res.json();
}

// Sends up to 100 emails per Resend batch request. Returns total accepted count.
async function sendBatchEmails(messages, idempotencyKeyPrefix) {
  if (!Array.isArray(messages) || messages.length === 0) return { sent: 0, dryRun: DRY_RUN, batches: 0 };

  if (DRY_RUN) {
    console.log('[DRY_RUN] sendBatchEmails', JSON.stringify({ count: messages.length, sampleSubject: messages[0].subject }));
    return { sent: messages.length, dryRun: true, batches: Math.ceil(messages.length / 100) };
  }

  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY not configured');

  const CHUNK = 100;
  let sent = 0;
  let batches = 0;

  for (let i = 0; i < messages.length; i += CHUNK) {
    const slice = messages.slice(i, i + CHUNK).map(m => {
      const payload = {
        from:     FROM_ADDRESS,
        reply_to: REPLY_TO,
        to:       Array.isArray(m.to) ? m.to : [m.to],
        subject:  m.subject,
        html:     m.html,
        text:     htmlToText(m.html),
      };
      if (m.headers && typeof m.headers === 'object') payload.headers = m.headers;
      return payload;
    });

    const reqHeaders = {
      'Authorization': 'Bearer ' + key,
      'Content-Type': 'application/json',
    };
    if (idempotencyKeyPrefix) {
      reqHeaders['Idempotency-Key'] = idempotencyKeyPrefix + '-b' + batches;
    }

    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: reqHeaders,
      signal: AbortSignal.timeout(25000),
      body: JSON.stringify(slice),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => res.status.toString());
      throw new Error('Resend batch ' + res.status + ': ' + text);
    }

    sent += slice.length;
    batches++;
  }

  return { sent, dryRun: false, batches };
}

module.exports = { sendEmail, sendBatchEmails };
