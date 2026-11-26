'use strict';
/* LendLedger web app. Run: npm install && node app.js */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { open } = require('./db');
const { hashPassword, checkPassword } = require('./auth');
const { LoanError, addMonths, evaluate, pct } = require('./engine');
const demo = require('./demo');

const SESSION_SECONDS = 60 * 60 * 12;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+?[0-9][0-9 \-]{7,17}$/;
const FAILS = new Map();
const DUMMY_HASH = hashPassword('not-a-real-password');
const db = open();
const dbReady = db.init();

const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); // India time
const flag = (name, def = '0') => (process.env[name] ?? def) === '1';
const now = () => Math.floor(Date.now() / 1000);
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
const get = async (sql, ...a) => (await db.query(sql, a)).rows[0];
const all = async (sql, ...a) => (await db.query(sql, a)).rows;
const run = async (sql, ...a) => db.query(sql, a);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = m => new HttpError(400, m);

// ---------- validation ----------
function text(d, key, limit = 200, required = false, label = key) {
  const v = String(d[key] ?? '').trim();
  if (required && !v) throw bad(label + ' is required.');
  if (v.length > limit) throw bad(label + ' is too long.');
  return v;
}
function money(d, key, label, minimum = 1) {
  const v = Number(d[key] || 0);
  if (!Number.isFinite(v)) throw bad(label + ' must be a number.');
  const paise = Math.round(v * 100);
  if (paise < minimum || paise > 1e12) throw bad(label + ' is out of range.');
  return paise;
}
function day(value, label) {
  const s = String(value);
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
  if (!ok) throw bad(label + ' must be a valid date.');
  if (s < '2000' || s >= '2101') throw bad(label + ' is out of range.');
  return s;
}
function phone(d, key, label, required) {
  const v = text(d, key, 20, required, label);
  if (v && !PHONE.test(v)) throw bad(label + ' is not a valid phone number.');
  return v;
}
function choice(d, key, options) {
  if (!options.includes(d[key])) throw bad(`Invalid value for ${key}.`);
  return d[key];
}
function cleanLoan(d) {
  const number = v => String(v ?? '').trim() === '' ? NaN : Number(v);
  const roi = number(d.roi), tenure = number(d.tenure);
  if (!Number.isFinite(roi) || !Number.isInteger(tenure)) throw bad('ROI and tenure must be numbers.');
  if (roi < 0 || roi > 200) throw bad('ROI must be between 0 and 200.');
  if (tenure < 1 || tenure > 360) throw bad('Tenure must be 1 to 360 months.');
  const start = day(d.start, 'Start date');
  if (start > today()) throw bad('Start date cannot be in the future.');
  return {
    name: text(d, 'name', 100, true, 'Borrower name'), phone: phone(d, 'phone', 'Phone', true),
    followup: d.followup ? day(d.followup, 'Next follow-up date') : '',
    address: text(d, 'address', 300), principal: money(d, 'principal', 'Principal'), roi, tenure, start,
    period: choice(d, 'period', ['month', 'year', 'once']), method: choice(d, 'method', ['reducing', 'flat']),
    collateral_type: text(d, 'collateral_type', 40) || 'None', collateral_desc: text(d, 'collateral_desc', 300),
    collateral_value: money(d, 'collateral_value', 'Collateral value', 0),
    guarantor_name: text(d, 'guarantor_name', 100),
    guarantor_phone: phone(d, 'guarantor_phone', 'Guarantor phone', false), notes: text(d, 'notes', 1000),
  };
}

