// Shiprocket tracking webhook.
// Shiprocket > Settings > API > Webhooks: URL https://YOUR-SITE/api/ship-updates
// Token: the same text as SHIPROCKET_WEBHOOK_TOKEN in Vercel (Shiprocket sends it as "x-api-key").
// (Shiprocket does not accept webhook URLs containing the word "shiprocket", hence the name.)
'use strict';
const store = require('./_lib/store');

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (req.method !== 'POST') { res.statusCode = 200; return res.end('{"ok":true}'); } // Shiprocket tests the URL
  const want = process.env.SHIPROCKET_WEBHOOK_TOKEN;
  if (!want || req.headers['x-api-key'] !== want) { res.statusCode = 401; return res.end('{"error":"Unauthorized"}'); }
  try {
    let ev = req.body;
    if (typeof ev === 'string') ev = JSON.parse(ev || '{}');
    const out = await store.shiprocket().webhook(ev || {});
    res.statusCode = 200; res.end(JSON.stringify(out));
  } catch (e) {
    console.error(e);
    res.statusCode = 200; res.end(JSON.stringify({ ok: false })); // 200 so Shiprocket does not disable the hook; the daily check catches up
  }
};