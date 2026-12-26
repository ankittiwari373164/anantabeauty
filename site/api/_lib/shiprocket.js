// Shiprocket shipping for the Ananta Beauty store.
// Turned on by SHIPROCKET_EMAIL + SHIPROCKET_PASSWORD in Vercel (a Shiprocket "API user",
// created in Shiprocket > Settings > API > Configure).
//
// Flow:
//   1. When an order is confirmed (COD placed, or online payment received) it is sent to
//      Shiprocket automatically (Settings > Shiprocket > "Send orders automatically").
//   2. In Admin > Orders, "Ship with Shiprocket" picks a courier, gets the AWB (tracking number),
//      books the pickup and makes the shipping label.
//   3. Tracking updates arrive by webhook (/api/ship-updates) and by the daily check, and move
//      the order to Shipped / Delivered.
'use strict';

const BASE = () => process.env.SHIPROCKET_API_BASE || 'https://apiv2.shiprocket.in/v1/external';
const enabled = () => !!(process.env.SHIPROCKET_EMAIL && process.env.SHIPROCKET_PASSWORD);
const TRACK_URL = (awb) => 'https://shiprocket.co/tracking/' + encodeURIComponent(awb);

const DEFAULTS = { pickupLocation: '', autoPush: true, weight: 0.5, length: 15, breadth: 10, height: 8 };
function cleanSettings(s) {
  s = Object.assign({}, DEFAULTS, s || {});
  const pos = (v, d) => (Number(v) > 0 ? Math.round(Number(v) * 1000) / 1000 : d);
  return { pickupLocation: String(s.pickupLocation || '').trim().slice(0, 60), autoPush: s.autoPush !== false,
    weight: pos(s.weight, 0.5), length: pos(s.length, 15), breadth: pos(s.breadth, 10), height: pos(s.height, 8) };
}

// Shiprocket status text -> our order status (only moves forward)
function mapStatus(text) {
  const t = String(text || '').toUpperCase();
  if (!t) return null;
  if (/RTO|RETURN/.test(t)) return null;                // returns are shown as text, admin decides
  if (/DELIVERED/.test(t)) return 'delivered';
  if (/CANCEL/.test(t)) return null;
  if (/PICKED|IN TRANSIT|SHIPPED|OUT FOR DELIVERY|REACHED|DISPATCH|TRANSIT/.test(t)) return 'shipped';
  return null;
}
const RANK = { placed: 0, packed: 1, shipped: 2, delivered: 3 };

function phone10(p) { const d = String(p || '').replace(/\D/g, ''); return d.length > 10 ? d.slice(-10) : d; }
const r2 = (n) => Math.round(Number(n) * 100) / 100;

