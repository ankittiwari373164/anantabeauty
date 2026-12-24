// SEO: pages that search engines and AI crawlers read WITHOUT running JavaScript.
// Every page below is sent as finished HTML (title, description, H1, canonical link, share tags,
// structured data and real links), and the normal page script then takes over in the browser.
//
//   /products/<slug>   -> ?kind=product   one product, with Product schema and related-product links
//   /shop              -> ?kind=shop      the whole catalogue as real links (so no page is an orphan)
//   /policies/<slug>   -> ?kind=policy    privacy, terms, shipping, returns, refunds
//   /sitemap.xml       -> ?kind=sitemap   only canonical, indexable URLs
//   /llms.txt          -> ?kind=llms      a plain-text guide to the store for AI assistants
//
// One address for the whole site: https://www.anantabeauty.in (set CANONICAL_URL in Vercel to change it).
'use strict';
const fs = require('fs');
const path = require('path');
const store = require('./_lib/store');

const BASE = String(process.env.CANONICAL_URL || 'https://www.anantabeauty.in').replace(/\/+$/, '');
const BRAND = 'Ananta Beauty';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rupees = (n) => '\u20B9' + (Math.round(Number(n) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const abs = (u) => (!u ? '' : /^https?:\/\//.test(u) ? u : BASE + '/' + String(u).replace(/^\/+/, ''));
const jpg = (u) => String(u || '').replace(/^(\/img\/[\w-]+)\.webp$/, '$1.jpg');   // share previews: JPG is safest
const productPath = (p) => '/products/' + encodeURIComponent(p.slug);
const policyPath = (slug) => '/policies/' + encodeURIComponent(slug);
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

const CATS = { serums: 'Hair serums', sprays: 'Rosemary sprays', shampoos: 'Onion shampoos', combos: 'Combos and value packs' };
const PAGES = [
  { path: '/', title: 'Home', freq: 'weekly', pri: '1.0' },
  { path: '/shop', title: 'Shop all products', freq: 'daily', pri: '0.9' },
  { path: '/about', title: 'Our story', freq: 'monthly', pri: '0.6' },
  { path: '/founder', title: 'Our founder: Dr. Rakesh Ranjan, From the Lab to the Label', freq: 'monthly', pri: '0.6' },
  { path: '/faq', title: 'FAQ: shipping, payments, returns, ingredients', freq: 'monthly', pri: '0.6' },
  { path: '/contact', title: 'Contact', freq: 'yearly', pri: '0.4' }
];

// page titles: Google shows about 60 characters
function pageTitle(name) {
  name = clean(name);
  if ((name + ' | ' + BRAND).length <= 62) return name + ' | ' + BRAND;
  if (name.length <= 62) return name;
  return name.slice(0, 59).replace(/[\s\-\u2013(+,]+\S*$/, '').replace(/[\s\-\u2013(+,]+$/, '') + '\u2026';
}
// meta descriptions: 120-158 characters, cut at a word
function metaDesc(parts) {
  let out = '';
  parts = parts.concat(['Herbal hair care from Bengaluru, delivered across India.', 'Free delivery on every order.']);
  for (const p of parts.map(clean).filter(Boolean)) {
    if (out.length >= 120) break;
    const next = out ? out + ' ' + p : p;
    if (next.length > 158) { if (out.length >= 110) break; return (next.slice(0, 155).replace(/\s+\S*$/, '') + '\u2026'); }
    out = next;
  }
  return out;
}

// ---------- data
async function catalogue() {
  const [pr, cf, pol] = await Promise.all([
    store.handle('GET', '/api/products?sort=featured', {}, ''),
    store.handle('GET', '/api/config', {}, ''),
    store.handle('GET', '/api/policies', {}, '')]);
  return { products: (pr.body && pr.body.products) || [], cfg: cf.body || {}, policies: (pol.body && pol.body.policies) || [] };
}

// ---------- templates (shipped with the function via includeFiles in vercel.json)
const TPL = {};
function template(name) {
  if (TPL[name]) return TPL[name];
  const tries = [path.join(__dirname, '..', name), path.join(process.cwd(), name), path.join(process.cwd(), 'site', name)];
  for (const t of tries) { try { TPL[name] = fs.readFileSync(t, 'utf8'); return TPL[name]; } catch (e) { /* next */ } }
  throw new Error(name + ' not found');
}
// swap the page's head tags for this page's own set
function setHead(html, tags) {
  return html.replace(/<title>[\s\S]*?<\/title>\s*/, '')
    .replace(/<meta name="description"[^>]*>\s*/g, '')
    .replace(/<meta name="robots"[^>]*>\s*/g, '')
    .replace(/<link rel="canonical"[^>]*>\s*/g, '')
    .replace(/<meta property="(?:og|product):[^"]*"[^>]*>\s*/g, '')
    .replace(/<meta name="twitter:[^"]*"[^>]*>\s*/g, '')
    .replace('</head>', tags.filter(Boolean).join('\n') + '\n</head>');
}
function headTags(o) {
  return [
    '<title>' + esc(o.title) + '</title>',
    '<meta name="description" content="' + esc(o.desc) + '">',
    o.noindex ? '<meta name="robots" content="noindex, follow">' : '<meta name="robots" content="index, follow, max-image-preview:large">',
    o.noindex ? '' : '<link rel="canonical" href="' + esc(BASE + o.path) + '">',
    '<meta property="og:type" content="' + (o.ogType || 'website') + '">',
    '<meta property="og:site_name" content="' + BRAND + '">',
    '<meta property="og:locale" content="en_IN">',
    '<meta property="og:title" content="' + esc(o.title) + '">',
    '<meta property="og:description" content="' + esc(o.desc) + '">',
    '<meta property="og:url" content="' + esc(BASE + o.path) + '">',
    '<meta property="og:image" content="' + esc(o.image) + '">',
    '<meta property="og:image:alt" content="' + esc(o.imageAlt || o.title) + '">',
    '<meta name="twitter:card" content="summary_large_image">',
    '<meta name="twitter:title" content="' + esc(o.title) + '">',
    '<meta name="twitter:description" content="' + esc(o.desc) + '">',
    '<meta name="twitter:image" content="' + esc(o.image) + '">'
  ].concat(o.extra || []);
}
// replace the inner HTML of the element with this id (counts nested tags of the same name)
function fill(html, id, inner) {
  const open = new RegExp('<([a-z0-9]+)\\b[^>]*\\bid="' + id + '"[^>]*>').exec(html);
  if (!open) return html;
  const tag = open[1], start = open.index + open[0].length;
  const re = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'g');
  re.lastIndex = start;
  let depth = 1, m;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(0, start) + inner + html.slice(m.index);
  }
  return html;
}

// ---------- shared markup (mirrors the cards drawn by js/app.js)
function card(p, i) {
  const img1 = (p.images || [])[0] || '', img2 = (p.images || [])[1] || '', out = !p.inStock;
  return '<article class="pcard d' + (i % 3) + '">' +
    '<a class="thumb" href="' + productPath(p) + '" tabindex="-1" aria-hidden="true">' +
    '<img src="' + esc(img1) + '" alt="' + esc(p.name) + '" loading="lazy" decoding="async" width="600" height="600">' +
    (img2 && img2 !== img1 ? '<img class="alt" src="' + esc(img2) + '" alt="' + esc(p.name) + ', second view" loading="lazy" decoding="async" width="600" height="600">' : '') +
    '<span class="badge' + (out ? ' out' : '') + '">' + (out ? 'Sold out' : esc(CATS[p.category] || '')) + '</span></a>' +
    '<div class="body"><h3><a href="' + productPath(p) + '">' + esc(p.name) + '</a></h3>' +
    '<p class="short">' + esc(p.shortDesc) + '</p>' +
    '<div class="row"><div class="price">' + rupees(p.price) + (p.compareAt ? ' <s>' + rupees(p.compareAt) + '</s>' : '') + '</div>' +
    '<button class="add-quick" type="button" data-add="' + esc(p.id) + '"' + (out ? ' disabled' : '') + '>' + (out ? 'Sold out' : 'Add to bag') + '</button></div></div></article>';
}
const orgRef = { '@type': 'Organization', '@id': BASE + '/#org', name: BRAND, url: BASE + '/' };

// product description: blank line = new paragraph, "Heading:" line = heading, "- " lines = bullet list
function formatDesc(text) {
  return String(text || '').replace(/\r/g, '').split(/\n\s*\n/).map((block) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    let out = '', items = [], para = [];
    const flush = () => { if (items.length) { out += '<ul>' + items.map((i) => '<li>' + esc(i) + '</li>').join('') + '</ul>'; items = []; } };
    const flushP = () => { if (para.length) { out += '<p>' + para.map(esc).join('<br>') + '</p>'; para = []; } };
    for (const l of lines) {
      if (/^[-\u2022]\s+/.test(l)) { flushP(); items.push(l.replace(/^[-\u2022]\s+/, '')); }
      else if (/:$/.test(l) && l.length <= 60) { flushP(); flush(); out += '<h3>' + esc(l.slice(0, -1)) + '</h3>'; }
      else { flush(); para.push(l); }
    }
    flushP(); flush();
    return out;
  }).join('');
}

// ---------- /products/<slug>
async function productPage(slug) {
  let html = template('product-page.html');
  const r = slug ? await store.handle('GET', '/api/products/' + encodeURIComponent(slug), {}, '') : { status: 404 };
  if (r.status !== 200) {
    html = setHead(html, headTags({ title: 'Product not found | ' + BRAND, desc: 'This product is no longer available. Browse the full Ananta Beauty herbal hair care range in the shop.', path: '/shop', image: abs('/img/brand_1.jpg'), noindex: true }));
    html = fill(html, 'pd', '<div class="empty" style="grid-column:1/-1"><h1>Product not found</h1><p>This product is no longer available. <a href="/shop">See all products</a>.</p></div>');
    return { status: 404, html };
  }
  const p = r.body.product, related = r.body.related || [];
  const url = BASE + productPath(p);
  const cat = CATS[p.category] || 'Hair care';
  const title = pageTitle(p.name);
  const desc = metaDesc([p.name + ' by ' + BRAND + '.', p.shortDesc, 'Price ' + rupees(p.price) + (p.compareAt ? ' (MRP ' + rupees(p.compareAt) + ')' : '') + '.', 'Free delivery and cash on delivery across India.']);
  const imgs = (p.images || []).map(abs);
  const image = abs(jpg((p.images || [])[0] || '/img/brand_1.jpg'));
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'Product', '@id': url + '#product', name: clean(p.name), description: clean(p.description || p.shortDesc).slice(0, 5000),
      image: imgs, sku: p.id, mpn: p.id, category: cat, url,
      brand: { '@type': 'Brand', name: BRAND },
      offers: { '@type': 'Offer', url, priceCurrency: 'INR', price: Number(p.price).toFixed(2),
        priceValidUntil: new Date(Date.now() + 180 * 864e5).toISOString().slice(0, 10),
        itemCondition: 'https://schema.org/NewCondition',
        availability: p.inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        seller: orgRef,
        shippingDetails: { '@type': 'OfferShippingDetails', shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' } } } },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: BASE + '/' },
      { '@type': 'ListItem', position: 2, name: 'Shop', item: BASE + '/shop' },
      { '@type': 'ListItem', position: 3, name: clean(p.name), item: url }] }
  ] };
  html = setHead(html, headTags({ title, desc, path: productPath(p), image, imageAlt: p.name, ogType: 'product', extra: [
    '<meta property="product:price:amount" content="' + Number(p.price).toFixed(2) + '">',
    '<meta property="product:price:currency" content="INR">',
    '<meta property="product:availability" content="' + (p.inStock ? 'in stock' : 'out of stock') + '">',
    '<meta property="product:brand" content="' + BRAND + '">',
    imgs[0] ? '<link rel="preload" as="image" href="' + esc((p.images || [])[0]) + '" fetchpriority="high">' : '',
    '<script type="application/ld+json">' + json(ld) + '</script>',
    // the page script uses this instead of asking the server again
    '<script>window.__PRODUCT__=' + json(r.body) + ';</script>'] }));
  const gallery = (p.images || []).length ? (p.images || []) : [''];
  html = fill(html, 'crumb', esc(p.name));
  html = fill(html, 'pd',
    '<div class="gallery"><div class="main">' + gallery.map((s, i) => '<img class="' + (i === 0 ? 'on' : '') + '" src="' + esc(s) + '" alt="' + esc(p.name) + (i ? ', photo ' + (i + 1) : ' by Ananta Beauty') + '"' + (i === 0 ? ' fetchpriority="high"' : ' loading="lazy"') + ' width="800" height="800">').join('') + '</div></div>' +
    '<div class="buy-col"><span class="pill-soft">' + esc(cat) + '</span>' +
    '<h1 style="margin-top:14px">' + esc(p.name) + '</h1>' +
    '<div class="price">' + rupees(p.price) + (p.compareAt ? ' <s>' + rupees(p.compareAt) + '</s>' : '') + '</div>' +
    '<p class="short">' + esc(p.shortDesc) + '</p>' +
    '<p class="muted">' + (p.inStock ? 'In stock. Free delivery across India; pay online or cash on delivery.' : 'Sold out for now.') + '</p></div>');
  html = fill(html, 'pd-desc',
    '<div class="wrap pd-desc"><span class="eyebrow">About this product</span>' +
    '<h2>' + esc(p.name) + ', <em class="serif">the description</em></h2>' +
    '<div class="desc-body">' + formatDesc(p.description || p.shortDesc) + '</div>' +
    '<ul class="muted" style="margin-top:18px"><li>Brand: ' + BRAND + '</li><li>Category: ' + esc(cat) + '</li><li>Price: ' + rupees(p.price) + (p.compareAt ? ' (MRP ' + rupees(p.compareAt) + ')' : '') + '</li>' +
    '<li>Availability: ' + (p.inStock ? 'in stock' : 'out of stock') + '</li><li>Delivery: across India; see the <a href="' + policyPath('shipping') + '">shipping policy</a> and <a href="' + policyPath('returns') + '">returns policy</a></li></ul></div>');
  html = fill(html, 'related', related.map(card).join(''));
  return { status: 200, html };
}

