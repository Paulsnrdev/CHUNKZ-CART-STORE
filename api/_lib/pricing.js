'use strict';

// Server-side order pricing. The browser's prices are never trusted: the browser says
// WHAT is in the cart (product, size, qty, delivery zone, promo code, currency) and this
// module works out what it costs from the Firestore catalog.
//
// These rules mirror the storefront (index.html) exactly. If you change a pricing rule
// there (Black Friday tiers, XXL surcharge, delivery fees, sale discount), change it
// here too, or real payments will be flagged as underpaid.

const { db } = require('./firebase-admin');
const { isUsedUp } = require('./promo');

const CURRENCIES = { NGN: 'NG', USD: 'US', GBP: 'GB', CAD: 'CA' };     // currency -> catalog price key
const FOREIGN_CURRENCIES = ['USD', 'GBP', 'CAD'];
const DEFAULT_CURRENCY_RATES = { USD: 1375, GBP: 1820, CAD: 970 };
const RATES      = { NGN: 1, ...DEFAULT_CURRENCY_RATES };              // default fallback rates
const IMG_RATES  = { ...DEFAULT_CURRENCY_RATES };                      // default fallback imgPrices() rates
const XXL_SURCHARGE = { NGN: 1500, GBP: 2, USD: 2.5, CAD: 3 };

// Black Friday window — same instants as ChunkzBF in index.html.
const BF_START    = Date.parse('2026-11-27T00:00:00+01:00');
const BF_END      = Date.parse('2026-12-02T23:59:59+01:00');
const BF_TIER_NGN = 25000;

// Delivery zones — keys are the <select id="cZone"> values in index.html. Fees in NGN.
const ZONES = {
  // Labels must match DELIVERY_ZONES in index.html; "(Park drop-off)" tells the
  // merchant the order goes to the park the customer named in the address field.
  pickup:        { label: 'Self Pickup',                           fee: 0 },
  ibadan:        { label: 'Within Ibadan (Door delivery)',         fee: 2000 },
  lagos:         { label: 'Lagos Mainland (Park drop-off)',        fee: 4000 },
  lagos_island:  { label: 'Lagos Island (Park drop-off)',          fee: 7000 },
  southwest:     { label: 'South West (Park drop-off)',            fee: 4500 },
  other:         { label: 'Other Nigerian States (Park drop-off)', fee: null },  // negotiated later
  door:          { label: 'Door delivery (outside Ibadan)',        fee: null },  // quoted later
  international: { label: 'International',                        fee: null },  // quoted later
};

// The smallest amount Paystack will charge (paystack.com/docs/api, "Supported currency").
// index.html has the same list.
const PAYSTACK_MIN = { NGN: 50, USD: 2 };
function belowPaystackMin(total, currency) {
  return Math.round(total * 100) > 0 && Math.round(total * 100) < (PAYSTACK_MIN[currency] || 0) * 100;
}

// Card payments in these currencies are taken in naira at admin-configured rates (Paystack can't
// charge GBP or CAD, and USD needs enabling on the account). Orders keep their own currency and total.
// Defaults mirror CHARGE_IN_NGN in index.html.
const CHARGE_IN_NGN = { ...DEFAULT_CURRENCY_RATES };
function normalizeCurrencyRates(raw) {
  const out = { NGN: 1, ...DEFAULT_CURRENCY_RATES };
  if (!raw || typeof raw !== 'object') return out;
  for (const code of FOREIGN_CURRENCIES) {
    const n = Number(raw[code]);
    if (Number.isFinite(n) && n >= 1 && n <= 1000000) out[code] = Math.round(n * 100) / 100;
  }
  return out;
}
function parseCurrencyRatesInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'currencyRates must be an object with USD, GBP, and CAD values.' };
  }
  const rates = {};
  for (const code of FOREIGN_CURRENCIES) {
    const val = raw[code];
    const n = typeof val === 'string' && val.trim() === '' ? NaN : Number(val);
    if (!Number.isFinite(n) || n < 1 || n > 1000000) {
      return { ok: false, error: code + ' rate must be a number between 1 and 1,000,000.' };
    }
    rates[code] = Math.round(n * 100) / 100;
  }
  return { ok: true, rates };
}
function chargeFor(total, currency, rates) {
  const table = rates || CHARGE_IN_NGN;
  const rate = currency && currency !== 'NGN' ? Number(table[currency] || CHARGE_IN_NGN[currency]) : 0;
  return rate > 0 ? { total: Math.round(total * rate), currency: 'NGN' } : { total, currency };
}