// ---------- data access: every query is scoped to the signed-in user ----------
async function getLoan(uid, id) {
  const loan = await get('SELECT * FROM loans WHERE id=? AND user_id=?', id, uid);
  if (!loan) throw new HttpError(404, 'Loan not found.');
  return loan;
}
const getPayments = async id => all('SELECT * FROM payments WHERE loan_id=?', id);
function compute(loan, payments) {
  try { return evaluate(loan, payments, today()); } catch (e) { if (e instanceof LoanError) throw bad(e.message); throw e; }
}
function view(loan, result, detail = false) {
  const { user_id, ...out } = loan;
  const r = { ...result };
  if (!detail) { delete r.charges; delete r.ledger; }
  return { ...out, ...r };
}
async function allLoans(uid) {
  const pays = new Map();
  for (const p of await all('SELECT p.* FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=?', uid)) {
    if (!pays.has(p.loan_id)) pays.set(p.loan_id, []);
    pays.get(p.loan_id).push(p);
  }
  return (await all('SELECT * FROM loans WHERE user_id=? ORDER BY id DESC', uid)).map(l => [l, compute(l, pays.get(l.id) || [])]);
}
const log = async (uid, action, detail) => run('INSERT INTO audit(user_id,action,detail) VALUES(?,?,?)', uid, action, detail);
async function insertLoan(uid, data) {
  await run('UPDATE users SET loan_seq=loan_seq+1 WHERE id=?', uid);
  const code = 'LN-' + String((await get('SELECT loan_seq FROM users WHERE id=?', uid)).loan_seq).padStart(4, '0');
  const row = { ...data, user_id: uid, code };
  const keys = Object.keys(row);
  const r = await run(`INSERT INTO loans(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')}) RETURNING id`, ...Object.values(row));
  return { id: Number(r.lastInsertRowid), code };
}
async function dashboard(uid) {
  const items = await allLoans(uid), date = today();
  const t = {};
  for (const k of ['outstanding', 'interest_paid', 'principal_paid', 'interest_due', 'overdue_amount',
    'total_received', 'fallen', 'fallen_paid', 'beyond_breakeven']) t[k] = items.reduce((s, [, r]) => s + r[k], 0);
  const count = f => items.filter(([l, r]) => f(l, r)).length;
  const outstandingWhere = f => items.filter(([l, r]) => f(l, r)).reduce((s, [, r]) => s + r.outstanding, 0);
  t.disbursed = items.reduce((s, [l]) => s + l.principal, 0);
  t.loans = items.length;
  t.active = count((l, r) => r.status !== 'Closed');
  t.overdue_loans = count((l, r) => r.status === 'Overdue');
  t.broke_even = count((l, r) => r.cover_pct >= 100);
  t.cover_pct = t.disbursed ? pct(t.interest_paid, t.disbursed) : 0;
  for (const d of [30, 90]) t['par' + d] = t.outstanding ? pct(outstandingWhere((l, r) => r.dpd > d), t.outstanding) : 0;
  t.efficiency = t.fallen ? pct(t.fallen_paid, t.fallen) : null;
  t.secured = outstandingWhere(l => l.collateral_type !== 'None');
  const buckets = ['Current', 'SMA-0', 'SMA-1', 'SMA-2', 'NPA'].map(name => ({ name,
    count: count((l, r) => r.bucket === name), outstanding: outstandingWhere((l, r) => r.bucket === name) }));
  const first = date.slice(0, 8) + '01';
  const months = Array.from({ length: 12 }, (_, n) => ({ month: addMonths(first, n - 11).slice(0, 7), given: 0, principal: 0, interest: 0 }));
  const index = new Map(months.map(m => [m.month, m]));
  for (const [l, r] of items) {
    const m = index.get(l.start.slice(0, 7));
    if (m) m.given += l.principal;
    for (const p of r.ledger) {
      const pm = index.get(p.date.slice(0, 7));
      if (pm) { pm.principal += p.to_principal; pm.interest += p.to_interest; }
    }
  }
  return { today: date, totals: t, buckets, months, loans: items.map(([l, r]) => view(l, r)) };
}
async function csvExport(uid) {
  const safe = v => /^[=+\-@\t\r]/.test(String(v)) ? "'" + v : String(v); // stop spreadsheet formula injection
  const cell = v => /[",\r\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  const rs = p => (p / 100).toFixed(2);
  const rows = [['Loan ID', 'Name', 'Phone', 'Principal', 'ROI %', 'ROI basis', 'Start date', 'Next follow-up',
    'Status', 'Days overdue', 'Overdue amount', 'Principal outstanding', 'Interest paid', 'Interest due',
    'Interest cover %', 'Collateral', 'Guarantor', 'Guarantor phone']];
  for (const [l, r] of await allLoans(uid)) {
    rows.push([l.code, safe(l.name), safe(l.phone), rs(l.principal), l.roi, l.period, l.start, l.followup,
      r.status, r.dpd, rs(r.overdue_amount), rs(r.outstanding), rs(r.interest_paid), rs(r.interest_due),
      r.cover_pct, safe(l.collateral_type), safe(l.guarantor_name),
      safe(l.guarantor_phone)]);
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------- API ----------
async function api(req, method, url, body, headers) {
  const ip = req.socket.remoteAddress || '';
  const token = /(?:^|;\s*)sid=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || '')?.[1] || '';
  const setCookie = (value, age) => {
    headers['Set-Cookie'] = `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}` + (flag('COOKIE_SECURE') ? '; Secure' : '');
  };
  const signIn = async uid => {
    const t = crypto.randomBytes(32).toString('base64url');
    await run('DELETE FROM sessions WHERE expires<?', now());
    await run('INSERT INTO sessions VALUES(?,?,?)', tokenHash(t), uid, now() + SESSION_SECONDS);
    setCookie(t, SESSION_SECONDS);
  };
  const is = (m, p) => method === m && url === p;
  const password = v => {
    const pw = String(v ?? '');
    if (pw.length < 8 || pw.length > 128) throw bad('Password must be 8 to 128 characters.');
    return pw;
  };

  if (is('GET', '/api/config')) return { signup: flag('ALLOW_SIGNUP', '1') };
  if (is('POST', '/api/signup')) {
    if (!flag('ALLOW_SIGNUP', '1')) throw new HttpError(403, 'Sign-up is turned off. Ask your provider for an account.');
    const email = text(body, 'email', 120, true, 'Email').toLowerCase();
    if (!EMAIL.test(email)) throw bad('Enter a valid email.');
    const pw = password(body.password);
    const name = text(body, 'name', 100, true, 'Name'), business = text(body, 'business', 100);
    if (await get('SELECT 1 FROM users WHERE email=?', email)) throw new HttpError(409, 'An account with this email already exists.');
    const r = await run('INSERT INTO users(name,business,email,password) VALUES(?,?,?,?) RETURNING id', name, business, email, hashPassword(pw));
    await signIn(Number(r.lastInsertRowid));
    return { ok: true };
  }
  if (is('POST', '/api/login')) {
    const email = text(body, 'email', 120, true, 'Email').toLowerCase();
    const key = ip + '|' + email;
    const recent = (FAILS.get(key) || []).filter(t => t > now() - 900);
    if (recent.length >= 5) throw new HttpError(429, 'Too many attempts. Try again in 15 minutes.');
    const u = await get('SELECT * FROM users WHERE email=?', email);
    const ok = checkPassword(String(body.password ?? '').slice(0, 128), u ? u.password : DUMMY_HASH);
    if (!(u && ok)) {
      FAILS.set(key, [...recent, now()]);
      throw new HttpError(401, 'Wrong email or password.');
    }
    FAILS.delete(key);
    await signIn(u.id);
    return { ok: true };
  }

  // Everything below needs a valid session.
  const user = token ? await get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?', tokenHash(token), now()) : null;
  if (!user) throw new HttpError(401, 'Please sign in.');
  const uid = user.id;

  if (is('GET', '/api/me')) return { name: user.name, business: user.business, email: user.email };
  if (is('POST', '/api/logout')) {
    await run('DELETE FROM sessions WHERE token=?', tokenHash(token));
    setCookie('', 0);
    return { ok: true };
  }
  if (is('POST', '/api/password')) {
    if (!checkPassword(String(body.old ?? '').slice(0, 128), user.password)) throw bad('Current password is wrong.');
    await run('UPDATE users SET password=? WHERE id=?', hashPassword(password(body.new)), uid);
    await run('DELETE FROM sessions WHERE user_id=?', uid);
    await signIn(uid);
    await log(uid, 'Password changed', '');
    return { ok: true };
  }
  if (is('GET', '/api/dashboard')) return await dashboard(uid);
  if (is('GET', '/api/activity')) return await all('SELECT at,action,detail FROM audit WHERE user_id=? ORDER BY id DESC LIMIT 100', uid);
  if (is('GET', '/api/export.csv')) {
    headers['Content-Disposition'] = `attachment; filename="loans-${today()}.csv"`;
    return await csvExport(uid);
  }
  if (is('POST', '/api/demo')) {
    if (await get('SELECT 1 FROM loans WHERE user_id=?', uid)) throw bad('Sample data can only be added to an empty account.');
    for (const [data, pays] of demo.build(today())) {
      const { id } = await insertLoan(uid, cleanLoan(data));
      for (const [date, rupees] of pays) {
        await run('INSERT INTO payments(loan_id,date,amount,kind,mode,note) VALUES(?,?,?,?,?,?) RETURNING id', id, date, rupees * 100, 'auto', 'UPI', 'Sample');
      }
    }
    await log(uid, 'Sample data added', '');
    return { ok: true };
  }
  if (is('DELETE', '/api/demo')) {
    await run('DELETE FROM loans WHERE user_id=? AND notes=?', uid, demo.MARK);
    await log(uid, 'Sample data removed', '');
    return { ok: true };
  }
  if (is('POST', '/api/loans')) {
    const data = cleanLoan(body);
    const { id, code } = await insertLoan(uid, data);
    await log(uid, 'Loan created', `${code} ${data.name} Rs ${(data.principal / 100).toFixed(2)}`);
    return { id };
  }

  const m = /^\/api\/loans\/(\d{1,12})(\/payments(?:\/(\d{1,12}))?)?$/.exec(url);
  if (m) {
    const loan = await getLoan(uid, Number(m[1]));
    const lid = loan.id;
    const describe = p => `${loan.code} Rs ${(p.amount / 100).toFixed(2)} on ${p.date}`;
    if (!m[2]) {
      if (method === 'GET') return view(loan, compute(loan, await getPayments(lid)), true);
      if (method === 'PUT') {
        const data = cleanLoan(body), pays = await getPayments(lid);
        if (pays.some(p => p.date < data.start)) throw bad('A payment is dated before this start date.');
        compute({ ...loan, ...data }, pays);
        await run(`UPDATE loans SET ${Object.keys(data).map(k => k + '=?').join(',')} WHERE id=? AND user_id=?`, ...Object.values(data), lid, uid);
        await log(uid, 'Loan edited', loan.code);
        return { ok: true };
      }
      if (method === 'DELETE') {
        await run('DELETE FROM loans WHERE id=? AND user_id=?', lid, uid);
        await log(uid, 'Loan deleted', `${loan.code} ${loan.name}`);
        return { ok: true };
      }
    } else if (!m[3] && method === 'POST') {
      const d = day(body.date, 'Payment date');
      if (d > today() || d < loan.start) throw bad('Payment date must be between the start date and today.');
      const p = { date: d, amount: money(body, 'amount', 'Amount'), kind: choice(body, 'kind', ['auto', 'principal', 'interest']),
        mode: text(body, 'mode', 30) || 'Cash', note: text(body, 'note', 200) };
      const r = await run('INSERT INTO payments(loan_id,date,amount,kind,mode,note) VALUES(?,?,?,?,?,?) RETURNING id', lid, p.date, p.amount, p.kind, p.mode, p.note);
      compute(loan, await getPayments(lid)); // throws and rolls back if invalid
      await log(uid, 'Payment added', describe(p));
      return { id: Number(r.lastInsertRowid) };
    } else if (m[3] && method === 'DELETE') {
      const p = await get('SELECT * FROM payments WHERE id=? AND loan_id=?', Number(m[3]), lid);
      if (!p) throw new HttpError(404, 'Payment not found.');
      await run('DELETE FROM payments WHERE id=?', p.id);
      compute(loan, await getPayments(lid));
      await log(uid, 'Payment deleted', describe(p));
      return { ok: true };
    }
  }
  throw new HttpError(404, 'Not found.');
}

// ---------- HTTP ----------
const TYPES = { 'index.html': 'text/html', 'app.js': 'text/javascript', 'app.css': 'text/css' };

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => { size += c.length; if (size <= 20000) chunks.push(c); });
    req.on('end', () => size > 20000 ? reject(new HttpError(413, 'Request too large.')) : resolve(Buffer.concat(chunks).toString()));
    req.on('error', reject);
  });
}

