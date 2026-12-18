// Email for the Ananta Beauty store, sent through Gmail (or any SMTP mailbox).
// Vercel environment variables:
//   SMTP_USER   the Gmail address, e.g. anantabeautycares@gmail.com      (required)
//   SMTP_PASS   a Gmail APP PASSWORD (16 letters), not the normal password (required)
//   SMTP_HOST   automatic: smtp.gmail.com for Gmail addresses, otherwise smtp.hostinger.com
//   SMTP_PORT   default 465 (SSL)
//   MAIL_FROM   optional display sender, e.g. "Ananta Beauty <orders@anantabeauty.in>"
//   SITE_URL    optional, e.g. https://anantabeauty.in (used for links in emails)
'use strict';
const nodemailer = require('nodemailer');

const enabled = () => !!(process.env.SMTP_USER && process.env.SMTP_PASS);
let _tx = null;
function tx() {
  if (_tx) return _tx;
  const port = parseInt(process.env.SMTP_PORT || '465', 10);
  _tx = nodemailer.createTransport({
    host: process.env.SMTP_HOST || (/@(gmail|googlemail)\.com$/i.test(process.env.SMTP_USER || '') ? 'smtp.gmail.com' : 'smtp.hostinger.com'), port, secure: port === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000
  });
  return _tx;
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const rs = (n) => '₹' + (Math.round(Number(n) * 100) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const site = () => String(process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL : '')).replace(/\/+$/, '');

function layout(storeName, title, inner) {
  return '<!doctype html><html><body style="margin:0;background:#fbf4f7;font-family:Arial,Helvetica,sans-serif;color:#2b1a22">' +
    '<div style="max-width:560px;margin:0 auto;padding:24px 16px">' +
    '<div style="font-family:Georgia,serif;font-size:22px;color:#a8325e;margin-bottom:16px">' + esc(storeName) + '</div>' +
    '<div style="background:#fff;border-radius:14px;padding:24px">' +
    '<h1 style="font-family:Georgia,serif;font-size:22px;margin:0 0 12px">' + esc(title) + '</h1>' + inner + '</div>' +
    '<p style="font-size:12px;color:#8a7380;margin-top:16px">' + esc(storeName) + (site() ? ' &middot; <a href="' + site() + '" style="color:#a8325e">' + esc(site().replace(/^https?:\/\//, '')) + '</a>' : '') + '</p>' +
    '</div></body></html>';
}

function itemsTable(o) {
  const rows = (o.items || []).map((l) => '<tr><td style="padding:6px 0;border-bottom:1px solid #f1e6eb">' + esc(l.name) + ' &times; ' + l.qty + '</td><td style="padding:6px 0;border-bottom:1px solid #f1e6eb;text-align:right">' + rs(l.lineTotal) + '</td></tr>').join('');
  const line = (k, v, b) => '<tr><td style="padding:4px 0;' + (b ? 'font-weight:bold' : 'color:#6b5560') + '">' + k + '</td><td style="padding:4px 0;text-align:right;' + (b ? 'font-weight:bold' : '') + '">' + v + '</td></tr>';
  return '<table style="width:100%;border-collapse:collapse;font-size:14px">' + rows +
    line('Subtotal', rs(o.subtotal)) + (Number(o.discount) ? line('Discount' + (o.coupon ? ' (' + esc(o.coupon.code) + ')' : ''), '-' + rs(o.discount)) : '') +
    line('Shipping', Number(o.shipping) ? rs(o.shipping) : 'Free') + (Number(o.tax) ? line('Tax', rs(o.tax)) : '') + line('Total', rs(o.total), true) + '</table>';
}
function addressBlock(a) {
  a = a || {};
  return esc(a.name) + '<br>' + esc(a.line1) + (a.line2 ? ', ' + esc(a.line2) : '') + '<br>' + esc(a.city) + ', ' + esc(a.state) + ' ' + esc(a.pincode) + '<br>' + esc(a.phone);
}
const payText = (o) => o.payment_method === 'cod' && o.payment_status === 'advance_paid'
  ? rs(o.advance_amount) + ' advance paid online &middot; ' + rs(Number(o.total) - Number(o.advance_amount)) + ' to pay the courier (cash or UPI)'
  : o.payment_method === 'cod' ? 'Pay on delivery (cash or UPI) &middot; ' + rs(o.total) + ' to pay the courier' : (o.payment_status === 'paid' ? 'Paid online' : 'Online payment');
const btn = (href, text) => href ? '<p style="margin:20px 0 0"><a href="' + href + '" style="background:#a8325e;color:#fff;text-decoration:none;padding:12px 20px;border-radius:99px;display:inline-block;font-weight:bold">' + text + '</a></p>' : '';

async function send(to, subject, html, replyTo) {
  if (!enabled() || !to) return false;
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  await tx().sendMail({ from, to, subject, html, replyTo: replyTo || undefined, text: html.replace(/<br>/g, '\n').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').replace(/&middot;/g, '·').replace(/&times;/g, 'x').trim() });
  return true;
}

// ---- the emails
function orderConfirmation(o, store) {
  const inner = '<p>Hi ' + esc(String(o.customer_name || '').split(' ')[0]) + ', thank you for your order. We are getting it ready.</p>' +
    '<p style="font-size:14px;color:#6b5560">Order <b style="color:#2b1a22">' + esc(o.id) + '</b> &middot; ' + new Date(o.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) + '</p>' +
    itemsTable(o) +
    '<p style="font-size:14px;margin-top:16px"><b>Payment</b><br>' + payText(o) + '</p>' +
    '<p style="font-size:14px"><b>Delivering to</b><br>' + addressBlock(o.address) + '</p>' +
    '<p style="font-size:14px;color:#6b5560">We will email you again with tracking as soon as it ships.</p>' +
    btn(site() ? site() + '/order?id=' + encodeURIComponent(o.id) : '', 'View your order') +
    (store.phone || store.email ? '<p style="font-size:13px;color:#6b5560;margin-top:20px">Questions? Reply to this email' + (store.phone ? ' or call ' + esc(store.phone) : '') + '.</p>' : '');
  return { subject: 'Order ' + o.id + ' confirmed - ' + (store.name || 'Ananta Beauty'), html: layout(store.name, 'Order confirmed', inner) };
}
function ownerAlert(o, store) {
  const inner = '<p style="font-size:16px"><b>' + rs(o.total) + '</b> &middot; ' + (o.payment_method === 'cod' ? 'Cash on delivery' + (o.payment_status === 'advance_paid' ? ' (' + rs(o.advance_amount) + ' advance paid, collect ' + rs(Number(o.total) - Number(o.advance_amount)) + ')' : '') : 'Paid online') + '</p>' +
    '<p style="font-size:14px"><b>' + esc(o.customer_name) + '</b><br>' + esc(o.email) + '<br>' + addressBlock(o.address) + '</p>' + itemsTable(o) +
    (o.notes ? '<p style="font-size:14px"><b>Customer note:</b> ' + esc(o.notes) + '</p>' : '') +
    btn(site() ? site() + '/admin/' : '', 'Open the admin');
  return { subject: 'New order ' + o.id + ' - ' + rs(o.total) + (o.payment_method === 'cod' ? (o.payment_status === 'advance_paid' ? ' (COD, advance paid)' : ' (COD)') : ' (Paid)'), html: layout(store.name, 'New order received', inner) };
}
function shippedMail(o, store) {
  const track = o.awb_code ? 'https://shiprocket.co/tracking/' + encodeURIComponent(o.awb_code) : '';
  const inner = '<p>Good news, ' + esc(String(o.customer_name || '').split(' ')[0]) + ': order <b>' + esc(o.id) + '</b> is on its way.</p>' +
    (o.awb_code ? '<p style="font-size:14px">Courier: <b>' + esc(o.courier_name || 'Courier') + '</b><br>Tracking number (AWB): <b>' + esc(o.awb_code) + '</b></p>' : '') +
    (o.payment_method === 'cod' ? '<p style="font-size:14px">Please keep ' + rs(Number(o.total) - (o.payment_status === 'advance_paid' ? Number(o.advance_amount) || 0 : 0)) + ' ready (cash or UPI) for the courier.</p>' : '') +
    btn(track || (site() ? site() + '/order?id=' + encodeURIComponent(o.id) : ''), track ? 'Track your parcel' : 'View your order');
  return { subject: 'Your order ' + o.id + ' has shipped', html: layout(store.name, 'Your order has shipped', inner) };
}
function codeMail(code, store) {
  const inner = '<p>Your sign-in code is:</p><p style="font-size:34px;letter-spacing:8px;font-weight:bold;margin:8px 0 16px">' + esc(code) + '</p>' +
    '<p style="font-size:14px;color:#6b5560">It works for 10 minutes. If you did not ask for it, you can ignore this email.</p>';
  return { subject: code + ' is your ' + (store.name || 'Ananta Beauty') + ' sign-in code', html: layout(store.name, 'Sign in to your account', inner) };
}

module.exports = { enabled, send, orderConfirmation, ownerAlert, shippedMail, codeMail };