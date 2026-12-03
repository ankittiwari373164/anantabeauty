// SEO endpoints, built from the live catalogue in Supabase:
//   /sitemap.xml          -> ?kind=sitemap   every public page and every active product
//   /llms.txt             -> ?kind=llms      a plain-text guide to the store for AI assistants
//   /product?slug=...     -> ?kind=product   the product page with its title, description,
//                                            share image and Google product data filled in
'use strict';
const fs = require('fs');
const path = require('path');
const store = require('./_lib/store');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGES = [
  { path: '/', title: 'Home', freq: 'weekly', pri: '1.0' },
  { path: '/shop', title: 'Shop all products', freq: 'daily', pri: '0.9' },
  { path: '/about', title: 'Our story', freq: 'monthly', pri: '0.6' },
  { path: '/faq', title: 'FAQ: shipping, payments, returns, ingredients', freq: 'monthly', pri: '0.6' },
  { path: '/contact', title: 'Contact', freq: 'yearly', pri: '0.4' }
];
const CATS = { serums: 'Hair serums', sprays: 'Rosemary sprays', shampoos: 'Onion shampoos', combos: 'Combos and value packs' };

function baseUrl(req) {
  const env = String(process.env.SITE_URL || '').replace(/\/+$/, '');
  if (env) return env;
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
  const proto = req.headers['x-forwarded-proto'] || (/^localhost|^127\./.test(host) ? 'http' : 'https');
  return proto + '://' + host;
}
const abs = (base, u) => (!u ? '' : /^https?:\/\//.test(u) ? u : base + '/' + String(u).replace(/^\/+/, ''));
const productUrl = (base, p) => base + '/product?slug=' + encodeURIComponent(p.slug);

async function catalogue() {
  const [pr, cf, pol] = await Promise.all([
    store.handle('GET', '/api/products?sort=featured', {}, ''),
    store.handle('GET', '/api/config', {}, ''),
    store.handle('GET', '/api/policies', {}, '')]);
  return { products: (pr.body && pr.body.products) || [], cfg: cf.body || {}, policies: (pol.body && pol.body.policies) || [] };
}

function sitemap(base, c) {
  const today = new Date().toISOString().slice(0, 10);
  const url = (loc, freq, pri, img) => '  <url><loc>' + esc(loc) + '</loc><lastmod>' + today + '</lastmod><changefreq>' + freq + '</changefreq><priority>' + pri + '</priority>' +
    (img || []).map((i) => '<image:image><image:loc>' + esc(i) + '</image:loc></image:image>').join('') + '</url>';
  const rows = PAGES.map((p) => url(base + p.path, p.freq, p.pri))
    .concat(Object.keys(CATS).map((k) => url(base + '/shop?cat=' + k, 'weekly', '0.7')))
    .concat(c.products.map((p) => url(productUrl(base, p), 'weekly', '0.8', (p.images || []).slice(0, 4).map((i) => abs(base, i)))))
    .concat(c.policies.map((p) => url(base + '/policy?p=' + p.slug, 'yearly', '0.3')));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' + rows.join('\n') + '\n</urlset>\n';
}

function llms(base, c) {
  const s = c.cfg.store || {}, sh = c.cfg.shipping || {};
  const rs = (n) => 'Rs. ' + Number(n).toLocaleString('en-IN');
  const lines = [
    '# ' + (s.name || 'Ananta Beauty'),
    '',
    '> Herbal hair care from Bengaluru, India: hair serums, rosemary water sprays, onion shampoos and combo packs made with rosemary, onion, black seed and other herbal actives. Sold online across India with cash on delivery and online payment.',
    '',
    'Shop: ' + base + '/shop',
    s.email ? 'Email: ' + s.email : '', s.phone ? 'Phone: ' + s.phone : '', s.address ? 'Address: ' + s.address : '',
    'Shipping: flat ' + rs(sh.flat || 0) + (Number(sh.freeOver) ? ', free on orders of ' + rs(sh.freeOver) + ' or more' : '') + '. Ships across India.',
    'Payment: online (UPI, cards, net banking via Razorpay) or cash on delivery.',
    ''
  ];
  Object.keys(CATS).forEach((k) => {
    const list = c.products.filter((p) => p.category === k);
    if (!list.length) return;
    lines.push('## ' + CATS[k], '');
    list.forEach((p) => lines.push('- [' + p.name + '](' + productUrl(base, p) + '): ' + rs(p.price) + (p.compareAt ? ' (MRP ' + rs(p.compareAt) + ')' : '') + (p.inStock ? '' : ' - currently out of stock') + '. ' + String(p.shortDesc || '').replace(/\s+/g, ' ').trim()));
    lines.push('');
  });
  lines.push('## Pages', '');
  PAGES.slice(1).forEach((p) => lines.push('- [' + p.title + '](' + base + p.path + ')'));
  c.policies.forEach((p) => lines.push('- [' + p.title + '](' + base + '/policy?p=' + p.slug + ')'));
  lines.push('', '## Notes', '', '- These are cosmetic hair-care products, not medicines. Product pages and pack labels list the ingredients.', '- Prices are in Indian rupees and include the listed discounts; check the product page for the current price and stock.', '');
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

let TEMPLATE = null;
function template() {
  if (TEMPLATE) return TEMPLATE;
  const tries = [path.join(__dirname, '..', 'product-page.html'), path.join(process.cwd(), 'product-page.html'), path.join(process.cwd(), 'site', 'product-page.html')];
  for (const t of tries) { try { TEMPLATE = fs.readFileSync(t, 'utf8'); return TEMPLATE; } catch (e) { /* next */ } }
  throw new Error('product-page.html not found');
}

async function productPage(base, slug) {
  let html = template();
  const r = slug ? await store.handle('GET', '/api/products/' + encodeURIComponent(slug), {}, '') : { status: 404 };
  if (r.status !== 200) {
    html = html.replace('</head>', '<meta name="robots" content="noindex">\n</head>');
    return { status: 404, html };
  }
  const p = r.body.product;
  const url = productUrl(base, p);
  const title = p.name + ' | Ananta Beauty';
  const desc = String(p.shortDesc || p.description || '').replace(/\s+/g, ' ').trim().slice(0, 158);
  // share previews (WhatsApp, Facebook) are safest with JPG, so use the original photo when there is one
  const img = abs(base, String((p.images || [])[0] || 'img/brand_1.jpg').replace(/^(\/img\/[\w-]+)\.webp$/, '$1.jpg'));
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Product', '@id': url + '#product', name: p.name, description: String(p.description || p.shortDesc || '').replace(/\s+/g, ' ').trim().slice(0, 5000),
        image: (p.images || []).map((i) => abs(base, i)), sku: p.id, category: CATS[p.category] || p.category,
        brand: { '@type': 'Brand', name: 'Ananta Beauty' },
        offers: { '@type': 'Offer', url, priceCurrency: 'INR', price: Number(p.price).toFixed(2), itemCondition: 'https://schema.org/NewCondition',
          availability: p.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
          seller: { '@type': 'Organization', name: 'Ananta Beauty' },
          shippingDetails: { '@type': 'OfferShippingDetails', shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' } } } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: base + '/' },
        { '@type': 'ListItem', position: 2, name: 'Shop', item: base + '/shop' },
        { '@type': 'ListItem', position: 3, name: CATS[p.category] || 'Products', item: base + '/shop?cat=' + p.category },
        { '@type': 'ListItem', position: 4, name: p.name, item: url }] }
    ]
  };
  const head = [
    '<title>' + esc(title) + '</title>',
    '<meta name="description" content="' + esc(desc) + '">',
    '<link rel="canonical" href="' + esc(url) + '">',
    '<meta property="og:type" content="product">',
    '<meta property="og:site_name" content="Ananta Beauty">',
    '<meta property="og:title" content="' + esc(title) + '">',
    '<meta property="og:description" content="' + esc(desc) + '">',
    '<meta property="og:url" content="' + esc(url) + '">',
    '<meta property="og:image" content="' + esc(img) + '">',
    '<meta property="product:price:amount" content="' + Number(p.price).toFixed(2) + '">',
    '<meta property="product:price:currency" content="INR">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<link rel="preload" as="image" href="' + esc((p.images || [])[0] ? abs(base, p.images[0]) : '') + '" fetchpriority="high">',
    '<script type="application/ld+json">' + JSON.stringify(ld).replace(/</g, '\\u003c') + '</script>',
    // the page script uses this instead of asking the server again
    '<script>window.__PRODUCT__=' + JSON.stringify(r.body).replace(/</g, '\\u003c') + ';</script>'
  ].join('\n');
  html = html.replace(/<title>[\s\S]*?<\/title>\s*/, '')
    .replace(/<meta name="description"[^>]*>\s*/, '')
    .replace(/<link rel="canonical"[^>]*>\s*/, '')
    .replace(/<meta property="og:[^"]*"[^>]*>\s*/g, '')
    .replace(/<meta name="twitter:[^"]*"[^>]*>\s*/g, '')
    .replace('</head>', head + '\n</head>');
  return { status: 200, html };
}

module.exports = async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const kind = u.searchParams.get('kind');
  const base = baseUrl(req);
  try {
    if (kind === 'sitemap') {
      const c = await catalogue();
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
      return res.end(sitemap(base, c));
    }
    if (kind === 'llms') {
      const c = await catalogue();
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
      return res.end(llms(base, c));
    }
    if (kind === 'product') {
      const out = await productPage(base, u.searchParams.get('slug'));
      res.statusCode = out.status;
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=600');
      return res.end(out.html);
    }
    res.statusCode = 404; res.end('Not found');
  } catch (e) {
    console.error('seo', e);
    if (kind === 'product') {
      // never leave a shopper on an error: fall back to the plain page, which loads the product itself
      try { res.statusCode = 200; res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(template()); } catch (e2) { /* fall through */ }
    }
    res.statusCode = 500; res.end('Error');
  }
};