// ---------- /shop
const CAT_SEO = {
  serums: { title: 'Hair Growth Serums for Hair Fall | Ananta Beauty', h1: 'Hair growth <em class="serif">serums</em>',
    desc: 'Anti-hair loss hair growth serums with Redensyl, Anagain, Procapil and Follicusan for stronger roots and less hair fall. For men and women. COD across India.' },
  sprays: { title: 'Rosemary Water Spray for Hair Growth | Ananta Beauty', h1: 'Rosemary water <em class="serif">sprays</em>',
    desc: 'Rosemary water spray for hair growth and a healthier scalp: a light daily hair and skin mist. Paraben and sulphate free. Cash on delivery across India.' },
  shampoos: { title: 'Red Onion & Black Seed Shampoo | Ananta Beauty', h1: 'Onion and black seed <em class="serif">shampoos</em>',
    desc: 'Keratin red onion and black seed shampoo for hair fall control and a clean, nourished scalp. Sulphate and paraben free. Delivered across India with COD.' },
  combos: { title: 'Hair Care Combos and Value Packs | Ananta Beauty', h1: 'Combos and <em class="serif">value packs</em>',
    desc: 'Save on Ananta Beauty hair care combos: serum, rosemary water spray and onion shampoo together for a complete hair fall routine. COD across India.' }
};
async function shopPage(cat) {
  const c = await catalogue();
  let html = template('shop-page.html');
  const seo = CAT_SEO[cat];
  if (seo) {
    const pathQ = '/shop?cat=' + cat;
    c.products = c.products.filter((p) => p.category === cat);
    html = setHead(html, headTags({ title: seo.title, desc: seo.desc, path: pathQ, image: abs(jpg((c.products[0] && c.products[0].images[0]) || '/img/brand_1.jpg')) }));
    html = html.replace(/<h1>[\s\S]*?<\/h1>/, '<h1>' + seo.h1 + '</h1>');
    html = html.replace(/(<button class="chip" type="button" data-cat=")([a-z]+)(" aria-pressed=")(true|false)/g, (m, a, k, b) => a + k + b + (k === cat ? 'true' : 'false'));
  }
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'CollectionPage', '@id': BASE + (seo ? '/shop?cat=' + cat : '/shop') + '#page', url: BASE + (seo ? '/shop?cat=' + cat : '/shop'), name: seo ? seo.title : 'Shop herbal hair care | ' + BRAND, isPartOf: { '@id': BASE + '/#website' }, publisher: orgRef },
    { '@type': 'ItemList', itemListElement: c.products.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: BASE + productPath(p), name: clean(p.name) })) },
    { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: BASE + '/' }, { '@type': 'ListItem', position: 2, name: 'Shop', item: BASE + '/shop' }] }
  ] };
  html = html.replace('</head>', '<script type="application/ld+json">' + json(ld) + '</script>\n</head>');
  html = fill(html, 'count', c.products.length + (c.products.length === 1 ? ' product' : ' products'));
  html = fill(html, 'grid', c.products.map(card).join('') || '<div class="empty">New products are on the way.</div>');
  return { status: 200, html };
}

