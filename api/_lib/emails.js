'use strict';

const SITE_URL = process.env.SITE_URL || 'https://chunkzthebrand.com';

function escHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function rawFirst(fullName) {
  return String((fullName || 'friend').split(' ')[0]).slice(0, 40);
}

function htmlFirst(fullName) {
  return escHtml(rawFirst(fullName));
}

function fmtNGN(amount) {
  return '&#8358;' + Number(amount || 0).toLocaleString('en-NG');
}

function primaryItem(items) {
  return (Array.isArray(items) && items.length > 0 && items[0]) || {};
}

// ── Gmail app dark mode ───────────────────────────────────────────────────────
// In dark mode the Gmail app (iOS especially) flips the lightness of every colour
// in an email, so the #a10606 header/buttons turn peach and white text turns
// black. Two guards, both no-ops everywhere else:
//  1. lockBg(): repeat the colour as a background-image gradient. Gmail never
//     recolours background images, so the brand red survives.
//  2. keepWhite(): the CSS blend-mode trick below (`u + .body` only matches
//     inside Gmail) flips Gmail's black text back to white. White text only:
//     coloured text or emoji inside it would come out in the wrong colour.
const ACCENT = '#a10606';

const GMAIL_DARK_CSS = `
u + .body .gbs { background:#000000; mix-blend-mode:screen; }
u + .body .gbd { background:#000000; mix-blend-mode:difference; }`;

function lockBg(color) {
  return `background-color:${color};background-image:linear-gradient(${color},${color});`;
}

function keepWhite(html, inline) {
  const d = inline ? ' style="display:inline-block;"' : '';
  const tag = inline ? 'span' : 'div';
  return `<${tag} class="gbs"${d}><${tag} class="gbd"${d}>${html}</${tag}></${tag}>`;
}

function ctaButton(label, url, bgColor) {
  const bg = bgColor || ACCENT;
  const textColor = bgColor ? '#aaaaaa' : '#ffffff';
  // Only the white-on-red variant is locked: a locked dark button would keep its
  // dark fill while Gmail darkens the grey label, making it unreadable.
  const tdStyle = bgColor ? 'border:1px solid #333333;' : lockBg(bg);
  const text = bgColor ? label : keepWhite(label);
  return `
<tr>
  <td align="center" style="padding:10px 32px 0;">
    <table cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;max-width:496px;">
      <tr>
        <td align="center" bgcolor="${bg}" style="${tdStyle}border-radius:6px;">
          <a href="${url}" target="_blank" style="display:block;padding:15px 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${textColor};text-decoration:none;">${text}</a>
        </td>
      </tr>
    </table>
  </td>
</tr>`;
}

