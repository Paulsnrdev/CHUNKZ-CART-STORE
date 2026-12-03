const crypto          = require('crypto');
const { guard }       = require('./_lib/guard');
const { verifyAdmin } = require('./_lib/admin-auth');

const CLOUD_NAME    = 'dt7px3ltu';
const UPLOAD_PRESET = 'chunkz_upload';

// Only proxy images from our own Cloudinary account, so this can't be used as a
// free bandwidth relay for anyone else's files. Parsing (not prefix-matching)
// the URL also resolves tricks like "/dt7px3ltu/../other-account/...".
function isOwnCloudinaryUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'res.cloudinary.com' && u.pathname.startsWith('/' + CLOUD_NAME + '/');
  } catch (e) {
    return false;
  }
}

const handler = async (req, res) => {
  // The admin catalog page loads many images at once through GET, so it gets a
  // high limit; POST uploads to Cloudinary and gets a low one.
  const opts = req.method === 'POST'
    ? { name: 'upload-post', methods: 'GET, POST', max: 40, windowMs: 10 * 60 * 1000, maxBytes: 4.5 * 1024 * 1024, allowHeaders: 'Content-Type, Authorization' }
    : { name: 'upload-get',  methods: 'GET, POST', max: 600, allowHeaders: 'Content-Type, Authorization' };
  if (guard(req, res, opts)) return;

  // GET: proxy Cloudinary image through Vercel
  if (req.method === 'GET') {
    const { url } = req.query;
    if (!url || !isOwnCloudinaryUrl(url)) {
      return res.status(400).end('Bad request');
    }
    try {
      const r = await fetch(url);
      if (!r.ok) return res.status(r.status).end();
      const contentType = r.headers.get('content-type') || 'image/jpeg';
      const buf = Buffer.from(await r.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      return res.end(buf);
    } catch (e) {
      return res.status(500).end(e.message);
    }
  }

  // POST: upload image to Cloudinary — admin only (the catalog page sends its login token)
  if (req.method !== 'POST') return res.status(405).end();
  if (!(await verifyAdmin(req))) return res.status(401).json({ error: 'Unauthorized — please log in again.' });

  try {
    const { image } = req.body;
    if (!image) return res.status(400).json({ error: 'No image provided' });

    const params = new URLSearchParams();
    params.append('file', image);
    params.append('upload_preset', UPLOAD_PRESET);

    // Signed upload when the Cloudinary key is configured. Once it is, switch the
    // "chunkz_upload" preset to Signed in Cloudinary so nobody can upload straight to
    // your account with the public cloud name. Until then this falls back to the
    // unsigned preset so uploads keep working.
    const apiKey    = process.env.CLOUDINARY_API_KEY;
    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    if (apiKey && apiSecret) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const toSign    = `timestamp=${timestamp}&upload_preset=${UPLOAD_PRESET}`; // signed params, alphabetical
      params.append('timestamp', timestamp);
      params.append('api_key', apiKey);
      params.append('signature', crypto.createHash('sha1').update(toSign + apiSecret).digest('hex'));
    }

    const r = await fetch('https://api.cloudinary.com/v1_1/' + CLOUD_NAME + '/image/upload', {
      method: 'POST',
      body: params
    });
    const data = await r.json();

    if (data.secure_url) return res.json({ url: data.secure_url });
    return res.status(400).json({ error: (data.error && data.error.message) || 'Upload failed' });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};

handler.config = { api: { bodyParser: { sizeLimit: '4mb' } } };
module.exports = handler;