// ---------- /policies/<slug>
async function policyPage(slug) {
  let html = template('policy.html');
  const r = await store.handle('GET', '/api/policies/' + encodeURIComponent(slug || ''), {}, '');
  const titles = { privacy: 'Privacy', terms: 'Terms', shipping: 'Shipping', returns: 'Returns', refund: 'Refunds' };
  const links = Object.keys(titles).filter((x) => x !== slug).map((x) => '<a class="chip" href="' + policyPath(x) + '">' + titles[x] + '</a>').join('');
  if (r.status !== 200) {
    html = setHead(html, headTags({ title: 'Policy not found | ' + BRAND, desc: 'Read the Ananta Beauty privacy, terms, shipping, returns and refund policies.', path: policyPath('privacy'), image: abs('/img/brand_1.jpg'), noindex: true }));
    html = fill(html, 'policy', '<h1>Policy not found</h1><p><a href="' + policyPath('privacy') + '">Read the privacy policy</a>.</p>');
    return { status: 404, html };
  }
  const pol = r.body.policy, hasText = !!clean(pol.body);
  const desc = metaDesc([BRAND + ' ' + pol.title.toLowerCase() + ':', hasText ? clean(pol.body) : 'how we handle this for orders across India.', 'Questions? Contact Ananta Beauty support.']);
  // an unwritten policy is kept out of Google until it has text
  html = setHead(html, headTags({ title: pageTitle(pol.title), desc, path: policyPath(pol.slug), image: abs('/img/brand_1.jpg'), noindex: !hasText }));
  const paras = String(pol.body || '').split(/\n\s*\n/).map((t) => '<p>' + esc(t) + '</p>').join('');
  html = fill(html, 'policy', '<span class="eyebrow">Policies</span><h1>' + esc(pol.title) + '</h1>' +
    '<div class="policy-body">' + (hasText ? paras : '<p>This policy is being updated. For any question about it, <a href="/contact">contact us</a> and we will answer directly.</p>') + '</div>' +
    (pol.updatedAt ? '<p class="muted" style="font-size:.88rem;margin-top:26px">Last updated: ' + new Date(pol.updatedAt).toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }) + '</p>' : ''));
  html = fill(html, 'crumb', esc(pol.title));
  html = fill(html, 'policy-links', links);
  return { status: 200, html };
}