function createShiprocket({ db, must, getSettings, onStatus }) {

  async function settings() {
    const r = must(await db().from('settings').select('shiprocket').eq('id', 1).maybeSingle()) || {};
    return cleanSettings(r.shiprocket);
  }

  // ---- auth: token is valid ~10 days; cached in the kv table so each request does not log in again
  async function token(force) {
    if (!force) {
      const row = must(await db().from('kv').select('value, expires_at').eq('key', 'shiprocket_token').maybeSingle());
      if (row && new Date(row.expires_at) > new Date()) return row.value;
    }
    const r = await fetch(BASE() + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: process.env.SHIPROCKET_EMAIL, password: process.env.SHIPROCKET_PASSWORD }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.token) throw Object.assign(new Error('Shiprocket login failed. Check SHIPROCKET_EMAIL and SHIPROCKET_PASSWORD (use an API user).'), { expose: true });
    const exp = new Date(Date.now() + 9 * 24 * 3600 * 1000).toISOString();
    must(await db().from('kv').upsert({ key: 'shiprocket_token', value: j.token, expires_at: exp, updated_at: new Date().toISOString() }));
    return j.token;
  }

  async function call(method, path, body, retried) {
    const t = await token(false);
    const r = await fetch(BASE() + path, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t },
      body: body ? JSON.stringify(body) : undefined });
    if (r.status === 401 && !retried) { await token(true); return call(method, path, body, true); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      let msg = j.message || ('HTTP ' + r.status);
      if (j.errors) msg += ': ' + Object.values(j.errors).flat().join(' ');
      throw Object.assign(new Error('Shiprocket: ' + msg), { expose: true, sr: j });
    }
    return j;
  }

  async function saveShip(id, patch) {
    patch.ship_updated_at = new Date().toISOString();
    return must(await db().from('orders').update(patch).eq('id', id).select('*').single());
  }

  // ---- 1. create the order in Shiprocket
  async function push(o) {
    if (o.sr_order_id) return o;
    const [st, cfg] = await Promise.all([settings(), getSettings()]);
    const ids = (o.items || []).map((l) => l.productId);
    const prods = ids.length ? must(await db().from('products').select('id, weight_kg, length_cm, breadth_cm, height_cm').in('id', ids)) : [];
    let weight = 0;
    // Box: longest length and breadth of any item; heights stacked. Products with no size use the Settings default.
    let L = 0, B = 0, H = 0;
    (o.items || []).forEach((l) => {
      const p = prods.find((x) => x.id === l.productId) || {};
      weight += (Number(p.weight_kg) || st.weight) * l.qty;
      L = Math.max(L, Number(p.length_cm) || st.length);
      B = Math.max(B, Number(p.breadth_cm) || st.breadth);
      H += (Number(p.height_cm) || st.height) * l.qty;
    });
    if (!L) { L = st.length; B = st.breadth; H = st.height; }
    // our tax is added on top of item prices; Shiprocket expects tax-inclusive prices
    const k = 1 + (Number(cfg.tax.rate) || 0) / 100;
    const a = o.address || {};
    const nameParts = String(a.name || o.customer_name || '').trim().split(/\s+/);
    const paidOnline = o.payment_status === 'paid';
    // COD with an advance paid online: the courier collects only the rest (shown to Shiprocket as a discount)
    const advance = o.payment_method === 'cod' && o.payment_status === 'advance_paid' ? Number(o.advance_amount) || 0 : 0;
    const body = {
      order_id: o.id,
      order_date: new Date(o.created_at).toISOString().slice(0, 16).replace('T', ' '),
      pickup_location: st.pickupLocation || (await primaryPickupName()) || 'Primary',
      billing_customer_name: nameParts[0] || 'Customer', billing_last_name: nameParts.slice(1).join(' ') || '',
      billing_address: a.line1, billing_address_2: a.line2 || '', billing_city: a.city, billing_pincode: a.pincode,
      billing_state: a.state, billing_country: 'India', billing_email: o.email, billing_phone: phone10(a.phone || o.phone),
      shipping_is_billing: true,
      order_items: (o.items || []).map((l) => ({ name: String(l.name).slice(0, 200), sku: l.slug || l.productId, units: l.qty, selling_price: r2(l.unitPrice * k) })),
      payment_method: paidOnline ? 'Prepaid' : 'COD',
      shipping_charges: r2(o.shipping), total_discount: r2(Number(o.discount) * k + advance), sub_total: r2(Number(o.subtotal) * k),
      length: Math.round(L * 10) / 10, breadth: Math.round(B * 10) / 10, height: Math.round(H * 10) / 10, weight: Math.max(0.05, Math.round(weight * 1000) / 1000)
    };
    try {
      let j;
      try { j = await call('POST', '/orders/create/adhoc', body); }
      catch (e) {
        // pickup name in Settings does not match Shiprocket: use the account's primary pickup address and remember it
        if (!/pickup location/i.test(e.message)) throw e;
        // Shiprocket lists the valid pickup names in its error reply; fall back to asking for the list
        let names = namesIn(e.sr);
        if (!names.length) { try { names = await pickupNames(); } catch (e2) { console.error('pickup list', e2.message); } }
        const right = names.find((n) => n !== body.pickup_location) || '';
        if (!right) throw Object.assign(new Error('Shiprocket: the pickup address name does not match. Open Admin > Settings > Shiprocket and type your pickup address name exactly as in Shiprocket > Settings > Pickup Addresses (for example: work).'), { expose: true });
        body.pickup_location = right;
        await saveSettings(Object.assign({}, st, { pickupLocation: right }));
        j = await call('POST', '/orders/create/adhoc', body);
      }
      if (!j.order_id) throw Object.assign(new Error('Shiprocket: ' + (j.message || 'order not created')), { expose: true });
      return await saveShip(o.id, { sr_order_id: String(j.order_id), sr_shipment_id: j.shipment_id ? String(j.shipment_id) : null,
        ship_status: j.status || 'NEW', ship_error: null });
    } catch (e) {
      await saveShip(o.id, { ship_error: e.message.slice(0, 500) });
      throw e;
    }
  }

  // ---- 2. courier + AWB + pickup + label (admin button)
  async function ship(o, courierId) {
    o = await push(o);
    if (!o.sr_shipment_id) throw Object.assign(new Error('Shiprocket did not return a shipment for this order yet. Open it in Shiprocket.'), { expose: true });
    try {
      if (!o.awb_code) {
        const body = { shipment_id: o.sr_shipment_id };
        if (courierId) body.courier_id = courierId;
        const j = await call('POST', '/courier/assign/awb', body);
        const d = (j.response && j.response.data) || {};
        if (!d.awb_code) throw Object.assign(new Error('Shiprocket: ' + (d.awb_assign_error || j.message || 'no courier could be assigned. Check the pickup address, pincode and wallet balance.')), { expose: true });
        o = await saveShip(o.id, { awb_code: String(d.awb_code), courier_name: d.courier_name || null, ship_status: 'AWB ASSIGNED', ship_error: null });
      }
      try { await call('POST', '/courier/generate/pickup', { shipment_id: [o.sr_shipment_id] }); }
      catch (e) { if (!/already/i.test(e.message)) throw e; }
      let label = o.label_url;
      try {
        const lj = await call('POST', '/courier/generate/label', { shipment_id: [o.sr_shipment_id] });
        label = lj.label_url || label;
      } catch (e) { console.error('label', e.message); }
      o = await saveShip(o.id, { label_url: label || null, ship_status: 'PICKUP SCHEDULED', ship_error: null });
      if (o.status === 'placed') {
        must(await db().rpc('app_set_order_status', { p_id: o.id, p_status: 'packed' }));
        o = must(await db().from('orders').select('*').eq('id', o.id).single());
      }
      return o;
    } catch (e) {
      await saveShip(o.id, { ship_error: e.message.slice(0, 500) });
      throw e;
    }
  }

  // couriers available for this order (admin can pick one instead of the automatic choice)
  async function couriers(o) {
    const st = await settings();
    if (!o.address || !o.address.pincode) return [];
    const pickupPin = await pickupPincode(st.pickupLocation);
    const q = new URLSearchParams({ delivery_postcode: o.address.pincode, cod: o.payment_status === 'paid' ? '0' : '1', weight: String(st.weight) });
    if (pickupPin) q.set('pickup_postcode', pickupPin);
    if (o.sr_order_id) q.set('order_id', o.sr_order_id);
    const j = await call('GET', '/courier/serviceability/?' + q.toString());
    const list = (j.data && j.data.available_courier_companies) || [];
    return list.map((c) => ({ id: c.courier_company_id, name: c.courier_name, rate: Number(c.rate || c.freight_charge || 0), days: c.estimated_delivery_days || c.etd || '', rating: c.rating || null }))
      .sort((a, b) => a.rate - b.rate).slice(0, 12);
  }

  // find every "pickup_location" value anywhere in a Shiprocket reply
  function namesIn(obj) {
    const out = [];
    (function walk(x) {
      if (!x || typeof x !== 'object') return;
      if (Array.isArray(x)) { x.forEach(walk); return; }
      Object.keys(x).forEach((k) => { if (k === 'pickup_location' && typeof x[k] === 'string' && x[k].trim()) out.push(x[k].trim()); else walk(x[k]); });
    })(obj);
    return Array.from(new Set(out));
  }
  async function pickupList() {
    const j = await call('GET', '/settings/company/pickup');
    return (j.data && j.data.shipping_address) || [];
  }
  async function primaryPickupName() {
    const locs = await pickupList();
    const loc = locs.find((l) => Number(l.is_primary_location) === 1) || locs[0];
    return loc ? String(loc.pickup_location || '') : (namesIn({ data: locs })[0] || '');
  }
  async function saveSettings(next) {
    must(await db().from('settings').update({ shiprocket: cleanSettings(next) }).eq('id', 1));
  }
  // the pickup names that exist in Shiprocket (shown in admin Settings)
  async function pickupNames() {
    const j = await call('GET', '/settings/company/pickup');
    const locs = (j.data && j.data.shipping_address) || [];
    const prim = locs.filter((l) => Number(l.is_primary_location) === 1).map((l) => String(l.pickup_location || ''));
    return Array.from(new Set(prim.concat(namesIn(j)))).filter(Boolean);
  }
  // admin "Test Shiprocket" button: can we log in, and which pickup addresses exist?
  async function test() {
    await token(true);
    let names = [], listError = null;
    try { names = await pickupNames(); } catch (e) { listError = e.message; }
    return { ok: true, pickupNames: names, listError };
  }

  async function pickupPincode(name) {
    const row = must(await db().from('kv').select('value, expires_at').eq('key', 'shiprocket_pickup_pin:' + name).maybeSingle());
    if (row && new Date(row.expires_at) > new Date()) return row.value;
    try {
      const locs = await pickupList();
      const loc = locs.find((l) => l.pickup_location === name) || locs.find((l) => Number(l.is_primary_location) === 1) || locs[0];
      if (!loc) return '';
      const pin = String(loc.pin_code || '');
      must(await db().from('kv').upsert({ key: 'shiprocket_pickup_pin:' + name, value: pin, expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }));
      return pin;
    } catch (e) { console.error('pickup pin', e.message); return ''; }
  }

  // ---- 3. delivery check for customers (product page / checkout)
  async function checkPincode(pin) {
    const st = await settings();
    const pickupPin = await pickupPincode(st.pickupLocation);
    if (!pickupPin) return { serviceable: null };
    const q = new URLSearchParams({ pickup_postcode: pickupPin, delivery_postcode: pin, cod: '1', weight: String(st.weight) });
    let j;
    try { j = await call('GET', '/courier/serviceability/?' + q.toString()); }
    catch (e) { if (/not serviceable|no courier/i.test(e.message)) return { serviceable: false }; throw e; }
    const list = (j.data && j.data.available_courier_companies) || [];
    if (!list.length) return { serviceable: false };
    const days = list.map((c) => parseInt(c.estimated_delivery_days, 10)).filter((n) => n > 0);
    return { serviceable: true, cod: list.some((c) => Number(c.cod) === 1), minDays: days.length ? Math.min.apply(null, days) : null, maxDays: days.length ? Math.max.apply(null, days) : null };
  }

  // ---- 4. tracking
  async function applyTracking(o, statusText) {
    const patch = { ship_status: String(statusText || '').slice(0, 80) || o.ship_status };
    await saveShip(o.id, patch);
    const to = mapStatus(statusText);
    if (to && o.status !== 'cancelled' && RANK[to] > (RANK[o.status] || 0)) {
      if (to === 'delivered' && o.status !== 'shipped') must(await db().rpc('app_set_order_status', { p_id: o.id, p_status: 'shipped' }));
      must(await db().rpc('app_set_order_status', { p_id: o.id, p_status: to }));
      if (onStatus) { try { await onStatus(o.id, to === 'delivered' ? 'shipped' : to); } catch (e) { console.error('onStatus', e.message); } }
    }
    return must(await db().from('orders').select('*').eq('id', o.id).single());
  }

  async function refresh(o) {
    if (!o.awb_code) return o;
    const j = await call('GET', '/courier/track/awb/' + encodeURIComponent(o.awb_code));
    const td = j.tracking_data || (j[o.awb_code] && j[o.awb_code].tracking_data) || {};
    const st = (td.shipment_track && td.shipment_track[0] && td.shipment_track[0].current_status) || td.shipment_status_text || '';
    return st ? applyTracking(o, st) : o;
  }

  // daily: refresh shipments that are on the way (also catches anything a webhook missed)
  async function refreshOpen() {
    const rows = must(await db().from('orders').select('*').not('awb_code', 'is', null).in('status', ['packed', 'shipped']).order('ship_updated_at', { ascending: true }).limit(40));
    let updated = 0;
    for (const o of rows) { try { const n = await refresh(o); if (n.status !== o.status) updated++; } catch (e) { console.error('track', o.id, e.message); } }
    return { checked: rows.length, updated };
  }

  // webhook from Shiprocket. Only the AWB is taken from it; status is re-read from the API.
  async function webhook(ev) {
    const awb = ev && (ev.awb || ev.awb_code);
    if (!awb) return { ok: true, ignored: 'no awb' };
    const o = must(await db().from('orders').select('*').eq('awb_code', String(awb)).maybeSingle());
    if (!o) return { ok: true, ignored: 'unknown awb' };
    const n = await refresh(o);
    return { ok: true, order: n.id, status: n.status };
  }

  async function cancel(o) {
    if (!o.sr_order_id) return;
    try { await call('POST', '/orders/cancel', { ids: [Number(o.sr_order_id) || o.sr_order_id] }); await saveShip(o.id, { ship_status: 'CANCELED', ship_error: null }); }
    catch (e) { await saveShip(o.id, { ship_error: ('Cancel in Shiprocket failed: ' + e.message).slice(0, 500) }); }
  }

  // called right after an order is confirmed; never throws (the order is already placed)
  async function autoPush(o) {
    if (!enabled()) return o;
    try {
      const st = await settings();
      if (!st.autoPush) return o;
      return await push(o);
    } catch (e) { console.error('shiprocket auto push', o.id, e.message); return o; }
  }

  return { enabled, settings, cleanSettings, pickupNames, test, push, ship, couriers, checkPincode, refresh, refreshOpen, webhook, cancel, autoPush, TRACK_URL };
}

module.exports = { createShiprocket, cleanSettings, mapStatus, TRACK_URL };