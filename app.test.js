'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
process.env.TOTP_ENCRYPTION_KEY ||= crypto.randomBytes(32).toString('hex');
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'll-')), 'test.db');
const { server, db } = require('./app');
const { evaluate, LoanError } = require('./engine');

const loan = (k = {}) => ({ principal: 1000000, roi: 10, period: 'month', method: 'reducing', start: '2026-01-01', tenure: 12, ...k });
const pay = (date, rupees, id = 1) => ({ id, date, amount: rupees * 100, kind: 'auto' });
const monthly = n => Array.from({ length: n }, (_, i) => pay(`2026-${String(i + 2).padStart(2, '0')}-01`, 1000, i + 1));

function totpCode(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, value = 0; const bytes = [];
  for (const ch of secret) { value = (value << 5) | alphabet.indexOf(ch); bits += 5; if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  const key = Buffer.from(bytes), counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = crypto.createHmac('sha1', key).update(counter).digest(), offset = h[h.length - 1] & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

test('10k with 5k repaid bills 500', () => {
  const r = evaluate(loan(), [pay('2026-01-15', 5000)], '2026-02-01');
  assert.deepEqual([r.outstanding, r.interest_charged], [500000, 50000]);
});
test('flat, yearly and one-time', () => {
  assert.equal(evaluate(loan({ method: 'flat' }), [pay('2026-01-15', 5000)], '2026-02-01').interest_charged, 100000);
  assert.equal(evaluate(loan({ period: 'year', roi: 12 }), [], '2026-02-01').interest_charged, 10000);
  assert.equal(evaluate(loan({ period: 'once', tenure: 3 }), [], '2026-06-01').interest_charged, 303333);
  const r = evaluate(loan({ period: 'once', method: 'flat', tenure: 6 }), [pay('2026-01-15', 11000)], '2026-02-01');
  assert.deepEqual([r.interest_paid, r.status], [100000, 'Closed']);
});
test('50% cover then break-even', () => {
  let r = evaluate(loan(), monthly(5), '2026-06-01');
  assert.deepEqual([r.cover_pct, r.to_breakeven], [50, 500000]);
  r = evaluate(loan(), monthly(10), '2026-11-01');
  assert.deepEqual([r.cover_pct, r.to_breakeven, r.outstanding], [100, 0, 1000000]);
});
test('interest cleared before principal', () => {
  const r = evaluate(loan(), [pay('2026-02-01', 5000)], '2026-02-01');
  assert.deepEqual([r.interest_paid, r.principal_paid], [100000, 400000]);
});
test('overdue days and buckets', () => {
  for (const [date, days, name] of [['2026-02-01', 0, 'Current'], ['2026-02-02', 1, 'SMA-0'], ['2026-03-03', 30, 'SMA-0'],
    ['2026-03-04', 31, 'SMA-1'], ['2026-04-03', 61, 'SMA-2'], ['2026-05-03', 91, 'NPA']]) {
    const r = evaluate(loan(), [], date);
    assert.deepEqual([r.dpd, r.bucket], [days, name]);
  }
});
test('closing, overpayment and month end', () => {
  assert.equal(evaluate(loan(), [pay('2026-01-15', 10000)], '2026-03-01').status, 'Closed');
  assert.throws(() => evaluate(loan(), [pay('2026-01-15', 10001)], '2026-03-01'), LoanError);
  const r = evaluate(loan({ start: '2026-01-31' }), [], '2026-03-31');
  assert.deepEqual(r.charges.map(c => c.due), ['2026-02-28', '2026-03-31']);
});

test('interest only can be paid repeatedly', () => {
  for (const k of [{ tenure: 1 }, { period: 'once', method: 'flat' }, { period: 'once' }, {}]) {
    const pays = [1, 2, 3].map(id => ({ id, date: '2026-01-1' + id, amount: 100000, kind: 'interest' }));
    const r = evaluate(loan(k), pays, '2026-01-20');
    assert.deepEqual([r.interest_paid, r.cover_pct, r.outstanding], [300000, 30, 1000000]);
  }
});

test('no end date: principal is never auto-overdue', () => {
  const r = evaluate(loan({ tenure: 1 }), [pay('2026-02-01', 1000), pay('2026-03-01', 1000, 2)], '2026-03-15');
  assert.deepEqual([r.maturity, r.overdue_amount, r.next_date, r.next_amount], [null, 0, '2026-04-01', 100000]);
});

test('Render without DATABASE_URL stops with a clear message', () => {
  const run = require('node:child_process').spawnSync(process.execPath, ['-e', "require('./db').open()"],
    { cwd: __dirname, env: { ...process.env, RENDER: 'true', DATABASE_URL: '' }, encoding: 'utf8' });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /DATABASE_URL is missing/);
});

test('interest is compulsory before principal, and revenue is only interest received', async t => {
  const srv = require('node:http').createServer(server.listeners('request')[0]);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  let cookie = '';
  const call = async (url, body, method = body ? 'POST' : 'GET') => {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}${url}`, { method, headers: { Cookie: cookie, 'X-App': 'lendledger' }, body: body && JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] || cookie;
    return [res.status, await res.json()];
  };
  await call('/api/signup', { name: 'n', email: 'pay@x.in', password: 'password1' });
  await call('/api/finance/banks', { bank_name: 'SBI', baseline_balance: 20000 });
  const day = n => new Date(Date.now() + 5.5 * 36e5 - n * 864e5).toISOString().slice(0, 10);
  const base = { name: 'Ten', phone: '9000000000', principal: 10000, roi: 10, period: 'month', method: 'reducing', start: day(10), tenure: 12, money_type: 'Lend', bank_name: 'SBI' };
  const createdLoan = await call('/api/loans', { ...base, bank_name: 'SBI' });
  assert.equal(createdLoan[0], 200, JSON.stringify(createdLoan[1]));
  const id = createdLoan[1].id, url = `/api/loans/${id}`;
  const ask = async principal => (await call(url + '/quote', { date: day(0), principal }))[1];
  assert.equal((await ask(10000)).required, 100000);
  const half = await ask(5000);
  assert.deepEqual([half.required, half.month_interest, half.after_month_interest], [0, 100000, 50000]);
  const pay = body => call(url + '/payments', { date: day(0), ...body });
  assert.equal((await pay({ principal: 10000 }))[0], 400);            // interest field missing
  assert.equal((await pay({ interest: 0, principal: 10000 }))[0], 400); // cannot close without interest
  assert.equal((await pay({ interest: 999, principal: 10000 }))[0], 400);
  assert.equal((await pay({ interest: 0, principal: 5000 }))[0], 200);
  assert.equal((await call(url))[1].month_interest, 50000);
  assert.equal((await pay({ interest: 499, principal: 5000 }))[0], 400);
  const closed = await pay({ interest: 500, principal: 5000 });
  assert.equal(closed[0], 200);
  const view = (await call(url))[1];
  assert.deepEqual([view.status, view.interest_paid, view.principal_paid], ['Closed', 50000, 1000000]);
  assert.equal((await call(`${url}/payments/${closed[1].ids[0]}`, {}, 'DELETE'))[0], 400);
  const dash = (await call('/api/dashboard'))[1];
  assert.equal(dash.received[day(0).slice(0, 7)], 50000);
  assert.equal(dash.totals.interest_paid, 50000);
  // billed unpaid interest must be paid with any principal, and is not revenue until received
  const oldCreated = await call('/api/loans', { ...base, start: day(45) });
  assert.equal(oldCreated[0], 200, JSON.stringify(oldCreated[1]));
  const old = oldCreated[1].id;
  assert.equal((await call(`/api/loans/${old}/payments`, { date: day(0), interest: 0, principal: 1000 }))[0], 400);
  const after = (await call('/api/dashboard'))[1].totals;
  assert.equal(after.interest_paid, 50000);
  assert.ok(after.interest_due > 100000, 'unpaid interest remains due but is not counted as collected revenue');
});

test('privacy and security', async t => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.closeAllConnections(); server.close(); db.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const client = () => {
    const c = { cookie: '' };
    c.call = async (method, url, body, extra = { 'X-App': 'lendledger' }) => {
      const res = await fetch(base + url, { method, headers: { Cookie: c.cookie, ...extra },
        body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
      const set = res.headers.get('set-cookie');
      if (set) c.cookie = set.split(';')[0];
      const raw = await res.text();
      let data = raw;
      try { data = JSON.parse(raw); } catch { /* CSV */ }
      return [res.status, data];
    };
    return c;
  };
  const a = client(), b = client(), anon = client();
  for (const [c, email] of [[a, 'a@x.in'], [b, 'b@x.in']]) {
    assert.equal((await c.call('POST', '/api/signup', { name: 'n', email, password: 'password1' }))[0], 200);
  }
  const bankStart = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  await a.call('POST', '/api/finance/banks', { bank_name: 'SBI', baseline_balance: 20000 });
  const L = { name: '=Asha', phone: '9000000000', principal: 10000, roi: 10, period: 'month', method: 'reducing', start: bankStart, tenure: 12, bank_name: 'SBI', money_type: 'Lend' };
  const created = await a.call('POST', '/api/loans', L);
  assert.equal(created[0], 200, JSON.stringify(created[1]));
  const one = `/api/loans/${created[1].id}`;
  const [s, p] = await a.call('POST', one + '/payments', { interest: 0, principal: 500, date: bankStart });
  assert.equal(s, 200);
  for (const [m, url, body] of [['GET', one], ['PUT', one, L], ['DELETE', one],
    ['POST', one + '/payments', { interest: 1, date: '2026-01-10' }], ['DELETE', `${one}/payments/${p.id}`]]) {
    assert.equal((await b.call(m, url, body))[0], 404, m + url);
    assert.equal((await anon.call(m, url, body))[0], 401);
  }
  assert.deepEqual((await b.call('GET', '/api/dashboard'))[1].loans, []);
  assert.ok(!(await b.call('GET', '/api/export.csv'))[1].includes('Asha'));
  assert.deepEqual((await b.call('GET', '/api/activity'))[1], []);
  const [bankStatus, bank] = await a.call('POST', '/api/finance/banks', { bank_name: 'SBI', baseline_balance: 100000 });
  assert.equal(bankStatus, 200);
  const txDate = new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
  const [txStatus, tx] = await a.call('POST', '/api/daily-transactions', {
    date: txDate, name: 'Daily credit', phone: '9000000000', amount: 125.5, type: 'credit', bank_name: 'SBI', category: 'Interest', note: 'cash received'
  });
  assert.equal(txStatus, 200);
  const dailyRows = (await a.call('GET', '/api/daily-transactions'))[1];
  assert.equal(dailyRows.find(x => x.id === tx.id).amount, 12550);
  const finance = (await a.call('GET', '/api/finance-overview'))[1];
  // 1,00,000 baseline + 125.50 credit - the 10,000 loan given today (new loans now move the bank balance).
  assert.equal(finance.accounts.find(x => x.bank_name === 'SBI').live_balance, 10062550 - 1000000);
  
  assert.deepEqual((await b.call('GET', '/api/daily-transactions'))[1], []);
  assert.equal((await b.call('DELETE', '/api/daily-transactions/' + tx.id))[0], 404);
  const [debitStatus] = await a.call('POST', '/api/daily-transactions', {
    date: txDate, name: 'Daily debit', amount: 50, type: 'debit', bank_name: 'SBI', category: 'Bills & Utilities'
  });
  assert.equal(debitStatus, 200);
  assert.equal((await a.call('GET', '/api/finance-overview'))[1].accounts.find(x => x.bank_name === 'SBI').live_balance, 10057550 - 1000000);
  assert.equal((await a.call('DELETE', '/api/daily-transactions/' + tx.id))[0], 200);
  assert.equal((await a.call('GET', '/api/daily-transactions'))[1].length, 1);
  const own = (await b.call('POST', '/api/loans', L))[1].id;
  assert.equal((await b.call('DELETE', `/api/loans/${own}/payments/${p.id}`))[0], 404);
  assert.ok((await a.call('GET', '/api/export.csv'))[1].includes("'=Asha"));
  assert.equal((await a.call('DELETE', one, null, {}))[0], 403);
  assert.equal((await a.call('DELETE', one, null, { 'X-App': 'lendledger', Origin: 'https://evil.example' }))[0], 403);
  assert.equal((await a.call('POST', one + '/payments', { interest: 999999, principal: 999999, date: '2026-01-11' }))[0], 400);
  assert.equal((await a.call('GET', one))[1].ledger.length, 1);
  assert.equal((await a.call('POST', '/api/loans', { ...L, start: '2026-02-30' }))[0], 400);
  assert.equal((await anon.call('GET', '/app.js/../db.js'))[0], 404);
  const old = a.cookie;
  await a.call('POST', '/api/logout');
  a.cookie = old;
  assert.equal((await a.call('GET', '/api/dashboard'))[0], 401);
  for (let i = 0; i < 5; i++) await anon.call('POST', '/api/login', { email: 'a@x.in', password: 'wrong' });
  assert.equal((await anon.call('POST', '/api/login', { email: 'a@x.in', password: 'password1' }))[0], 429);
  const d = client();
  await d.call('POST', '/api/signup', { name: 'n', email: 'd@x.in', password: 'password1' });
  assert.equal((await d.call('POST', '/api/demo'))[0], 200);
  assert.equal((await d.call('GET', '/api/dashboard'))[1].loans.length, 8);
  const setup = await d.call('POST', '/api/2fa/setup', {});
  assert.equal(setup[0], 200);
  assert.match(setup[1].secret, /^[A-Z2-7]+$/);
  assert.equal((await d.call('POST', '/api/2fa/enable', { code: totpCode(setup[1].secret) }))[0], 200);
  assert.equal((await d.call('GET', '/api/2fa/status'))[1].enabled, true);
  await d.call('POST', '/api/logout'); d.cookie = '';
  const login2 = await d.call('POST', '/api/login', { email: 'd@x.in', password: 'password1' });
  assert.equal(login2[0], 200); assert.equal(login2[1].twoFactorRequired, true);
  assert.equal((await d.call('GET', '/api/me'))[0], 401); // password alone does not create a session
  assert.equal((await d.call('POST', '/api/login/verify', { challenge: login2[1].challenge, code: totpCode(setup[1].secret) }))[0], 200);
  assert.equal((await d.call('GET', '/api/me'))[0], 200);
  // five wrong codes lock that sign-in attempt, even if the next code is right
  await d.call('POST', '/api/logout'); d.cookie = '';
  const signInD = async () => (await d.call('POST', '/api/login', { email: 'd@x.in', password: 'password1' }))[1].challenge;
  const wrongCode = () => String((Number(totpCode(setup[1].secret)) + 500000) % 1000000).padStart(6, '0');
  const first = await signInD();
  for (let i = 0; i < 5; i++) assert.equal((await d.call('POST', '/api/login/verify', { challenge: first, code: wrongCode() }))[0], 401);
  assert.equal((await d.call('POST', '/api/login/verify', { challenge: first, code: totpCode(setup[1].secret) }))[0], 401);
  // and signing in again does not give unlimited tries
  const second = await signInD();
  for (let i = 0; i < 5; i++) await d.call('POST', '/api/login/verify', { challenge: second, code: wrongCode() });
  const third = await signInD();
  assert.equal((await d.call('POST', '/api/login/verify', { challenge: third, code: totpCode(setup[1].secret) }))[0], 429);
  // a separate, correctly verified session for the disable step
  const e = client();
  await e.call('POST', '/api/signup', { name: 'n', email: 'e@x.in', password: 'password1' });
  const es = (await e.call('POST', '/api/2fa/setup', {}))[1].secret;
  await e.call('POST', '/api/2fa/enable', { code: totpCode(es) });
  assert.equal((await e.call('POST', '/api/2fa/disable', { password: 'password1', code: totpCode(es) }))[0], 200);
});