// ---------- /sitemap.xml: only pages that are indexable and canonical
function sitemap(c) {
  const today = new Date().toISOString().slice(0, 10);
  const url = (loc, freq, pri, img, mod) => '  <url><loc>' + esc(loc) + '</loc><lastmod>' + (mod || today) + '</lastmod><changefreq>' + freq + '</changefreq><priority>' + pri + '</priority>' +
    (img || []).map((i) => '<image:image><image:loc>' + esc(i) + '</image:loc></image:image>').join('') + '</url>';
  const rows = PAGES.map((p) => url(BASE + p.path, p.freq, p.pri))
    .concat(Object.keys(CAT_SEO).filter((k) => c.products.some((p) => p.category === k)).map((k) => url(BASE + '/shop?cat=' + k, 'weekly', '0.7')))
    .concat(c.products.map((p) => url(BASE + productPath(p), 'weekly', '0.8', (p.images || []).slice(0, 4).map(abs))))
    .concat(c.policies.filter((p) => p.status === 'final').map((p) => url(BASE + policyPath(p.slug), 'yearly', '0.3', null, p.updatedAt ? String(p.updatedAt).slice(0, 10) : null)));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n' + rows.join('\n') + '\n</urlset>\n';
}

// ---------- /llms.txt
function llms(c) {
  const s = c.cfg.store || {}, sh = c.cfg.shipping || {};
  const rs = (n) => 'Rs. ' + Number(n).toLocaleString('en-IN');
  const lines = [
    '# ' + (s.name || BRAND), '',
    '> ' + BRAND + ' is a young, MSME-registered hair care brand from Bengaluru, India (Ananta Beauty Private Limited), founded by Dr. Rakesh Ranjan, Ph.D. in Medicinal Chemistry (Banaras Hindu University), who spent 17 years in pharmaceutical R&D before starting the brand. It sells hair growth serums, rosemary water sprays, red onion shampoos and combo packs made with rosemary, onion, black seed and other herbal actives, free from parabens and sulphates. It ships across India with cash on delivery and online payment (UPI, cards, net banking).', '',
    'Website: ' + BASE + '/', 'Shop: ' + BASE + '/shop',
    s.email ? 'Email: ' + s.email : '', s.phone ? 'Phone: ' + s.phone : '', s.address ? 'Address: ' + s.address : '',
    Number(sh.flat) > 0 ? 'Delivery: ' + rs(sh.flat) + (Number(sh.freeOver) ? ', free on orders of ' + rs(sh.freeOver) + ' or more' : '') + '. Ships across India.' : 'Delivery: free on every order, across India.',
    'Payment: online in full (UPI, cards, net banking via Razorpay), or cash on delivery' + (Number(c.cfg.payments && c.cfg.payments.codAdvance) > 0 ? ' with a ' + rs(c.cfg.payments.codAdvance) + ' advance paid online and the rest on delivery.' : '.'), ''
  ];
  Object.keys(CATS).forEach((k) => {
    const list = c.products.filter((p) => p.category === k);
    if (!list.length) return;
    lines.push('## ' + CATS[k], '');
    list.forEach((p) => lines.push('- [' + clean(p.name) + '](' + BASE + productPath(p) + '): ' + rs(p.price) + (p.compareAt ? ' (MRP ' + rs(p.compareAt) + ')' : '') + (p.inStock ? '' : ', currently out of stock') + '. ' + clean(p.shortDesc)));
    lines.push('');
  });
  lines.push('## Pages', '');
  PAGES.slice(1).forEach((p) => lines.push('- [' + p.title + '](' + BASE + p.path + ')'));
  c.policies.filter((p) => p.status === 'final').forEach((p) => lines.push('- [' + p.title + '](' + BASE + policyPath(p.slug) + ')'));
  lines.push('', '## Notes', '', '- These are cosmetic hair-care products, not medicines. Product pages and pack labels list the ingredients.', '- Prices are in Indian rupees; check the product page for the current price and stock.', '');
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

// ---------- handler
module.exports = async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const kind = u.searchParams.get('kind');
  const send = (status, type, body, cache) => {
    res.statusCode = status;
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', cache || 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400');
    res.end(body);
  };
  try {
    if (kind === 'sitemap') return send(200, 'application/xml; charset=utf-8', sitemap(await catalogue()), 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
    if (kind === 'llms') return send(200, 'text/plain; charset=utf-8', llms(await catalogue()), 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
    if (kind === 'product') { const o = await productPage(u.searchParams.get('slug')); return send(o.status, 'text/html; charset=utf-8', o.html); }
    if (kind === 'shop') { const o = await shopPage(u.searchParams.get('cat')); return send(o.status, 'text/html; charset=utf-8', o.html); }
    if (kind === 'policy') { const o = await policyPage(u.searchParams.get('slug')); return send(o.status, 'text/html; charset=utf-8', o.html); }
    send(404, 'text/plain; charset=utf-8', 'Not found', 'no-store');
  } catch (e) {
    console.error('seo', kind, e);
    // never leave a shopper on an error page: send the plain page, whose script loads the content itself
    const file = { product: 'product-page.html', shop: 'shop-page.html', policy: 'policy.html' }[kind];
    if (file) { try { return send(200, 'text/html; charset=utf-8', template(file), 'no-store'); } catch (e2) { /* fall through */ } }
    send(500, 'text/plain; charset=utf-8', 'Error', 'no-store');
  }
};
