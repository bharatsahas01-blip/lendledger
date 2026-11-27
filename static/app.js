'use strict';
const $ = (s, el = document) => el.querySelector(s);
const root = $('#root'), dlg = $('#dlg');
let me = null, data = null, filter = {q: '', status: '', sort: 'dpd', dir: -1};

// All user text goes through esc() before it is placed in HTML.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const rs = p => '₹' + (p / 100).toLocaleString('en-IN', {maximumFractionDigits: 2});
const dt = s => s ? new Date(s + 'T00:00:00').toLocaleDateString('en-IN', {day: '2-digit', month: 'short', year: 'numeric'}) : '—';
const basis = l => `${l.roi}% ${l.period === 'once' ? 'one-time' : 'per ' + l.period}`;
const LATE = {Current: 'On time', 'SMA-0': '1–30 days late', 'SMA-1': '31–60 days late', 'SMA-2': '61–90 days late', NPA: '90+ days late', Closed: 'Closed'};
const tag = l => `<span class="tag ${l.bucket}">${LATE[l.bucket]}</span>`;
const meter = p => `<div class="meter ${p >= 100 ? 'done' : ''}"><i style="width:${Math.min(p, 100)}%"></i></div>`;

function toast(m) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', 3500); }
async function call(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, {method, headers: {'X-App': 'lendledger', 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login' && path !== 'login/verify') { me = data = null; dlg.close(); showAuth(); }
  if (!r.ok) throw new Error(j.error || 'Request failed');
  return j;
}
const safely = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

async function showAuth(signup = false) {
  const cfg = await (await fetch('/api/config')).json();
  root.innerHTML = `<div class="auth"><form id="auth"><div class="logo">Lend<span>Ledger</span></div>
  <p>${signup ? 'Create your private lender account' : 'Sign in to your borrower tracker'}</p><div class="err" hidden></div>
  ${signup ? '<label>Your name<input name="name" required maxlength="100"></label><label>Business name<input name="business" maxlength="100"></label>' : ''}
  <label>Email<input name="email" type="email" required autocomplete="username"></label>
  <label>Password<input name="password" type="password" required ${signup ? 'minlength="8"' : ''} autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
  <button class="btn">${signup ? 'Create account' : 'Sign in'}</button>
  ${cfg.signup ? `<a href="#" id="swap">${signup ? 'I already have an account' : 'Create a new account'}</a>` : ''}</form></div>`;
  if ($('#swap')) $('#swap').onclick = e => { e.preventDefault(); showAuth(!signup); };
  submit($('#auth'), async v => {
    const result = await call(signup ? 'signup' : 'login', 'POST', v);
    if (result.twoFactorRequired) {
      root.innerHTML = `<div class="auth"><form id="otpLogin"><div class="logo">Lend<span>Ledger</span></div><p>Enter the 6-digit code from your authenticator app.</p><div class="err" hidden></div><label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus></label><button class="btn">Verify and sign in</button><button type="button" class="btn alt" id="backLogin">Back to sign in</button></form></div>`;
      $('#backLogin').onclick = () => showAuth(false);
      submit($('#otpLogin'), async code => { await call('login/verify', 'POST', { challenge: result.challenge, code: code.code }); location.hash = '#overview'; await start(); });
      return;
    }
    location.hash = '#overview'; await start();
  });
}
function submit(form, fn) {
  form.onsubmit = async e => {
    e.preventDefault();
    const btn = e.submitter; if (btn) btn.disabled = true;
    try { await fn(Object.fromEntries(new FormData(form))); }
    catch (x) { const el = $('.err', form); el.textContent = x.message; el.hidden = false; }
    finally { if (btn) btn.disabled = false; }
  };
}
function modal(title, inner, action, fn) {
  dlg.innerHTML = `<form><h2>${esc(title)}</h2>${inner}<div class="err" hidden></div><div class="actions"><button type="button" class="btn alt" id="cancel">Cancel</button><button class="btn">${esc(action)}</button></div></form>`;
  $('#cancel', dlg).onclick = () => dlg.close();
  submit($('form', dlg), fn);
  dlg.showModal();
  return $('form', dlg);
}

async function start() {
  try { me = await call('me'); } catch { return; }
  await route();
}
const route = safely(async () => {
  if (!me) return;
  const [page, id] = location.hash.slice(1).split('/');
  const current = ['borrowers', 'loan', 'activity', 'account'].includes(page) ? page : 'overview';
  root.innerHTML = `<header class="ledger-top"><a class="brandmark" href="#overview" aria-label="LendLedger home"><span class="brand-icon">LL</span><span class="brand-word">LendLedger<small>PRIVATE LENDING LEDGER</small></span></a>
    <nav class="primary-nav">${[['overview', 'Portfolio'], ['borrowers', 'Borrowers'], ['activity', 'Ledger activity'], ['account', 'Settings']]
    .map(([k, n]) => `<a href="#${k}" class="${k === current || (k === 'borrowers' && current === 'loan') ? 'on' : ''}">${n}</a>`).join('')}</nav>
    <div class="top-user"><span class="user-avatar">${esc((me.name || 'L').slice(0,1).toUpperCase())}</span><span><b>${esc(me.business || me.name)}</b><small>${esc(me.email)}</small></span></div><button class="btn small signout" id="out">Sign out</button></header><main class="workspace"></main>`;
  $('#out').onclick = safely(async () => { await call('logout', 'POST'); me = data = null; filter.q = filter.status = ''; await showAuth(); });
  const main = $('main');
  if (current === 'loan') return loanPage(main, id);
  if (current === 'activity') return activity(main);
  if (current === 'account') return account(main);
  data = await call('dashboard');
  current === 'borrowers' ? borrowers(main) : overview(main);
});
window.onhashchange = () => { dlg.close(); route(); };

const kpi = (label, value, note) => `<div class="card kpi"><small>${label}</small><b>${value}</b><em>${note}</em></div>`;
function emptyState(main) {
  main.innerHTML = `<div class="card empty"><h2>Add your first loan</h2><p>Your records are visible only to your account.</p>
  <button class="btn" id="add">+ New loan</button> <button class="btn alt" id="demo">Load sample data</button></div>`;
  $('#add').onclick = () => loanForm();
  $('#demo').onclick = safely(async () => { await call('demo', 'POST'); await route(); });
}
function chart(months) {
  const max = Math.max(1, ...months.map(m => Math.max(m.given, m.principal + m.interest)));
  let s = '';
  months.forEach((m, i) => {
    const x = 20 + i * 48, h = v => v / max * 160, label = new Date(m.month + '-01T00:00:00').toLocaleDateString('en-IN', {month: 'short'});
    const bar = (bx, y, v, color, n) => `<rect x="${bx}" y="${y}" width="15" height="${h(v)}" fill="${color}"><title>${label} ${n}: ${rs(v)}</title></rect>`;
    s += bar(x, 180 - h(m.given), m.given, '#12306b', 'given') + bar(x + 18, 180 - h(m.principal), m.principal, '#8fa6d6', 'principal received')
      + bar(x + 18, 180 - h(m.principal) - h(m.interest), m.interest, '#e87722', 'interest received') + `<text x="${x + 16}" y="198" text-anchor="middle">${label}</text>`;
  });
  return `<svg viewBox="0 0 600 205" role="img" aria-label="Money given and received per month"><text x="4" y="12">Peak ${rs(max)}</text><line x1="10" x2="595" y1="180" y2="180" stroke="#ccd4e3"/>${s}</svg>
  <div class="legend"><span><i style="background:#12306b"></i>Given</span><span><i style="background:#8fa6d6"></i>Principal received</span><span><i style="background:#e87722"></i>Interest received</span></div>`;
}
function overview(main) {
  if (!data.loans.length) return emptyState(main);
  const t = data.totals, max = Math.max(1, ...data.buckets.map(b => b.outstanding));
  const late = data.loans.filter(l => l.dpd > 0).sort((a, b) => b.dpd - a.dpd);
  const soon = data.loans.filter(l => l.status !== 'Closed' && l.followup && (new Date(l.followup) - new Date(data.today)) <= 7 * 864e5).sort((a, b) => a.followup.localeCompare(b.followup));
  const monthKey = data.today.slice(0, 7);
  const d = new Date(data.today + 'T12:00:00');
  const previousDate = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  const previousKey = `${previousDate.getFullYear()}-${String(previousDate.getMonth()+1).padStart(2,'0')}`;
  const quarter = Math.floor(d.getMonth()/3);
  const quarterStart = `${d.getFullYear()}-${String(quarter*3+1).padStart(2,'0')}`;
  const monthlyInterest = key => (data.months || []).find(m => m.month === key)?.interest || 0;
  const thisMonthInterest = monthlyInterest(monthKey), lastMonthInterest = monthlyInterest(previousKey);
  const mom = lastMonthInterest ? ((thisMonthInterest-lastMonthInterest)/lastMonthInterest*100) : null;
  const quarterInterest = (data.months || []).filter(m => m.month >= quarterStart && m.month <= monthKey).reduce((sum,m)=>sum+(m.interest||0),0);
  const momNote = mom === null ? (thisMonthInterest ? 'Interest received this month · previous month was ₹0' : 'Interest received this month · no prior-month baseline') : `${mom >= 0 ? '↑' : '↓'} ${Math.abs(mom).toFixed(1)}% vs previous month`;
  main.innerHTML = `<div class="bar page-heading"><div><p class="eyebrow">LENDING WORKSPACE / PORTFOLIO</p><h1>Portfolio overview</h1><p class="subheading">Your active book, collections and next actions · ${dt(data.today)}</p></div><button class="btn" id="add">＋ Create loan</button></div>
  <div class="kpis">
  ${kpi('Principal deployed', rs(t.disbursed), `${t.loans} loans · ${t.active} active`)}
  ${kpi('Principal outstanding', rs(t.outstanding), `${rs(t.secured)} secured by collateral`)}
  ${kpi('Interest received · all time', rs(t.interest_paid), `${rs(t.interest_due)} billed, not yet collected`)}
  ${kpi('Interest received · this month', rs(thisMonthInterest), momNote)}
  ${kpi('Interest received · this quarter', rs(quarterInterest), `Q${quarter+1} ${d.getFullYear()} · cash received only`)}
  ${kpi('Overdue exposure', rs(t.overdue_amount), `${t.overdue_loans} loans past due`)}</div>
  <div class="collection-note"><span class="collection-mark">₹</span><div><b>Collections are split by what actually came in</b><p>Interest revenue counts interest received—not principal collected or interest that is still unpaid.</p></div><span class="collection-total">${rs(t.interest_paid)}<small>interest collected</small></span></div>
  <div class="card" style="margin-bottom:16px"><h2>Portfolio recovery · interest collected vs principal deployed</h2>
  <div class="row"><span>${rs(t.interest_paid)} interest of ${rs(t.disbursed)} principal</span><b>${t.cover_pct}% covered</b></div>${meter(t.cover_pct)}
  <p style="margin-top:8px">${t.cover_pct >= 100 ? `Break-even reached. ${rs(t.interest_paid - t.disbursed)} beyond it.` : `${rs(t.disbursed - t.interest_paid)} more interest to reach portfolio break-even.`} ${t.broke_even} loan(s) have individually reached 100%.</p></div>
  <div class="grid2"><div class="card"><h2>Last 12 months</h2>${chart(data.months)}</div>
  <div class="card"><h2>Principal left, by days late</h2>${data.buckets.map(b => `<div class="age"><span>${LATE[b.name]} (${b.count})</span>${meter(b.outstanding / max * 100)}<span>${rs(b.outstanding)}</span></div>`).join('')}</div></div>
  <div class="grid2">${[['Overdue interest', late, l => [`${l.dpd} days late`, rs(l.overdue_amount)]], ['Follow-ups (past and next 7 days)', soon, l => [dt(l.followup), rs(l.outstanding)]]]
    .map(([n, list, f]) => `<div class="card"><h2>${n}</h2>${list.slice(0, 8).map(l => { const [a, b] = f(l); return `<div class="row"><a href="#loan/${l.id}">${esc(l.name)} · ${l.code}</a><span>${a}</span><b>${b}</b></div>`; }).join('') || '<p>Nothing here.</p>'}</div>`).join('')}</div>`;
  $('#add').onclick = () => loanForm();
}
function borrowers(main) {
  if (!data.loans.length) return emptyState(main);
  main.innerHTML = `<div class="bar"><h1>Borrower tracker</h1><input id="q" type="search" placeholder="Search name, phone, loan ID" value="${esc(filter.q)}">
  <select id="st" aria-label="Status filter">${[['', 'All loans'], ['Overdue', 'Overdue'], ['Active', 'On time'], ['Closed', 'Closed']].map(([v, n]) => `<option value="${v}" ${v === filter.status ? 'selected' : ''}>${n}</option>`).join('')}</select>
  <a class="btn alt" href="/api/export.csv">Export CSV</a><button class="btn" id="add">+ New loan</button></div><div class="table" id="list"></div>`;
  const cols = [['code', 'Loan ID'], ['name', 'Name / Phone'], ['principal', 'Principal', 1], ['roi', 'ROI', 1], ['start', 'Start date'], ['followup', 'Next follow-up'], ['status', 'Overdue status'], ['dpd', 'Days overdue', 1], ['outstanding', 'Principal left', 1], ['cover_pct', 'Interest cover'], ['collateral_type', 'Collateral'], ['guarantor_name', 'Guarantor']];
  const draw = () => {
    const q = filter.q.toLowerCase();
    const list = data.loans.filter(l => (!q || [l.name, l.phone, l.code, l.guarantor_name].join(' ').toLowerCase().includes(q)) && (!filter.status || l.status === filter.status || l.bucket === filter.status))
      .sort((a, b) => { const x = a[filter.sort], y = b[filter.sort]; return filter.dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))); });
    $('#list').innerHTML = `<table><thead><tr>${cols.map(c => `<th data-sort="${c[0]}" class="${c[2] ? 'num' : ''}">${c[1]}${filter.sort === c[0] ? (filter.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody>${list.map(l => `<tr data-id="${l.id}">
    <td><a href="#loan/${l.id}">${l.code}</a></td><td><b>${esc(l.name)}</b><small>${esc(l.phone)}</small></td><td class="num">${rs(l.principal)}</td><td class="num">${basis(l)}</td><td>${dt(l.start)}</td><td>${l.followup && l.followup <= data.today && l.status !== 'Closed' ? `<span class="tag SMA-0">${dt(l.followup)}</span>` : dt(l.followup)}</td>
    <td>${tag(l)}</td><td class="num">${l.dpd}<small>${l.overdue_amount ? rs(l.overdue_amount) : ''}</small></td><td class="num">${rs(l.outstanding)}</td><td>${meter(l.cover_pct)}<small>${l.cover_pct}%${l.cover_pct >= 100 ? ' · break-even ✓' : ''}</small></td>
    <td>${esc(l.collateral_type)}</td><td>${esc(l.guarantor_name) || '—'}<small>${esc(l.guarantor_phone)}</small></td></tr>`).join('') || `<tr><td colspan="12">No matching loans.</td></tr>`}</tbody></table>`;
    document.querySelectorAll('tr[data-id]').forEach(r => r.onclick = () => location.hash = '#loan/' + r.dataset.id);
    document.querySelectorAll('th[data-sort]').forEach(h => h.onclick = () => { filter.dir = filter.sort === h.dataset.sort ? -filter.dir : 1; filter.sort = h.dataset.sort; draw(); });
  };
  $('#q').oninput = e => { filter.q = e.target.value; draw(); };
  $('#st').onchange = e => { filter.status = e.target.value; draw(); };
  $('#add').onclick = () => loanForm();
  draw();
}
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
function loanForm(l) {
  const v = l || {period: 'month', method: 'reducing', tenure: 12, start: today(), collateral_type: 'None'};
  const amt = x => x ? x / 100 : '';
  const input = (name, label, attrs = '', val = v[name]) => `<label>${label}<input name="${name}" value="${esc(val)}" ${attrs}></label>`;
  const select = (name, label, opts) => `<label>${label}<select name="${name}">${opts.map(([k, n]) => `<option value="${k}" ${v[name] === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  const form = modal(l ? 'Edit ' + l.code : 'New loan', `<div class="fields">
  ${input('name', 'Borrower name *', 'required maxlength="100"')}${input('phone', 'Phone *', 'required type="tel"')}
  ${input('principal', 'Principal given (₹) *', 'required type="number" min="1" step="0.01"', amt(v.principal))}${input('roi', v.period === 'month' ? 'ROI (% per month) *' : v.period === 'year' ? 'ROI (% per year) *' : 'ROI (% one-time) *', 'required type="number" min="0" max="200" step="0.01"')}
  ${input('start', 'Start date *', `required type="date" max="${today()}"`)}${input('followup', 'Next follow-up date', 'type="date"')}
  ${select('collateral_type', 'Collateral', ['None', 'Gold', 'Property', 'Vehicle', 'Document', 'Cheque', 'Other'].map(x => [x, x]))}
  ${input('guarantor_name', 'Guarantor name', 'maxlength="100"')}${input('guarantor_phone', 'Guarantor phone', 'type="tel"')}
  <div class="wide">${input('address', 'Borrower address', 'maxlength="300"')}</div><div class="wide">${input('notes', 'Notes', 'maxlength="1000"')}</div></div><div class="preview" id="pv"></div>
  <input type="hidden" name="period" value="${esc(v.period)}"><input type="hidden" name="method" value="${esc(v.method)}"><input type="hidden" name="tenure" value="${esc(v.tenure)}">`,
    'Save loan', async f => { const r = await call(l ? 'loans/' + l.id : 'loans', l ? 'PUT' : 'POST', f); dlg.close(); l ? route() : location.hash = '#loan/' + r.id; });
  const preview = () => {
    const p = +form.principal.value, r = +form.roi.value, per = form.period.value;
    const i = p * r / 100 / (per === 'year' ? 12 : 1);
    $('#pv', form).textContent = p && r ? `Interest on the full principal: ${rs(Math.round(i * 100))} ${per === 'once' ? 'once' : 'per month'}.` : 'Enter principal and ROI to preview interest.';
  };
  form.oninput = preview; preview();
}
async function loanPage(main, id) {
  let l;
  try { l = await call('loans/' + encodeURIComponent(id)); } catch (e) { main.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const row = (a, b) => `<div class="row"><span>${a}</span><b>${b}</b></div>`;
  let digits = l.phone.replace(/\D/g, ''); if (digits.length === 10) digits = '91' + digits;
  const msg = `Dear ${l.name}, a payment of ${rs(l.overdue_amount || l.next_amount)} on loan ${l.code} ${l.overdue_amount ? `is overdue by ${l.dpd} days` : `is due on ${dt(l.next_date)}`}. Kindly arrange payment. - ${me.business || me.name}`;
  main.innerHTML = `<div class="bar"><h1>${l.code} · ${esc(l.name)} ${tag(l)}</h1>
  ${l.status !== 'Closed' ? '<button class="btn" id="pay">+ Record payment</button>' : ''}
  ${l.overdue_amount || l.next_amount ? `<a class="btn alt" target="_blank" rel="noopener noreferrer" href="https://wa.me/${digits}?text=${encodeURIComponent(msg)}">WhatsApp reminder</a>` : ''}
  <button class="btn alt" id="print">Print statement</button><button class="btn alt" id="edit">Edit</button><button class="btn danger" id="del">Delete</button></div>
  <div class="kpis">${kpi('Principal given', rs(l.principal), basis(l))}${kpi('Principal left', rs(l.outstanding), rs(l.principal_paid) + ' repaid')}
  ${kpi('Interest collected', rs(l.interest_paid), rs(l.interest_due) + ' billed and unpaid')}${kpi('Days overdue', l.dpd, l.overdue_amount ? rs(l.overdue_amount) + ' overdue' : 'Nothing overdue')}</div>
  <div class="card" style="margin-bottom:16px"><h2>Interest recovery against principal</h2>${row(`${rs(l.interest_paid)} of ${rs(l.principal)}`, l.cover_pct + '% covered')}${meter(l.cover_pct)}
  ${l.cover_pct >= 100 ? row('Break-even reached. Interest beyond it', rs(l.beyond_breakeven)) : row('Interest still needed to break even', rs(l.to_breakeven))}
  ${row('Net cash position (all received − principal given)', (l.net_cash < 0 ? '−' : '+') + rs(Math.abs(l.net_cash)))}</div>
  <div class="grid2"><div class="card"><h2>Borrower and loan</h2>${row('Phone', esc(l.phone))}${row('Address', esc(l.address) || '—')}${row('Start date', dt(l.start))}${row('Next follow-up', dt(l.followup))}${l.maturity ? row('Principal due', dt(l.maturity)) : ''}${row('Next interest / due', l.next_date ? `${dt(l.next_date)} · ${rs(l.next_amount)}` : '—')}${l.advance_interest ? row('Interest paid in advance', rs(l.advance_interest)) : ''}${row('Notes', esc(l.notes) || '—')}</div>
  <div class="card"><h2>Collateral and guarantor</h2>${row('Collateral', esc(l.collateral_type))}${row('Guarantor', esc(l.guarantor_name) || '—')}${row('Guarantor phone', esc(l.guarantor_phone) || '—')}</div></div>
  <div class="card" style="margin-bottom:16px"><h2>Payments</h2><div class="table"><table><thead><tr><th>Date</th><th>Mode</th><th class="num">Amount</th><th class="num">To interest</th><th class="num">To principal</th><th class="num">Principal left</th><th>Note</th><th class="no-print"></th></tr></thead><tbody>
  ${l.ledger.map(p => `<tr><td>${dt(p.date)}</td><td>${esc(p.mode)}</td><td class="num">${rs(p.amount)}</td><td class="num">${rs(p.to_interest)}</td><td class="num">${rs(p.to_principal)}</td><td class="num">${rs(p.balance)}</td><td>${esc(p.note)}</td><td class="no-print"><button class="btn danger small" data-pay="${p.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="8">No payments yet.</td></tr>'}</tbody></table></div></div>
  <div class="card"><h2>Interest billed</h2><div class="table"><table><thead><tr><th>Due date</th><th class="num">Interest</th><th class="num">Unpaid</th></tr></thead><tbody>${l.charges.map(c => `<tr><td>${dt(c.due)}</td><td class="num">${rs(c.amount)}</td><td class="num">${rs(c.unpaid)}</td></tr>`).join('') || '<tr><td colspan="3">First interest date not reached yet.</td></tr>'}</tbody></table></div></div>`;
  $('#print').onclick = () => window.print();
  $('#edit').onclick = () => loanForm(l);
  $('#del').onclick = safely(async () => { if (confirm(`Delete ${l.code} and all its payments? This cannot be undone.`)) { await call('loans/' + l.id, 'DELETE'); location.hash = '#borrowers'; } });
  if ($('#pay')) $('#pay').onclick = () => {
    const form = modal('Record a collection · ' + l.code, `<div class="payment-context"><div><small>Interest billed and unpaid</small><b id="payInterestDue">${rs(l.interest_due)}</b></div><div><small>Principal remaining</small><b>${rs(l.outstanding)}</b></div></div>
    <p class="payment-rule">Collections are applied to unpaid interest first. Only the remainder reduces principal. A principal-only option is intentionally not offered in this form.</p><div class="fields payment-fields">
    <label>Amount received (₹)<input name="amount" id="payAmount" type="number" min="0.01" step="0.01" required placeholder="0.00"></label><label>Collection date<input name="date" type="date" value="${today()}" min="${l.start}" max="${today()}" required></label>
    <label>Apply collection<select name="kind" id="payKind"><option value="auto">Interest first, then principal</option><option value="interest">Interest only</option></select></label>
    <label>Payment method<select name="mode"><option>UPI</option><option>Cash</option><option>Bank transfer</option><option>Cheque</option></select></label><label class="wide">Reference / note<input name="note" maxlength="200" placeholder="UPI reference, receipt note…"></label></div>
    <div class="allocation-preview" id="allocationPreview"><div><small>Interest received</small><b id="allocInterest">₹0</b></div><div><small>Principal reduction</small><b id="allocPrincipal">₹0</b></div><div><small>Unpaid interest after</small><b id="allocRemaining">${rs(l.interest_due)}</b></div></div>`,
    'Save collection', async f => { await call(`loans/${l.id}/payments`, 'POST', f); dlg.close(); await route(); toast('Collection saved'); });
    const amountEl = $('#payAmount', form), kindEl = $('#payKind', form);
    const updateAllocation = () => {
      const cents = Math.max(0, Math.round((Number(amountEl.value)||0)*100));
      const interest = kindEl.value === 'interest' ? Math.min(cents, l.interest_due) : Math.min(cents, l.interest_due);
      const principal = kindEl.value === 'interest' ? 0 : Math.min(Math.max(0,cents-interest), l.outstanding);
      $('#allocInterest', form).textContent = rs(interest);
      $('#allocPrincipal', form).textContent = rs(principal);
      $('#allocRemaining', form).textContent = rs(Math.max(0,l.interest_due-interest));
      const submitBtn = $('button[type="submit"]', form);
      if (submitBtn) submitBtn.disabled = cents <= 0 || (kindEl.value === 'auto' && cents > l.outstanding + l.interest_due);
    };
    amountEl.addEventListener('input', updateAllocation); kindEl.addEventListener('change', updateAllocation); updateAllocation();
  };
  document.querySelectorAll('[data-pay]').forEach(b => b.onclick = safely(async () => { if (confirm('Delete this payment?')) { await call(`loans/${l.id}/payments/${b.dataset.pay}`, 'DELETE'); await route(); } }));
}
async function activity(main) {
  const a = await call('activity');
  main.innerHTML = `<div class="bar"><h1>Activity log</h1></div><div class="table"><table><thead><tr><th>Time (IST)</th><th>Action</th><th>Detail</th></tr></thead><tbody>${a.map(x => `<tr><td>${new Date(x.at.replace(' ', 'T') + 'Z').toLocaleString('en-IN', {timeZone: 'Asia/Kolkata'})}</td><td>${esc(x.action)}</td><td>${esc(x.detail)}</td></tr>`).join('') || '<tr><td colspan="3">No activity yet.</td></tr>'}</tbody></table></div>`;
}
async function account(main) {
  const status = await call('2fa/status');
  const security = enabled => enabled ? `<h2>Two-step verification</h2><p class="good">Authenticator app is enabled.</p><p>Sign-in now requires your password and a current 6-digit authenticator code.</p><form id="disable2fa" class="fields" style="grid-template-columns:1fr"><div class="err" hidden></div><label>Current password<input name="password" type="password" autocomplete="current-password" required></label><label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="btn danger">Turn off two-step verification</button></form>` : `<h2>Two-step verification</h2><p>Add an authenticator app such as Google Authenticator or Microsoft Authenticator. You will enter a 6-digit code after your password when signing in.</p><button class="btn" id="setup2fa">Set up authenticator</button><div id="setupDetails"></div>`;
  main.innerHTML = `<div class="grid2"><div class="card"><h2>Change password</h2><form id="pw" class="fields" style="grid-template-columns:1fr"><div class="err" hidden></div><label>Current password<input type="password" name="old" required></label><label>New password<input type="password" name="new" minlength="8" required></label><button class="btn">Update password</button></form></div>
  <div class="card" id="security">${security(status.enabled)}</div>
  <div class="card"><h2>Your data</h2><p>Download all your loans, or remove the sample records.</p><p style="margin-top:12px"><a class="btn alt" href="/api/export.csv">Export CSV</a> <button class="btn danger" id="rm">Remove sample data</button></p></div></div>`;
  submit($('#pw'), async v => { await call('password', 'POST', v); $('#pw').reset(); toast('Password updated'); });
  $('#rm').onclick = safely(async () => { if (confirm('Remove records marked as sample data?')) { await call('demo', 'DELETE'); toast('Sample data removed'); } });
  if (status.enabled) {
    submit($('#disable2fa'), async v => { await call('2fa/disable', 'POST', v); await account(main); toast('Two-step verification disabled'); });
  } else {
    $('#setup2fa').onclick = safely(async () => {
      const setup = await call('2fa/setup', 'POST', {});
      $('#setupDetails').innerHTML = `<div class="notice" style="margin-top:14px"><b>1. Add this account in your authenticator app</b><p>Choose “Enter setup key” or “Enter key manually”.</p><label>Account<input readonly value="${esc(me.email)}"></label><label>Setup key<input readonly value="${esc(setup.secret)}" id="totpSecret"></label><p><button type="button" class="btn alt small" id="copySecret">Copy setup key</button></p><p>Use time-based (TOTP), 6 digits, 30-second period. Keep this key private.</p></div><form id="enable2fa" class="fields" style="grid-template-columns:1fr;margin-top:14px"><div class="err" hidden></div><label>6-digit code from your app<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="btn">Verify and enable</button></form>`;
      $('#copySecret').onclick = async () => { await navigator.clipboard.writeText(setup.secret); toast('Setup key copied'); };
      submit($('#enable2fa'), async v => { await call('2fa/enable', 'POST', v); await account(main); toast('Two-step verification enabled'); });
    });
  }
}
fetch('/api/me').then(r => r.ok ? start() : showAuth());