function emailWrapper({ preheader, token, unsubUrl: customUnsubUrl, unsubLabel, bodyRows }) {
  const unsubUrl = customUnsubUrl || (SITE_URL + '/api/opt-out?token=' + token);
  const footerLinkText = unsubLabel || 'Unsubscribe from follow-up emails';
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<title>Chunkz</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
* { -ms-text-size-adjust:100%; -webkit-text-size-adjust:100%; }
body { margin:0; padding:0; background-color:#0a0a0a; word-break:break-word; }
table, td { mso-table-lspace:0; mso-table-rspace:0; border-collapse:collapse; }
a[x-apple-data-detectors] { color:inherit!important; text-decoration:none!important; }${GMAIL_DARK_CSS}
@media only screen and (max-width:600px) {
  .ew { padding:0!important; }
  .ec { border-radius:0!important; }
  .cp { padding-left:20px!important; padding-right:20px!important; }
}
</style>
</head>
<body class="body" style="margin:0;padding:0;background-color:#0a0a0a;">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#0a0a0a;">${escHtml(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#0a0a0a;">
  <tr>
    <td align="center" class="ew" style="padding:32px 16px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="max-width:560px;" class="ec">

        <!-- brand header -->
        <tr>
          <td bgcolor="${ACCENT}" style="${lockBg(ACCENT)}border-radius:10px 10px 0 0;padding:18px 32px;text-align:center;">
            ${keepWhite(`<span style="font-family:'Segoe UI',Arial,sans-serif;font-size:22px;font-weight:900;letter-spacing:7px;color:#ffffff;text-transform:uppercase;">CHUNKZ</span>`)}
          </td>
        </tr>

        <!-- card body -->
        <tr>
          <td bgcolor="#111111" style="border-radius:0 0 10px 10px;">
            <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
              ${bodyRows}

              <!-- spacer -->
              <tr><td style="height:20px;"></td></tr>

              <!-- footer -->
              <tr>
                <td class="cp" style="padding:20px 32px;border-top:1px solid #1e1e1e;">
                  <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
                    <tr>
                      <td align="center">
                        <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#444444;line-height:1.5;">Chunkz &middot; Urban streetwear. Nationwide.</p>
                        <a href="${unsubUrl}" style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#444444;text-decoration:underline;">${footerLinkText}</a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

            </table>
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

// ── Day 0 — Delivered confirmation ────────────────────────────────────────────
function buildDay0({ token, customerName, orderRef, items, totalNGN, colourPreference }) {
  const name = htmlFirst(customerName);
  const item = primaryItem(items);
  const productName = escHtml(item.name || item.collection || 'your order');
  const size = item.size ? escHtml(item.size) : '';
  const colour = colourPreference ? escHtml(colourPreference) : '';
  const badge = [size, colour].filter(Boolean).join(' &middot; ');
  const followUpUrl = SITE_URL + '/follow-up/' + token + '?stage=day0';

  const itemRows = (Array.isArray(items) && items.length > 0)
    ? items.map(it => {
        const n = escHtml(it.name || it.collection || 'Item');
        const s = it.size ? ` &mdash; ${escHtml(it.size)}` : '';
        const q = (it.qty && it.qty > 1) ? ` &times;${it.qty}` : '';
        return `<tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#cccccc;padding:3px 0;line-height:1.5;">${n}${s}${q}</td></tr>`;
      }).join('')
    : `<tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#cccccc;padding:3px 0;">${productName}${badge ? ' &mdash; ' + badge : ''}</td></tr>`;

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">IT&rsquo;S HERE.</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">${name}, your <span style="color:#a10606;">${productName}</span>${badge ? ' <span style="font-size:16px;color:#888888;font-weight:400;">(' + badge + ')</span>' : ''} has been delivered.</p>
    <p style="margin:0 0 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">Thank you for rocking with Chunkz &mdash; for real.</p>
  </td>
</tr>

<tr>
  <td class="cp" style="padding:0 32px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#181818;border-radius:8px;">
      <tr>
        <td style="padding:14px 18px 0;border-bottom:1px solid #222222;">
          <p style="margin:0 0 12px;font-family:'Segoe UI',Arial,sans-serif;font-size:9px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#555555;">YOUR ORDER</p>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 18px;">
          <table cellpadding="0" cellspacing="0" border="0" role="presentation">
            ${itemRows}
          </table>
          <p style="margin:10px 0 0;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#555555;">
            ${orderRef ? escHtml(String(orderRef)) + (totalNGN ? ' &middot; ' : '') : ''}${totalNGN ? fmtNGN(totalNGN) : ''}
          </p>
        </td>
      </tr>
    </table>
  </td>
</tr>

<tr>
  <td class="cp" style="padding:24px 32px 0;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="border-left:3px solid #a10606;background-color:#141414;border-radius:0 6px 6px 0;">
      <tr>
        <td style="padding:14px 16px;">
          <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:9px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#a10606;">KEEP IT FRESH</p>
          <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#888888;line-height:1.65;">Cold wash, inside out and air dry. Iron on reverse. Treat it right and it&rsquo;ll outlast the hype.</p>
        </td>
      </tr>
    </table>
  </td>
</tr>

<tr>
  <td class="cp" style="padding:22px 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#666666;line-height:1.6;">Wearing it? Tag us <a href="https://instagram.com/chunkz_thebrand" style="color:#a10606;text-decoration:none;font-weight:700;">@chunkz_thebrand</a> and we will repost.</p>
  </td>
</tr>

${ctaButton('VIEW YOUR ORDER &rarr;', followUpUrl)}`;

  return {
    subject: 'Your Chunkz just landed 📦',
    html: emailWrapper({ preheader: `Thanks for rocking with us, ${rawFirst(customerName)}.`, token, bodyRows }),
  };
}

// ── Day 3 — Check-in ──────────────────────────────────────────────────────────
function buildDay3({ token, customerName, items, colourPreference }) {
  const name = htmlFirst(customerName);
  const multi = Array.isArray(items) && items.length > 1;
  const item = primaryItem(items);
  const productName = multi ? 'your order' : escHtml(item.name || item.collection || 'your order');
  const positiveUrl = SITE_URL + '/follow-up/' + token + '?stage=day3&r=positive';
  const negativeUrl = SITE_URL + '/follow-up/' + token + '?stage=day3&r=negative';

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">3 DAYS IN.</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">${name}, how&rsquo;s <span style="color:#a10606;">${productName}</span> working out?</p>
    <p style="margin:0 0 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">Fit right? Feeling good? Tap below and let us know &mdash; takes 10 seconds. If something&rsquo;s off, we want to hear it first.</p>
  </td>
</tr>

<tr>
  <td class="cp" style="padding:0 32px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
      <tr>
        <td width="49%" align="center">
          <table cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;">
            <tr>
              <td align="center" bgcolor="${ACCENT}" style="${lockBg(ACCENT)}border-radius:6px;">
                <a href="${positiveUrl}" target="_blank" style="display:block;padding:14px 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;font-weight:700;letter-spacing:1.5px;color:#ffffff;text-decoration:none;text-align:center;">${keepWhite('LOVING IT', true)} &#x1F525;</a>
              </td>
            </tr>
          </table>
        </td>
        <td width="2%"></td>
        <td width="49%" align="center">
          <table cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;">
            <tr>
              <td align="center" bgcolor="#1a1a1a" style="border-radius:6px;border:1px solid #2a2a2a;">
                <a href="${negativeUrl}" target="_blank" style="display:block;padding:14px 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;font-weight:700;letter-spacing:1.5px;color:#888888;text-decoration:none;text-align:center;">NOT QUITE &#x1F615;</a>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </td>
</tr>

<tr>
  <td class="cp" style="padding:20px 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#444444;text-align:center;font-style:italic;">Real feedback from real people. That&rsquo;s how we get better.</p>
  </td>
</tr>`;

  const rawItem = multi ? 'your order' : (item.name || item.collection || 'your order');
  return {
    subject: `How's ${rawItem} treating you? 👀`,
    html: emailWrapper({ preheader: 'Be honest — we can take it.', token, bodyRows }),
  };
}

// ── Day 6 — Review request ────────────────────────────────────────────────────
function buildDay6({ token, customerName, items }) {
  const name = htmlFirst(customerName);
  const multi = Array.isArray(items) && items.length > 1;
  const item = primaryItem(items);
  const productName = multi ? 'your Chunkz order' : escHtml(item.name || item.collection || 'your order');
  const followUpUrl = SITE_URL + '/follow-up/' + token + '?stage=day6';

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">ONE QUICK THING.</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">You&rsquo;ve had <span style="color:#a10606;">${productName}</span> for about a week now.</p>
    <p style="margin:0 0 20px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">If it&rsquo;s been good to you, a quick word from you goes a long way for the next person deciding whether to cop. Thirty seconds, that&rsquo;s all.</p>
    <p style="margin:0 0 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;"><a href="${followUpUrl}" target="_blank" style="color:#a10606;font-weight:700;text-decoration:none;">Tap here to drop your feedback &rarr;</a></p>
  </td>
</tr>

<tr>
  <td class="cp" style="padding:0 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#444444;text-align:center;font-style:italic;">Real words from real people. That&rsquo;s how we grow.</p>
  </td>
</tr>`;

  return {
    subject: `Got 30 seconds, ${rawFirst(customerName)}?`,
    html: emailWrapper({ preheader: 'Your feedback helps the next person make their decision.', token, bodyRows }),
  };
}

// ── Day 8 — Upsell + promo ────────────────────────────────────────────────────
function buildDay8({ token, customerName, items, upsell, promo }) {
  const name = htmlFirst(customerName);
  const multi = Array.isArray(items) && items.length > 1;
  const item = primaryItem(items);
  const productName = multi ? 'your last order' : escHtml(item.name || item.collection || 'your order');
  const followUpUrl = SITE_URL + '/follow-up/' + token + '?stage=day8';

  const rec     = upsell || {};
  const recName = escHtml(rec.name || 'New Chunkz Drop');
  const pitch   = escHtml(rec.pitch || 'Something new just dropped in the store. Built with the same quality. Made to match.');
  const promoCode = escHtml((promo && promo.code) || '');

  const buyNowUrl = (promo && promo.code)
    ? SITE_URL + '/?promo=' + encodeURIComponent(promo.code)
    : followUpUrl;

  const expiryLine = (promo && promo.expiresAt)
    ? escHtml(new Date(promo.expiresAt).toLocaleString('en-GB', {
        weekday: 'short', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false,
        timeZone: 'Africa/Lagos',
      }) + ' WAT')
    : '72 hours from now';

  const priceRow = (promo && promo.originalPrice && promo.discountedPrice)
    ? `<p style="margin:4px 0 0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;"><s style="color:#555555;">${fmtNGN(promo.originalPrice)}</s>&nbsp;<span style="color:#2a9d8f;font-weight:700;">${fmtNGN(promo.discountedPrice)}</span></p>`
    : rec.priceNGN
      ? `<p style="margin:4px 0 0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#2a9d8f;font-weight:700;">${fmtNGN(rec.priceNGN)}</p>`
      : '';

  const productImageRow = rec.imageUrl ? `
<tr>
  <td class="cp" style="padding:0 32px 0;">
    <img src="${rec.imageUrl}" alt="${recName}" width="496" style="width:100%;max-width:496px;height:auto;border-radius:8px 8px 0 0;display:block;" />
  </td>
</tr>` : '';

  const promoSection = promoCode ? `
<tr>
  <td class="cp" style="padding:20px 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#888888;line-height:1.7;">We set aside a personal code for you &mdash; <strong style="color:#ffffff;font-family:'Courier New',Courier,monospace;letter-spacing:2px;">${promoCode}</strong> &mdash; good for anything in the store. Expires ${expiryLine}, one use.</p>
  </td>
</tr>` : '';

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">THOUGHT YOU&rsquo;D LIKE THIS.</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">Since you got the <span style="color:#a10606;">${productName}</span>, this one caught our eye for you.</p>
    <p style="margin:0 0 20px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">${pitch}</p>
  </td>
</tr>

${productImageRow}
<tr>
  <td class="cp" style="padding:0 32px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#181818;border-radius:${rec.imageUrl ? '0 0 8px 8px' : '8px'};">
      <tr>
        <td style="padding:18px 20px;">
          <p style="margin:0 0 2px;font-family:'Segoe UI',Arial,sans-serif;font-size:16px;font-weight:800;color:#ffffff;">${recName}</p>
          ${priceRow}
          <p style="margin:12px 0 0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;"><a href="${buyNowUrl}" target="_blank" style="color:#a10606;font-weight:700;text-decoration:none;">Take a look &rarr;</a></p>
        </td>
      </tr>
    </table>
  </td>
</tr>

${promoSection}`;

  const rawItem = multi ? 'your last order' : (item.name || item.collection || 'your order');
  return {
    subject: multi ? `${rawFirst(customerName)}, we picked this for you` : `${rawFirst(customerName)}, this pairs with your ${rawItem}`,
    html: transactionalWrapper({ preheader: `We picked something that goes with what you got.`, bodyRows }),
  };
}

// ── Transactional wrapper (no unsubscribe — order status emails) ───────────────
function transactionalWrapper({ preheader, bodyRows }) {
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<title>Chunkz</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
* { -ms-text-size-adjust:100%; -webkit-text-size-adjust:100%; }
body { margin:0; padding:0; background-color:#0a0a0a; word-break:break-word; }
table, td { mso-table-lspace:0; mso-table-rspace:0; border-collapse:collapse; }
a[x-apple-data-detectors] { color:inherit!important; text-decoration:none!important; }${GMAIL_DARK_CSS}
@media only screen and (max-width:600px) {
  .ew { padding:0!important; }
  .ec { border-radius:0!important; }
  .cp { padding-left:20px!important; padding-right:20px!important; }
}
</style>
</head>
<body class="body" style="margin:0;padding:0;background-color:#0a0a0a;">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#0a0a0a;">${escHtml(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#0a0a0a;">
  <tr>
    <td align="center" class="ew" style="padding:32px 16px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="max-width:560px;" class="ec">

        <!-- brand header -->
        <tr>
          <td bgcolor="${ACCENT}" style="${lockBg(ACCENT)}border-radius:10px 10px 0 0;padding:18px 32px;text-align:center;">
            ${keepWhite(`<span style="font-family:'Segoe UI',Arial,sans-serif;font-size:22px;font-weight:900;letter-spacing:7px;color:#ffffff;text-transform:uppercase;">CHUNKZ</span>`)}
          </td>
        </tr>

        <!-- card body -->
        <tr>
          <td bgcolor="#111111" style="border-radius:0 0 10px 10px;">
            <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
              ${bodyRows}

              <!-- spacer -->
              <tr><td style="height:20px;"></td></tr>

              <!-- footer -->
              <tr>
                <td class="cp" style="padding:20px 32px;border-top:1px solid #1e1e1e;">
                  <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
                    <tr>
                      <td align="center">
                        <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#444444;line-height:1.5;">Chunkz &middot; Urban streetwear. Nationwide.</p>
                        <a href="${SITE_URL}" style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#444444;text-decoration:underline;">Visit the store</a>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>

            </table>
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function orderItemRows(items, fallbackName) {
  if (Array.isArray(items) && items.length > 0) {
    return items.map(it => {
      const n = escHtml(it.name || it.collection || 'Item');
      const s = it.size ? ` &mdash; ${escHtml(it.size)}` : '';
      const q = (it.qty && it.qty > 1) ? ` &times;${it.qty}` : '';
      return `<tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#cccccc;padding:3px 0;line-height:1.5;">${n}${s}${q}</td></tr>`;
    }).join('');
  }
  return `<tr><td style="font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#cccccc;padding:3px 0;">${escHtml(fallbackName || 'Your item')}</td></tr>`;
}

function orderSummaryBlock({ items, orderRef, totalNGN, label }) {
  const heading = label || 'YOUR ORDER';
  return `
<tr>
  <td class="cp" style="padding:0 32px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#181818;border-radius:8px;">
      <tr>
        <td style="padding:14px 18px 0;border-bottom:1px solid #222222;">
          <p style="margin:0 0 12px;font-family:'Segoe UI',Arial,sans-serif;font-size:9px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#555555;">${heading}</p>
        </td>
      </tr>
      <tr>
        <td style="padding:14px 18px;">
          <table cellpadding="0" cellspacing="0" border="0" role="presentation">
            ${orderItemRows(items)}
          </table>
          <p style="margin:10px 0 0;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#555555;">
            ${orderRef ? escHtml(String(orderRef)) + (totalNGN ? ' &middot; ' : '') : ''}${totalNGN ? fmtNGN(totalNGN) : ''}
          </p>
        </td>
      </tr>
    </table>
  </td>
</tr>`;
}

// ── Awaiting Payment reminders — 1hr / 12hr / 24hr (cron-triggered) ──────────
const AWAITING_STAGE = {
  h1: {
    label:    'YOU LEFT SOMETHING.',
    headline: (name) => `${name}, you left an order behind.`,
    body:     'You started a Chunkz order but didn&rsquo;t complete payment. Your items are still here &mdash; grab them before they&rsquo;re gone.',
    subject:  (first, ref) => `${first}, your order ${ref} needs payment`,
    preheader: 'Your items are still waiting for you.',
  },
  h12: {
    label:    'STILL WAITING.',
    headline: (name) => `${name}, your order is waiting for payment.`,
    body:     'We received your order but haven&rsquo;t been able to confirm payment yet. Head back to complete your checkout.',
    subject:  (first, ref) => `${first}, order ${ref} is waiting for payment`,
    preheader: 'Complete your Chunkz order — we&rsquo;re holding your items.',
  },
  h24: {
    label:    'LAST CHANCE.',
    headline: (name) => `${name}, this is your final reminder.`,
    body:     'We&rsquo;ve been holding your order for 24 hours. Please complete your payment today, we dont want to lose your items.',
    subject:  (first, ref) => `${first}, final reminder — order ${ref} payment pending`,
    preheader: 'Reminder — Please complete your order today.',
  },
};

function buildAwaitingPaymentReminder({ customerName, orderRef, items, totalNGN, stage }) {
  const name  = htmlFirst(customerName);
  const cfg   = AWAITING_STAGE[stage] || AWAITING_STAGE.h12;

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">${cfg.label}</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">${cfg.headline(name)}</p>
    <p style="margin:0 0 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">${cfg.body}</p>
  </td>
</tr>

${orderSummaryBlock({ items, orderRef, totalNGN, label: 'YOUR PENDING ORDER' })}

${ctaButton('COMPLETE YOUR ORDER &rarr;', SITE_URL)}

<tr>
  <td class="cp" style="padding:18px 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#444444;text-align:center;line-height:1.6;">Questions? Reach us on Instagram <a href="https://instagram.com/chunkz_thebrand" style="color:#a10606;text-decoration:none;font-weight:700;">@chunkz_thebrand</a></p>
  </td>
</tr>`;

  return {
    subject: cfg.subject(rawFirst(customerName), orderRef),
    html: transactionalWrapper({ preheader: cfg.preheader, bodyRows }),
  };
}

// ── Confirmed ─────────────────────────────────────────────────────────────────
function buildConfirmed({ customerName, orderRef, items, totalNGN, deliveryZone, free }) {
  const name = htmlFirst(customerName);
  const parkNote = parkNoteHtml(deliveryZone);

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">CONFIRMED.</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">${name}, your order is confirmed. We&rsquo;ve got you.</p>
    <p style="margin:0 0 ${parkNote ? 14 : 28}px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">${free ? 'Your code covered your items and your order is locked in.' : 'Payment received and order locked in.'} We&rsquo;ll start getting it ready and keep you posted every step of the way.</p>${parkNote}
  </td>
</tr>

${orderSummaryBlock({ items, orderRef, totalNGN })}

<tr>
  <td class="cp" style="padding:24px 32px 0;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="border-left:3px solid #2a9d8f;background-color:#141414;border-radius:0 6px 6px 0;">
      <tr>
        <td style="padding:14px 16px;">
          <p style="margin:0 0 4px;font-family:'Segoe UI',Arial,sans-serif;font-size:9px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#2a9d8f;">WHAT&rsquo;S NEXT</p>
          <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#888888;line-height:1.65;">We&rsquo;ll send another update when your order starts processing. Sit tight.</p>
        </td>
      </tr>
    </table>
  </td>
</tr>`;

  return {
    subject: `Order confirmed! We've got you 🙌`,
    html: transactionalWrapper({ preheader: `Your Chunkz order is confirmed — we're on it.`, bodyRows }),
  };
}

// ── Processing ────────────────────────────────────────────────────────────────
function buildProcessing({ customerName, orderRef, items, totalNGN }) {
  const name = htmlFirst(customerName);

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">IN THE WORKS.</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">${name}, we&rsquo;re prepping your order right now.</p>
    <p style="margin:0 0 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">Your Chunkz is being packed and prepared. We&rsquo;ll hit you again the moment it ships.</p>
  </td>
</tr>

${orderSummaryBlock({ items, orderRef, totalNGN })}

<tr>
  <td class="cp" style="padding:24px 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#666666;line-height:1.6;text-align:center;">Keep an eye on your inbox &mdash; dispatch update coming soon.</p>
  </td>
</tr>`;

  return {
    subject: `We're prepping your Chunkz order 🧢`,
    html: transactionalWrapper({ preheader: `Your order is being packed right now.`, bodyRows }),
  };
}

// ── Dispatched ────────────────────────────────────────────────────────────────
// Everything outside Ibadan is dropped at a park unless door delivery was chosen.
// Orders placed before 2 Dec 2026 carry the old zone names, and orders the server
// couldn't price carry the raw zone key. Keep in step with isParkDropOff() in
// track-order.html.
const PARK_ZONES = ['lagos state', 'south west', 'other nigerian states', 'lagos', 'lagos_island', 'southwest', 'other'];
function isParkDropOff(deliveryZone) {
  const z = String(deliveryZone || '').trim().toLowerCase();
  return z.includes('park drop-off') || PARK_ZONES.includes(z);
}

// Underlined line for the confirmed and dispatched emails; empty for everyone else.
function parkNoteHtml(deliveryZone) {
  if (!isParkDropOff(deliveryZone)) return '';
  return `
    <p style="margin:0 0 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;font-weight:700;color:#ffffff;line-height:1.6;text-decoration:underline;">Please note: your order will be dropped at the park for you to pick up. It will not be delivered to your home.</p>`;
}

function buildDispatched({ customerName, orderRef, items, totalNGN, trackingNumber, deliveryZone }) {
  const name = htmlFirst(customerName);
  const item = primaryItem(items);
  const productName = escHtml(item.name || item.collection || 'your order');

  const park = isParkDropOff(deliveryZone);
  const etaLine = park
    ? 'Your order is on its way. Expect it at the park within the next few days.'
    : 'Your order is on its way. Expect delivery within the next few days.';
  const parkNote = parkNoteHtml(deliveryZone);

  const trackingBlock = trackingNumber ? `
<tr>
  <td class="cp" style="padding:16px 32px 0;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#0f1a18;border-radius:8px;border:1px solid #1a3a33;">
      <tr>
        <td align="center" style="padding:18px 20px;">
          <p style="margin:0 0 4px;font-family:'Segoe UI',Arial,sans-serif;font-size:9px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#2a9d8f;">TRACKING NUMBER</p>
          <p style="margin:0;font-family:'Courier New',Courier,monospace;font-size:20px;font-weight:900;letter-spacing:4px;color:#ffffff;">${escHtml(trackingNumber)}</p>
        </td>
      </tr>
    </table>
  </td>
</tr>` : '';

  const bodyRows = `
<tr>
  <td class="cp" style="padding:36px 32px 0;">
    <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:#a10606;">ON ITS WAY.</p>
    <p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:24px;font-weight:800;color:#ffffff;line-height:1.25;">${name}, your <span style="color:#a10606;">${productName}</span> has been dispatched.</p>
    <p style="margin:0 0 ${park ? 14 : 28}px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#888888;line-height:1.6;">${etaLine}</p>${parkNote}
  </td>
</tr>

${orderSummaryBlock({ items, orderRef, totalNGN })}

${trackingBlock}

<tr>
  <td class="cp" style="padding:24px 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:14px;color:#666666;line-height:1.6;">Once it lands, wear it with pride. Tag us <a href="https://instagram.com/chunkz_thebrand" style="color:#a10606;text-decoration:none;font-weight:700;">@chunkz_thebrand</a> 🔥</p>
  </td>
</tr>`;

  return {
    subject: `Your Chunkz is on its way 🚚`,
    html: transactionalWrapper({ preheader: `Your order has been dispatched. It's almost time.`, bodyRows }),
  };
}

// ── Newsletter broadcast ──────────────────────────────────────────────────────
const NEWSLETTER_TEMPLATES = {
  new_drop: {
    label: 'New Drops',
    accent: '#a10606',
    headerBg: '#a10606',
    ctaBorder: '',
    ctaText: '#ffffff',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: 'NEW DROP.',
    signoff: 'Follow us on Instagram <a href="https://instagram.com/chunkz_thebrand" style="color:#a10606;text-decoration:none;font-weight:700;">@chunkz_thebrand</a> for early previews &amp; fit pics.',
  },
  promo: {
    label: 'Promo / Discount',
    accent: '#d97706',
    headerBg: '#a10606',
    ctaBorder: '',
    ctaText: '#ffffff',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: 'LIMITED OFFER.',
    signoff: 'Codes don&rsquo;t stick around forever &mdash; grab your size before it&rsquo;s gone.',
  },
  new_year: {
    label: 'New Year',
    accent: '#c9a227',
    headerBg: '#141414',
    ctaBorder: '1px solid #c9a227',
    ctaText: '#e7c966',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: 'HAPPY NEW YEAR.',
    signoff: 'Here&rsquo;s to bigger fits and better days. Thank you for rocking with Chunkz.',
  },
  new_month: {
    label: 'New Month',
    accent: '#2a9d8f',
    headerBg: '#0f1f1d',
    ctaBorder: '1px solid #2a9d8f',
    ctaText: '#ffffff',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: 'NEW MONTH.',
    signoff: 'Wishing you a solid month ahead. Stay sharp, stay Chunkz.',
  },
  event: {
    label: 'Random Events',
    accent: '#e63946',
    headerBg: '#a10606',
    ctaBorder: '',
    ctaText: '#ffffff',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: 'YOU&rsquo;RE INVITED.',
    signoff: 'Pull up and vibe with the community. Tag <a href="https://instagram.com/chunkz_thebrand" style="color:#e63946;text-decoration:none;font-weight:700;">@chunkz_thebrand</a> if you&rsquo;re coming.',
  },
  collab: {
    label: 'Partnership / Collaboration',
    accent: '#ffffff',
    headerBg: '#000000',
    ctaBorder: '1px solid #3a3a3a',
    ctaText: '#ffffff',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: 'COLLABORATION.',
    signoff: 'Two visions, one drop. Follow <a href="https://instagram.com/chunkz_thebrand" style="color:#ffffff;text-decoration:underline;font-weight:700;">@chunkz_thebrand</a> for the full story.',
  },
  hiring: {
    label: 'Role Applications',
    accent: '#2563eb',
    headerBg: '#0f172a',
    ctaBorder: '1px solid #2563eb',
    ctaText: '#ffffff',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: 'WE&rsquo;RE HIRING.',
    signoff: 'Know someone who&rsquo;d kill this role? Forward this email their way.',
  },
  custom: {
    label: 'Custom',
    accent: '#a10606',
    headerBg: '#a10606',
    ctaBorder: '',
    ctaText: '#ffffff',
    headerBadge: 'CHUNKZ',
    defaultEyebrow: '',
    signoff: 'Follow us on Instagram <a href="https://instagram.com/chunkz_thebrand" style="color:#a10606;text-decoration:none;font-weight:700;">@chunkz_thebrand</a>.',
  },
};

function safeHttpUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  if (s.startsWith('/')) return SITE_URL + s;
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function newsletterCtaButton(label, url, tpl) {
  const bg = tpl.headerBg;
  const textColor = tpl.ctaText || '#ffffff';
  const border = tpl.ctaBorder ? `border:${tpl.ctaBorder};` : '';
  const text = textColor === '#ffffff' ? keepWhite(label) : label;
  return `
<tr>
  <td align="center" style="padding:10px 32px 0;">
    <table cellpadding="0" cellspacing="0" border="0" role="presentation" style="width:100%;max-width:496px;">
      <tr>
        <td align="center" bgcolor="${bg}" style="${lockBg(bg)}${border}border-radius:6px;">
          <a href="${url}" target="_blank" style="display:block;padding:15px 28px;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${textColor};text-decoration:none;">${text}</a>
        </td>
      </tr>
    </table>
  </td>
</tr>`;
}

function buildNewsletterHeader({ headerBg, accent, headerBadge, partnerName, template }) {
  const partner = partnerName ? escHtml(String(partnerName).trim()) : '';
  const isCollab = template === 'collab' && partner;
  const isNewYear = template === 'new_year';
  const borderStyle = isNewYear
    ? 'border-top:3px solid #c9a227;border-bottom:1px solid #2b2410;'
    : template === 'collab'
      ? 'border-bottom:1px solid #2a2a2a;'
      : '';
  const label = isCollab
    ? `<span style="font-family:'Segoe UI',Arial,sans-serif;font-size:19px;font-weight:900;letter-spacing:5px;color:#ffffff;text-transform:uppercase;">CHUNKZ</span><span style="font-family:'Segoe UI',Arial,sans-serif;font-size:15px;font-weight:400;letter-spacing:2px;color:#888888;"> &times; </span><span style="font-family:'Segoe UI',Arial,sans-serif;font-size:19px;font-weight:900;letter-spacing:3px;color:#ffffff;text-transform:uppercase;">${partner}</span>`
    : `<span style="font-family:'Segoe UI',Arial,sans-serif;font-size:22px;font-weight:900;letter-spacing:7px;color:${isNewYear ? '#e7c966' : '#ffffff'};text-transform:uppercase;">${headerBadge}</span>`;
  return `
        <!-- brand header -->
        <tr>
          <td bgcolor="${headerBg}" style="${lockBg(headerBg)}${borderStyle}border-radius:10px 10px 0 0;padding:20px 32px;text-align:center;">
            ${isNewYear ? label : keepWhite(label)}
          </td>
        </tr>`;
}

function buildNewsletter({
  template,
  subject,
  preheader,
  eyebrow,
  headline,
  body,
  ctaLabel,
  ctaUrl,
  imageUrl,
  promoCode,
  promoExpiry,
  eventDate,
  eventLocation,
  partnerName,
  roles,
  unsubUrl,
  showUnsub = true,
}) {
  const tplKey = Object.prototype.hasOwnProperty.call(NEWSLETTER_TEMPLATES, template) ? template : 'new_drop';
  const tpl = NEWSLETTER_TEMPLATES[tplKey];
  const safeEyebrow = eyebrow ? escHtml(String(eyebrow).trim()) : tpl.defaultEyebrow;
  const safeHeadline = headline ? escHtml(String(headline).trim()) : '';
  const paragraphs = String(body || '')
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean)
    .map(p => `<p style="margin:0 0 16px;font-family:'Segoe UI',Arial,sans-serif;font-size:15px;color:#b8b8b8;line-height:1.7;">${escHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

  const safeImg = safeHttpUrl(imageUrl);
  const safeCtaUrl = safeHttpUrl(ctaUrl);
  const safeCtaLabel = ctaLabel ? escHtml(String(ctaLabel).trim()) : '';
  const safePromoCode = promoCode ? escHtml(String(promoCode).trim().toUpperCase()) : '';
  const safePromoExpiry = promoExpiry ? escHtml(String(promoExpiry).trim()) : '';
  const safeEventDate = eventDate ? escHtml(String(eventDate).trim()) : '';
  const safeEventLoc = eventLocation ? escHtml(String(eventLocation).trim()) : '';
  const safeRoles = String(roles || '')
    .split(/\r?\n/)
    .map(r => r.trim().replace(/^[-*•]\s*/, ''))
    .filter(Boolean);

  // Template-specific visual hero / detail blocks
  const imageRow = safeImg ? `
<tr>
  <td class="cp" style="padding:0 32px 22px;">
    <img src="${safeImg}" alt="${safeHeadline || 'Chunkz'}" width="496" style="width:100%;max-width:496px;height:auto;border-radius:8px;display:block;border:1px solid #222222;" />
  </td>
</tr>` : '';

  const promoBlock = (tplKey === 'promo' && safePromoCode) ? `
<tr>
  <td class="cp" style="padding:0 32px 20px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#19140b;border:1.5px dashed ${tpl.accent};border-radius:8px;">
      <tr>
        <td align="center" style="padding:18px 20px;">
          <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:${tpl.accent};">USE CODE AT CHECKOUT</p>
          <p style="margin:0;font-family:'Courier New',Courier,monospace;font-size:24px;font-weight:900;letter-spacing:4px;color:#ffffff;">${safePromoCode}</p>
          ${safePromoExpiry ? `<p style="margin:8px 0 0;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#888888;">${safePromoExpiry}</p>` : ''}
        </td>
      </tr>
    </table>
  </td>
</tr>` : '';

  const eventBlock = (tplKey === 'event' && (safeEventDate || safeEventLoc)) ? `
<tr>
  <td class="cp" style="padding:0 32px 20px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#181818;border-left:3px solid ${tpl.accent};border-radius:0 8px 8px 0;">
      <tr>
        <td style="padding:16px 18px;">
          ${safeEventDate ? `<p style="margin:0 0 ${safeEventLoc ? 8 : 0}px;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#e5e5e5;line-height:1.5;"><strong style="color:${tpl.accent};letter-spacing:1.5px;font-size:10px;text-transform:uppercase;display:block;margin-bottom:2px;">WHEN</strong>${safeEventDate}</p>` : ''}
          ${safeEventLoc ? `<p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#e5e5e5;line-height:1.5;"><strong style="color:${tpl.accent};letter-spacing:1.5px;font-size:10px;text-transform:uppercase;display:block;margin-bottom:2px;">WHERE</strong>${safeEventLoc}</p>` : ''}
        </td>
      </tr>
    </table>
  </td>
</tr>` : '';

  const rolesBlock = (tplKey === 'hiring' && safeRoles.length > 0) ? `
<tr>
  <td class="cp" style="padding:0 32px 20px;">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#121826;border:1px solid #1e293b;border-radius:8px;">
      <tr>
        <td style="padding:14px 18px 8px;border-bottom:1px solid #1e293b;">
          <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:3px;text-transform:uppercase;color:#60a5fa;">OPEN ROLES</p>
        </td>
      </tr>
      ${safeRoles.map((r, i) => `
      <tr>
        <td style="padding:11px 18px;${i < safeRoles.length - 1 ? 'border-bottom:1px solid #1e293b;' : ''}font-family:'Segoe UI',Arial,sans-serif;font-size:14px;font-weight:700;color:#ffffff;">
          &rsaquo;&nbsp;&nbsp;${escHtml(r)}
        </td>
      </tr>`).join('')}
    </table>
  </td>
</tr>` : '';

  const decorativeTopRow = tplKey === 'new_year' ? `
<tr>
  <td class="cp" align="center" style="padding:28px 32px 0;">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:28px;letter-spacing:8px;color:#c9a227;">&#10022; &bull; &#10022;</p>
  </td>
</tr>` : tplKey === 'new_month' ? `
<tr>
  <td class="cp" style="padding:26px 32px 0;">
    <table width="44" cellpadding="0" cellspacing="0" border="0" role="presentation"><tr><td height="3" bgcolor="${tpl.accent}" style="${lockBg(tpl.accent)}border-radius:2px;"></td></tr></table>
  </td>
</tr>` : '';

  const headlineAlign = tplKey === 'new_year' || tplKey === 'collab' ? 'text-align:center;' : '';
  const bodyRows = `
${decorativeTopRow}
<tr>
  <td class="cp" style="padding:${decorativeTopRow ? '16px' : '34px'} 32px 0;${headlineAlign}">
    ${safeEyebrow ? `<p style="margin:0 0 8px;font-family:'Segoe UI',Arial,sans-serif;font-size:10px;font-weight:700;letter-spacing:4px;text-transform:uppercase;color:${tplKey === 'collab' ? '#999999' : tpl.accent};">${safeEyebrow}</p>` : ''}
    ${safeHeadline ? `<p style="margin:0 0 18px;font-family:'Segoe UI',Arial,sans-serif;font-size:25px;font-weight:900;color:#ffffff;line-height:1.25;">${safeHeadline}</p>` : ''}
  </td>
</tr>
${imageRow}
<tr>
  <td class="cp" style="padding:0 32px;${tplKey === 'new_year' ? 'text-align:center;' : ''}">
    ${paragraphs}
  </td>
</tr>
${promoBlock}
${eventBlock}
${rolesBlock}
${safeCtaUrl && safeCtaLabel ? newsletterCtaButton(safeCtaLabel + ' &rarr;', safeCtaUrl, tpl) : ''}
<tr>
  <td class="cp" style="padding:24px 32px 0;${headlineAlign}">
    <p style="margin:0;font-family:'Segoe UI',Arial,sans-serif;font-size:13px;color:#666666;line-height:1.6;">${tpl.signoff}</p>
  </td>
</tr>`;

  const footerLink = showUnsub
    ? `<a href="${unsubUrl || SITE_URL}" style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#555555;text-decoration:underline;">Unsubscribe from the Chunkz newsletter</a>`
    : `<a href="${SITE_URL}" style="font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#555555;text-decoration:underline;">Visit chunkzthebrand.com</a>`;

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<title>Chunkz</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
* { -ms-text-size-adjust:100%; -webkit-text-size-adjust:100%; }
body { margin:0; padding:0; background-color:#0a0a0a; word-break:break-word; }
table, td { mso-table-lspace:0; mso-table-rspace:0; border-collapse:collapse; }
a[x-apple-data-detectors] { color:inherit!important; text-decoration:none!important; }${GMAIL_DARK_CSS}
@media only screen and (max-width:600px) {
  .ew { padding:0!important; }
  .ec { border-radius:0!important; }
  .cp { padding-left:20px!important; padding-right:20px!important; }
}
</style>
</head>
<body class="body" style="margin:0;padding:0;background-color:#0a0a0a;">
<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#0a0a0a;">${escHtml(preheader || String(headline || subject || 'Latest from Chunkz.').trim())}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="background-color:#0a0a0a;">
  <tr>
    <td align="center" class="ew" style="padding:32px 16px;">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="max-width:560px;" class="ec">
${buildNewsletterHeader({ headerBg: tpl.headerBg, accent: tpl.accent, headerBadge: tpl.headerBadge, partnerName, template: tplKey })}
        <!-- card body -->
        <tr>
          <td bgcolor="#111111" style="border-radius:0 0 10px 10px;">
            <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
              ${bodyRows}
              <tr><td style="height:22px;"></td></tr>
              <tr>
                <td class="cp" style="padding:20px 32px;border-top:1px solid #1e1e1e;">
                  <table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
                    <tr>
                      <td align="center">
                        <p style="margin:0 0 6px;font-family:'Segoe UI',Arial,sans-serif;font-size:12px;color:#444444;line-height:1.5;">Chunkz &middot; Urban streetwear. Nationwide.</p>
                        ${footerLink}
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return {
    subject: String(subject || 'Update from Chunkz').trim(),
    html,
  };
}

module.exports = { buildDay0, buildDay3, buildDay6, buildDay8, buildAwaitingPaymentReminder, buildConfirmed, buildProcessing, buildDispatched, buildNewsletter, NEWSLETTER_TEMPLATES };