async function handle(req, res) {
  const method = req.method, url = req.url.split('?')[0];
  const headers = {
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  };
  if (flag('COOKIE_SECURE')) headers['Strict-Transport-Security'] = 'max-age=31536000';
  let status = 200, type = 'application/json', payload;
  try {
    if (!url.startsWith('/api/')) {
      const name = url === '/' ? 'index.html' : url.slice(1);
      if (method !== 'GET' || !Object.hasOwn(TYPES, name)) throw new HttpError(404, 'Not found.');
      type = TYPES[name];
      payload = fs.readFileSync(path.join(__dirname, 'static', name));
    } else {
      let body = {};
      if (method !== 'GET') {
        // CSRF protection: custom header (needs same origin) plus an Origin check.
        const origin = req.headers.origin;
        let sameOrigin = true;
        if (origin) { try { sameOrigin = new URL(origin).host === req.headers.host; } catch { sameOrigin = false; } }
        if (req.headers['x-app'] !== 'lendledger' || !sameOrigin) throw new HttpError(403, 'Request blocked.');
        const raw = await readBody(req);
        try { body = JSON.parse(raw || '{}'); } catch { body = null; }
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('Invalid request.');
      }
      await dbReady;
      let result;
      try {
        result = await db.transaction(() => api(req, method, url, body, headers));
      } catch (e) {
        delete headers['Set-Cookie'];
        throw e;
      }
      if (typeof result === 'string') { type = 'text/csv'; payload = '﻿' + result; }
      else payload = JSON.stringify(result);
    }
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    status = e instanceof HttpError ? e.status : 500;
    type = 'application/json';
    payload = JSON.stringify({ error: status === 500 ? 'Something went wrong.' : e.message });
  }
  headers['Content-Type'] = type + '; charset=utf-8';
  headers['Content-Length'] = Buffer.byteLength(payload);
  res.writeHead(status, headers);
  res.end(payload);
}

const server = http.createServer((req, res) => handle(req, res).catch(e => { console.error(e); res.destroy(); }));

if (require.main === module) {
  const host = process.env.HOST || '127.0.0.1', port = Number(process.env.PORT || 8000);
  server.on('error', e => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Close the other window running the app.` : e.message);
    process.exit(1);
  });
  dbReady.then(() => {
    server.listen(port, host, () => console.log(`LendLedger is running at http://${host}:${port}   (Ctrl+C to stop)`));
  }).catch(e => {
    console.error('Database initialization failed:', e.message);
    process.exit(1);
  });
}
module.exports = { server, db };