/* ── Catalog lookup (cached briefly per warm instance) ── */
let catalogCache = null, catalogAt = 0;
async function loadCatalog() {
  if (catalogCache && Date.now() - catalogAt < 60 * 1000) return catalogCache;
  const cat = {};
  (await db.collection('catalog').get()).forEach(d => { cat[d.id] = d.data(); });
  catalogCache = cat; catalogAt = Date.now();
  return cat;
}

async function loadSiteConfig() {
  try {
    const snap = await db.collection('settings').doc('siteConfig').get();
    const d = snap.exists ? snap.data() : null;
    const siteDiscount = (!d || !d.discountActive || !(d.discountPercent > 0)) ? null : {
      percent: Number(d.discountPercent),
      expiry: d.discountExpiry ? new Date(d.discountExpiry).getTime() : null,
    };
    const rates = normalizeCurrencyRates(d && d.currencyRates);
    return { siteDiscount, rates };
  } catch (e) {
    console.error('[pricing] siteConfig read failed', e.message);
    return { siteDiscount: null, rates: normalizeCurrencyRates(null) };
  }
}

async function loadCurrencyRates() {
  return (await loadSiteConfig()).rates;
}

// index.html imgPrices(): an image may carry its own prices, else the category's.
function entryPrices(cat, entry, rates) {
  if (!entry || typeof entry === 'string') return cat ? cat.prices : null;
  if (entry.prices) return entry.prices;
  if (entry.ngn === null || entry.ngn === 0) return null;
  if (entry.ngn) {
    const n = entry.ngn;
    const r = rates || IMG_RATES;
    return {
      NG: { amount: n,                               currency: 'NGN' },
      US: { amount: entry.usd || Math.round(n / (r.USD || IMG_RATES.USD)), currency: 'USD' },
      GB: { amount: entry.gbp || Math.round(n / (r.GBP || IMG_RATES.GBP)), currency: 'GBP' },
      CA: { amount: entry.cad || Math.round(n / (r.CAD || IMG_RATES.CAD)), currency: 'CAD' },
    };
  }
  return cat ? cat.prices : null;
}

// Finds the catalog product for a cart line. Lines from the New Arrivals gallery carry
// pid "new-arrivals", so fall back to searching every category by image path.
function findProduct(catalog, pid, src) {
  const cat = catalog[pid];
  if (cat) {
    if (!src) return { cat, entry: null, title: cat.title };
    const entry = (cat.images || []).find(e => (typeof e === 'string' ? e : e && e.src) === src);
    if (entry) return { cat, entry, title: cat.title };
  }
  if (!src) return null;
  for (const c of Object.values(catalog)) {
    const entry = (c.images || []).find(e => (typeof e === 'string' ? e : e && e.src) === src);
    if (entry) return { cat: c, entry, title: c.title };
  }
  return null;
}

function cleanImageName(path) {
  return String(path).split('/').pop()
    .replace(/\.[^.]+$/, '').replace(/[_()\-]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/\b\w/g, c => c.toUpperCase());
}

/* ── Which sale applies at time `t` ── */
function saleModeAt(t, siteDiscount) {
  if (t >= BF_START && t < BF_END) return { kind: 'bf' };
  if (siteDiscount && (!siteDiscount.expiry || t < siteDiscount.expiry)) return { kind: 'site', percent: siteDiscount.percent };
  return { kind: 'none' };
}

function unitPrice(base, ngnRef, mode) {
  if (mode.kind === 'bf')   return Math.round(base * (ngnRef >= BF_TIER_NGN ? 0.80 : 0.83));
  if (mode.kind === 'site') return Math.round(base * (1 - mode.percent / 100));
  return base;
}

/* ── Promo code (same checks as /api/promo?action=validate) ── */
const NO_PROMO = { pct: 0, fixedNGN: 0, code: null };
async function findPromo(code, subtotalNGN, { lenient, now }) {
  if (!code) return NO_PROMO;
  const normalised = String(code).trim().toUpperCase().slice(0, 60);
  if (!normalised || normalised.includes('/')) return NO_PROMO;
  const snap = await db.collection('promoCodes').doc(normalised).get();
  if (!snap.exists) return NO_PROMO;
  const p = snap.data();
  const grace = lenient ? 2 * 3600 * 1000 : 0;  // a code that expired mid-checkout still honoured
  if (p.active === false) return NO_PROMO;
  if (p.startsAt && new Date(p.startsAt).getTime() > now) return NO_PROMO;
  if (new Date(p.expiresAt).getTime() + grace < now) return NO_PROMO;
  if (!lenient) {   // at payment time the code may have just hit its limit from this very order
    if (isUsedUp(p)) return NO_PROMO;
  }
  if (p.minimumOrderNGN && subtotalNGN < p.minimumOrderNGN) return NO_PROMO;
  if (p.type === 'fixed') return { pct: 0, fixedNGN: Math.max(0, Number(p.fixedAmountNGN) || 0), code: normalised };
  return { pct: Number(p.discountPct) || 0, fixedNGN: 0, code: normalised };
}

