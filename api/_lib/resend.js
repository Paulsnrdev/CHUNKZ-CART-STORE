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

// Sends emails reliably:
//  - For small sends (<= 10 recipients), sends individual POST /emails requests
//    spaced slightly apart so mail servers don't treat them as a burst, and tracks
//    exact per-recipient Resend IDs / errors.
//  - For larger broadcasts (> 10), uses Resend's /emails/batch (up to 100 per call)
//    and checks the returned ID count.
async function sendBatchEmails(messages, idempotencyKeyPrefix) {
  if (!Array.isArray(messages) || messages.length === 0) return { sent: 0, failed: 0, dryRun: DRY_RUN, batches: 0, ids: [] };

  if (DRY_RUN) {
    console.log('[DRY_RUN] sendBatchEmails', JSON.stringify({ count: messages.length, sampleSubject: messages[0].subject }));
    return { sent: messages.length, failed: 0, dryRun: true, batches: Math.ceil(messages.length / 100), ids: [] };
  }

  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY not configured');

  if (messages.length <= 10) {
    let sent = 0;
    const failed = [];
    const ids = [];

    for (let i = 0; i < messages.length; i++) {
      const m = messages[i];
      try {
        const result = await sendEmail({
          to: m.to,
          subject: m.subject,
          html: m.html,
          headers: m.headers,
          idempotencyKey: idempotencyKeyPrefix ? (idempotencyKeyPrefix + '-m' + i) : undefined,
          timeoutMs: 15000,
        });
        sent++;
        if (result && result.id) ids.push({ to: m.to, id: result.id });
      } catch (err) {
        console.error('[sendBatchEmails item failed]', m.to, err && err.message);
        failed.push({ to: m.to, error: (err && err.message) || 'send_failed' });
      }
      if (i < messages.length - 1) {
        await new Promise(r => setTimeout(r, 600));
      }
    }

    if (sent === 0 && failed.length > 0) {
      throw new Error('All sends failed: ' + failed[0].error);
    }
    return { sent, failed: failed.length, failedItems: failed, dryRun: false, batches: sent, ids };
  }

  const CHUNK = 100;
  let sent = 0;
  let batches = 0;
  const ids = [];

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

    const json = await res.json().catch(() => ({}));
    const returned = Array.isArray(json && json.data) ? json.data : [];
    returned.forEach(item => { if (item && item.id) ids.push({ id: item.id }); });
    sent += returned.length || slice.length;
    batches++;
  }

  return { sent, failed: Math.max(0, messages.length - sent), dryRun: false, batches, ids };
}

module.exports = { sendEmail, sendBatchEmails };
