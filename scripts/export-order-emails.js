'use strict';

/**
 * Extracts unique customer emails from Firestore `orders` (respecting
 * `followUps.optedOut`) and writes gitignored CSV files under `exports/`.
 *
 * Usage:
 *   node scripts/export-order-emails.js                 # export CSVs only (read-only)
 *   node scripts/export-order-emails.js --import        # also seed paid customers into newsletterSubscribers
 *   node scripts/export-order-emails.js --import --all  # include awaiting_payment-only emails when importing
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { db } = require('../api/_lib/firebase-admin');

const PAID_STATUSES = new Set(['confirmed', 'processing', 'dispatched', 'delivered']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function csvCell(val) {
  const s = String(val == null ? '' : val);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(rows) {
  const headers = [
    'email',
    'name',
    'orders',
    'paid_orders',
    'statuses',
    'total_spent_ngn',
    'first_order',
    'last_order',
    'opted_out_followup',
  ];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(headers.map(h => csvCell(r[h])).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

async function main() {
  const doImport = process.argv.includes('--import');
  const includeUnpaid = process.argv.includes('--all');

  const [ordersSnap, fuSnap] = await Promise.all([
    db.collection('orders').get(),
    db.collection('followUps').get(),
  ]);

  const optedOut = new Set();
  fuSnap.forEach(doc => {
    const f = doc.data() || {};
    if (f.optedOut && f.email) {
      optedOut.add(String(f.email).trim().toLowerCase());
    }
  });

  const byEmail = new Map();
  let missingOrInvalid = 0;

  ordersSnap.forEach(doc => {
    const o = doc.data() || {};
    const email = String(o.customerEmail || o.email || '').trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email) || email.includes('/')) {
      missingOrInvalid++;
      return;
    }

    const status = String(o.orderStatus || 'unknown').toLowerCase();
    const ts = o.timestamp || o.createdAt || '';
    const amountNGN = Number(o.totalNGN || (o.currency === 'NGN' ? o.total : 0) || 0);

    let entry = byEmail.get(email);
    if (!entry) {
      entry = {
        email,
        name: '',
        orders: 0,
        paid_orders: 0,
        statusesSet: new Set(),
        total_spent_ngn: 0,
        first_order: ts,
        last_order: ts,
        opted_out_followup: optedOut.has(email) ? 'yes' : 'no',
      };
      byEmail.set(email, entry);
    }

    entry.orders++;
    entry.statusesSet.add(status);
    if (PAID_STATUSES.has(status)) {
      entry.paid_orders++;
      entry.total_spent_ngn += Math.round(amountNGN);
    }
    if (!entry.name && o.customerName) {
      entry.name = String(o.customerName).trim();
    }
    if (ts && (!entry.first_order || ts < entry.first_order)) entry.first_order = ts;
    if (ts && (!entry.last_order || ts > entry.last_order)) entry.last_order = ts;
  });

  const allRows = Array.from(byEmail.values())
    .map(r => ({
      email: r.email,
      name: r.name,
      orders: r.orders,
      paid_orders: r.paid_orders,
      statuses: Array.from(r.statusesSet).sort().join('|'),
      total_spent_ngn: r.total_spent_ngn,
      first_order: r.first_order,
      last_order: r.last_order,
      opted_out_followup: r.opted_out_followup,
    }))
    .sort((a, b) => (b.last_order || '').localeCompare(a.last_order || ''));

  const paidRows = allRows.filter(r => r.paid_orders > 0 && r.opted_out_followup === 'no');
  const eligibleRows = (includeUnpaid ? allRows : allRows.filter(r => r.paid_orders > 0))
    .filter(r => r.opted_out_followup === 'no');

  const outDir = path.join(__dirname, '..', 'exports');
  fs.mkdirSync(outDir, { recursive: true });

  const allPath = path.join(outDir, 'order-emails-all.csv');
  const paidPath = path.join(outDir, 'order-emails-paid.csv');
  const plainPath = path.join(outDir, 'order-emails-paid.txt');

  fs.writeFileSync(allPath, toCsv(allRows), 'utf8');
  fs.writeFileSync(paidPath, toCsv(paidRows), 'utf8');
  fs.writeFileSync(plainPath, paidRows.map(r => r.email).join('\n') + '\n', 'utf8');

  console.log(`Orders scanned: ${ordersSnap.size}`);
  console.log(`Orders missing/invalid email: ${missingOrInvalid}`);
  console.log(`Unique emails (all): ${allRows.length}`);
  console.log(`Unique emails (paid, not opted out): ${paidRows.length}`);
  console.log(`Unique emails (awaiting_payment only): ${allRows.length - allRows.filter(r => r.paid_orders > 0).length}`);
  console.log(`Wrote:\n  - ${allPath}\n  - ${paidPath}\n  - ${plainPath}`);

  if (doImport) {
    const col = db.collection('newsletterSubscribers');
    const existingSnap = await col.get();
    const existing = new Set();
    existingSnap.forEach(d => existing.add(d.id));

    let added = 0;
    let skippedExisting = 0;
    const now = new Date().toISOString();
    let batch = db.batch();
    let ops = 0;

    for (const r of eligibleRows) {
      if (existing.has(r.email)) {
        skippedExisting++;
        continue;
      }
      batch.set(col.doc(r.email), {
        email: r.email,
        name: r.name || '',
        status: 'subscribed',
        source: 'order_import',
        unsubToken: crypto.randomBytes(32).toString('hex'),
        orderCount: r.paid_orders || r.orders,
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

    console.log(`Imported into newsletterSubscribers: ${added} added, ${skippedExisting} already existed.`);
  }

  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
