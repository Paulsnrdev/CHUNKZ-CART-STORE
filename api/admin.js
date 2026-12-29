'use strict';

const crypto = require('crypto');
const { db, storageSrcToUrl } = require('./_lib/firebase-admin');
const { sendEmail, sendBatchEmails } = require('./_lib/resend');
const { buildDay0, buildDay3, buildDay6, buildDay8, buildNewsletter } = require('./_lib/emails');
const { resolveRecommendation } = require('./_lib/recommend');
const { createPromo }           = require('./_lib/promo');
const { verifyAdmin }           = require('./_lib/admin-auth');
const { normalizeCurrencyRates, parseCurrencyRatesInput, FOREIGN_CURRENCIES } = require('./_lib/pricing');

const BUILDERS = { day0: buildDay0, day3: buildDay3, day6: buildDay6, day8: buildDay8 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PAID_STATUSES = new Set(['confirmed', 'processing', 'dispatched', 'delivered']);
const SITE_URL = process.env.SITE_URL || 'https://chunkzthebrand.com';

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const adminUser = await verifyAdmin(req);
  if (!adminUser) return res.status(401).json({ error: 'Unauthorized' });

  const action = (req.query.action || '').toLowerCase();

  // ── followup ───────────────────────────────────────────────────────────────
  if (action === 'followup') {
    if (req.method === 'GET') {
      const { orderId } = req.query;
      if (!orderId) return res.status(400).json({ error: 'orderId required' });

      try {
        const [fuSnap, orderSnap] = await Promise.all([
          db.collection('followUps').doc(orderId).get(),
          db.collection('orders').doc(orderId).get(),
        ]);
        if (!fuSnap.exists) return res.status(404).json({ error: 'No follow-up found for this order' });
        const fu    = fuSnap.data();
        const order = orderSnap.exists ? orderSnap.data() : {};
        return res.status(200).json({ ok: true, followUp: fu, order: { items: order.items || [], customerEmail: order.customerEmail } });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (req.method === 'POST') {
      const { action: bodyAction, orderId, stage } = req.body || {};
      if (!orderId || !stage) return res.status(400).json({ error: 'orderId and stage required' });
      if (!['day0','day3','day6','day8'].includes(stage)) return res.status(400).json({ error: 'invalid stage' });
      if (!['trigger','resend','cancel'].includes(bodyAction)) return res.status(400).json({ error: 'action must be trigger, resend, or cancel' });

      try {
        const fuRef    = db.collection('followUps').doc(orderId);
        const orderRef = db.collection('orders').doc(orderId);
        const [fuSnap, orderSnap] = await Promise.all([fuRef.get(), orderRef.get()]);

        if (!fuSnap.exists)    return res.status(404).json({ error: 'Follow-up not found' });
        if (!orderSnap.exists) return res.status(404).json({ error: 'Order not found' });

        const fu    = fuSnap.data();
        const order = orderSnap.data();

        if (bodyAction === 'cancel') {
          await fuRef.update({ [stage]: 'cancelled' });
          return res.status(200).json({ ok: true });
        }

        if (!fu.email) return res.status(400).json({ error: 'No email address on follow-up record' });

        const emailData = {
          token:            fu.token,
          customerName:     fu.customerName      || '',
          orderRef:         order.orderRef        || orderId,
          items:            order.items           || [],
          totalNGN:         order.totalNGN        || order.total || 0,
          colourPreference: order.colourPreference || '',
        };

        let stageEmailData = emailData;

        if (stage === 'day8') {
          let rec;
          if (fu.recommendedProductId) {
            rec = {
              productId: fu.recommendedProductId,
              name:      fu.recommendedProductName || '',
              priceNGN:  fu.recommendedPriceNGN    || 0,
              pitch:     fu.recommendedPitch        || '',
              imageUrl:  storageSrcToUrl(fu.recommendedProductId),
              source:    fu.recommendationSource   || 'stored',
            };
          } else {
            rec = await resolveRecommendation(fu, order);
            if (rec.source !== 'skipped') {
              await fuRef.update({
                recommendedProductId:   rec.productId,
                recommendedProductName: rec.name,
                recommendedPriceNGN:    rec.priceNGN,
                recommendedPitch:       rec.pitch,
                recommendationSource:   rec.source,
              });
            }
          }

          if (rec.source === 'skipped') {
            return res.status(400).json({ error: 'No eligible recommendation. Set an override first.' });
          }

          let promoDoc = null;
          if (fu.promoCode) {
            promoDoc = { code: fu.promoCode, discountPct: 10, expiresAt: fu.promoExpiresAt };
          } else {
            try {
              promoDoc = await createPromo({ followUpId: orderId, productId: rec.productId, productName: rec.name });
              await fuRef.update({ promoCode: promoDoc.code, promoExpiresAt: promoDoc.expiresAt });
            } catch (e) {
              console.error('[admin followup] promo creation failed', e.message);
            }
          }

          stageEmailData = {
            ...emailData,
            upsell: { name: rec.name, imageUrl: rec.imageUrl, priceNGN: rec.priceNGN, pitch: rec.pitch },
            promo:  promoDoc ? {
              code:            promoDoc.code,
              discountPct:     promoDoc.discountPct,
              originalPrice:   rec.priceNGN,
              discountedPrice: Math.round(rec.priceNGN * (100 - promoDoc.discountPct) / 100),
              expiresAt:       promoDoc.expiresAt,
            } : null,
          };
        }

        const email = BUILDERS[stage](stageEmailData);
        await sendEmail({ to: fu.email, subject: email.subject, html: email.html });

        const batch = db.batch();
        batch.update(fuRef, { [stage]: 'sent' });
        batch.set(db.collection('events').doc(), {
          orderId,
          type:      'email_sent',
          metadata:  { stage, adminTriggered: true },
          createdAt: new Date().toISOString(),
        });
        await batch.commit();

        return res.status(200).json({ ok: true });
      } catch (err) {
        console.error('[admin followup]', err);
        return res.status(500).json({ error: err.message });
      }
    }

    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ── preview-email ──────────────────────────────────────────────────────────
  if (action === 'preview-email') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const { orderId } = req.query;
    if (!orderId) return res.status(400).json({ error: 'orderId required' });

    try {
      const [fuSnap, orderSnap] = await Promise.all([
        db.collection('followUps').doc(orderId).get(),
        db.collection('orders').doc(orderId).get(),
      ]);

      if (!fuSnap.exists) return res.status(404).json({ error: 'Follow-up not found' });

      const fu    = fuSnap.data();
      const order = orderSnap.exists ? orderSnap.data() : {};

      if (!fu.recommendedProductId) {
        return res.status(400).json({ error: 'No recommendation set. Resolve or override recommendation first.' });
      }

      const priceNGN    = fu.recommendedPriceNGN || 0;
      const discountPct = fu.promoCode ? 10 : 0;

      const email = buildDay8({
        token:            fu.token,
        customerName:     fu.customerName      || '',
        items:            order.items           || [],
        totalNGN:         order.totalNGN        || order.total || 0,
        colourPreference: order.colourPreference || '',
        upsell: {
          name:     fu.recommendedProductName || '',
          imageUrl: fu.recommendedProductId,
          priceNGN,
          pitch:    fu.recommendedPitch || '',
        },
        promo: fu.promoCode ? {
          code:            fu.promoCode,
          discountPct,
          originalPrice:   priceNGN,
          discountedPrice: Math.round(priceNGN * (100 - discountPct) / 100),
          expiresAt:       fu.promoExpiresAt || '',
        } : null,
      });

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.status(200).send(email.html);
    } catch (err) {
      console.error('[admin preview-email]', err);
      return res.status(500).json({ error: err.message });
    }
  }

  // ── metrics ────────────────────────────────────────────────────────────────
  if (action === 'metrics') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    try {
      const [eventsSnap, reviewsSnap, promoSnap, fuSnap] = await Promise.all([
        db.collection('events').get(),
        db.collection('reviews').get(),
        db.collection('promoCodes').where('redeemed', '==', true).get(),
        db.collection('followUps').get(),
      ]);

      const events = eventsSnap.docs.map(d => d.data());
      const emailSentByStage   = { day0: 0, day3: 0, day6: 0, day8: 0 };
      const emailOpenedByStage = { day0: 0, day3: 0, day6: 0, day8: 0 };
      let upsellShown = 0, upsellClicked = 0, upsellPurchased = 0, upsellReferred = 0, referralNewCustomers = 0;

      for (const ev of events) {
        if (ev.type === 'email_sent')  { const s = ev.metadata && ev.metadata.stage; if (emailSentByStage.hasOwnProperty(s))   emailSentByStage[s]++; }
        if (ev.type === 'link_opened') { const s = ev.metadata && ev.metadata.stage; if (emailOpenedByStage.hasOwnProperty(s)) emailOpenedByStage[s]++; }
        if (ev.type === 'upsell_shown')     upsellShown++;
        if (ev.type === 'upsell_clicked')   upsellClicked++;
        if (ev.type === 'upsell_referred')  upsellReferred++;
        if (ev.type === 'upsell_purchased') { upsellPurchased++; if (ev.metadata && ev.metadata.isReferral) referralNewCustomers++; }
      }

      const fuMap    = {};
      const bySource = {};
      for (const doc of fuSnap.docs) {
        const fu = doc.data();
        fuMap[fu.orderId || doc.id] = fu;
        const src = fu.recommendationSource;
        if (src && src !== 'skipped') {
          if (!bySource[src]) bySource[src] = { offered: 0, purchased: 0 };
          bySource[src].offered++;
        }
      }

      let upsellRevenueNGN = 0;
      for (const doc of promoSnap.docs) {
        const p  = doc.data();
        const fu = fuMap[p.followUpId];
        if (fu) {
          const src = fu.recommendationSource || 'unknown';
          if (!bySource[src]) bySource[src] = { offered: 0, purchased: 0 };
          bySource[src].purchased++;
          upsellRevenueNGN += (fu.recommendedPriceNGN || 0) * (1 - (p.discountPct || 10) / 100);
        }
      }

      const totalEmailsSent = Object.values(emailSentByStage).reduce((a,b) => a+b, 0);
      const totalOpened     = Object.values(emailOpenedByStage).reduce((a,b) => a+b, 0);
      const reviews         = reviewsSnap.docs.map(d => d.data());
      const reviewCount     = reviews.length;
      const avgRating       = reviewCount ? reviews.reduce((s,r) => s + (r.rating || 0), 0) / reviewCount : 0;

      return res.status(200).json({
        ok: true,
        emails: { sentByStage: emailSentByStage, openedByStage: emailOpenedByStage, totalSent: totalEmailsSent, totalOpened, openRate: totalEmailsSent > 0 ? Math.round((totalOpened / totalEmailsSent) * 100) : 0 },
        upsell: { shown: upsellShown, clicked: upsellClicked, purchased: upsellPurchased, conversionRate: upsellShown > 0 ? Math.round((upsellPurchased / upsellShown) * 100) : 0, clickRate: upsellShown > 0 ? Math.round((upsellClicked / upsellShown) * 100) : 0 },
        referrals: { shared: upsellReferred, newCustomers: referralNewCustomers, conversionRate: upsellReferred > 0 ? Math.round((referralNewCustomers / upsellReferred) * 100) : 0 },
        revenue: { upsellNGN: Math.round(upsellRevenueNGN) },
        bySource,
        reviews: { count: reviewCount, avgRating: Math.round(avgRating * 10) / 10, items: reviews.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 50) },
      });
    } catch (err) {
      console.error('[admin metrics]', err);
      return res.status(500).json({ error: err.message });
    }
  }

  // ── settings ───────────────────────────────────────────────────────────────
  if (action === 'settings') {
    const promoDocRef = db.collection('settings').doc('promoConfig');
    const siteDocRef  = db.collection('settings').doc('siteConfig');

    if (req.method === 'GET') {
      try {
        const [promoSnap, siteSnap] = await Promise.all([promoDocRef.get(), siteDocRef.get()]);
        const promoData = promoSnap.exists ? promoSnap.data() : {};
        const siteData  = siteSnap.exists  ? siteSnap.data()  : {};
        const normRates = normalizeCurrencyRates(siteData.currencyRates);
        const currencyRates = {};
        FOREIGN_CURRENCIES.forEach(c => { currencyRates[c] = normRates[c]; });
        return res.status(200).json({
          ok:                     true,
          promoDiscountPct:       promoData.promoDiscountPct != null ? promoData.promoDiscountPct : 10,
          promoExpiryHrs:         promoData.promoExpiryHrs   != null ? promoData.promoExpiryHrs   : 72,
          currencyRates,
          currencyRatesUpdatedAt: siteData.currencyRatesUpdatedAt || null,
        });
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const hasPromo = body.promoDiscountPct !== undefined || body.promoExpiryHrs !== undefined;
      const hasRates = body.currencyRates !== undefined;
      if (!hasPromo && !hasRates) {
        return res.status(400).json({ error: 'Nothing to save.' });
      }

      const result = { ok: true };
      const writes = [];

      if (hasPromo) {
        const pct = parseInt(body.promoDiscountPct, 10);
        const hrs = parseInt(body.promoExpiryHrs,   10);
        if (isNaN(pct) || pct < 1 || pct > 99)  return res.status(400).json({ error: 'promoDiscountPct must be 1–99' });
        if (isNaN(hrs) || hrs < 1 || hrs > 720) return res.status(400).json({ error: 'promoExpiryHrs must be 1–720' });
        writes.push(promoDocRef.set({ promoDiscountPct: pct, promoExpiryHrs: hrs }, { merge: true }));
        result.promoDiscountPct = pct;
        result.promoExpiryHrs   = hrs;
      }

      if (hasRates) {
        const parsed = parseCurrencyRatesInput(body.currencyRates);
        if (!parsed.ok) return res.status(400).json({ error: parsed.error });
        const now = new Date().toISOString();
        writes.push(siteDocRef.set({
          currencyRates:          parsed.rates,
          currencyRatesUpdatedAt: now,
          currencyRatesUpdatedBy: (adminUser && adminUser.email) || '',
        }, { merge: true }));
        result.currencyRates = parsed.rates;
        result.currencyRatesUpdatedAt = now;
      }

      try {
        await Promise.all(writes);
        return res.status(200).json(result);
      } catch (err) {
        return res.status(500).json({ error: err.message });
      }
    }

    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ── newsletter ─────────────────────────────────────────────────────────────
  if (action === 'newsletter') {
    const subCol = db.collection('newsletterSubscribers');
    const bcastCol = db.collection('newsletterBroadcasts');

    if (req.method === 'GET') {
      try {
        const [subSnap, bcastSnap, bcastCountSnap] = await Promise.all([
          subCol.get(),
          bcastCol.orderBy('sentAt', 'desc').limit(10).get().catch(() => ({ docs: [] })),
          bcastCol.count().get().catch(() => null),
        ]);
        const subscribers = subSnap.docs.map(d => {
          const s = d.data() || {};
          return {
            email: s.email || d.id,
            name: s.name || '',
            status: s.status || 'subscribed',
            source: s.source || 'unknown',
            orderCount: s.orderCount || 0,
            createdAt: s.createdAt || '',
            unsubscribedAt: s.unsubscribedAt || '',
          };
        }).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

        const subscribedCount = subscribers.filter(s => s.status === 'subscribed').length;
        const unsubscribedCount = subscribers.length - subscribedCount;
        const broadcasts = (bcastSnap.docs || []).map(d => Object.assign({ id: d.id }, d.data()));
        let totalBroadcasts = broadcasts.length;
        if (bcastCountSnap && bcastCountSnap.data && typeof bcastCountSnap.data().count === 'number') {
          totalBroadcasts = bcastCountSnap.data().count;
        } else {
          const allBcast = await bcastCol.get().catch(() => null);
          if (allBcast) totalBroadcasts = allBcast.size;
        }

        return res.status(200).json({
          ok: true,
          counts: { total: subscribers.length, subscribed: subscribedCount, unsubscribed: unsubscribedCount, broadcasts: totalBroadcasts },
          subscribers,
          broadcasts,
        });
      } catch (err) {
        console.error('[admin newsletter GET]', err);
        return res.status(500).json({ error: err.message });
      }
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const op = String(body.op || '').toLowerCase();

      if (op === 'add') {
        const email = String(body.email || '').trim().toLowerCase();
        const name = String(body.name || '').trim().slice(0, 80);
        if (!email || email.length > 254 || email.includes('/') || !EMAIL_RE.test(email)) {
          return res.status(400).json({ error: 'Enter a valid email address.' });
        }
        try {
          const ref = subCol.doc(email);
          const snap = await ref.get();
          const now = new Date().toISOString();
          if (snap.exists) {
            const d = snap.data() || {};
            await ref.set({
              email,
              name: name || d.name || '',
              status: 'subscribed',
              unsubToken: d.unsubToken || crypto.randomBytes(32).toString('hex'),
              updatedAt: now,
            }, { merge: true });
            return res.status(200).json({ ok: true, updated: true });
          }
          await ref.set({
            email,
            name,
            status: 'subscribed',
            source: 'admin',
            unsubToken: crypto.randomBytes(32).toString('hex'),
            createdAt: now,
            updatedAt: now,
          });
          return res.status(200).json({ ok: true, added: true });
        } catch (err) {
          return res.status(500).json({ error: err.message });
        }
      }

      if (op === 'set-status') {
        const email = String(body.email || '').trim().toLowerCase();
        const status = body.status === 'subscribed' ? 'subscribed' : 'unsubscribed';
        if (!email || email.includes('/')) return res.status(400).json({ error: 'Invalid email' });
        try {
          const now = new Date().toISOString();
          await subCol.doc(email).update(Object.assign({
            status,
            updatedAt: now,
          }, status === 'unsubscribed' ? { unsubscribedAt: now } : { resubscribedAt: now }));
          return res.status(200).json({ ok: true });
        } catch (err) {
          return res.status(500).json({ error: err.message });
        }
      }

      if (op === 'import-orders') {
        const paidOnly = body.paidOnly !== false;
        try {
          const [ordersSnap, fuSnap, existingSnap] = await Promise.all([
            db.collection('orders').get(),
            db.collection('followUps').get(),
            subCol.get(),
          ]);

          const optedOut = new Set();
          fuSnap.forEach(d => {
            const f = d.data() || {};
            if (f.optedOut && f.email) optedOut.add(String(f.email).trim().toLowerCase());
          });

          const existing = new Set();
          existingSnap.forEach(d => existing.add(d.id));

          const candidates = new Map();
          let skippedUnpaid = 0;
          ordersSnap.forEach(d => {
            const o = d.data() || {};
            const email = String(o.customerEmail || o.email || '').trim().toLowerCase();
            if (!email || email.length > 254 || email.includes('/') || !EMAIL_RE.test(email)) return;
            const st = String(o.orderStatus || '').toLowerCase();
            const isPaid = PAID_STATUSES.has(st);
            const prev = candidates.get(email) || { name: '', paid: 0, total: 0 };
            prev.total++;
            if (isPaid) prev.paid++;
            if (!prev.name && o.customerName) prev.name = String(o.customerName).trim().slice(0, 80);
            candidates.set(email, prev);
          });

          let added = 0;
          let skippedExisting = 0;
          let skippedOptedOut = 0;
          const now = new Date().toISOString();
          let batch = db.batch();
          let ops = 0;

          for (const [email, info] of candidates) {
            if (paidOnly && info.paid === 0) { skippedUnpaid++; continue; }
            if (optedOut.has(email)) { skippedOptedOut++; continue; }
            if (existing.has(email)) { skippedExisting++; continue; }
            batch.set(subCol.doc(email), {
              email,
              name: info.name,
              status: 'subscribed',
              source: 'order_import',
              orderCount: info.paid || info.total,
              unsubToken: crypto.randomBytes(32).toString('hex'),
              createdAt: now,
              updatedAt: now,
            });
            added++;
            ops++;
            if (ops >= 450) {
              await batch.commit();
              batch = db.batch();
              ops = 0;
            }
          }
          if (ops > 0) await batch.commit();

          return res.status(200).json({
            ok: true,
            added,
            skippedExisting,
            skippedOptedOut,
            skippedUnpaid,
            totalUniqueInOrders: candidates.size,
          });
        } catch (err) {
          console.error('[admin newsletter import-orders]', err);
          return res.status(500).json({ error: err.message });
        }
      }

      if (op === 'preview' || op === 'test' || op === 'send') {
        const allowedTemplates = new Set(['new_drop', 'promo', 'new_year', 'new_month', 'event', 'collab', 'hiring', 'custom']);
        const template      = allowedTemplates.has(body.template) ? body.template : 'new_drop';
        const subject       = String(body.subject || '').trim().slice(0, 150);
        const eyebrow       = String(body.eyebrow || '').trim().slice(0, 60);
        const headline      = String(body.headline || '').trim().slice(0, 140);
        const messageBody   = String(body.body || '').trim().slice(0, 8000);
        const ctaLabel      = String(body.ctaLabel || '').trim().slice(0, 40);
        const ctaUrl        = String(body.ctaUrl || '').trim().slice(0, 300);
        const imageUrl      = String(body.imageUrl || '').trim().slice(0, 500);
        const promoCode     = String(body.promoCode || '').trim().slice(0, 40);
        const promoExpiry   = String(body.promoExpiry || '').trim().slice(0, 80);
        const eventDate     = String(body.eventDate || '').trim().slice(0, 120);
        const eventLocation = String(body.eventLocation || '').trim().slice(0, 160);
        const partnerName   = String(body.partnerName || '').trim().slice(0, 60);
        const roles         = String(body.roles || '').trim().slice(0, 1200);
        const audience      = body.audience === 'specific' ? 'specific' : 'subscribers';

        const tplPayload = {
          template, subject, eyebrow, headline, body: messageBody,
          ctaLabel, ctaUrl, imageUrl, promoCode, promoExpiry,
          eventDate, eventLocation, partnerName, roles,
        };

        function firstName(fullName) {
          const raw = String(fullName || '').trim().split(/\s+/)[0] || '';
          if (!raw) return '';
          const clean = raw.slice(0, 40);
          return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
        }

        function personalizeText(text, fullName, isGreeting) {
          const fn = firstName(fullName);
          if (fn) {
            return String(text || '').replace(/\{\{\s*name\s*\}\}/gi, fn);
          }
          // No name available: clean up ", {{name}}" in subjects/headlines and use "there" after Hey/Hi
          return String(text || '')
            .replace(/\b(Hey|Hi|Hello)\s+\{\{\s*name\s*\}\}/gi, '$1 there')
            .replace(/,\s*\{\{\s*name\s*\}\}/gi, '')
            .replace(/\{\{\s*name\s*\}\}/gi, isGreeting ? 'there' : '')
            .replace(/[ \t]{2,}/g, ' ')
            .trim();
        }

        function personalizePayload(base, fullName) {
          return Object.assign({}, base, {
            subject:  personalizeText(base.subject, fullName, false),
            headline: personalizeText(base.headline, fullName, false),
            body:     personalizeText(base.body, fullName, true),
          });
        }

        function parseRecipientEntry(entry) {
          if (entry && typeof entry === 'object') {
            return {
              email: String(entry.email || '').trim().toLowerCase(),
              name: String(entry.name || '').trim().slice(0, 80),
            };
          }
          const s = String(entry || '').trim();
          const angle = s.match(/^([^<]+)<([^>]+)>$/);
          if (angle) {
            return {
              name: angle[1].trim().replace(/^["']|["']$/g, '').slice(0, 80),
              email: angle[2].trim().toLowerCase(),
            };
          }
          return { email: s.toLowerCase(), name: '' };
        }

        if (op === 'preview') {
          const sampleName = String(body.sampleName || '').trim().slice(0, 60) || (adminUser && adminUser.name) || 'David';
          const email = buildNewsletter(Object.assign({}, personalizePayload(tplPayload, sampleName), {
            subject: personalizeText(subject || 'Preview', sampleName, false),
            unsubUrl: SITE_URL + '/#newsletter-preview',
            showUnsub: audience !== 'specific',
          }));
          return res.status(200).json({ ok: true, subject: email.subject, html: email.html });
        }

        if (!subject) return res.status(400).json({ error: 'Subject is required.' });
        if (!messageBody) return res.status(400).json({ error: 'Message body is required.' });

        if (op === 'test') {
          try {
            const testEmail = String(body.testEmail || (adminUser && adminUser.email) || '').trim().toLowerCase();
            if (!EMAIL_RE.test(testEmail)) return res.status(400).json({ error: 'Invalid test email.' });
            const testSubSnap = await subCol.doc(testEmail).get();
            const testName = (testSubSnap.exists && testSubSnap.data().name) || (adminUser && adminUser.name) || '';
            const email = buildNewsletter(Object.assign({}, personalizePayload(tplPayload, testName), {
              subject: '[TEST] ' + personalizeText(subject, testName, false),
              unsubUrl: SITE_URL + '/#newsletter-preview',
              showUnsub: audience !== 'specific',
            }));
            await sendEmail({ to: testEmail, subject: email.subject, html: email.html });
            return res.status(200).json({ ok: true, sentTo: testEmail });
          } catch (err) {
            console.error('[admin newsletter test]', err);
            return res.status(500).json({ error: err.message });
          }
        }

        // op === 'send'
        if (body.confirm !== true) return res.status(400).json({ error: 'Confirmation required before sending.' });
        try {
          const messages = [];
          const validRecipients = [];

          if (audience === 'specific') {
            const rawList = Array.isArray(body.recipients)
              ? body.recipients
              : String(body.recipients || '').split(/[\r\n,;]+/);
            const seen = new Set();
            const invalid = [];
            const recipientObjects = [];
            for (const item of rawList) {
              const parsed = parseRecipientEntry(item);
              if (!parsed.email) continue;
              if (!EMAIL_RE.test(parsed.email) || parsed.email.length > 254 || parsed.email.includes('/')) {
                invalid.push(parsed.email);
                continue;
              }
              if (!seen.has(parsed.email)) {
                seen.add(parsed.email);
                validRecipients.push(parsed.email);
                recipientObjects.push(parsed);
              }
            }
            if (invalid.length) {
              return res.status(400).json({ error: 'Invalid email address(es): ' + invalid.slice(0, 5).join(', ') });
            }
            if (!validRecipients.length) {
              return res.status(400).json({ error: 'Enter at least one valid email address.' });
            }
            if (validRecipients.length > 500) {
              return res.status(400).json({ error: 'Maximum 500 specific recipients per send.' });
            }

            // Look up existing subscribers so known subscribers still get a working unsubscribe link and name
            const subMap = new Map();
            const snaps = await db.getAll(...validRecipients.map(em => subCol.doc(em)));
            snaps.forEach(snap => {
              if (snap.exists) subMap.set(snap.id, snap.data() || {});
            });

            // Fallback: check orders collection for names of any recipient still missing a name
            const needOrderName = recipientObjects.filter(r => !r.name && !(subMap.get(r.email) && subMap.get(r.email).name));
            const orderNameMap = new Map();
            if (needOrderName.length > 0 && needOrderName.length <= 20) {
              const orderSnaps = await Promise.all(
                needOrderName.map(r => db.collection('orders').where('customerEmail', '==', r.email).limit(1).get().catch(() => null))
              );
              orderSnaps.forEach((qs, idx) => {
                if (qs && !qs.empty) {
                  const n = String((qs.docs[0].data() || {}).customerName || '').trim();
                  if (n) orderNameMap.set(needOrderName[idx].email, n);
                }
              });
            }

            for (const rec of recipientObjects) {
              const to = rec.email;
              const sub = subMap.get(to);
              const resolvedName = rec.name || (sub && sub.name) || orderNameMap.get(to) || '';
              const personal = personalizePayload(tplPayload, resolvedName);
              if (sub && sub.unsubToken) {
                const unsubUrl = SITE_URL + '/api/opt-out?action=newsletter-unsub&token=' + sub.unsubToken;
                const built = buildNewsletter(Object.assign({}, personal, { unsubUrl, showUnsub: true }));
                messages.push({
                  to,
                  subject: built.subject,
                  html: built.html,
                  headers: {
                    'List-Unsubscribe': '<' + unsubUrl + '>',
                    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                  },
                });
              } else {
                const built = buildNewsletter(Object.assign({}, personal, { showUnsub: false }));
                messages.push({ to, subject: built.subject, html: built.html });
              }
            }
          } else {
            const snap = await subCol.where('status', '==', 'subscribed').get();
            if (snap.empty) return res.status(400).json({ error: 'No active subscribers to send to.' });

            for (const doc of snap.docs) {
              const s = doc.data() || {};
              const to = String(s.email || doc.id).trim().toLowerCase();
              if (!EMAIL_RE.test(to)) continue;
              let token = s.unsubToken;
              if (!token) {
                token = crypto.randomBytes(32).toString('hex');
                await doc.ref.update({ unsubToken: token });
              }
              const unsubUrl = SITE_URL + '/api/opt-out?action=newsletter-unsub&token=' + token;
              const built = buildNewsletter(Object.assign({}, personalizePayload(tplPayload, s.name), { unsubUrl, showUnsub: true }));
              messages.push({
                to,
                subject: built.subject,
                html: built.html,
                headers: {
                  'List-Unsubscribe': '<' + unsubUrl + '>',
                  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                },
              });
              validRecipients.push(to);
            }
          }

          if (!messages.length) return res.status(400).json({ error: 'No valid email addresses found.' });

          const broadcastId = 'nl-' + Date.now();
          const result = await sendBatchEmails(messages, broadcastId);

          const logDoc = {
            template,
            audience,
            subject,
            eyebrow,
            headline,
            ctaLabel,
            ctaUrl,
            recipientCount: result.sent,
            failedCount: result.failed || 0,
            dryRun: !!result.dryRun,
            sentAt: new Date().toISOString(),
          };
          if (audience === 'specific' && validRecipients.length <= 20) {
            logDoc.recipients = validRecipients;
          }
          await bcastCol.doc(broadcastId).set(logDoc);

          return res.status(200).json({ ok: true, sent: result.sent, failed: result.failed || 0, audience, dryRun: !!result.dryRun, broadcastId });
        } catch (err) {
          console.error('[admin newsletter send]', err);
          return res.status(500).json({ error: err.message });
        }
      }

      return res.status(400).json({ error: 'Unknown newsletter op' });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  }

  return res.status(400).json({ error: 'action must be followup, preview-email, metrics, settings, or newsletter' });
};