/**
 * Prices an order from the catalog.
 * @param {object} input  { currency, zone, promoCode, items: [{ pid, src, size, qty }] }
 * @param {object} [opts] { lenient: also accept the cheaper of the prices in force now and
 *                          2 hours ago (a sale that ended while the shopper was paying);
 *                          at: price as of this time (ms) instead of now }
 * @returns {Promise<{ok:true, ...}|{ok:false, error:string}>}
 */
async function priceOrder(input, opts = {}) {
  const currency = String((input && input.currency) || '').toUpperCase();
  if (!CURRENCIES[currency]) return { ok: false, error: 'bad_currency' };
  const zoneKey = String((input && input.zone) || '');
  const zone = ZONES[zoneKey];
  if (!zone) return { ok: false, error: 'bad_zone' };
  const rawItems = input && input.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0 || rawItems.length > 50) return { ok: false, error: 'bad_items' };

  const [catalog, siteConfig] = await Promise.all([loadCatalog(), loadSiteConfig()]);
  const { siteDiscount, rates } = siteConfig;
  const now = opts.at || Date.now();
  const modes = [saleModeAt(now, siteDiscount)];
  if (opts.lenient) modes.push(saleModeAt(now - 2 * 3600 * 1000, siteDiscount));

  const lines = [];
  for (const raw of rawItems) {
    const qty  = parseInt(raw && raw.qty, 10);
    const size = String((raw && raw.size) || '').slice(0, 20);
    const pid  = String((raw && raw.pid) || '').slice(0, 100);
    const src  = raw && raw.src ? String(raw.src).slice(0, 500) : null;
    if (!(qty >= 1 && qty <= 100)) return { ok: false, error: 'bad_qty' };
    const found = findProduct(catalog, pid, src);
    const prices = found && entryPrices(found.cat, found.entry, rates);
    const p = prices && prices[CURRENCIES[currency]];
    if (!p || p.currency && p.currency !== currency || !(Number(p.amount) > 0)) {
      return { ok: false, error: 'unknown_item', item: src || pid };
    }
    const base = Number(p.amount);
    const ng = prices.NG;
    const ngnRef = ng ? Number(ng.amount) : Math.round(base * rates[currency]);
    const surcharge = size === 'XXL' ? XXL_SURCHARGE[currency] : 0;
    // cheapest legitimate price across the sale modes considered
    const unit = Math.min(...modes.map(m => unitPrice(base, ngnRef, m))) + surcharge;
    const entry = found.entry;
    const design = entry && typeof entry === 'object' && entry.name ? entry.name : (src ? cleanImageName(src) : '');
    lines.push({
      name: design ? found.title + ' — ' + design : found.title,
      collection: pid, src, size, qty, price: unit, currency,
    });
  }

  const subtotal = lines.reduce((s, l) => s + l.price * l.qty, 0);
  const deliveryFeeNGN = zone.fee || 0;
  const deliveryFee = currency === 'NGN' ? deliveryFeeNGN : Math.round(deliveryFeeNGN / rates[currency]);
  const promo = await findPromo(input.promoCode, subtotal * rates[currency], { lenient: !!opts.lenient, now });
  // Same sum as getPromoDiscountInCartCurrency() in index.html
  const promoDiscount = promo.fixedNGN
    ? Math.min(Math.round(promo.fixedNGN / rates[currency]), subtotal)
    : Math.round(subtotal * promo.pct / 100);
  const total = Math.max(0, subtotal + deliveryFee - promoDiscount);

  return {
    ok: true,
    currency,
    items: lines,
    subtotal,
    deliveryZone: zone.label,
    deliveryZoneKey: zoneKey,
    deliveryFee,
    deliveryFeeNGN,
    deliveryTbd: zone.fee === null,
    promoCode: promo.code,
    promoPct: promo.pct,
    promoDiscount,
    promoDiscountNGN: Math.round(promoDiscount * rates[currency]),
    total,
    totalNGN: Math.round(total * rates[currency]),
    rates,
    salePricing: modes[0].kind === 'bf' ? 'Black Friday' : modes[0].kind === 'site' ? 'Sale ' + modes[0].percent + '%' : '',
  };
}

module.exports = {
  priceOrder, belowPaystackMin, chargeFor, loadCurrencyRates, normalizeCurrencyRates, parseCurrencyRatesInput,
  CHARGE_IN_NGN, DEFAULT_CURRENCY_RATES, FOREIGN_CURRENCIES, PAYSTACK_MIN, ZONES, RATES,
  _test: { entryPrices, findProduct, saleModeAt, unitPrice, normalizeCurrencyRates, parseCurrencyRatesInput },
};
