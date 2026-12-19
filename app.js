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
const ASSISTANT_LIMITS = new Map();
const DUMMY_HASH = hashPassword('not-a-real-password');
const db = open();
const dbReady = db.init();

const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10); // India time
// Bank cash ledger cutover: count actual receipts and daily transactions from this date onward.
const BANK_LEDGER_START_DATE = '2026-12-02';
// From this date onward, new loans given and money allocations (lend / savings) also move the bank balance.
// Older records are intentionally NOT counted, so existing balances stay exactly as they are.
const FULL_LEDGER_START_DATE = /^\d{4}-\d{2}-\d{2}$/.test(process.env.FULL_LEDGER_START_DATE || '') ? process.env.FULL_LEDGER_START_DATE : '2026-12-15';
const DAILY_CATEGORIES = ['Lend','Interest','Principal received','Savings / RD','Salary / Income','Business','Transfer','Cash withdrawal','Bills & Utilities','Rent','Internet','Electricity','Water','Mobile recharge','Groceries','Food & Dining','Zomato / Swiggy','Fuel','Travel','Shopping','Medical','Insurance','EMI / Loan repayment','Education','Entertainment','Subscriptions','Repairs & Maintenance','Taxes','Donation','Other'];
const flag = (name, def = '0') => (process.env[name] ?? def) === '1';
const now = () => Math.floor(Date.now() / 1000);
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
const base32 = bytes => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, value = 0, out = '';
  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += alphabet[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += alphabet[(value << (5 - bits)) & 31];
  return out;
};
function unbase32(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, value = 0; const out = [];
  for (const ch of String(s).toUpperCase().replace(/=+$/,'')) { const n = alphabet.indexOf(ch); if (n < 0) throw bad('Invalid authenticator secret.'); value = (value << 5) | n; bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function totpKey() {
  const raw = String(process.env.TOTP_ENCRYPTION_KEY || '').trim();
  if (!/^[a-fA-F0-9]{64}$/.test(raw)) throw new HttpError(503, 'Two-step verification is not configured yet. Set TOTP_ENCRYPTION_KEY in the app environment.');
  return Buffer.from(raw, 'hex');
}
function encryptTotp(secret) {
  const key = totpKey(), iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return `v1.${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${encrypted.toString('hex')}`;
}
function decryptTotp(value) {
  const [version, ivHex, tagHex, dataHex] = String(value || '').split('.');
  if (version !== 'v1' || !ivHex || !tagHex || !dataHex) throw new Error('Invalid encrypted authenticator secret');
  const decipher = crypto.createDecipheriv('aes-256-gcm', totpKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}
function totp(secret, at = Date.now()) {
  const counter = Math.floor(at / 30000), buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(buf).digest();
  const offset = h[h.length - 1] & 15;
  const n = (h.readUInt32BE(offset) & 0x7fffffff) % 1000000;
  return String(n).padStart(6, '0');
}
function verifyTotp(secret, code) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const t = Date.now();
  for (const shift of [-30000, 0, 30000]) {
    const expected = totp(secret, t + shift);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return true;
  }
  return false;
}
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
// Normalise a stored creation time (SQLite 'YYYY-MM-DD HH:MM:SS', Postgres '... +00' or ISO) to a UTC ISO string.
function entryTime(c) {
  let v = String(c || '').trim();
  if (!v) return '';
  v = v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00');
  if (!/[zZ]$|[+-]\d\d:\d\d$/.test(v)) v += 'Z';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}
async function getBankLiveBalance(uid, bankName) {
  const bank = String(bankName || 'CASH').trim().toUpperCase();
  const configured = await all('SELECT bank_name,saving_type,baseline_balance FROM finance_banks WHERE user_id=? ORDER BY id', uid);
  const bankRows = configured.filter(x => String(x.bank_name || '').trim().toUpperCase() === bank);
  const baselineRow = bankRows.find(x => !String(x.saving_type || '').trim()) || bankRows[0];
  let balance = Number(baselineRow?.baseline_balance || 0);
  const daily = await all("SELECT amount,type FROM daily_transactions WHERE user_id=? AND date>=? AND UPPER(COALESCE(NULLIF(bank_name,''),'CASH'))=?", uid, BANK_LEDGER_START_DATE, bank);
  for (const x of daily) balance += x.type === 'credit' ? Number(x.amount) : -Number(x.amount);
  // Cash position reflects daily CR/DR entries and payments actually received.
  // Loan principal and portfolio allocations belong to allocation reporting, not cash events.
  const borrowerPayments = await all("SELECT p.amount FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=? AND p.date>=? AND UPPER(COALESCE(NULLIF(p.bank_name,''),l.bank_name,'CASH'))=?", uid, BANK_LEDGER_START_DATE, bank);
  for (const x of borrowerPayments) balance += Number(x.amount);
  const lenderPayments = await all("SELECT p.amount FROM money_allocation_payments p JOIN money_allocations a ON a.id=p.allocation_id AND a.user_id=p.user_id WHERE p.user_id=? AND p.date>=? AND a.money_type='Lend' AND UPPER(COALESCE(NULLIF(p.bank_name,''),a.bank_name,'CASH'))=?", uid, BANK_LEDGER_START_DATE, bank);
  for (const x of lenderPayments) balance += Number(x.amount);
  // New loans given (money going out) and new allocations, dated on/after FULL_LEDGER_START_DATE.
  const givenLoans = await all("SELECT principal FROM loans WHERE user_id=? AND start>=? AND UPPER(COALESCE(NULLIF(bank_name,''),'CASH'))=?", uid, FULL_LEDGER_START_DATE, bank);
  for (const x of givenLoans) balance -= Number(x.principal);
  const allocRows = await all("SELECT amount,transaction_type FROM money_allocations WHERE user_id=? AND date>=? AND UPPER(COALESCE(NULLIF(bank_name,''),'CASH'))=?", uid, FULL_LEDGER_START_DATE, bank);
  for (const x of allocRows) balance += x.transaction_type === 'credit' ? Number(x.amount) : -Number(x.amount);
  return balance;
}
// Father's joint accounts: loans can be tagged to them, but they are never part of this ledger's bank balances.
const JOINT_BANKS = ['ICICI JOINT', 'SBI JOINT'];
const LOAN_BANKS = ['SBI', 'KOTAK', 'ICICI', 'AXIS', 'CASH', 'BOB', 'HDFC', ...JOINT_BANKS];
const isJointBank = b => JOINT_BANKS.includes(String(b || '').trim().toUpperCase());
const OWNER_EMAILS = (String(process.env.FULL_ACCESS_EMAILS || '').trim() || 'bharatsahas01@gmail.com').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
const isOwnerEmail = email => OWNER_EMAILS.includes(String(email || '').trim().toLowerCase());
const ALL_BANKS = ['SBI', 'KOTAK', 'ICICI', 'AXIS', 'CASH', 'BOB', 'HDFC'];
const LIMITED_BANKS = ['SBI', 'BOB', 'HDFC', 'AXIS'];
async function requireBankFunds(uid, bankName, amount, purpose) {
  if (isJointBank(bankName)) return;
  // Only the owner keeps opening balances; other accounts do not have their balances enforced.
  const who = await get('SELECT email FROM users WHERE id=?', uid);
  if (!isOwnerEmail(who?.email)) return;
  const available = await getBankLiveBalance(uid, bankName);
  if (amount > available) {
    const display = (Math.max(0, available) / 100).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2});
    throw bad('Insufficient ' + String(bankName || 'CASH').toUpperCase() + ' balance. Available: ₹' + display + '. ' + purpose + ' exceeds the available balance.');
  }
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
    daily_interest_enabled: d.daily_interest_enabled === undefined ? 1 : (['true','1','on','yes'].includes(String(d.daily_interest_enabled).toLowerCase()) ? 1 : 0),
    bank_name: choice(d, 'bank_name', LOAN_BANKS),
    money_type: choice(d, 'money_type', ['Interest','Lend','Saving']),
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
function compute(loan, payments, asOf = today()) {
  try { return evaluate(loan, payments, asOf); } catch (e) { if (e instanceof LoanError) throw bad(e.message); throw e; }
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
const log = async (uid, action, detail) => run('INSERT INTO audit(user_id,at,action,detail) VALUES(?,?,?,?)', uid, new Date().toISOString(), action, detail);
async function insertLoan(uid, data) {
  await run('UPDATE users SET loan_seq=loan_seq+1 WHERE id=?', uid);
  const code = 'LN-' + String((await get('SELECT loan_seq FROM users WHERE id=?', uid)).loan_seq).padStart(4, '0');
  const row = { ...data, user_id: uid, code, created: new Date().toISOString() };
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
  const received = {}; // interest actually received, by month, for all time
  for (const [, r] of items) for (const p of r.ledger) {
    if (p.to_interest) received[p.date.slice(0, 7)] = (received[p.date.slice(0, 7)] || 0) + p.to_interest;
  }
  // Monthly scheduled interest vs actual interest allocated to payments in that month.
  // Include loan-level rows so the dashboard can drill into individual shortfalls.
  const comparisonPayments = await all('SELECT p.* FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=? ORDER BY p.date,p.id', uid);
  const comparisonPaymentMap = new Map();
  for (const p of comparisonPayments) {
    if (!comparisonPaymentMap.has(p.loan_id)) comparisonPaymentMap.set(p.loan_id, []);
    comparisonPaymentMap.get(p.loan_id).push(p);
  }
  const interestComparison = months.map(m => {
    const [year, month] = m.month.split('-').map(Number);
    const monthEnd = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    const byLoan = items.map(([l, r]) => {
      // Evaluate through month-end so future scheduled charge dates in the current month
      // are included too; payments after that month are excluded from the expected figure.
      const paymentsAtMonthEnd = (comparisonPaymentMap.get(l.id) || []).filter(p => p.date <= monthEnd && p.date <= date);
      const accrueThrough = monthEnd < date ? monthEnd : date;
      const monthResult = evaluate(l, paymentsAtMonthEnd, monthEnd, accrueThrough);
      // Include carried unpaid interest and daily late accrual from earlier due dates.
      // Expected = interest collected during this month + all interest still unpaid
      // at month-end, so a missed prior month rolls into the current month's obligation.
      const collected = monthResult.ledger.filter(p => p.date.slice(0, 7) === m.month).reduce((sum, p) => sum + p.to_interest, 0);
      // Monthly expected includes every scheduled charge in the selected month,
      // including due dates later this month. Late accrual itself remains capped
      // at the actual current date via accrueThrough above.
      const unpaidCharges = monthResult.charges.filter(c => c.due <= monthEnd && c.unpaid > 0);
      const unpaidAtMonthEnd = unpaidCharges.reduce((sum, c) => sum + c.unpaid, 0);
      const dueDate = unpaidCharges.map(c => c.due).sort()[0] || null;
      const expected = collected + unpaidAtMonthEnd;
      return { id: l.id, code: l.code, name: l.name, phone: l.phone, expected, collected, shortfall: Math.max(expected - collected, 0), due_date: dueDate };
    }).filter(x => x.expected > 0 || x.collected > 0);
    const expected = byLoan.reduce((sum, x) => sum + x.expected, 0);
    const collected = byLoan.reduce((sum, x) => sum + x.collected, 0);
    return { month: m.month, expected, collected, pending: Math.max(expected - collected, 0),
      collection_pct: expected ? pct(Math.min(collected, expected), expected) : 0, loans: byLoan };
  });
  for (const [l, r] of items) {
    const m = index.get(l.start.slice(0, 7));
    if (m) m.given += l.principal;
    for (const p of r.ledger) {
      const pm = index.get(p.date.slice(0, 7));
      if (pm) { pm.principal += p.to_principal; pm.interest += p.to_interest; }
    }
  }
  return { today: date, totals: t, buckets, months, received, interestComparison, loans: items.map(([l, r]) => view(l, r)) };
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

// Interest that must come with a payment: all billed unpaid interest, and for a payment that
// closes the loan, this month's interest as well.
function quote(loan, payments, date, principal) {
  const s = compute(loan, payments.filter(p => p.date <= date), date);
  const closing = principal > 0 && principal >= s.outstanding;
  const after = Math.max(s.outstanding - principal, 0);
  return {
    outstanding: s.outstanding, month_interest: s.month_interest, interest_due: s.interest_due,
    current_unbilled: s.current_unbilled, closing, after,
    after_month_interest: after ? evaluate({ ...loan, principal: loan.method === 'flat' ? loan.principal : after }, [], loan.start).month_interest : 0,
    required: principal > 0 ? s.interest_due + (closing ? (s.current_unbilled || (s.interest_due ? 0 : s.month_interest)) : 0) : 0,
  };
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
    if (u.totp_enabled) {
      const challenge = crypto.randomBytes(32).toString('base64url');
      await run('DELETE FROM login_challenges WHERE expires<? OR user_id=?', now(), u.id);
      await run('INSERT INTO login_challenges(token,user_id,expires,attempts) VALUES(?,?,?,0)', tokenHash(challenge), u.id, now() + 300);
      return { ok: true, twoFactorRequired: true, challenge };
    }
    await signIn(u.id);
    return { ok: true };
  }
  if (is('POST', '/api/login/verify')) {
    const challenge = text(body, 'challenge', 100, true, 'Login challenge');
    const key = tokenHash(challenge);
    // Wrong tries must be saved, so these errors commit the transaction instead of rolling it back.
    const reject = (status, message) => Object.assign(new HttpError(status, message), { commit: true });
    const ch = await get('SELECT c.*,u.totp_secret,u.totp_enabled FROM login_challenges c JOIN users u ON u.id=c.user_id WHERE c.token=?', key);
    if (!ch || ch.expires < now() || !ch.totp_enabled || ch.attempts >= 5) {
      await run('DELETE FROM login_challenges WHERE token=?', key);
      throw reject(401, 'Login verification expired. Sign in again.');
    }
    // Per-account limit, so signing in again does not give unlimited new tries.
    const otpKey = 'otp|' + ch.user_id;
    const wrong = (FAILS.get(otpKey) || []).filter(t => t > now() - 900);
    if (wrong.length >= 10) throw new HttpError(429, 'Too many wrong codes. Try again in 15 minutes.');
    // Count the try in one step, so parallel requests cannot pass the limit of 5.
    const counted = await run('UPDATE login_challenges SET attempts=attempts+1 WHERE token=? AND attempts<5 RETURNING attempts', key);
    if (!counted.rowCount) throw reject(401, 'Login verification expired. Sign in again.');
    let valid = false;
    try { valid = verifyTotp(decryptTotp(ch.totp_secret), body.code); } catch { valid = false; }
    if (!valid) {
      FAILS.set(otpKey, [...wrong, now()]);
      throw reject(401, 'Incorrect authenticator code.');
    }
    FAILS.delete(otpKey);
    await run('DELETE FROM login_challenges WHERE token=?', key);
    await signIn(ch.user_id);
    return { ok: true };
  }

  // Everything below needs a valid session.
  const user = token ? await get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?', tokenHash(token), now()) : null;
  if (!user) throw new HttpError(401, 'Please sign in.');
  const uid = user.id;
  // Unified feature access: every authenticated account has the same app features.
  // Records remain scoped to the signed-in user in every data query.
  const access = { dailyTransactions: true, finance: true };
  // Full feature set only for the owner account(s). Other accounts see a limited screen set (display only:
  // every record and calculation stays scoped to, and computed for, the signed-in user exactly as before).
  // Owner: Bharatsahas01@gmail.com (override with FULL_ACCESS_EMAILS, comma separated).
  access.full = isOwnerEmail(user.email);

  if (is('POST', '/api/assistant/chat')) {
    const apiKey = String(process.env.OPENAI_API_KEY || '').trim();
    if (!apiKey) throw new HttpError(503, 'AI assistant is not configured yet. Add OPENAI_API_KEY in the hosting environment.');
    const recent = (ASSISTANT_LIMITS.get(uid) || []).filter(t => t > now() - 60);
    if (recent.length >= 12) throw new HttpError(429, 'Please wait a moment before sending another message.');
    const messages = Array.isArray(body.messages) ? body.messages.slice(-12) : [];
    if (!messages.length || messages.length > 12) throw bad('Send a message to the assistant.');
    const safeMessages = messages.map(m => {
      if (!m || !['user','assistant'].includes(m.role)) throw bad('Invalid chat message.');
      const content = String(m.content || '').trim();
      if (!content || content.length > 3000) throw bad('Each message must be 1 to 3,000 characters.');
      return { role: m.role, content };
    });
    if (safeMessages[safeMessages.length - 1].role !== 'user') throw bad('The latest message must be from you.');
    ASSISTANT_LIMITS.set(uid, [...recent, now()]);
    let response;
    try {
      response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: String(process.env.OPENAI_MODEL || 'gpt-4o-mini').trim(),
          temperature: 0.3,
          max_tokens: 700,
          messages: [
            { role: 'system', content: 'You are the LendLedger assistant. Help explain lending records, app navigation, and general finance concepts clearly. You do not have access to the user’s private ledger or database unless information is explicitly included in this conversation. Never claim to have changed records, sent reminders, or performed transactions. For calculations, show assumptions and ask for missing inputs. Do not request passwords, OTPs, API keys, or other secrets.' },
            ...safeMessages
          ]
        }),
        signal: AbortSignal.timeout(25000)
      });
    } catch {
      throw new HttpError(502, 'The AI service could not be reached. Please try again.');
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error('Assistant provider error:', response.status, result.error?.type || 'unknown');
      throw new HttpError(response.status === 429 ? 429 : 502, response.status === 429 ? 'AI usage limit reached. Please try again later.' : 'The AI service returned an error. Please try again.');
    }
    const answer = String(result.choices?.[0]?.message?.content || '').trim();
    if (!answer) throw new HttpError(502, 'The assistant returned an empty response.');
    return { reply: answer };
  }

  if (is('GET', '/api/2fa/status')) return { enabled: !!user.totp_enabled, pending: !!user.totp_pending_secret && user.totp_pending_expires > now() };
  if (is('POST', '/api/2fa/setup')) {
    if (user.totp_enabled) throw bad('Two-step verification is already enabled.');
    const secret = base32(crypto.randomBytes(20));
    const encrypted = encryptTotp(secret);
    await run('UPDATE users SET totp_pending_secret=?,totp_pending_expires=? WHERE id=?', encrypted, now() + 600, uid);
    const issuer = 'LendLedger', label = encodeURIComponent(`${issuer}:${user.email}`);
    const uri = `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
    return { secret, uri, expiresIn: 600 };
  }
  if (is('POST', '/api/2fa/enable')) {
    if (user.totp_enabled) throw bad('Two-step verification is already enabled.');
    if (!user.totp_pending_secret || user.totp_pending_expires < now()) throw bad('Setup expired. Start setup again.');
    let secret;
    try { secret = decryptTotp(user.totp_pending_secret); } catch { throw new HttpError(503, 'Could not read the pending authenticator setup. Restart setup.'); }
    if (!verifyTotp(secret, body.code)) throw bad('Incorrect authenticator code.');
    await run('UPDATE users SET totp_secret=totp_pending_secret,totp_pending_secret=?,totp_pending_expires=0,totp_enabled=? WHERE id=?', '', (db.isPostgres ? true : 1), uid);
    await log(uid, 'Two-step verification enabled', 'Authenticator app');
    return { ok: true };
  }
  if (is('POST', '/api/2fa/disable')) {
    if (!user.totp_enabled) throw bad('Two-step verification is not enabled.');
    if (!checkPassword(String(body.password ?? '').slice(0, 128), user.password)) throw bad('Password is incorrect.');
    let secret;
    try { secret = decryptTotp(user.totp_secret); } catch { throw new HttpError(503, 'Could not read the authenticator secret.'); }
    if (!verifyTotp(secret, body.code)) throw bad('Incorrect authenticator code.');
    await run('UPDATE users SET totp_secret=?,totp_pending_secret=?,totp_pending_expires=0,totp_enabled=? WHERE id=?', '', '', (db.isPostgres ? false : 0), uid);
    await run('DELETE FROM login_challenges WHERE user_id=?', uid);
    await log(uid, 'Two-step verification disabled', 'Authenticator app');
    return { ok: true };
  }

  if (is('GET', '/api/me')) return { name: user.name, business: user.business, email: user.email, access: { dailyTransactions: access.dailyTransactions, finance: access.finance, full: access.full } };
  if (is('POST', '/api/logout')) {
    await run('DELETE FROM sessions WHERE token=?', tokenHash(token));
    setCookie('', 0);
    return { ok: true };
  }
  if (is('POST', '/api/password')) {
    if (!checkPassword(String(body.old ?? '').slice(0, 128), user.password)) throw bad('Current password is wrong.');
    await run('UPDATE users SET password=? WHERE id=?', hashPassword(password(body.new)), uid);
    await run('DELETE FROM sessions WHERE user_id=?', uid);
    await run('DELETE FROM login_challenges WHERE user_id=?', uid);
    await signIn(uid);
    await log(uid, 'Password changed', '');
    return { ok: true };
  }
  if (is('GET', '/api/money-allocations')) {
    return await all(`SELECT a.id,a.name,a.phone,a.amount,a.date,a.bank_name,a.money_type,a.transaction_type,a.saving_type,
      CASE WHEN a.money_type='Lend' THEN COALESCE((SELECT SUM(p.amount) FROM money_allocation_payments p WHERE p.user_id=a.user_id AND p.allocation_id=a.id),0) ELSE 0 END AS received,
      CASE WHEN a.money_type='Lend' THEN a.amount-COALESCE((SELECT SUM(p.amount) FROM money_allocation_payments p WHERE p.user_id=a.user_id AND p.allocation_id=a.id),0) ELSE 0 END AS pending
      FROM money_allocations a WHERE a.user_id=? ORDER BY a.date DESC,a.id DESC`, uid);
  }
  if (is('GET', '/api/money-allocation-payments')) {
    return await all(`SELECT p.id,p.allocation_id,p.amount,p.date,
      COALESCE(NULLIF(p.bank_name,''),a.bank_name,'CASH') AS bank_name,
      a.name,a.phone,a.amount AS allocated_amount
      FROM money_allocation_payments p
      JOIN money_allocations a ON a.id=p.allocation_id AND a.user_id=p.user_id
      WHERE p.user_id=? AND a.money_type='Lend'
      ORDER BY p.date DESC,p.id DESC`, uid);
  }
  if (method === 'DELETE' && url.startsWith('/api/money-allocation-payments/')) {
    const paymentId = Number(url.slice('/api/money-allocation-payments/'.length));
    if (!Number.isSafeInteger(paymentId) || paymentId < 1) throw bad('Invalid payment ID.');
    const payment = await get(`SELECT p.id,p.amount,p.date,a.name
      FROM money_allocation_payments p
      JOIN money_allocations a ON a.id=p.allocation_id AND a.user_id=p.user_id
      WHERE p.id=? AND p.user_id=? AND a.money_type='Lend'`, paymentId, uid);
    if (!payment) throw new HttpError(404, 'Lending payment not found.');
    await run('DELETE FROM money_allocation_payments WHERE id=? AND user_id=?', paymentId, uid);
    await log(uid, 'Lending recovery payment deleted', payment.name + ' · Rs ' + (Number(payment.amount)/100).toFixed(2) + ' · ' + payment.date);
    return { ok:true };
  }
  const allocationPaymentPrefix = '/api/money-allocations/';
  if (url.startsWith(allocationPaymentPrefix) && url.endsWith('/payments')) {
    const allocationId = Number(url.slice(allocationPaymentPrefix.length, -'/payments'.length));
    if (!Number.isSafeInteger(allocationId) || allocationId < 1) throw bad('Invalid allocation ID.');
    const allocation = await get('SELECT id,name,amount,bank_name,money_type FROM money_allocations WHERE id=? AND user_id=?', allocationId, uid);
    if (!allocation) throw new HttpError(404, 'Allocation not found.');
    if (allocation.money_type !== 'Lend' && method === 'POST') throw bad('Savings allocations are investments and do not accept recovery payments.');
    if (method === 'GET') return await all('SELECT id,amount,date FROM money_allocation_payments WHERE allocation_id=? AND user_id=? ORDER BY date DESC,id DESC', allocationId, uid);
    if (method === 'POST') {
      const date = day(body.date, 'Payment date');
      const receivedRow = await get('SELECT COALESCE(SUM(amount),0) AS received FROM money_allocation_payments WHERE allocation_id=? AND user_id=?', allocationId, uid);
      const pending = Number(allocation.amount) - Number(receivedRow.received || 0);
      if (pending <= 0) throw bad('This allocation is already fully paid.');
      const fullyPaid = body.fully_paid === true || body.fully_paid === 'true';
      const amount = fullyPaid ? pending : money(body, 'amount', 'Payment amount');
      if (amount > pending) throw bad('Payment cannot exceed the remaining balance of Rs ' + (pending/100).toFixed(2) + '.');
      const bank_name = body.bank_name === undefined ? allocation.bank_name : choice(body, 'bank_name', ALL_BANKS);
      await run('INSERT INTO money_allocation_payments(user_id,allocation_id,amount,date,bank_name,created) VALUES(?,?,?,?,?,?)', uid, allocationId, amount, date, bank_name, new Date().toISOString());
      await log(uid, 'Lending allocation payment received', allocation.name + ' · Rs ' + (amount/100).toFixed(2));
      return { ok:true, received:Number(receivedRow.received||0)+amount, pending:pending-amount };
    }
  }
  if (is('POST', '/api/money-allocations')) {
    const name = text(body, 'name', 100, true, 'Name');
    const phoneValue = phone(body, 'phone', 'Phone', false);
    const amount = money(body, 'amount', 'Amount');
    const date = day(body.date, 'Date');
    const bank_name = choice(body, 'bank_name', ALL_BANKS);
    const money_type = choice(body, 'money_type', ['Lend','Saving']);
    const transaction_type = money_type === 'Lend' ? choice(body, 'transaction_type', ['credit','debit']) : 'debit';
    const saving_type = money_type === 'Saving' ? text(body, 'saving_type', 60, true, 'Investment type') : '';
    if (transaction_type === 'debit') await requireBankFunds(uid, bank_name, amount, money_type === 'Saving' ? 'This savings allocation' : 'This lending debit');
    const result = await run('INSERT INTO money_allocations(user_id,name,phone,amount,date,bank_name,money_type,transaction_type,saving_type,created) VALUES(?,?,?,?,?,?,?,?,?,?) RETURNING id', uid, name, phoneValue, amount, date, bank_name, money_type, transaction_type, saving_type, new Date().toISOString());
    await log(uid, 'Money allocation added', name + ' · ' + money_type + ' · ' + bank_name + ' · Rs ' + (amount / 100).toFixed(2));
    return { id: Number(result.lastInsertRowid) };
  }
  const allocationDeletePrefix = '/api/money-allocations/';
  if (method === 'PUT' && url.startsWith(allocationDeletePrefix)) {
    const allocationId = Number(url.slice(allocationDeletePrefix.length));
    if (!Number.isSafeInteger(allocationId) || allocationId < 1) throw bad('Invalid allocation ID.');
    const existing = await get('SELECT id,name,amount,date,bank_name,money_type,saving_type,transaction_type FROM money_allocations WHERE id=? AND user_id=?', allocationId, uid);
    if (!existing) throw new HttpError(404, 'Record not found.');
    const isLend = existing.money_type === 'Lend';
    const name = text(body, 'name', 100, true, 'Name');
    const phoneValue = phone(body, 'phone', 'Phone', false);
    const amount = money(body, 'amount', 'Amount');
    const date = day(body.date, 'Date');
    const bank_name = choice(body, 'bank_name', ALL_BANKS);
    const saving_type = isLend ? existing.saving_type : text(body, 'saving_type', 60, true, 'Investment type');
    if (isLend) {
      const got = await get('SELECT COALESCE(SUM(amount),0) AS t FROM money_allocation_payments WHERE allocation_id=? AND user_id=?', allocationId, uid);
      if (amount < Number(got.t)) throw bad('Amount cannot be less than what has already been received (₹' + (Number(got.t) / 100).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2}) + ').');
    }
    if ((!isLend || existing.transaction_type === 'debit') && date >= FULL_LEDGER_START_DATE) {
      let available = await getBankLiveBalance(uid, bank_name);
      if (bank_name === existing.bank_name && existing.date >= FULL_LEDGER_START_DATE) available += Number(existing.amount);
      if (amount > available) {
        const display = (Math.max(0, available) / 100).toLocaleString('en-IN', {minimumFractionDigits:2, maximumFractionDigits:2});
        throw bad('Insufficient ' + bank_name + ' balance. Available for this edit: ₹' + display + '.');
      }
    }
    await run('UPDATE money_allocations SET name=?,phone=?,amount=?,date=?,bank_name=?,saving_type=? WHERE id=? AND user_id=? AND money_type=?',
      name, phoneValue, amount, date, bank_name, saving_type, allocationId, uid, existing.money_type);
    await log(uid, isLend ? 'Lending record edited' : 'Savings allocation edited', name + ' · ' + bank_name + ' · Rs ' + (amount/100).toFixed(2));
    return { ok:true };
  }
  if (method === 'DELETE' && url.startsWith(allocationDeletePrefix)) {
    const allocationId = Number(url.slice(allocationDeletePrefix.length));
    if (!Number.isSafeInteger(allocationId) || allocationId < 1) throw bad('Invalid allocation ID.');
    const result = await run('DELETE FROM money_allocations WHERE id=? AND user_id=?', allocationId, uid);
    if (!result.rowCount) throw new HttpError(404, 'Allocation not found.');
    await log(uid, 'Money allocation deleted', String(allocationId));
    return { ok: true };
  }
  if (is('GET', '/api/dashboard')) return await dashboard(uid);
  if (is('GET', '/api/finance-overview')) {
    const configured = await all('SELECT id,bank_name,saving_type,baseline_balance,total_disbursed,total_recovered FROM finance_banks WHERE user_id=? ORDER BY id', uid);
    const daily = await all("SELECT id,date,name,phone,amount,type,COALESCE(NULLIF(bank_name,''),'CASH') AS bank_name,category,note,created FROM daily_transactions WHERE user_id=? AND date>=? ORDER BY date DESC,id DESC", uid, BANK_LEDGER_START_DATE);
    // Only records dated on/after the bank-ledger cutover are included. This intentionally
    // leaves every older loan/allocation out of the opening bank balance.
    const newLoans = await all("SELECT id,code,name,principal,start AS date,COALESCE(NULLIF(bank_name,''),'CASH') AS bank_name,money_type,created FROM loans WHERE user_id=? AND start>=?", uid, FULL_LEDGER_START_DATE);
    const newAllocations = await all("SELECT id,name,amount,date,COALESCE(NULLIF(bank_name,''),'CASH') AS bank_name,money_type,transaction_type,created FROM money_allocations WHERE user_id=? AND date>=?", uid, FULL_LEDGER_START_DATE);
    const borrowerPayments = await all("SELECT p.id,p.loan_id,p.date,p.amount,p.kind,p.created,COALESCE(NULLIF(p.bank_name,''),l.bank_name,'CASH') AS bank_name,l.name,l.code FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=? AND p.date>=?", uid, BANK_LEDGER_START_DATE);
    // Attribute collected interest to the bank selected on the actual payment,
    // not to the bank where the original loan principal was disbursed.
    const interestPayments = await all("SELECT p.id,p.loan_id,p.date,p.amount,COALESCE(NULLIF(p.bank_name,''),NULLIF(l.bank_name,''),'CASH') AS bank_name,l.name,l.code FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=? AND p.kind='interest' ORDER BY p.date DESC,p.id DESC", uid);
    const lenderPayments = await all("SELECT p.id,p.amount,p.date,p.created,COALESCE(NULLIF(p.bank_name,''),a.bank_name,'CASH') AS bank_name,a.name FROM money_allocation_payments p JOIN money_allocations a ON a.id=p.allocation_id AND a.user_id=p.user_id WHERE p.user_id=? AND p.date>=? AND a.money_type='Lend'", uid, BANK_LEDGER_START_DATE);
    const names = new Set(access.full ? ['SBI','KOTAK','ICICI','AXIS','CASH'] : LIMITED_BANKS);
    for(const x of configured)names.add(String(x.bank_name||'').trim().toUpperCase());
    const eventMap=new Map();
    const pushEvent=(bank,event)=>{const key=String(bank||'CASH').trim().toUpperCase();if(isJointBank(key))return;if(!eventMap.has(key))eventMap.set(key,[]);eventMap.get(key).push(event);names.add(key);};
    for(const x of daily)pushEvent(x.bank_name,{id:Number(x.id),at:entryTime(x.created),date:x.date,amount:x.type==='credit'?Number(x.amount):-Number(x.amount),label:(x.type==='credit'?'CR':'DR')+' · '+(x.category||'Other')+' · '+x.name,detail:x.note||'',source:'Daily transaction'});
    // Cash position includes actual daily cash movements and payments received only.
    // New loans and portfolio allocations are displayed separately in the allocation dashboard.
    for(const x of newLoans)pushEvent(x.bank_name,{id:Number(x.id),at:entryTime(x.created),date:x.date,amount:-Number(x.principal),label:'Loan given · '+x.name+' · '+x.code,detail:x.money_type||'',source:'Loans · New loan'});
    for(const x of newAllocations)pushEvent(x.bank_name,{id:Number(x.id),at:entryTime(x.created),date:x.date,amount:x.transaction_type==='credit'?Number(x.amount):-Number(x.amount),label:(x.money_type==='Saving'?'Savings':'Lend')+' · '+x.name,detail:x.transaction_type==='credit'?'Credit':'Debit',source:'Lending · '+(x.money_type==='Saving'?'Savings':'Lend')+' entry'});
    for(const x of borrowerPayments)pushEvent(x.bank_name,{at:entryTime(x.created),date:x.date,amount:Number(x.amount),label:(x.kind==='interest'?'Interest received':'Principal received')+' · '+x.name+' · '+x.code,detail:'Borrower payment',source:'Borrowers · Record payment'});
    for(const x of lenderPayments)pushEvent(x.bank_name,{at:entryTime(x.created),date:x.date,amount:Number(x.amount),label:'Lender recovery · '+x.name,detail:'Lender payment received',source:'Ledger · Record payment'});
    const priority=access.full ? ['SBI','KOTAK','ICICI','AXIS','CASH'] : LIMITED_BANKS;
    const accounts=[...names].filter(Boolean).sort((a,b)=>{const ai=priority.indexOf(a),bi=priority.indexOf(b);return (ai<0?99:ai)-(bi<0?99:bi)||a.localeCompare(b)}).map(bank_name=>{
      const bankRows=configured.filter(x=>String(x.bank_name||'').trim().toUpperCase()===bank_name);
      const baselineRow=bankRows.find(x=>!String(x.saving_type||'').trim())||bankRows[0];
      const baseline_balance=Number(baselineRow?.baseline_balance||0);
      const transactions=(eventMap.get(bank_name)||[]).sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.at||'').localeCompare(String(a.at||''))||Number(b.id||0)-Number(a.id||0));
      const live_balance=baseline_balance+transactions.reduce((sum,x)=>sum+Number(x.amount||0),0);
      return {bank_name,baseline_balance,live_balance,transactions};
    });
    const banks=configured.map(b=>({...b,live_balance:accounts.find(x=>x.bank_name===String(b.bank_name||'').trim().toUpperCase())?.live_balance??Number(b.baseline_balance||0)}));
    const inflows = await all('SELECT id,date,source,amount,lend,interest,expenses,investment,savings,personal,note FROM finance_inflows WHERE user_id=? ORDER BY date DESC,id DESC', uid);
    return { banks, inflows, accounts, interestPayments };
  }
  if (is('POST', '/api/finance/banks')) {
    const bank_name = choice(body, 'bank_name', ALL_BANKS);
    const saving_type = text(body, 'saving_type', 60);
    const baseline = money(body, 'baseline_balance', 'Baseline balance', 0);
    const existing = await get('SELECT id FROM finance_banks WHERE user_id=? AND LOWER(bank_name)=LOWER(?) AND LOWER(saving_type)=LOWER(?)', uid, bank_name, saving_type);
    if(existing){await run('UPDATE finance_banks SET baseline_balance=? WHERE id=? AND user_id=?',baseline,existing.id,uid);await log(uid,'Bank baseline updated',bank_name+' · Rs '+(baseline/100).toFixed(2));return {id:Number(existing.id),updated:true};}
    const result = await run('INSERT INTO finance_banks(user_id,bank_name,saving_type,baseline_balance,total_disbursed,total_recovered) VALUES(?,?,?,?,0,0) RETURNING id', uid, bank_name, saving_type, baseline);
    await log(uid, 'Bank account added', bank_name+' · baseline Rs '+(baseline/100).toFixed(2));
    return { id: Number(result.lastInsertRowid) };
  }
  if (is('POST', '/api/finance/inflows')) {
    const date = day(body.date, 'Inflow date');
    const source = text(body, 'source', 100, true, 'Inflow source');
    const amount = money(body, 'amount', 'Inflow amount');
    const allocations = ['lend','interest','expenses','investment','savings','personal'].map(k => money(body, k, k, 0));
    const note = text(body, 'note', 200);
    const result = await run('INSERT INTO finance_inflows(user_id,date,source,amount,lend,interest,expenses,investment,savings,personal,note) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id', uid, date, source, amount, ...allocations, note);
    await log(uid, 'Cash inflow added', source + ' Rs ' + (amount / 100).toFixed(2));
    return { id: Number(result.lastInsertRowid) };
  }
  const financeBank = /^\/api\/finance\/banks\/(\d{1,12})$/.exec(url);
  if (financeBank && method === 'DELETE') {
    await run('UPDATE daily_transactions SET bank_id=NULL WHERE bank_id=? AND user_id=?', Number(financeBank[1]), uid);
    const result = await run('DELETE FROM finance_banks WHERE id=? AND user_id=?', Number(financeBank[1]), uid);
    if (!result.rowCount) throw new HttpError(404, 'Bank record not found.');
    await log(uid, 'Bank balance deleted', financeBank[1]);
    return { ok: true };
  }
  const financeInflow = /^\/api\/finance\/inflows\/(\d{1,12})$/.exec(url);
  if (financeInflow && method === 'DELETE') {
    const result = await run('DELETE FROM finance_inflows WHERE id=? AND user_id=?', Number(financeInflow[1]), uid);
    if (!result.rowCount) throw new HttpError(404, 'Inflow record not found.');
    await log(uid, 'Cash inflow deleted', financeInflow[1]);
    return { ok: true };
  }
  if (is('GET', '/api/joint-account-entries')) {
    return await all('SELECT id,bank_name,date,name,direction,amount,entry_type FROM joint_account_entries WHERE user_id=? ORDER BY bank_name,date DESC,id DESC', uid);
  }
  if (is('GET', '/api/joint-account-summary')) {
    // Read-only. Loans paid from, and payments received into, the father's joint accounts. Never part of bank balances.
    const out = {};
    for (const b of JOINT_BANKS) out[b.split(' ')[0]] = { lent: 0, received_interest: 0, received_principal: 0 };
    const loans = await all("SELECT UPPER(bank_name) AS bank, principal FROM loans WHERE user_id=? AND UPPER(bank_name) IN ('ICICI JOINT','SBI JOINT')", uid);
    for (const l of loans) out[l.bank.split(' ')[0]].lent += Number(l.principal);
    const pays = await all("SELECT UPPER(COALESCE(NULLIF(p.bank_name,''),l.bank_name,'')) AS bank, p.kind, p.amount FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=?", uid);
    for (const x of pays) {
      if (!JOINT_BANKS.includes(x.bank)) continue;
      out[x.bank.split(' ')[0]][x.kind === 'interest' ? 'received_interest' : 'received_principal'] += Number(x.amount);
    }
    return out;
  }
  if (is('POST', '/api/joint-account-entries')) {
    const bank_name = choice(body, 'bank_name', ['ICICI','SBI']);
    const date = day(body.date, 'Date');
    const name = text(body, 'name', 100, true, 'Name');
    const direction = choice(body, 'direction', ['credit','debit']);
    const amount = money(body, 'amount', 'Amount');
    const entry_type = choice(body, 'entry_type', ['EMI','Interest','Principal']);
    const result = await run('INSERT INTO joint_account_entries(user_id,bank_name,date,name,direction,amount,entry_type) VALUES(?,?,?,?,?,?,?) RETURNING id', uid, bank_name, date, name, direction, amount, entry_type);
    await log(uid, 'Joint pensioner account entry added', bank_name + ' · ' + date + ' · ' + name + ' · ' + direction.toUpperCase() + ' · ' + entry_type);
    return { id: Number(result.lastInsertRowid) };
  }
  if (method === 'PUT' && url.startsWith('/api/joint-account-entries/')) {
    const entryId = Number(url.slice('/api/joint-account-entries/'.length));
    if (!Number.isSafeInteger(entryId) || entryId < 1) throw bad('Invalid entry ID.');
    const bank_name = choice(body, 'bank_name', ['ICICI','SBI']);
    const date = day(body.date, 'Date');
    const name = text(body, 'name', 100, true, 'Name');
    const direction = choice(body, 'direction', ['credit','debit']);
    const amount = money(body, 'amount', 'Amount');
    const entry_type = choice(body, 'entry_type', ['EMI','Interest','Principal']);
    const result = await run('UPDATE joint_account_entries SET bank_name=?,date=?,name=?,direction=?,amount=?,entry_type=? WHERE id=? AND user_id=?', bank_name, date, name, direction, amount, entry_type, entryId, uid);
    if (!result.rowCount) throw new HttpError(404, 'Joint account entry not found.');
    await log(uid, 'Joint pensioner account entry edited', bank_name + ' · ' + date + ' · ' + name + ' · ' + direction.toUpperCase() + ' · ' + entry_type);
    return { ok: true };
  }
  if (method === 'DELETE' && url.startsWith('/api/joint-account-entries/')) {
    const entryId = Number(url.slice('/api/joint-account-entries/'.length));
    if (!Number.isSafeInteger(entryId) || entryId < 1) throw bad('Invalid entry ID.');
    const result = await run('DELETE FROM joint_account_entries WHERE id=? AND user_id=?', entryId, uid);
    if (!result.rowCount) throw new HttpError(404, 'Joint account entry not found.');
    await log(uid, 'Joint pensioner account entry deleted', String(entryId));
    return { ok: true };
  }
  if (is('GET', '/api/banking-tools')) {
    const receipts = await all("SELECT p.id,p.date,p.amount,p.kind,p.mode,p.bank_name,p.note,l.id AS loan_id,l.code,l.name,l.phone FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=? ORDER BY p.date DESC,p.id DESC LIMIT 100", uid);
    const reconciliations = await all("SELECT id,bank_name,date,statement_balance,ledger_balance,difference,note,created FROM bank_reconciliations WHERE user_id=? ORDER BY date DESC,id DESC LIMIT 100", uid);
    return { receipts, reconciliations };
  }
  if (is('POST', '/api/bank-transfer')) {
    const from = choice(body, 'from_bank', ALL_BANKS);
    const to = choice(body, 'to_bank', ALL_BANKS);
    if (from === to) throw bad('Choose two different bank accounts.');
    const amount = money(body, 'amount', 'Transfer amount');
    const date = day(body.date, 'Transfer date');
    if (date < BANK_LEDGER_START_DATE) throw bad('Transfers must be dated on or after ' + BANK_LEDGER_START_DATE + '.');
    const note = text(body, 'note', 160);
    await requireBankFunds(uid, from, amount, 'This transfer');
    const ref = 'TRF-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    await run('INSERT INTO daily_transactions(user_id,date,name,phone,amount,type,bank_id,bank_name,baseline_balance,category,note) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id',
      uid,date,'Transfer to '+to,'',amount,'debit',null,from,0,'Transfer',ref+(note?' · '+note:''));
    await run('INSERT INTO daily_transactions(user_id,date,name,phone,amount,type,bank_id,bank_name,baseline_balance,category,note) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id',
      uid,date,'Transfer from '+from,'',amount,'credit',null,to,0,'Transfer',ref+(note?' · '+note:''));
    await log(uid,'Inter-bank transfer',ref+' · '+from+' → '+to+' · Rs '+(amount/100).toFixed(2));
    return {ok:true,reference:ref};
  }
  if (is('POST', '/api/bank-reconciliation')) {
    const bank_name = choice(body, 'bank_name', ALL_BANKS);
    const date = day(body.date, 'Statement date');
    const statement_balance = money(body, 'statement_balance', 'Statement closing balance', 0);
    const note = text(body, 'note', 200);
    const snapshot = await all('SELECT id,bank_name,saving_type,baseline_balance,total_disbursed,total_recovered FROM finance_banks WHERE user_id=?', uid);
    const daily = await all("SELECT amount,type FROM daily_transactions WHERE user_id=? AND date>=? AND UPPER(COALESCE(NULLIF(bank_name,''),'CASH'))=? AND date<=?", uid, BANK_LEDGER_START_DATE, bank_name, date);
    const baselineRows = snapshot.filter(x=>String(x.bank_name||'').toUpperCase()===bank_name);
    const base = Number((baselineRows.find(x=>!String(x.saving_type||'').trim())||baselineRows[0])?.baseline_balance||0);
    const pays = await all("SELECT p.amount FROM payments p JOIN loans l ON l.id=p.loan_id WHERE l.user_id=? AND p.date>=? AND p.date<=? AND UPPER(COALESCE(NULLIF(p.bank_name,''),l.bank_name,'CASH'))=?", uid,BANK_LEDGER_START_DATE,date,bank_name);
    const lendPays = await all("SELECT p.amount FROM money_allocation_payments p JOIN money_allocations a ON a.id=p.allocation_id AND a.user_id=p.user_id WHERE p.user_id=? AND p.date>=? AND p.date<=? AND a.money_type='Lend' AND UPPER(COALESCE(NULLIF(p.bank_name,''),a.bank_name,'CASH'))=?",uid,BANK_LEDGER_START_DATE,date,bank_name);
    const ledger_balance = base + daily.reduce((s,x)=>s+(x.type==='credit'?1:-1)*Number(x.amount),0) + pays.reduce((s,x)=>s+Number(x.amount),0) + lendPays.reduce((s,x)=>s+Number(x.amount),0);
    const difference = statement_balance - ledger_balance;
    const result = await run('INSERT INTO bank_reconciliations(user_id,bank_name,date,statement_balance,ledger_balance,difference,note) VALUES(?,?,?,?,?,?,?) RETURNING id',uid,bank_name,date,statement_balance,ledger_balance,difference,note);
    await log(uid,'Bank reconciliation saved',bank_name+' · '+date+' · difference Rs '+(difference/100).toFixed(2));
    return {id:Number(result.lastInsertRowid),ledger_balance,difference};
  }
  if (is('GET', '/api/activity')) return await all('SELECT at,action,detail FROM audit WHERE user_id=? ORDER BY at DESC,id DESC LIMIT 250', uid);
  if (is('GET', '/api/daily-transactions')) {
    return (await all("SELECT t.id,t.date,t.created,t.name,t.phone,t.amount,t.type,t.bank_id,COALESCE(NULLIF(t.bank_name,''),b.bank_name,'') AS bank_name,COALESCE(t.baseline_balance,0) AS baseline_balance,t.category,t.note,b.saving_type FROM daily_transactions t LEFT JOIN finance_banks b ON b.id=t.bank_id AND b.user_id=t.user_id WHERE t.user_id=? ORDER BY t.date DESC,t.id DESC", uid)).map(x => ({ ...x, at: entryTime(x.created) }));
  }
  if (is('POST', '/api/daily-transactions/bank')) {
    const txId = Number(body.transaction_id), bankId = Number(body.bank_id);
    if (!Number.isSafeInteger(txId) || txId < 1 || !Number.isSafeInteger(bankId) || bankId < 1) throw bad('Select a transaction and bank account.');
    if (!await get('SELECT id FROM daily_transactions WHERE id=? AND user_id=?', txId, uid)) throw new HttpError(404, 'Transaction not found.');
    if (!await get('SELECT id FROM finance_banks WHERE id=? AND user_id=?', bankId, uid)) throw bad('Selected bank account is not available.');
    await run('UPDATE daily_transactions SET bank_id=? WHERE id=? AND user_id=?', bankId, txId, uid);
    await log(uid, 'Transaction bank mapped', 'Transaction ' + txId + ' → bank ' + bankId);
    return { ok: true };
  }
  if (is('POST', '/api/daily-transactions')) {
    const date = day(body.date, 'Transaction date');
    const name = text(body, 'name', 100, true, 'Name');
    const phoneValue = phone(body, 'phone', 'Phone', false);
    const bankName = text(body, 'bank_name', 80, true, 'Bank name or type');
    const amount = money(body, 'amount', 'Amount');
    const type = choice(body, 'type', ['credit', 'debit']);
    if (type === 'debit') await requireBankFunds(uid, bankName, amount, 'This debit');
    const category = choice(body, 'category', DAILY_CATEGORIES);
    const note = text(body, 'note', 200);
    const result = await run('INSERT INTO daily_transactions(user_id,date,name,phone,amount,type,bank_id,bank_name,baseline_balance,category,note) VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING id', uid, date, name, phoneValue, amount, type, null, bankName, 0, category, note);
    await log(uid, 'Daily transaction added', type.toUpperCase() + ' Rs ' + (amount / 100).toFixed(2) + ' · ' + name + ' · ' + bankName + ' · ' + date);
    return { id: Number(result.lastInsertRowid) };
  }
  const tx = /^\/api\/daily-transactions\/(\d{1,12})$/.exec(url);
  if (tx && method === 'DELETE') {
    const result = await run('DELETE FROM daily_transactions WHERE id=? AND user_id=?', Number(tx[1]), uid);
    if (!result.rowCount) throw new HttpError(404, 'Transaction not found.');
    await log(uid, 'Daily transaction deleted', tx[1]);
    return { ok: true };
  }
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
    await requireBankFunds(uid, data.bank_name, data.principal, 'This loan disbursement');
    const { id, code } = await insertLoan(uid, data);
    await log(uid, 'Loan created', `${code} ${data.name} Rs ${(data.principal / 100).toFixed(2)}`);
    return { id };
  }

  const q = /^\/api\/loans\/(\d{1,12})\/quote$/.exec(url);
  if (q && method === 'POST') {
    const loan = await getLoan(uid, Number(q[1]));
    const d = day(body.date, 'Payment date');
    if (d > today() || d < loan.start) throw bad('Payment date must be between the start date and today.');
    const quoteLoan = body.daily_interest_enabled === undefined ? loan : { ...loan, daily_interest_enabled: ['true','1','on','yes'].includes(String(body.daily_interest_enabled).toLowerCase()) ? 1 : 0 };
    return quote(quoteLoan, await getPayments(loan.id), d, money(body, 'principal', 'Principal', 0));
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
        if (String(data.bank_name).toUpperCase() !== String(loan.bank_name).toUpperCase()) {
          await requireBankFunds(uid, data.bank_name, data.principal, 'This loan bank transfer');
        } else if (data.principal > loan.principal) {
          await requireBankFunds(uid, data.bank_name, data.principal - loan.principal, 'This principal increase');
        }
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
      if (String(body.interest ?? '').trim() === '') throw bad('Interest is required. Enter 0 only when no interest is due.');
      const interest = money(body, 'interest', 'Interest', 0), principal = money(body, 'principal', 'Principal', 0);
      if (!interest && !principal) throw bad('Enter the interest or principal received.');
      // Record-payment dropdown saves this borrower-specific exception for future accruals.
      if (body.daily_interest_enabled !== undefined) {
        loan.daily_interest_enabled = ['true','1','on','yes'].includes(String(body.daily_interest_enabled).toLowerCase()) ? 1 : 0;
        await run('UPDATE loans SET daily_interest_enabled=? WHERE id=? AND user_id=?', loan.daily_interest_enabled, lid, uid);
      }
      const { required } = quote(loan, await getPayments(lid), d, principal);
      if (interest < required) {
        throw bad(`Collect interest of Rs ${(required / 100).toFixed(2)} before taking principal on this date.`);
      }
      const mode = text(body, 'mode', 30) || 'Cash', note = text(body, 'note', 200);
      const bank_name = body.bank_name === undefined ? loan.bank_name : choice(body, 'bank_name', LOAN_BANKS);
      // Optional: principal can be received into a different bank than the interest (default: same bank).
      const principal_bank = String(body.principal_bank_name || '').trim() ? choice(body, 'principal_bank_name', LOAN_BANKS) : bank_name;
      const ids = [];
      // Interest is saved first, then principal.
      for (const [kind, amount] of [['interest', interest], ['principal', principal]]) {
        if (!amount) continue;
        const r = await run('INSERT INTO payments(loan_id,date,amount,kind,mode,bank_name,note,created) VALUES(?,?,?,?,?,?,?,?) RETURNING id', lid, d, amount, kind, mode, kind === 'principal' ? principal_bank : bank_name, note, new Date().toISOString());
        ids.push(Number(r.lastInsertRowid));
        await log(uid, `Payment added (${kind})`, describe({ amount, date: d }));
      }
      compute(loan, await getPayments(lid)); // throws and rolls back if invalid
      return { id: ids[0], ids };
    } else if (m[3] && method === 'DELETE') {
      const p = await get('SELECT * FROM payments WHERE id=? AND loan_id=?', Number(m[3]), lid);
      if (!p) throw new HttpError(404, 'Payment not found.');
      if (p.kind === 'interest' && await get("SELECT id FROM payments WHERE loan_id=? AND date=? AND kind='principal'", lid, p.date)) {
        throw bad('Delete the principal entry of this date first, then the interest.');
      }
      await run('DELETE FROM payments WHERE id=?', p.id);
      compute(loan, await getPayments(lid));
      await log(uid, 'Payment deleted', describe(p));
      return { ok: true };
    }
  }
  throw new HttpError(404, 'Not found.');
}

// ---------- HTTP ----------
const TYPES = { 'index.html': 'text/html', 'app.js': 'text/javascript', 'app.css': 'text/css', 'chatbot.js': 'text/javascript', 'chatbot.css': 'text/css' };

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
        result = await db.transaction(async () => {
          try { return await api(req, method, url, body, headers); } catch (e) {
            if (e.commit) return { rejected: e };
            throw e;
          }
        });
        if (result?.rejected) throw result.rejected;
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
  // Faster loads: compress the static page files (never API data) when the browser accepts gzip.
  if (status === 200 && !url.startsWith('/api/') && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { payload = require('zlib').gzipSync(payload); headers['Content-Encoding'] = 'gzip'; headers.Vary = 'Accept-Encoding'; }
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
