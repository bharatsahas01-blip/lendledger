'use strict';
const $ = (s, el = document) => el.querySelector(s);
const root = $('#root'), dlg = $('#dlg');
const THEME_KEY = 'lendledger-appearance';
let currentTheme = localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
function applyTheme(theme) {
  currentTheme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = currentTheme;
  document.body.dataset.theme = currentTheme;
  document.documentElement.style.colorScheme = currentTheme;
  localStorage.setItem(THEME_KEY, currentTheme);
}
applyTheme(currentTheme);
let me = null, data = null, filter = {q: '', status: '', sort: 'dpd', dir: -1};

// All user text goes through esc() before it is placed in HTML.
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const rs = p => '₹' + (p / 100).toLocaleString('en-IN', {maximumFractionDigits: 2});
const dt = s => s ? new Date(s + 'T00:00:00').toLocaleDateString('en-IN', {day: '2-digit', month: 'short', year: 'numeric'}) : '—';
const basis = l => `${l.roi}% ${l.period === 'once' ? 'one-time' : 'per ' + l.period}`;
const roiChargeAmount = l => Math.round(l.principal * l.roi / 100);
const monthlyRateEquivalent = l => l.period === 'year' ? l.roi / 12 : l.period === 'once' ? l.roi / Math.max(1, l.tenure || 1) : l.roi;
const monthlyInterestEstimate = l => Math.round(l.principal * monthlyRateEquivalent(l) / 100);
const LATE = {Current: 'On time', 'SMA-0': '1–30 days late', 'SMA-1': '31–60 days late', 'SMA-2': '61–90 days late', NPA: '90+ days late', Closed: 'Closed'};
const tag = l => l.due_today && l.bucket === 'Current' ? '<span class="tag upcoming">Due today</span>' : `<span class="tag ${l.bucket}">${LATE[l.bucket]}</span>`;
// Interest billed today and still unpaid is not "late" yet, so the engine moves next_date to the next cycle.
// For reminders/bell/lists, show it as due today (display only; no stored value or calculation changes).
const markDueToday = d => { if (d && Array.isArray(d.loans)) d.loans.forEach(l => { if (l.status !== 'Closed' && Number(l.overdue_amount || 0) <= 0 && Number(l.interest_due || 0) > 0 && d.today && l.next_date !== d.today) { l.next_date = d.today; l.next_amount = Number(l.interest_due); l.due_today = true; } }); return d; };
const followupAlerts = (loans = [], today = '') => {
  if (!today) return [];
  const dayMs = 86400000, base = Date.parse(today + 'T00:00:00Z');
  return loans.filter(l => l.status !== 'Closed' && l.next_date).map(l => {
    const days = Math.round((Date.parse(l.next_date + 'T00:00:00Z') - base) / dayMs);
    const overdue = Number(l.overdue_amount || 0);
    const nextDue = Number(l.next_amount || 0);
    // Early interest payments can cover the next cycle in full. Hide reminders
    // when there is no overdue interest and no remaining amount for the next due date.
    if (overdue <= 0 && nextDue <= 0) return null;
    let kind = '', label = '';
    if (overdue > 0) { kind = 'overdue'; label = 'Interest overdue'; }
    else if (days === 0) { kind = 'today'; label = 'Interest due today'; }
    else if (days === 1) { kind = 'tomorrow'; label = 'Interest due tomorrow'; }
    else if (days === 2) { kind = 'two-days'; label = 'Interest due in 2 days'; }
    else if (days === 7) { kind = 'week'; label = 'Interest due in 1 week'; }
    if (!kind) return null;
    return { ...l, daysUntil: days, alertKind: kind, alertLabel: label };
  }).filter(Boolean).sort((a,b) => (Number(b.overdue_amount || 0) > 0 ? -1 : 0) - (Number(a.overdue_amount || 0) > 0 ? -1 : 0) || a.daysUntil - b.daysUntil || String(a.name).localeCompare(String(b.name)));
};
const navIcon = key => {
  const p = {
    overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    borrowers: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    'daily-transactions': '<path d="M7 7h14l-4-4M17 17H3l4 4"/><path d="M21 7v6M3 17v-6"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    eod: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    finance: '<path d="M3 10h18M5 10v10m4-10v10m6-10v10m4-10v10M2 20h20M12 3 2 8h20z"/>',
    collections: '<path d="M4 5h16v14H4z"/><path d="M8 10h8M8 14h5"/><path d="M4 5l8 6 8-6"/>',
    statements: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6M9 13h8M9 17h8"/>',
    'bank-portfolio': '<path d="M3 21h18M4 18h16M5 18V9m4 9V9m6 9V9m4 9V9M2 9h20L12 3 2 9z"/>',
    'follow-ups': '<path d="M8 2v4m8-4v4M3 10h18"/><rect x="3" y="4" width="18" height="18" rx="2"/><path d="m8 15 2.5 2.5L16 12"/>'
  };
  return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (p[key] || p.overview) + '</svg>';
}

const meter = p => `<div class="meter ${p >= 100 ? 'done' : ''}"><i style="width:${Math.min(p, 100)}%"></i></div>`;

function toast(m) { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => t.style.display = 'none', 3500); }
// Bank choices: the owner keeps the original list; every other account uses SBI, BOB, HDFC and AXIS.
const bankChoices = (joint = false) => me?.access?.full === false ? ['SBI', 'BOB', 'HDFC', 'AXIS'] : (joint ? ['SBI', 'KOTAK', 'ICICI', 'AXIS', 'CASH', 'ICICI JOINT', 'SBI JOINT'] : ['SBI', 'KOTAK', 'ICICI', 'AXIS', 'CASH']);
async function call(path, method = 'GET', body) {
  const r = await fetch('/api/' + path, {method, cache: method === 'GET' ? 'no-store' : 'default', headers: {'X-App': 'lendledger', 'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login' && path !== 'login/verify') { me = data = null; dlg.close(); showAuth(); }
  if (!r.ok) throw new Error(j.error || 'Request failed');
  if (method !== 'GET' && !/login|logout|quote|verify|2sv|totp|password/.test(path)) toast(method === 'DELETE' ? 'Deleted ✓' : 'Saved ✓');
  return j;
}
const safely = fn => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

// Bank-card people are rendered in the hover/focus details panel. Delegate
// clicks because those buttons are recreated whenever the dashboard renders.
document.addEventListener('click', event => {
  const target = event.target && event.target.closest ? event.target.closest('.allocation-person-pay,.bank-person-pay,.allocation-delete') : null;
  if (!target) return;
  event.preventDefault();
  event.stopPropagation();
  if (target.classList.contains('allocation-delete')) {
    safely(async () => { await call('money-allocations/'+target.dataset.id,'DELETE'); await route(); })();
    return;
  }
  const id = target.dataset.id || target.dataset.allocationId;
  safely(async () => allocationPaymentDialog(Number(id)))();
});

async function showAuth(signup = false) {
  const cfg = await (await fetch('/api/config')).json();
  root.innerHTML = `<div class="auth"><aside class="auth-hero" aria-hidden="true"><div class="ah-brand"><span class="ah-mark">LL</span><b>LendLedger</b></div><h2>Every rupee lent,<br>tracked to the paisa.</h2><p>A private ledger for lenders who like things exact.</p><ul><li><b>Interest and dues</b> worked out for you, every day</li><li><b>Collections desk</b> with who to call and what to say</li><li><b>Your own data</b> — each account is completely separate</li></ul><div class="ah-foot">Loans · Lending · Savings · Banks</div></aside><form id="auth"><div class="logo"><span class="brand-mark" aria-hidden="true">LL</span><span class="brand-copy">Lend<span>Ledger</span></span><small>PRIVATE LENDING</small></div>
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
      root.innerHTML = `<div class="auth"><form id="otpLogin"><div class="logo"><span class="brand-mark" aria-hidden="true">LL</span><span class="brand-copy">Lend<span>Ledger</span></span><small>PRIVATE LENDING</small></div><p>Enter the 6-digit code from your authenticator app.</p><div class="err" hidden></div><label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus></label><button class="btn">Verify and sign in</button><button type="button" class="btn alt" id="backLogin">Back to sign in</button></form></div>`;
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
  document.querySelectorAll('.bank-filter-backdrop,.bank-filter-drawer,.person-panel,.person-back').forEach(el=>el.remove());
  if (location.hash === '#bank-portfolio') { location.hash = '#eod'; return; }
  root.classList.remove('more-open');
  const [page, id] = location.hash.slice(1).split('/');
  // Accounts without full access (display only) see just these screens.
  const limited = me.access?.full === false;
  if (limited && !['overview', 'eod', 'borrowers', 'people', 'loan', 'follow-ups', 'health', 'settle', 'activity', 'account'].includes(page || 'overview')) { location.hash = '#overview'; return; }
  const current = ['borrowers', 'lending', 'people', 'loan', 'activity', 'daily-transactions', 'finance', 'bank-portfolio', 'statements', 'bank-tools', 'collections', 'account', 'follow-ups', 'health', 'settle', 'eod'].includes(page) ? page : 'overview';
  const navItems = (limited
    ? [['overview', 'Dashboard'], ['borrowers', 'Loans'], ['people', 'People'], ['eod', 'Accounts'], ['follow-ups', 'Reminders'], ['health', 'Portfolio health'], ['settle', 'Settlement quote'], ['activity', 'Activity log'], ['account', 'Profile & security']]
    : [['overview', 'Dashboard'], ['borrowers', 'Loans'], ['lending', 'Lending'], ['people', 'People'], ['eod', 'Accounts'], ['follow-ups', 'Reminders'], ['collections', 'Collections'], ['health', 'Portfolio health'], ['settle', 'Settlement quote'], ['statements', 'Statements'], ['bank-tools', 'Bank tools'], ['activity', 'Activity log'], ['account', 'Profile & security']]);
  // Five sections instead of ten flat menu items; pages inside a section get a sub-tab strip.
  const groups = limited
    ? [['Home', ['overview']], ['Loans', ['borrowers', 'people']], ['Money', ['eod']], ['Collect', ['follow-ups', 'health', 'settle']], ['Account', ['activity', 'account']]]
    : [['Home', ['overview']], ['Loans', ['borrowers', 'lending', 'people']], ['Money', ['eod', 'statements', 'bank-tools']], ['Collect', ['follow-ups', 'collections', 'health', 'settle']], ['Account', ['activity', 'account']]];
  const pageName = Object.fromEntries(navItems);
  const pageKey = current === 'loan' ? 'borrowers' : current;
  const curGroup = groups.find(([, ks]) => ks.includes(pageKey)) || groups[0];
  const iconKey = g => g[0] === 'Account' ? 'account' : g[1][0];
  root.innerHTML = `<a class="skip-link" href="#main" onclick="event.preventDefault();document.getElementById('main').focus()">Skip to content</a><header class="bank-sidebar sfdc-global-header">
    <button type="button" class="mobile-menu-toggle" id="mobileNavToggle" aria-label="Open navigation" aria-expanded="false">☰</button>
    <div class="sfdc-header-right"><span class="sfdc-context">LOAN LEDGER WORKSPACE</span><button type="button" class="appearance-toggle" id="refreshData" aria-label="Refresh all data" title="Refresh all data"><span aria-hidden="true">↻</span></button><button type="button" class="notification-bell" id="notificationBell" aria-label="Follow-up notifications" title="Follow-up notifications"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg><span class="notification-count" id="notificationCount" hidden>0</span></button><button type="button" class="appearance-toggle" id="appearanceToggle" aria-label="Switch to dark appearance" title="Switch to dark appearance"><span aria-hidden="true">${currentTheme === 'dark' ? '☀' : '☾'}</span></button><button class="sfdc-signout" id="out" title="Sign out" aria-label="Sign out">⇥</button></div>
    <div class="notification-panel" id="notificationPanel" hidden><div class="notification-panel-head"><b>Follow-up alerts</b><a href="#follow-ups">View all</a></div><div id="notificationItems"><p class="panel-empty">Loading reminders…</p></div></div>
  </header>
  <div class="sfdc-nav-bar" id="appNav">
    <button type="button" class="menu-btn" id="menuBtn" aria-haspopup="dialog" aria-controls="navDrawer" aria-expanded="false"><span class="menu-lines" aria-hidden="true"></span><span>Menu</span></button>
    <a class="loanledger-side-brand" href="#overview" aria-label="Loan Ledger home"><span class="loanledger-logo-mark" aria-hidden="true"><svg viewBox="0 0 40 40"><path d="M7 16.5 20 7l13 9.5v15a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/><path d="M14 33V21h12v12M12 16h16M17 16v-4h6v4"/></svg></span><span><b>LOAN LEDGER</b><small>LENDING MANAGEMENT</small></span></a>
    <label class="sfdc-global-search loanledger-side-search" for="crm-search"><span class="loanledger-search-title">FIND A BORROWER</span><span class="loanledger-search-input"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input id="crm-search" type="search" placeholder="Name, phone or loan ID" value="${esc(filter.q)}" autocomplete="off"></span></label>
    <div class="ws-name">${esc(me.business || me.name || "Workspace")}</div><nav class="sfdc-nav bank-nav">${groups.map(g => `<a href="#${g[1][0]}" class="${g === curGroup ? 'on' : ''}" aria-current="${g === curGroup ? 'page' : 'false'}"><span class="nav-icon">${navIcon(iconKey(g))}</span><span class="nav-label">${g[0]}</span></a>`).join('')}</nav>
    <a class="loanledger-account-link" href="#account"><span class="loanledger-account-avatar">${esc((me.name || me.business || 'L').slice(0,1).toUpperCase())}</span><span class="loanledger-account-copy"><b>${esc(me.name || me.business)}</b><small>Account & settings</small></span><span class="loanledger-account-chevron">›</span></a>
    <button type="button" class="sfdc-nav-meta" id="sidebarToggle" aria-label="Collapse sidebar" title="Collapse sidebar"><span class="sidebar-toggle-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M15 18l-6-6 6-6"/></svg></span><span class="sidebar-toggle-text">Collapse menu</span></button>
  </div>
  <div class="crumbs" id="crumbs" ${current === 'overview' ? 'hidden' : ''}><a href="#overview" class="crumb-back" aria-label="Back to Home" title="Back to Home">←</a><a href="#overview" class="crumb-home">Home</a><span class="crumb-sep">›</span><b>${esc((navItems.find(([k]) => k === current || (k === 'borrowers' && current === 'loan')) || ['', 'Page'])[1])}</b></div>
  ${curGroup[1].length > 1 ? `<nav class="subnav" aria-label="${curGroup[0]} pages">${curGroup[1].map(k => `<a href="#${k}" class="${k === pageKey ? 'on' : ''}" aria-current="${k === pageKey ? 'page' : 'false'}">${pageName[k] || k}</a>`).join('')}</nav>` : ''}
  <div class="drawer-backdrop" id="drawerBack" hidden></div>
  <aside class="nav-drawer" id="navDrawer" role="dialog" aria-modal="true" aria-label="Main menu" aria-hidden="true">
    <div class="drawer-head"><b>Menu</b><button type="button" class="drawer-close" id="drawerClose" aria-label="Close menu">✕</button></div>
    ${(limited ? [['', [['overview', 'Dashboard'], ['borrowers', 'Loans'], ['people', 'People'], ['eod', 'Accounts'], ['follow-ups', 'Reminders'], ['activity', 'Activity log']]], ['You', [['account', 'Profile & security']]]] : [['', [['overview', 'Dashboard']]], ['Money', [['eod', 'Accounts'], ['statements', 'Statements'], ['bank-tools', 'Bank tools']]], ['Lending', [['collections', 'Collections'], ['borrowers', 'Loans'], ['lending', 'Lending'], ['follow-ups', 'Reminders']]], ['Tools', [['activity', 'Activity log']]], ['You', [['account', 'Profile & security']]]]).map(([h, items]) => (h ? '<h4>' + h + '</h4>' : '') + items.map(([k, n]) => '<a href="#' + k + '" class="' + (k === current || (k === 'borrowers' && current === 'loan') ? 'on' : '') + '"><span class="nav-icon">' + navIcon(k) + '</span>' + n + '</a>').join('')).join('')}
  </aside><main id="main" tabindex="-1"></main>`;
  root.classList.toggle('has-subnav', curGroup[1].length > 1);
  const drawer = $('#navDrawer'), backdrop = $('#drawerBack'), menuBtn = $('#menuBtn');
  const setDrawer = open => { drawer.classList.toggle('open', open); backdrop.hidden = !open; drawer.setAttribute('aria-hidden', String(!open)); menuBtn.setAttribute('aria-expanded', String(open)); if (open) $('#drawerClose').focus(); };
  menuBtn.onclick = () => setDrawer(!drawer.classList.contains('open'));
  $('#drawerClose').onclick = backdrop.onclick = () => setDrawer(false);
  drawer.addEventListener('click', e => { if (e.target.closest('a')) setDrawer(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && drawer.classList.contains('open')) setDrawer(false); });
  { const nav = $('.bank-nav'); if (nav) { const more = document.createElement('button'); more.type = 'button'; more.className = 'tab-more'; more.innerHTML = '<span class="nav-icon"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg></span><span class="nav-label">More</span>'; more.onclick = () => setDrawer(true); nav.append(more); } }
  const mobileToggle = $('#mobileNavToggle'), sidebarToggle = $('#sidebarToggle');
  const bell = $('#notificationBell'), notificationPanel = $('#notificationPanel');
  bell.setAttribute('aria-expanded', 'false');
  bell.addEventListener('click', event => {
    event.preventDefault();
    event.stopPropagation();
    const alerts = followupAlerts(data?.loans || [], data?.today || '');
    $('#notificationItems').innerHTML = alerts.slice(0,12).map(l => `<a class="notification-item" href="#loan/${l.id}"><span class="notification-mark ${l.alertKind}">${l.alertKind === 'overdue' ? '!' : '•'}</span><span><b>${esc(l.name)}</b><small>${esc(l.alertLabel)} · ${dt(l.next_date)}</small></span><strong>${rs(l.outstanding)}</strong></a>`).join('') || '<p class="panel-empty">No follow-up alerts right now.</p>';
    const opening = notificationPanel.hidden;
    notificationPanel.hidden = !opening;
    notificationPanel.style.display = opening ? 'block' : 'none';
    bell.setAttribute('aria-expanded', String(opening));
  });
  notificationPanel.addEventListener('click', event => event.stopPropagation());
  document.addEventListener('click', event => {
    if (!notificationPanel.hidden && !notificationPanel.contains(event.target) && !bell.contains(event.target)) {
      notificationPanel.hidden = true;
      notificationPanel.style.display = 'none';
      bell.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !notificationPanel.hidden) {
      notificationPanel.hidden = true;
      notificationPanel.style.display = 'none';
      bell.setAttribute('aria-expanded', 'false');
      bell.focus();
    }
  });
  const appearanceToggle = $('#appearanceToggle');
  appearanceToggle.onclick = () => {
    applyTheme(currentTheme === 'dark' ? 'light' : 'dark');
    const next = currentTheme === 'dark' ? 'light' : 'dark';
    appearanceToggle.setAttribute('aria-label', `Switch to ${next} appearance`);
    appearanceToggle.title = `Switch to ${next} appearance`;
    appearanceToggle.innerHTML = `<span aria-hidden="true">${currentTheme === 'dark' ? '☀' : '☾'}</span>`;
  };
  appearanceToggle.setAttribute('aria-label', `Switch to ${currentTheme === 'dark' ? 'light' : 'dark'} appearance`);
  appearanceToggle.title = `Switch to ${currentTheme === 'dark' ? 'light' : 'dark'} appearance`;
  mobileToggle.onclick = () => {
    const open = root.classList.toggle('mobile-nav-open');
    mobileToggle.setAttribute('aria-expanded', String(open));
    mobileToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
    mobileToggle.textContent = open ? '×' : '☰';
  };
  document.querySelectorAll('.sfdc-nav a').forEach(a => { a.title = a.textContent.trim(); });
  const nav = $('.sfdc-nav'), more = document.createElement('button');
  more.type = 'button'; more.className = 'nav-more'; more.id = 'moreNav'; more.setAttribute('aria-expanded', 'false');
  more.innerHTML = '<span class="nav-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></span><span>More</span>';
  more.onclick = e => { e.stopPropagation(); more.setAttribute('aria-expanded', String(root.classList.toggle('more-open'))); };
  nav.append(more);
  nav.addEventListener('click', e => { if (e.target.closest('a')) root.classList.remove('more-open'); });
  const syncSidebar = collapsed => {
    sidebarToggle.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
    sidebarToggle.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
    const t = $('.sidebar-toggle-text', sidebarToggle); if (t) t.textContent = collapsed ? 'Expand menu' : 'Collapse menu';
  };
  try { if (localStorage.getItem('ll-sidebar') === '1') root.classList.add('sidebar-collapsed'); } catch {}
  syncSidebar(root.classList.contains('sidebar-collapsed'));
  sidebarToggle.onclick = () => {
    const collapsed = root.classList.toggle('sidebar-collapsed');
    try { localStorage.setItem('ll-sidebar', collapsed ? '1' : '0'); } catch {}
    syncSidebar(collapsed);
  };
  $('#crm-search').onkeydown = e => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const dd = document.querySelector('.search-dd'), pick = dd && !dd.hidden && (dd.querySelector('a.hot') || dd.querySelector('a'));
    if (pick) { location.hash = pick.getAttribute('href'); dd.hidden = true; e.target.value = ''; e.target.blur(); return; }
    filter.q = e.target.value.trim(); location.hash = 'borrowers';
  };
  $('#crm-search').onchange = e => { filter.q = e.target.value.trim(); };
  { const box = $('#crm-search'), wrap = box.closest('.loanledger-search-input'); const dd = document.createElement('div'); dd.className = 'search-dd'; dd.hidden = true; dd.setAttribute('role', 'listbox'); wrap.after(dd);
    const show = () => { const q = box.value.trim().toLowerCase(); if (q.length < 2) { dd.hidden = true; return; }
      const hits = (data?.loans || []).filter(l => [l.name, l.phone, l.code].some(x => String(x || '').toLowerCase().includes(q))).slice(0, 6);
      dd.innerHTML = hits.length ? hits.map(l => `<a role="option" href="#loan/${l.id}"><b>${esc(l.name)}</b><small>${esc(l.code)} · ${esc(l.phone)} · left ${rs(l.outstanding)}</small></a>`).join('') : '<p>No match. Press Enter to search all loans.</p>'; dd.hidden = false; };
    box.addEventListener('input', show); box.addEventListener('focus', show);
    dd.addEventListener('click', () => { dd.hidden = true; box.value = ''; });
    document.addEventListener('click', e => { if (!e.target.closest('.loanledger-side-search,.search-dd')) dd.hidden = true; });
    box.addEventListener('keydown', e => {
      if (e.key === 'Escape') { dd.hidden = true; box.blur(); }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !dd.hidden) {
        e.preventDefault(); const items = [...dd.querySelectorAll('a')]; if (!items.length) return;
        let i = items.findIndex(a => a.classList.contains('hot')); items.forEach(a => a.classList.remove('hot'));
        i = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length; items[i].classList.add('hot');
      }
    });
    if (!window.__kbSearch) { window.__kbSearch = true; document.addEventListener('keydown', e => { if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !dlg.open) { const b = document.querySelector('#crm-search'); if (b) { e.preventDefault(); b.focus(); } } }); } }
  $('#refreshData').onclick = safely(async () => {
    const button = $('#refreshData');
    button.disabled = true;
    button.classList.add('is-refreshing');
    try {
      await route();
      toast('All records and balances refreshed');
    } finally {
      const currentButton = $('#refreshData');
      if (currentButton) { currentButton.disabled = false; currentButton.classList.remove('is-refreshing'); }
    }
  });
  $('#out').onclick = safely(async () => { await call('logout', 'POST'); me = data = null; filter.q = filter.status = ''; await showAuth(); });
  const main = $('main');
  data = markDueToday(await call('dashboard'));
  data.allocations = await call('money-allocations');
  if (current === 'lending') data.allocationPayments = await call('money-allocation-payments');
  const alerts = followupAlerts(data.loans, data.today);
  const count = $('#notificationCount');
  count.textContent = alerts.length > 99 ? '99+' : String(alerts.length);
  count.hidden = alerts.length === 0;
  if (current === 'loan') return loanPage(main, id);
  if (current === 'lending') return allocationPage(main, 'Lend');
  if (current === 'people') return peoplePage(main);
  if (current === 'daily-transactions') return dailyTransactions(main);
  if (current === 'finance') return financeOverview(main);
  if (current === 'eod') return eodPage(main);
  if (current === 'statements') return statementsPage(main);
  if (current === 'bank-tools') return bankToolsPage(main);
  if (current === 'collections') return collectionsPage(main);
  if (current === 'activity') return activity(main);
  if (current === 'account') return account(main);
  if (current === 'follow-ups') return followUps(main);
  if (current === 'health') return healthPage(main);
  if (current === 'settle') return settlePage(main);
  current === 'borrowers' ? borrowers(main) : overview(main);
});
window.onhashchange = () => { dlg.close(); closePrincipalPanel(); route(); };

const kpi = (label, value, note, cls = '') => `<div class="card kpi ${cls}"><small>${label}</small><b>${value}</b><em>${note}</em></div>`;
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
const launcherTiles = () => {
  const loans = data.loans || [], active = loans.filter(l => l.status !== 'Closed'), late = active.filter(l => Number(l.overdue_amount) > 0).length;
  const alerts = followupAlerts(loans, data.today || '').length;
  const t = [['collections', 'Collections', late ? late + ' overdue' : 'All on track'], ['eod', 'Accounts', 'Balances & cards'], ['statements', 'Statements', 'Credits & debits'], ['bank-tools', 'Bank tools', 'Transfers & receipts'], ['borrowers', 'Loans', active.length + ' active'], ['lending', 'Lending', 'Money allocations'], ['follow-ups', 'Reminders', alerts + ' alert(s)'], ['activity', 'Activity log', 'Audit trail'], ['account', 'Profile', 'Settings & security']];
  if (me.access?.full === false) {
    const mine = [['borrowers', 'Loans', active.length + ' active'], ['eod', 'Accounts', 'Add transaction'], ['follow-ups', 'Reminders', alerts ? alerts + ' alert(s)' : 'Nothing due'], ['activity', 'Activity log', 'Audit trail'], ['account', 'Profile & security', 'Your login']];
    t.length = 0; t.push(...mine);
  }
  return '<section class="launcher" aria-label="Quick services">' + t.map(([k, n, sub], i) => '<a class="tile g' + (i % 5) + '" href="#' + k + '"><span class="tile-ico">' + navIcon(k) + '</span><b>' + n + '</b><small>' + sub + '</small></a>').join('') + '</section>';
};
const monthName = (key, year = true) => new Date(key + '-01T00:00:00').toLocaleDateString('en-IN', year ? {month: 'short', year: 'numeric'} : {month: 'short'});
function change(now, before) {
  const diff = now - before;
  if (!diff) return 'No change';
  return `${diff > 0 ? '▲' : '▼'} ${rs(Math.abs(diff))}${before ? ` (${Math.abs(diff * 100 / before).toFixed(1)}%)` : ''}`;
}
function momCard(months) {
  const now = months[months.length - 1], last = months[months.length - 2];
  return kpi(`Interest received in ${monthName(now.month)}`, rs(now.interest),
    `${change(now.interest, last.interest)} vs ${monthName(last.month, false)} (${rs(last.interest)}) · month to date`, 'rev');
}
// Financial year quarters: Q1 Apr-Jun ... Q4 Jan-Mar.
function quarterOf(key) {
  const [y, m] = key.split('-').map(Number), fy = m >= 4 ? y : y - 1, q = Math.floor(((m + 8) % 12) / 3) + 1;
  return {sort: fy * 10 + q, label: `Q${q} FY ${fy}-${String(fy + 1).slice(2)}`, span: ['Apr–Jun', 'Jul–Sep', 'Oct–Dec', 'Jan–Mar'][q - 1]};
}
function report(d) {
  const months = [...d.months].reverse();
  const quarters = new Map();
  for (const key of new Set([...Object.keys(d.received), d.today.slice(0, 7)])) {
    const q = quarterOf(key);
    if (!quarters.has(q.sort)) quarters.set(q.sort, {...q, total: 0});
    quarters.get(q.sort).total += d.received[key] || 0;
  }
  const table = (head, rows) => `<div class="table scroll"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
  return `<div class="grid2 report"><div class="card"><h2>Interest collected by month</h2>${table('<th>Month</th><th class="num">Interest received and change</th>',
    months.map((m, i) => `<tr><td>${monthName(m.month)}</td><td class="num"><b>${rs(m.interest)}</b><small>${months[i + 1] ? change(m.interest, months[i + 1].interest) : '—'}</small></td></tr>`).join(''))}</div>
  <div class="card"><h2>Interest collected by quarter</h2>${table('<th>Quarter</th><th class="num">Interest received</th>',
    [...quarters.values()].sort((a, b) => b.sort - a.sort).map(q => `<tr><td><b>${q.label}</b><small>${q.span}</small></td><td class="num"><b>${rs(q.total)}</b></td></tr>`).join(''))}</div></div>`;
}
function followUps(main) {
  const alerts = followupAlerts(data.loans, data.today);
  const all = data.loans.filter(l => l.status !== 'Closed' && l.next_date)
    .map(l => ({...l, daysUntil: Math.round((Date.parse(l.next_date+'T00:00:00Z')-Date.parse(data.today+'T00:00:00Z'))/86400000)}))
    .sort((a,b) => (Number(b.overdue_amount || 0)>0 ? -1 : 0) - (Number(a.overdue_amount || 0)>0 ? -1 : 0) || a.daysUntil-b.daysUntil || String(a.name).localeCompare(String(b.name)));
  const due = all.filter(l => Number(l.overdue_amount || 0)>0 || l.daysUntil <= 7);
  const overdueCount = all.filter(l=>Number(l.overdue_amount || 0)>0).length;
  const todayCount = all.filter(l=>Number(l.overdue_amount || 0)===0 && l.daysUntil===0).length;
  const upcomingCount = due.filter(l=>Number(l.overdue_amount || 0)===0 && l.daysUntil>=0).length;
  const rowHtml = l => {
    const overdue = Number(l.overdue_amount || 0)>0;
    const label = overdue ? 'Interest overdue' : l.daysUntil<0 ? 'Interest due' : l.daysUntil===0 ? 'Interest due today' : l.daysUntil===1 ? 'Due tomorrow' : 'Due in '+l.daysUntil+' days';
    return '<a class="followup-row" href="#loan/'+l.id+'"><span class="followup-date"><small>'+new Date(l.next_date+'T00:00:00').toLocaleDateString('en-IN',{month:'short'})+'</small><b>'+new Date(l.next_date+'T00:00:00').getDate()+'</b></span><span class="followup-person"><b>'+esc(l.name)+'</b><small>'+esc(l.code)+' · '+esc(l.phone||'No phone')+'</small></span><span class="followup-status '+(overdue?'overdue':l.daysUntil===0?'today':'upcoming')+'">'+esc(label)+'</span><span class="followup-amount"><b>'+rs(overdue ? l.overdue_amount : l.next_amount)+'</b><small>'+(overdue?'unpaid interest':'next interest')+'</small></span><span class="account-chevron">›</span></a>';
  };
  const months = data.interestComparison || [];
  const parts = (data.today || '').slice(0,7).split('-').map(Number);
  const previousMonth = new Date(Date.UTC(parts[0], parts[1]-2, 1)).toISOString().slice(0,7);
  const initialMonth = months.some(m=>m.month===previousMonth) ? previousMonth : (months[months.length-1]?.month || '');
  const activeLoans = data.loans.filter(l => l.status !== 'Closed');
  const pendingMonthsByLoan = new Map();
  for (const snapshot of months) {
    const monthEnd = new Date(Date.UTC(Number(snapshot.month.slice(0,4)), Number(snapshot.month.slice(5,7)), 0)).toISOString().slice(0,10);
    for (const item of snapshot.loans || []) {
      const loan = activeLoans.find(l => Number(l.id) === Number(item.id));
      if (!loan || Number(item.shortfall || 0) <= 0 || (item.due_date && item.due_date > monthEnd)) continue;
      if (!pendingMonthsByLoan.has(Number(item.id))) pendingMonthsByLoan.set(Number(item.id), []);
      pendingMonthsByLoan.get(Number(item.id)).push(snapshot.month);
    }
  }
  const riskRows = m => {
    if (!m) return '<tr><td colspan="8">No monthly payment history is available yet.</td></tr>';
    // Display order only: Missed first (oldest due date first), then Upcoming (soonest first), then Paid.
    const rank = x => Number(x.shortfall || 0) <= 0 ? 2 : ((x.due_date || '') > data.today ? 1 : 0);
    const ordered = (m.loans || []).filter(x => activeLoans.some(l => Number(l.id) === Number(x.id)))
      .sort((p, q) => rank(p) - rank(q) || String(p.due_date || '').localeCompare(String(q.due_date || '')) || String(p.name || '').localeCompare(String(q.name || '')));
    return ordered.map(x => {
      const loan = activeLoans.find(l=>Number(l.id)===Number(x.id)) || {};
      const pending = Number(x.shortfall || 0), dueDate = x.due_date || '';
      const status = pending <= 0 ? 'Paid' : dueDate > data.today ? 'Upcoming' : 'Missed';
      const currentRisk = Number(loan.overdue_amount || 0)>0 ? 'Overdue' : 'Normal';
      const statusClass = status==='Missed' ? 'overdue' : status==='Upcoming' ? 'upcoming' : 'Current';
      const riskClass = currentRisk==='Overdue' ? 'overdue' : 'Current';
      const pendingMonths = pendingMonthsByLoan.get(Number(x.id)) || [];
      const pendingLabel = pendingMonths.length ? pendingMonths.map(monthName).join(', ') : 'No unpaid months in available history';
      const hover = '<span class="risk-hover-wrap"><a class="risk-borrower-link" href="#loan/'+x.id+'"><b>'+esc(x.name)+'</b></a><span class="risk-hover-card" role="tooltip"><b>'+pendingMonths.length+' month(s) pending</b><small>'+esc(pendingLabel)+'</small></span></span>';
      return '<tr'+(status==='Missed'?' class="risk-missed"':'')+'><td>'+hover+'<small>'+esc(x.code)+' · '+esc(x.phone||'')+'</small></td><td>'+dt(loan.start)+'</td><td>'+dt(dueDate)+'</td><td class="num">'+rs(x.expected)+'</td><td class="num">'+rs(x.collected)+'</td><td class="num">'+rs(pending)+'</td><td><span class="tag '+statusClass+'">'+status+'</span></td><td><span class="tag '+riskClass+'">'+currentRisk+'</span></td></tr>';
    }).join('') || '<tr><td colspan="8">No active loans with scheduled payments for this month.</td></tr>';
  };
  const selected = months.find(m=>m.month===initialMonth);
  const missedForMonth = selected ? (selected.loans||[]).filter(x=>activeLoans.some(l=>Number(l.id)===Number(x.id)) && Number(x.shortfall||0)>0 && (!x.due_date || x.due_date<=data.today)).length : 0;
  const normalNow = activeLoans.filter(l=>Number(l.overdue_amount||0)===0).length;
  main.innerHTML = '<div class="bank-page-head"><div><div class="eyebrow">INTEREST CYCLE & COLLECTION RISK</div><h1>Payment schedule</h1><p class="page-subtitle">Monthly due dates follow each loan start-date anniversary. Follow-up dates remain separate.</p></div><div class="bank-head-actions"><button class="btn" id="followup-add">＋ New loan</button></div></div>'+
    '<div class="bank-tool-tabs" role="tablist" aria-label="Payment schedule views"><button type="button" class="btn alt on" data-risk-tab="due" aria-selected="true">Interest due</button><button type="button" class="btn alt" data-risk-tab="risk" aria-selected="false">Risk factor</button></div>'+
    '<section id="followupDuePanel"><div class="followup-summary-grid"><div class="card kpi"><small>Interest overdue</small><b>'+overdueCount+'</b><em>Unpaid interest past due</em></div><div class="card kpi"><small>Interest due today</small><b>'+todayCount+'</b><em>Start-date anniversary</em></div><div class="card kpi"><small>Next 7 days</small><b>'+upcomingCount+'</b><em>Interest cycle upcoming</em></div><div class="card kpi"><small>Alerts</small><b>'+alerts.length+'</b><em>Overdue + reminder dates</em></div></div>'+
    '<section class="card followup-list-card"><div class="panel-heading"><div><h3>Interest due schedule</h3><p>Based on start date and monthly cycle, not follow-up date</p></div><span class="panel-period">'+due.length+' DUE / UPCOMING</span></div><div class="followup-list">'+(due.map(rowHtml).join('')||'<div class="panel-empty">No interest due in the next 7 days.</div>')+'</div></section>'+
    '<section class="card followup-all-card"><div class="panel-heading"><div><h3>All next interest dates</h3><p>Loans with later interest dates</p></div><span class="panel-period">'+all.length+' ACTIVE</span></div><div class="followup-list">'+(all.filter(l=>Number(l.overdue_amount||0)===0&&l.daysUntil>7).slice(0,100).map(rowHtml).join('')||'<div class="panel-empty">No later interest dates scheduled.</div>')+'</div></section></section>'+
    '<section id="followupRiskPanel" hidden><div class="followup-summary-grid"><div class="card kpi"><small>Missed in selected month</small><b id="riskMissedCount">'+missedForMonth+'</b><em>Past due and unpaid at month-end</em></div><div class="card kpi"><small>Normal now</small><b>'+normalNow+'</b><em>Active loans with no current arrears</em></div><div class="card kpi"><small>Currently overdue</small><b>'+overdueCount+'</b><em>Outstanding overdue interest</em></div><div class="card kpi"><small>History available</small><b>'+months.length+' months</b><em>Read-only monthly snapshots</em></div></div>'+
    '<section class="card followup-list-card"><div class="panel-heading"><div><h3>Month-to-month payment risk</h3><p>Unpaid dues against each loan start-date anniversary.</p></div><label>Month <select id="riskMonth">'+months.slice().reverse().map(m=>'<option value="'+m.month+'" '+(m.month===initialMonth?'selected':'')+'>'+esc(monthName(m.month))+'</option>').join('')+'</select></label></div>'+
    '<p class="hint">Past months retain their historical Missed status even if paid later. Current risk returns to Normal when existing recorded payments clear arrears. This view is read-only; it does not change payments, loan records or calculations.</p>'+
    '<div class="table scroll"><table><thead><tr><th>Borrower</th><th>Loan start</th><th>Due date</th><th class="num">Expected</th><th class="num">Collected</th><th class="num">Pending</th><th>Month status</th><th>Current risk</th></tr></thead><tbody id="riskRows">'+riskRows(selected)+'</tbody></table></div></section></section>';
  $('#followup-add').onclick = () => loanForm();
  const tabs = [...main.querySelectorAll('[data-risk-tab]')];
  const setTab = tab => {
    tabs.forEach(b=>{const active=b.dataset.riskTab===tab;b.classList.toggle('on',active);b.setAttribute('aria-selected',String(active));});
    $('#followupDuePanel').hidden = tab!=='due'; $('#followupRiskPanel').hidden = tab!=='risk';
  };
  tabs.forEach(b=>b.onclick=()=>setTab(b.dataset.riskTab));
  $('#riskMonth').onchange = () => {
    const m = months.find(x=>x.month===$('#riskMonth').value);
    const missed = m ? (m.loans||[]).filter(x=>Number(x.shortfall||0)>0 && (!x.due_date || x.due_date<=data.today)).length : 0;
    $('#riskMissedCount').textContent = String(missed); $('#riskRows').innerHTML = riskRows(m);
  };
}
function overview(main) {
  if (!data.loans.length && !(data.allocations || []).length) return emptyState(main);
  const t = data.totals, max = Math.max(1, ...data.buckets.map(b => b.outstanding));
  const late = data.loans.filter(l => l.dpd > 0).sort((a, b) => b.dpd - a.dpd);
  const soon = data.loans.filter(l => l.status !== 'Closed' && l.followup && (new Date(l.followup) - new Date(data.today)) <= 7 * 864e5).sort((a, b) => a.followup.localeCompare(b.followup));
  const principal = data.loans.reduce((sum, l) => sum + l.principal, 0);
  const rate = principal ? data.loans.reduce((sum, l) => sum + l.principal * monthlyRateEquivalent(l), 0) / principal : 0;
  const monthlyEstimate = data.loans.reduce((sum, l) => sum + monthlyInterestEstimate(l), 0);
  const interestMonths = data.interestComparison || [];
  const selectedInterestMonth = interestMonths.find(m => m.month === data.today.slice(0, 7)) || interestMonths[interestMonths.length - 1] || {month:data.today.slice(0,7),expected:0,collected:0,pending:0,collection_pct:0,loans:[]};
  const netCollected = t.interest_paid - t.interest_due;
  main.innerHTML = `
    <div class="bank-page-head dash-head">
      <div><div class="eyebrow">${dt(data.today)}</div><h1>${new Date(Date.now() + 5.5 * 36e5).getUTCHours() < 12 ? "Good morning" : new Date(Date.now() + 5.5 * 36e5).getUTCHours() < 17 ? "Good afternoon" : "Good evening"}</h1><p class="page-subtitle">${esc(me.business || me.name || 'Your')} · lending summary</p><div class="glance" aria-label="Today at a glance"><a class="chip ${late.length ? 'bad' : 'good'}" href="${me.access?.full === false ? '#follow-ups' : '#collections'}"><b>${late.length}</b> late</a><a class="chip" href="#follow-ups"><b>${soon.length}</b> due this week</a><span class="chip"><b>${t.active}</b> running loans</span><span class="chip good"><b>${selectedInterestMonth.collection_pct.toFixed(0)}%</b> collected this month</span></div></div>
      <button type="button" class="eye-toggle" id="eyeToggle" aria-pressed="false" aria-label="Hide or show amounts"><span class="eye-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg></span><span class="eye-txt">Hide amounts</span></button>
      <div class="bank-head-actions"><button class="btn alt" id="quick-tx">＋ Add money in / out</button><a class="btn alt" href="#borrowers">₹ Record a payment</a><button class="btn" id="add">＋ New loan</button></div>
    </div>
    ${late.length ? `<a class="bk-alert" href="${me.access?.full === false ? '#follow-ups' : '#collections'}"><span class="bk-alert-ico" aria-hidden="true">!</span><span><b>${late.length} ${late.length === 1 ? 'borrower has' : 'borrowers have'} not paid on time</b><small>Call them first — tap to see the list</small></span><span class="bk-alert-go" aria-hidden="true">›</span></a>` : ''}
    <section class="act-grid bk-quick" aria-label="Quick links">
      <button type="button" class="act" data-act="loan"><span>＋</span><b>New loan</b><small>Give money</small></button>
      <a class="act" href="#borrowers"><span>₹</span><b>Record payment</b><small>Money received</small></a>
      <a class="act" href="#eod"><span>⇅</span><b>Money in / out</b><small>Bank entry</small></a>
      <a class="act" href="${me.access?.full === false ? '#follow-ups' : '#collections'}"><span>☎</span><b>Who to call</b><small>${late.length} late · ${soon.length} soon</small></a>
      <a class="act" href="#borrowers"><span>${navIcon('borrowers')}</span><b>All loans</b><small>${t.active} running</small></a>
      <a class="act" href="#eod"><span>${navIcon('eod')}</span><b>Accounts</b><small>Bank balances</small></a>
      <a class="act" href="#follow-ups"><span>${navIcon('follow-ups')}</span><b>Reminders</b><small>Due dates</small></a>
      <a class="act" href="${me.access?.full === false ? '#activity' : '#statements'}"><span>${navIcon(me.access?.full === false ? 'activity' : 'statements')}</span><b>${me.access?.full === false ? 'Activity log' : 'Statements'}</b><small>${me.access?.full === false ? 'What changed' : 'Bank history'}</small></a>
    </section>
    <section class="balance-hero">
      <div class="balance-hero-main" id="principalPanelOpen" role="button" tabindex="0" aria-haspopup="dialog">
        <div class="balance-label"><span class="balance-dot"></span> MONEY LENT OUT <span class="balance-info" title="Principal still to be returned. This is not bank cash balance.">i</span></div>
        <div class="balance-amount">${rs(t.outstanding)}</div>
        <div class="balance-caption">Still to come back, from ${t.active} running loans</div>
        <div class="balance-hint">Tap to see who has repaid</div>
        <div class="balance-hero-actions"><button class="hero-button primary" id="hero-add">＋ Disburse a loan</button><a class="hero-button" href="#borrowers">View loan accounts <span>→</span></a></div>
      </div>
      <div class="balance-hero-side">
        <div class="hero-mini"><span>Total lent so far</span><b>${rs(t.disbursed)}</b><small>${rs(t.principal_paid)} already returned</small></div>
        <div class="hero-mini"><span>Principal returned</span><b>${rs(t.principal_paid)}</b><small>Already back with you</small></div>
        <div class="hero-mini"><span>Interest earned</span><b>${rs(t.interest_paid)}</b><small>Received so far</small></div>
        <div class="hero-mini"><span>Interest still to receive</span><b>${rs(t.interest_due)}</b><small>${t.overdue_loans ? t.overdue_loans + " loan(s) are late" : "Nobody is late"}</small></div>
      </div>
      <div class="hero-decoration" aria-hidden="true"><span></span><span></span><span></span></div>
    </section>
    <section class="interest-collection-widget">
      <button type="button" class="interest-collection-summary" id="interestCollectionToggle" aria-expanded="false">
        <span class="interest-collection-heading"><span class="metric-icon teal">₹</span><span><b>This month's interest</b><small>${monthName(selectedInterestMonth.month)} · received vs expected</small></span></span>
        <span class="interest-collection-numbers"><span><small>Received</small><b>${rs(selectedInterestMonth.collected)}</b></span><span class="interest-collection-divider">/</span><span><small>Expected</small><b>${rs(selectedInterestMonth.expected)}</b></span></span>
        <span class="interest-collection-pending"><small>Pending</small><b>${rs(selectedInterestMonth.pending)}</b></span>
        <span class="interest-collection-progress"><i style="width:${Math.min(100,Math.max(0,selectedInterestMonth.collection_pct))}%"></i></span>
        <span class="interest-collection-percent">${selectedInterestMonth.collection_pct.toFixed(1)}% collected <span class="account-chevron">›</span></span>
      </button>
      <div class="interest-collection-detail" id="interestCollectionDetail" hidden>
        <div class="interest-collection-detail-head"><div><h3 id="interestListTitle"></h3><p id="interestListNote"></p></div>
          <label>Month <select id="interestCollectionMonth">${interestMonths.slice().reverse().map(m=>'<option value="'+m.month+'" '+(m.month===selectedInterestMonth.month?'selected':'')+'>'+esc(monthName(m.month))+'</option>').join('')}</select></label>
        </div>
        <div class="interest-collection-detail-summary" id="interestCollectionTotals"></div>
        <div class="interest-tabs" role="group" aria-label="Borrower list"><button type="button" data-interest-view="pending"></button><button type="button" data-interest-view="paid"></button><button type="button" data-interest-view="upcoming"></button></div>
        <div class="table scroll"><table><thead><tr><th>Borrower</th><th>Loan ID</th><th class="num">Expected</th><th class="num">Collected</th><th class="num">Pending</th><th>Status</th></tr></thead><tbody id="interestCollectionRows"></tbody></table></div>
      </div>
    </section>
    <div class="section-heading"><div><h2>Charts and risk</h2><p>Money in and out each month, and how late the loans are</p></div></div>
    <div class="bank-insights-grid">
      <div class="bank-panel bank-chart-panel"><div class="panel-heading"><div><h3>Money movement</h3><p>Monthly disbursement and repayments</p></div><span class="panel-period">12 MONTHS</span></div>${chart(data.months)}</div>
      <div class="bank-panel"><div class="panel-heading"><div><h3>Repayment health</h3><p>Outstanding principal by overdue stage</p></div></div>${data.buckets.map(b => `<div class="risk-row"><div class="risk-label"><span>${LATE[b.name]} <small>(${b.count})</small></span><b>${rs(b.outstanding)}</b></div>${meter(b.outstanding / max * 100)}</div>`).join('')}<div class="risk-footer"><span>Interest recovered vs principal given</span><b>${t.cover_pct}%</b></div>${meter(t.cover_pct)}<p class="risk-note">${t.cover_pct >= 100 ? 'Portfolio interest has covered principal deployed.' : rs(t.disbursed - t.interest_paid) + ' interest still needed to reach portfolio break-even.'}</p></div>
    </div>
    <div class="bank-lower-grid">
      <div class="bank-panel"><div class="panel-heading"><div><h3>Late payments</h3><p>People who have not paid on time. Call them first.</p></div><a href="#borrowers">All borrowers →</a></div>${late.slice(0,6).map(l => `<a class="account-row" href="#loan/${l.id}"><span class="account-avatar">${esc((l.name||'?').slice(0,1).toUpperCase())}</span><span class="account-details"><b>${esc(l.name)}</b><small>${esc(l.code)} · ${l.dpd} days late</small></span><span class="account-balance"><b>${rs(l.overdue_amount)}</b><small>interest overdue</small></span><span class="account-chevron">›</span></a>`).join('') || '<div class="panel-empty">No overdue accounts. Your portfolio is on track.</div>'}</div>
      <div class="bank-panel"><div class="panel-heading"><div><h3>Coming up</h3><p>Follow-ups due in the next 7 days</p></div><span class="panel-period">${soon.length} ITEMS</span></div>${soon.slice(0,4).map(l => `<a class="account-row" href="#loan/${l.id}"><span class="calendar-tile"><small>${new Date(l.followup+'T00:00:00').toLocaleDateString('en-IN',{month:'short'})}</small><b>${new Date(l.followup+'T00:00:00').getDate()}</b></span><span class="account-details"><b>${esc(l.name)}</b><small>${esc(l.code)} · ${dt(l.followup)}</small></span><span class="account-balance"><b>${rs(l.outstanding)}</b><small>principal left</small></span><span class="account-chevron">›</span></a>`).join('') || '<div class="panel-empty">No follow-ups due in the next 7 days.</div>'}</div>
    </div>
    <div class="section-heading"><div><h2>Interest reports</h2><p>Month by month and quarter by quarter</p></div></div>
    ${report(data)}
  `;
  { // home layout: main column + a right-hand rail for what needs attention
    const lower = main.querySelector('.bank-lower-grid'), hero = main.querySelector('.balance-hero');
    if (lower && hero) {
      const grid = document.createElement('div'), col = document.createElement('div'), rail = document.createElement('aside');
      grid.className = 'home-grid'; col.className = 'home-main'; rail.className = 'home-rail';
      const after = []; for (let n = hero; n; n = n.nextElementSibling) after.push(n);
      hero.before(grid); grid.append(col, rail); after.forEach(n => { if (n !== lower) col.append(n); }); rail.append(lower);
    }
  }
  // Premium fintech dashboard structure: reorganize existing rendered elements without
  // changing the data model, calculations, routes, form hooks, or event handlers.
  const oldDashHead = main.querySelector('.bank-page-head.dash-head');
  if (oldDashHead) {
    oldDashHead.classList.add('pf-dashboard-header');
    const greeting = oldDashHead.querySelector('h1');
    if (greeting) greeting.textContent = 'Portfolio overview';
    const subtitle = oldDashHead.querySelector('.page-subtitle');
    if (subtitle) subtitle.textContent = 'A clear view of your lending activity and collections';
    const glance = oldDashHead.querySelector('.glance');
    if (glance) glance.classList.add('pf-status-strip');
    const actions = oldDashHead.querySelector('.bank-head-actions');
    if (actions) actions.classList.add('pf-header-actions');
  }
  const quickActions = main.querySelector('.act-grid.bk-quick');
  if (quickActions) {
    quickActions.classList.add('pf-quick-actions');
    quickActions.setAttribute('aria-label','Quick actions');
  }
  const portfolioHero = main.querySelector('.balance-hero');
  if (portfolioHero) portfolioHero.classList.add('pf-portfolio-hero');
  const interestWidget = main.querySelector('.interest-collection-widget');
  if (interestWidget) interestWidget.classList.add('pf-interest-widget');
  const insights = main.querySelector('.bank-insights-grid');
  if (insights) insights.classList.add('pf-insights-grid');
  const lowerPanels = main.querySelector('.bank-lower-grid');
  if (lowerPanels) lowerPanels.classList.add('pf-attention-grid');
  // Split the long portfolio page into two in-widget workspaces.
  // Keep the dashboard summary and action rail together; move analytics and reports
  // into their own tab without re-rendering or changing any source calculations.
  const portfolioGrid = main.querySelector('.home-grid');
  const portfolioMain = portfolioGrid?.querySelector('.home-main');
  const portfolioInsightHeading = portfolioMain && [...portfolioMain.children].find(node =>
    node.classList?.contains('section-heading') &&
    node.querySelector('h2')?.textContent.trim() === 'Charts and risk'
  );
  if (portfolioGrid && portfolioMain && portfolioInsightHeading) {
    const insightNodes = [];
    for (let node = portfolioInsightHeading; node;) {
      const next = node.nextElementSibling;
      insightNodes.push(node);
      node = next;
    }
    const workspace = document.createElement('section');
    workspace.className = 'portfolio-tab-workspace';
    const tabs = document.createElement('div');
    tabs.className = 'bank-tool-tabs portfolio-dashboard-tabs';
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Portfolio dashboard sections');
    tabs.innerHTML = `
      <button type="button" class="btn alt on" role="tab" id="portfolioDashboardTab"
        aria-controls="portfolioDashboardPanel" aria-selected="true" data-portfolio-tab="dashboard">Overview</button>
      <button type="button" class="btn alt" role="tab" id="portfolioInsightsTab"
        aria-controls="portfolioInsightsPanel" aria-selected="false" data-portfolio-tab="insights">Charts & reports</button>`;
    const dashboardPanel = document.createElement('div');
    dashboardPanel.className = 'portfolio-tab-panel';
    dashboardPanel.id = 'portfolioDashboardPanel';
    dashboardPanel.setAttribute('role', 'tabpanel');
    dashboardPanel.setAttribute('aria-labelledby', 'portfolioDashboardTab');
    const insightsPanel = document.createElement('div');
    insightsPanel.className = 'portfolio-tab-panel';
    insightsPanel.id = 'portfolioInsightsPanel';
    insightsPanel.setAttribute('role', 'tabpanel');
    insightsPanel.setAttribute('aria-labelledby', 'portfolioInsightsTab');
    insightsPanel.hidden = true;
    workspace.append(tabs, dashboardPanel, insightsPanel);
    main.insertBefore(workspace, portfolioGrid);
    dashboardPanel.append(portfolioGrid);
    { const act = main.querySelector('.act-grid'), hero = portfolioGrid.querySelector('.balance-hero'); if (act && hero) hero.after(act); }
    insightNodes.forEach(node => insightsPanel.append(node));
    const tabButtons = [...tabs.querySelectorAll('[data-portfolio-tab]')];
    const setPortfolioTab = selected => {
      tabButtons.forEach(button => {
        const active = button.dataset.portfolioTab === selected;
        button.classList.toggle('on', active);
        button.setAttribute('aria-selected', String(active));
        button.tabIndex = active ? 0 : -1;
      });
      dashboardPanel.hidden = selected !== 'dashboard';
      insightsPanel.hidden = selected !== 'insights';
    };
    tabButtons.forEach((button, index) => {
      button.onclick = () => setPortfolioTab(button.dataset.portfolioTab);
      button.onkeydown = event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabButtons.length - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
        tabButtons[next].focus();
        tabButtons[next].click();
      };
    });
  }

  const interestToggle = $('#interestCollectionToggle');
  const interestDetail = $('#interestCollectionDetail');
  const interestMonthSelect = $('#interestCollectionMonth');
  let interestView = 'pending';
  const renderInterestShortfall = monthKey => {
    const m = interestMonths.find(x => x.month === monthKey) || selectedInterestMonth;
    $('#interestCollectionTotals').innerHTML = '<span>Expected <b>'+rs(m.expected)+'</b></span><span>Collected <b>'+rs(m.collected)+'</b></span><span>Pending <b>'+rs(m.pending)+'</b></span><span>Collection <b>'+Number(m.collection_pct||0).toFixed(1)+'%</b></span>';
    const loans = m.loans || [];
    const lists = {
      pending: loans.filter(x => x.expected > x.collected).sort((a,b)=>b.shortfall-a.shortfall || a.name.localeCompare(b.name)),
      paid: loans.filter(x => x.collected > 0).sort((a,b)=>b.collected-a.collected || a.name.localeCompare(b.name)),
      // Active loans with no interest due or received yet this month (first charge still ahead). Display only.
      upcoming: (data.loans || []).filter(l => l.status !== 'Closed' && String(l.start).slice(0, 7) <= m.month && !loans.some(x => x.id === l.id)).sort((a,b)=>String(a.next_date||'9').localeCompare(b.next_date||'9') || a.name.localeCompare(b.name))
    };
    const paidView = interestView === 'paid', upcomingView = interestView === 'upcoming';
    $('#interestListTitle').textContent = upcomingView ? 'Interest not yet due' : paidView ? 'Who has paid' : 'Monthly interest shortfall';
    $('#interestListNote').textContent = upcomingView ? 'Active loans whose next interest is still ahead, so they are not counted as pending yet' : paidView ? 'Borrowers who paid any interest in the selected month, in full or in part' : 'Borrowers who paid less than the interest expected for the selected month';
    document.querySelectorAll('[data-interest-view]').forEach(b => {
      const view = b.dataset.interestView;
      b.textContent = (view === 'paid' ? 'Paid' : view === 'upcoming' ? 'Not yet due' : 'Pending') + ' (' + lists[view].length + ')';
      b.setAttribute('aria-pressed', String(view === interestView));
    });
    const status = x => x.expected <= x.collected ? ['Current','Paid in full'] : x.collected > 0 ? ['SMA-0','Part paid'] : (x.due_date && x.due_date > data.today ? ['Current','Due later'] : ['SMA-2','Not paid']);
    if (upcomingView) {
      $('#interestCollectionRows').innerHTML = lists.upcoming.map(l => '<tr><td><a href="#loan/'+l.id+'"><b>'+esc(l.name)+'</b></a><small>'+esc(l.phone||'')+'</small></td><td>'+esc(l.code)+'</td><td class="num">'+rs(l.next_amount || monthlyInterestEstimate(l))+'</td><td class="num">'+rs(0)+'</td><td class="num">—</td><td><span class="tag SMA-0">Due '+(l.next_date ? dt(l.next_date) : 'later')+'</span></td></tr>').join('') || '<tr><td colspan="6" class="interest-no-offenders">Every active loan already has interest due or received for this month.</td></tr>';
      return;
    }
    $('#interestCollectionRows').innerHTML = lists[interestView].map(x=>'<tr><td><a href="#loan/'+x.id+'"><b>'+esc(x.name)+'</b></a><small>'+esc(x.phone||'')+'</small></td><td>'+esc(x.code)+'</td><td class="num">'+rs(x.expected)+'</td><td class="num">'+rs(x.collected)+'</td><td class="num">'+(x.shortfall > 0 ? '<b class="interest-shortfall">'+rs(x.shortfall)+'</b>' : rs(0))+'</td><td><span class="tag '+status(x)[0]+'">'+status(x)[1]+'</span></td></tr>').join('') || '<tr><td colspan="6" class="interest-no-offenders">'+(paidView ? 'No interest has been collected for this month yet.' : 'No borrowers are below expected interest for this month.')+'</td></tr>';
  };
  interestToggle.onclick = () => {
    const open = interestDetail.hidden;
    interestDetail.hidden = !open;
    interestToggle.setAttribute('aria-expanded',String(open));
    interestToggle.classList.toggle('is-open',open);
    if(open) renderInterestShortfall(interestMonthSelect.value);
  };
  interestMonthSelect.onchange = () => renderInterestShortfall(interestMonthSelect.value);
  document.querySelectorAll('[data-interest-view]').forEach(b => b.onclick = () => { interestView = b.dataset.interestView; renderInterestShortfall(interestMonthSelect.value); });
  $('#add').onclick = () => loanForm();
  const principalTrigger = $('#principalPanelOpen');
  principalTrigger.onclick = e => { if (!e.target.closest('a,button')) openPrincipalPanel(); };
  principalTrigger.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === principalTrigger) { e.preventDefault(); openPrincipalPanel(); } };
  $('#hero-add').onclick = () => loanForm();
  { const eye = $('#eyeToggle'); const apply = on => { document.body.classList.toggle('mask-money', on); eye.setAttribute('aria-pressed', String(on)); eye.querySelector('.eye-txt').textContent = on ? 'Show amounts' : 'Hide amounts'; };
    let saved = false; try { saved = localStorage.getItem('ll-mask') === '1'; } catch (e) {}
    apply(saved); eye.onclick = () => { const on = !document.body.classList.contains('mask-money'); apply(on); try { localStorage.setItem('ll-mask', on ? '1' : '0'); } catch (e) {} }; }
  main.querySelectorAll('[data-act=loan]').forEach(b => b.onclick = () => loanForm());

  // Home v6 (clean "Today / Your overview" layout). Display only: reads the same totals/loans already loaded; the older blocks stay in the page for their handlers.
  { const head = main.querySelector('.dash-head'); if (head) {
    const COL = ['#8b4cf7', '#0b4fb0', '#12a5b3', '#d95a00', '#9b0033'];
    const mths = interestMonths.slice(-12); const maxv = Math.max(1, ...mths.map(m => Math.max(Number(m.collected) || 0, Number(m.expected) || 0)));
    const W = 640, H = 150, pt = (v, i) => (mths.length > 1 ? i / (mths.length - 1) * W : W / 2).toFixed(1) + ',' + (H - 6 - (Number(v) || 0) / maxv * (H - 14)).toFixed(1);
    const chart = mths.length ? '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" class="st-svg" role="img" aria-label="Interest collected versus expected by month">' + [0.25, 0.5, 0.75].map(f => '<line x1="0" x2="' + W + '" y1="' + (H * f).toFixed(0) + '" y2="' + (H * f).toFixed(0) + '" class="st-grid-line"/>').join('') + '<polyline class="st-line-prev" points="' + mths.map((m, i) => pt(m.expected, i)).join(' ') + '"/><polyline class="st-line" points="' + mths.map((m, i) => pt(m.collected, i)).join(' ') + '"/></svg><div class="st-axis"><span>' + monthName(mths[0].month) + '</span><span>' + monthName(mths[mths.length - 1].month) + '</span></div>' : '<p class="panel-empty">Monthly history will appear here.</p>';
    const bk = data.buckets.filter(b => b.name !== 'Closed'); const tot = Math.max(1, bk.reduce((a, b) => a + Number(b.outstanding || 0), 0));
    const person = l => '<span><b>' + esc(l.name) + '</b><small>' + esc(l.code) + '</small></span>';
    const top5 = data.loans.filter(l => l.status !== 'Closed' && Number(l.outstanding) > 0 && l.money_type !== 'Saving').sort((a, b) => Number(b.outstanding) - Number(a.outstanding)).slice(0, 5);
    const sec = document.createElement('section'); sec.className = 'st-home';
    sec.innerHTML =
      '<div class="st-h"><h2>Today</h2><button type="button" class="st-btn" id="stNew">+ New loan</button></div>' +
      '<div class="st-today"><div class="st-chart"><div class="st-metrics"><div><span>Interest received · ' + monthName(selectedInterestMonth.month) + '</span><b class="st-num">' + rs(selectedInterestMonth.collected) + '</b></div><div><span>Expected this month</span><b class="st-num">' + rs(selectedInterestMonth.expected) + '</b></div><div><span>Collected</span><b class="st-num">' + selectedInterestMonth.collection_pct.toFixed(1) + '%</b></div></div>' + chart + '<div class="st-legend"><i class="a"></i>Received <i class="b"></i>Expected</div></div>' +
      '<div class="st-side"><div class="st-kv"><span>Money lent out</span><button type="button" class="st-link" id="stPrin">View</button><b class="st-num">' + rs(t.outstanding) + '</b><small>Still to come back · ' + t.active + ' running loans</small></div>' +
      '<div class="st-kv"><span>Interest still to receive</span><a class="st-link" href="' + (me.access?.full === false ? '#follow-ups' : '#collections') + '">View</a><b class="st-num">' + rs(t.interest_due) + '</b><small>' + (t.overdue_loans ? t.overdue_loans + ' loan(s) late' : 'Nobody is late') + '</small></div></div></div>' +
      '<div class="st-h"><h2>Your overview</h2><a class="st-btn" href="#health">Portfolio health</a></div>' +
      '<div class="st-grid">' +
      '<div class="st-card"><h3>Repayment health</h3><p class="st-sub">Principal by overdue stage</p><div class="st-stack">' + bk.map((b, i) => '<i style="flex:' + Math.max(Number(b.outstanding || 0) / tot, 0.004) + ';background:' + COL[i % 5] + '"></i>').join('') + '</div>' + bk.map((b, i) => '<div class="st-row"><span><i class="sw" style="background:' + COL[i % 5] + '"></i>' + LATE[b.name] + ' <small>(' + b.count + ')</small></span><b class="st-num">' + rs(b.outstanding) + '</b></div>').join('') + '<div class="st-foot"><a href="#borrowers">View all loans</a><span>Principal given back ' + t.cover_pct + '%</span></div></div>' +
      '<div class="st-card"><h3>This month’s interest</h3><p class="st-sub">' + monthName(selectedInterestMonth.month) + ' · received vs expected</p><div class="st-row"><span>Received</span><b class="st-num">' + rs(selectedInterestMonth.collected) + '</b></div><div class="st-row"><span>Expected</span><b class="st-num">' + rs(selectedInterestMonth.expected) + '</b></div><div class="st-row"><span>Pending</span><b class="st-num due">' + rs(selectedInterestMonth.pending) + '</b></div><div class="st-bar"><i style="width:' + Math.min(100, Math.max(0, selectedInterestMonth.collection_pct)) + '%"></i></div><div class="st-foot"><button type="button" class="st-link" id="stInt">View who has paid</button><span>' + selectedInterestMonth.collection_pct.toFixed(1) + '% collected</span></div></div>' +
      '<div class="st-card st-insight"><h3>Quick access</h3><p class="st-sub">Jump to the tools you use most</p><a href="#borrowers">Record a payment →</a><a href="#settle">Settlement quote →</a><a href="#people">People who owe you →</a><a href="#follow-ups">Reminders →</a><a href="#eod">Accounts →</a></div>' +
      '<div class="st-card"><h3>Top borrowers by money lent</h3><p class="st-sub">Largest principal still with borrowers</p>' + (top5.map(l => '<a class="st-row st-link-row" href="#loan/' + l.id + '">' + person(l) + '<b class="st-num">' + rs(l.outstanding) + '</b></a>').join('') || '<p class="panel-empty">No running loans.</p>') + '<div class="st-foot"><a href="#people">View all people</a></div></div>' +
      '<div class="st-card"><h3>Late payments</h3><p class="st-sub">Call these first</p>' + (late.slice(0, 5).map(l => '<a class="st-row st-link-row" href="#loan/' + l.id + '">' + person(l) + '<span class="st-badge ' + (l.dpd > 30 ? 'bad' : 'warn') + '">' + l.dpd + ' days late</span></a>').join('') || '<p class="panel-empty">Nobody is late. 🎉</p>') + '<div class="st-foot"><a href="#borrowers">View all borrowers</a></div></div>' +
      '<div class="st-card"><h3>Coming up</h3><p class="st-sub">Due in the next 7 days</p>' + (soon.slice(0, 5).map(l => '<a class="st-row st-link-row" href="#loan/' + l.id + '">' + person(l) + '<span class="st-meta">' + dt(l.followup) + '</span></a>').join('') || '<p class="panel-empty">Nothing due this week.</p>') + '<div class="st-foot"><a href="#follow-ups">View reminders</a></div></div>' +
      '</div>';
    head.after(sec);
    $('#stNew').onclick = () => loanForm();
    $('#stPrin').onclick = () => $('#principalPanelOpen') && $('#principalPanelOpen').click();
    $('#stInt').onclick = () => { const b = $('#interestCollectionToggle'); if (b) { b.click(); b.scrollIntoView({behavior: 'smooth', block: 'center'}); } };
  } }
  buildAcmeDashboard(main, { totals: t, selectedInterestMonth, late, soon });
}

function buildAcmeDashboard(main, context) {
  // Presentation-only dashboard composition. All displayed figures come from the
  // already-calculated dashboard payload; no financial formulas or API calls here.
  const { totals: t, selectedInterestMonth: month, late, soon } = context;
  const existingHeader = main.querySelector('.bank-page-head.dash-head');
  const quickActions = main.querySelector('.act-grid.bk-quick');
  const alert = main.querySelector('.bk-alert');
  const balance = main.querySelector('.balance-hero');
  const interest = main.querySelector('.interest-collection-widget');
  const homeGrid = main.querySelector('.home-grid');
  if (!existingHeader || !balance || !homeGrid || main.querySelector('.ll-acme-dashboard')) return;

  const dashboard = document.createElement('section');
  dashboard.className = 'll-acme-dashboard';
  const heading = document.createElement('div');
  heading.className = 'll-acme-page-heading';
  heading.innerHTML = '<div><div class="ll-acme-kicker">LENDLEDGER / WORKSPACE</div><h1>Dashboard</h1><p>Portfolio performance and what needs your attention today.</p></div>';
  const actions = existingHeader.querySelector('.bank-head-actions');
  const eye = existingHeader.querySelector('.eye-toggle');
  const actionBar = document.createElement('div');
  actionBar.className = 'll-acme-page-actions';
  if (actions) actionBar.append(actions);
  if (eye) actionBar.append(eye);
  heading.append(actionBar);

  const metrics = document.createElement('div');
  metrics.className = 'll-acme-metric-strip';
  const metric = (label, value, note, tone) => {
    const card = document.createElement('article');
    card.className = 'll-acme-metric ' + (tone || '');
    const l = document.createElement('span'); l.className = 'll-acme-metric-label'; l.textContent = label;
    const v = document.createElement('strong'); v.className = 'll-acme-metric-value'; v.textContent = value;
    const n = document.createElement('small'); n.textContent = note;
    card.append(l, v, n); return card;
  };
  metrics.append(
    metric('Outstanding principal', rs(t.outstanding), 'Still to be returned', 'blue'),
    metric('Active loans', String(t.active), 'Currently running'),
    metric('Interest received', rs(t.interest_paid), 'Recognised revenue', 'green'),
    metric('Interest pending', rs(t.interest_due), 'Billed, not yet received', 'amber'),
    metric('Collection rate', Number(month.collection_pct || 0).toFixed(1) + '%', monthName(month.month) + ' collection'),
    metric('Overdue loans', String(t.overdue_loans || late.length), late.length + ' borrowers need attention', late.length ? 'red' : 'green')
  );

  const content = document.createElement('div');
  content.className = 'll-acme-dashboard-content';
  const mainColumn = document.createElement('div');
  mainColumn.className = 'll-acme-dashboard-primary';
  const sideColumn = document.createElement('aside');
  sideColumn.className = 'll-acme-dashboard-side';
  mainColumn.append(balance);
  if (interest) mainColumn.append(interest);
  mainColumn.append(homeGrid);
  if (alert) sideColumn.append(alert);
  if (quickActions) {
    const quickPanel = document.createElement('section');
    quickPanel.className = 'll-acme-quick-panel';
    const quickTitle = document.createElement('h2'); quickTitle.textContent = 'Quick actions';
    quickPanel.append(quickTitle, quickActions);
    sideColumn.append(quickPanel);
  }
  const attention = homeGrid.querySelector('.home-rail');
  if (attention) {
    attention.classList.add('ll-acme-attention');
    const h = document.createElement('h2'); h.textContent = 'Needs attention';
    attention.prepend(h);
    sideColumn.append(attention);
  }
  content.append(mainColumn, sideColumn);
  const st = main.querySelector('.st-home');
  if (st) { const k = document.createElement('div'); k.className = 'st-kpis';
    const ic = {a: '₹', b: '▤', c: '⏳', d: '%'};
    const card = (cls, icon, label, value, note) => '<article class="st-kpi ' + cls + '"><span class="st-ico">' + icon + '</span><span class="st-kl">' + label + '</span><b class="st-num">' + value + '</b><small>' + note + '</small></article>';
    k.innerHTML = card('g', ic.a, 'Money lent out', rs(t.outstanding), 'Still to come back') + card('b', ic.b, 'Running loans', String(t.active), (t.overdue_loans || late.length) + ' late · ' + soon.length + ' due soon') + card('o', ic.c, 'Interest pending', rs(t.interest_due), 'Billed, not yet received') + card('p', ic.d, 'Collection rate', Number(month.collection_pct || 0).toFixed(1) + '%', monthName(month.month) + ' interest collected');
    const spark = (key, cls) => { const ms = (data.interestComparison || []).slice(-8); if (ms.length < 2) return ''; const mx = Math.max(1, ...ms.map(m => Number(m[key]) || 0)); return '<svg class="st-spark ' + cls + '" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + ms.map((m, i) => (i / (ms.length - 1) * 100).toFixed(1) + ',' + (22 - (Number(m[key]) || 0) / mx * 20).toFixed(1)).join(' ') + '"/></svg>'; };
    const foot = '<div class="st-live"><span class="dot"></span>Live<em>' + dt(data.today) + '</em></div>';
    [...k.children].forEach((el, i) => el.insertAdjacentHTML('beforeend', [spark('collected', 'g'), '', spark('pending', 'o'), spark('collection_pct', 'p')][i] + foot));
    st.prepend(k); dashboard.append(heading, metrics, st, content); }
  else dashboard.append(heading, metrics, content);
  existingHeader.replaceWith(dashboard);
}

// Bank-style filter bar for a table: search, optional dropdowns on columns, and a date range (rows carry data-d="YYYY-MM-DD").
// Display only: it hides/shows rows and never changes any record or total.
function tableFilter(table, {selects = [], dates = true} = {}) {
  const body = table?.tBodies?.[0];
  if (!body) return;
  const rows = [...body.rows].filter(r => r.cells.length > 1);
  if (rows.length < 2) return;
  const bar = document.createElement('div');
  bar.className = 'filter-row';
  const uniq = col => [...new Set(rows.map(r => (r.cells[col]?.textContent || '').trim()).filter(Boolean))].sort();
  bar.innerHTML = '<input type="search" class="ft-q" placeholder="Search…" aria-label="Search">'
    + selects.map((sel, i) => '<select class="ft-s" data-i="' + i + '" aria-label="' + esc(sel.label) + '"><option value="">' + esc(sel.label) + ': all</option>' + uniq(sel.col).map(v => '<option>' + esc(v) + '</option>').join('') + '</select>').join('')
    + (dates ? '<label class="ft-d">From <input type="date" class="ft-from"></label><label class="ft-d">To <input type="date" class="ft-to"></label>' : '')
    + '<span class="ft-count"></span><button type="button" class="btn alt ft-clear">Clear</button>';
  (table.closest('.table') || table).before(bar);
  const q = bar.querySelector('.ft-q'), from = bar.querySelector('.ft-from'), to = bar.querySelector('.ft-to'), count = bar.querySelector('.ft-count');
  const apply = () => {
    const term = q.value.trim().toLowerCase();
    let shown = 0;
    rows.forEach(r => {
      const ok = (!term || r.textContent.toLowerCase().includes(term))
        && [...bar.querySelectorAll('.ft-s')].every(el => !el.value || (r.cells[selects[Number(el.dataset.i)].col]?.textContent || '').trim() === el.value)
        && (!from?.value || (r.dataset.d || '') >= from.value) && (!to?.value || (r.dataset.d || '') <= to.value);
      r.hidden = !ok; if (ok) shown++;
    });
    count.textContent = 'Showing ' + shown + ' of ' + rows.length;
  };
  bar.addEventListener('input', apply);
  bar.querySelector('.ft-clear').onclick = () => { q.value = ''; bar.querySelectorAll('select').forEach(el => el.value = ''); if (from) from.value = ''; if (to) to.value = ''; apply(); };
  apply();
}

const recentFilter = main => { const card = [...main.querySelectorAll('.card')].find(c => c.querySelector('h2')?.textContent === 'Recent transactions'); if (card) tableFilter(card.querySelector('table'), {selects: [{label: 'Bank', col: 2}, {label: 'CR / DR', col: 4}], dates: true}); };
function openPrintableReport(title, subtitle, tableHtml, summaryHtml = '') {
  const win = window.open('', '_blank');
  if (!win) { toast('Allow pop-ups to export the PDF report'); return; }
  const generated = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });
  win.document.open();
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
  <style>
    @page{size:A4 landscape;margin:12mm}
    *{box-sizing:border-box}body{font:10px Arial,Helvetica,sans-serif;color:#18283a;margin:0}
    header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0b5cab;padding:0 0 10px;margin-bottom:14px}
    h1{font-size:20px;margin:0 0 4px;color:#0b5cab}p{margin:0;color:#64748b;font-size:10px}
    .meta{text-align:right;font-size:9px;color:#64748b}.summary{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 13px}
    .summary span{display:inline-block;border:1px solid #dbe4ed;background:#f5f8fb;border-radius:4px;padding:7px 10px;font-size:10px}
    table{width:100%;border-collapse:collapse;table-layout:auto}thead{display:table-header-group}
    th{background:#eaf2f9;color:#264661;text-align:left;font-size:9px;font-weight:700}
    th,td{border:1px solid #d9e1e8;padding:6px 7px;vertical-align:top;word-break:break-word}
    tbody tr:nth-child(even){background:#f8fafc}tfoot{font-weight:700;background:#edf4fa}
    .num{text-align:right;white-space:nowrap}.footer{margin-top:10px;color:#7b8795;font-size:8px}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body>
  <header><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="meta">LendLedger · Private Lending CRM<br>Generated ${esc(generated)}</div></header>
  ${summaryHtml ? '<div class="summary">' + summaryHtml + '</div>' : ''}
  ${tableHtml}<div class="footer">Confidential financial records. Verify report figures against the live ledger before making decisions.</div>
  <script>window.addEventListener('load',()=>{setTimeout(()=>window.print(),250)});</script>
  </body></html>`);
  win.document.close();
}


function mountBankFilterDrawer(main, selector, title, inline) {
  if (inline) { const b = main.querySelector(selector); if (b) b.classList.add('inline-filter-bar'); return; }
  const reopenDrawer = !!document.querySelector('.bank-filter-drawer.open');
  document.querySelectorAll('.bank-filter-backdrop,.bank-filter-drawer').forEach(el=>el.remove());
  const bar = main.querySelector(selector);
  if (!bar || bar.dataset.drawerMounted === 'true') return;
  bar.dataset.drawerMounted = 'true';
  const trigger = document.createElement('button');
  trigger.type = 'button'; trigger.className = 'btn alt bank-filter-trigger';
  trigger.innerHTML = '<span aria-hidden="true">☷</span> Filters <span class="bank-filter-badge" hidden>0</span>';
  const chips = document.createElement('div'); chips.className = 'bank-filter-chips'; chips.setAttribute('aria-live','polite');
  bar.before(trigger); trigger.after(chips);
  const backdrop = document.createElement('div'); backdrop.className = 'bank-filter-backdrop'; backdrop.hidden = true;
  const drawer = document.createElement('aside'); drawer.className = 'bank-filter-drawer'; drawer.setAttribute('role','dialog'); drawer.setAttribute('aria-modal','true'); drawer.setAttribute('aria-label',title);
  const head = document.createElement('div'); head.className = 'bank-filter-drawer-head';
  head.innerHTML = '<div><small>REFINE RESULTS</small><h2>'+title+'</h2></div><button type="button" class="bank-filter-close" aria-label="Close filters">×</button>';
  const body = document.createElement('div'); body.className = 'bank-filter-drawer-body';
  const footer = document.createElement('div'); footer.className = 'bank-filter-drawer-foot';
  const clear = document.createElement('button'); clear.type='button'; clear.className='btn alt'; clear.textContent='Clear all';
  const done = document.createElement('button'); done.type='button'; done.className='btn'; done.textContent='Done';
  footer.append(clear,done); drawer.append(head,body,footer); body.append(bar);
  document.body.append(backdrop,drawer);
  const close=()=>{drawer.classList.remove('open');backdrop.hidden=true;trigger.setAttribute('aria-expanded','false');};
  const open=()=>{backdrop.hidden=false;drawer.classList.add('open');trigger.setAttribute('aria-expanded','true');drawer.querySelector('.bank-filter-close').focus();};
  trigger.setAttribute('aria-expanded','false');
  trigger.onclick=open; head.querySelector('button').onclick=close; done.onclick=close; backdrop.onclick=close;
  drawer.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
  const controls=()=>[...bar.querySelectorAll('select,input')];
  const renderChips=()=>{
    const active=controls().filter(el=>el.value);
    chips.innerHTML='';
    active.forEach(el=>{
      const label=el.closest('label')?.childNodes[0]?.textContent?.trim()||el.getAttribute('aria-label')||'Filter';
      const value=el.type==='date'?new Date(el.value+'T00:00:00').toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'}):(el.selectedOptions?.[0]?.textContent||el.value);
      const chip=document.createElement('button');chip.type='button';chip.className='bank-filter-chip';chip.textContent=label+': '+value+' ×';
      chip.onclick=()=>{el.value='';el.dispatchEvent(new Event(el.tagName==='INPUT'?'input':'change',{bubbles:true}));renderChips();};
      chips.append(chip);
    });
    const badge=trigger.querySelector('.bank-filter-badge');badge.textContent=String(active.length);badge.hidden=!active.length;
    if(!active.length)chips.innerHTML='<span class="bank-filter-hint">No filters applied</span>';
  };
  controls().forEach(el=>{el.addEventListener('change',renderChips);el.addEventListener('input',renderChips);});
  const reset=bar.querySelector('button');
  if(reset){reset.textContent='Clear all filters';reset.classList.add('bank-filter-reset');reset.addEventListener('click',()=>{setTimeout(renderChips,0);});}
  clear.onclick=()=>{if(reset)reset.click();else{controls().forEach(el=>{el.value='';el.dispatchEvent(new Event(el.tagName==='INPUT'?'input':'change',{bubbles:true}));});renderChips();}};
  const dates=controls().filter(el=>el.type==='date');
  if(dates.length>=2){
    const presets=document.createElement('div');presets.className='bank-filter-presets';
    presets.innerHTML='<span>Date range</span><div><button type="button" data-range="today">Today</button><button type="button" data-range="week">This week</button><button type="button" data-range="month">This month</button><button type="button" data-range="last">Last month</button></div>';
    bar.prepend(presets);
    presets.querySelectorAll('[data-range]').forEach(btn=>btn.onclick=()=>{
      const now=new Date(), start=new Date(now), end=new Date(now), key=btn.dataset.range;
      if(key==='week'){const day=(now.getDay()+6)%7;start.setDate(now.getDate()-day);}
      if(key==='month')start.setDate(1);
      if(key==='last'){start.setDate(1);start.setMonth(start.getMonth()-1);end.setDate(0);}
      const iso=d=>{const y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,'0'),day=String(d.getDate()).padStart(2,'0');return y+'-'+m+'-'+day;};
      dates[0].value=iso(start);dates[1].value=iso(end);
      dates.forEach(el=>el.dispatchEvent(new Event('change',{bubbles:true})));renderChips();
    });
  }
  renderChips();
  if(reopenDrawer)open();
}

function borrowers(main, mode = 'borrowers') {
  const isLending = mode === 'lending', isSavings = mode === 'savings';
  const title = isLending ? 'Lending tracker' : isSavings ? 'Savings tracker' : 'Borrower tracker';
  const moneyType = isLending ? 'Lend' : isSavings ? 'Saving' : '';
  const records = data.loans.filter(l => !moneyType || (l.money_type || 'Lend') === moneyType);
  if (!records.length) {
    main.innerHTML = `<div class="card empty"><h2>No ${isSavings ? 'savings' : isLending ? 'lending' : 'borrower'} records yet</h2><p>Add a record using New loan and choose Money purpose: ${isSavings ? 'Saving' : 'Lend'}.</p><button class="btn" id="add">+ Add ${isSavings ? 'saving' : 'lending'} record</button></div>`;
    $('#add').onclick = () => loanForm(null, isSavings ? 'Saving' : 'Lend');
    return;
  }
  main.innerHTML = `<div class="bar"><h1>${title}</h1><input id="q" type="search" placeholder="Search name, phone, loan ID" value="${esc(filter.q)}">
  <select id="st" aria-label="Status filter">${[['', 'All statuses'], ['Overdue', 'Overdue'], ['Active', 'On time']].map(([v, n]) => `<option value="${v}" ${v === filter.status ? 'selected' : ''}>${n}</option>`).join('')}</select>
  <button type="button" class="btn alt" id="moreCols" aria-pressed="false">Show all columns</button><a class="btn alt" href="/api/export.csv">Export CSV</a><button class="btn alt" id="pdf">Export PDF</button><button class="btn" id="add">+ New ${isSavings ? 'saving' : isLending ? 'lending' : 'loan'}</button></div><div class="card bank-filter-bar" id="loanFilterBar"><label>Bank<select id="loanBankFilter"><option value="">All banks</option>${[...new Set(records.map(l=>String(l.bank_name||'CASH').toUpperCase()))].sort().map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('')}</select></label><label>Start from<input id="loanFromFilter" type="date"></label><label>Start to<input id="loanToFilter" type="date"></label><button type="button" class="btn alt small" id="loanFilterReset">Reset filters</button></div><div class="interest-tabs" id="tabs" role="group" aria-label="Active or closed"></div><div class="table" id="list"></div>`;
  let loanBank='', loanFrom='', loanTo='';
  mountBankFilterDrawer(main, '#loanFilterBar', 'Filter loans', true);
  $('#list').onclick = e => { const tr = e.target.closest('tbody tr'); if (!tr || e.target.closest('a,button,input,select,label')) return; const a = tr.querySelector('a[href^="#loan/"]'); if (a) location.hash = a.getAttribute('href'); };
  const cols = [['code', 'Loan ID'], ['name', 'Name / Phone'], ['principal', 'Principal', 1], ['bank_name', 'Paid from'], ['roi', 'ROI', 1], ['start', 'Start date'], ['next_date', 'Next interest date'], ['status', 'Overdue status'], ['dpd', 'Days overdue', 1], ['outstanding', 'Principal left', 1], ['cover_pct', 'Interest cover'], ['collateral_type', 'Collateral'], ['guarantor_name', 'Guarantor']];
  $('#moreCols').onclick = e => { const on = $('#list').classList.toggle('more-cols'); e.currentTarget.setAttribute('aria-pressed', String(on)); e.currentTarget.textContent = on ? 'Show fewer columns' : 'Show all columns'; };
  const draw = () => {
    const q = filter.q.toLowerCase(), closedTab = filter.tab === 'closed';
    const nClosed = records.filter(l => l.status === 'Closed').length;
    $('#tabs').innerHTML = `<button type="button" data-tab="active" aria-pressed="${!closedTab}">Active (${records.length - nClosed})</button><button type="button" data-tab="closed" aria-pressed="${closedTab}">Closed (${nClosed})</button>`;
    $('#tabs').querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { filter.tab = b.dataset.tab; draw(); });
    const list = records.filter(l => (closedTab ? l.status === 'Closed' : l.status !== 'Closed') && (!q || [l.name, l.phone, l.code, l.guarantor_name, l.bank_name].join(' ').toLowerCase().includes(q)) && (!filter.status || l.status === filter.status || l.bucket === filter.status) && (!loanBank || String(l.bank_name||'CASH').toUpperCase()===loanBank) && (!loanFrom || String(l.start||'')>=loanFrom) && (!loanTo || String(l.start||'')<=loanTo))
      .sort((a, b) => { if (filter.sort === 'dpd') { const od = r => Number(r.dpd) > 0 || Number(r.overdue_amount) > 0; const pri = (od(b) - od(a)) || (od(a) ? Number(b.dpd) - Number(a.dpd) : 0) || String(a.next_date || '9999').localeCompare(String(b.next_date || '9999')) || String(a.name).localeCompare(String(b.name)); return -filter.dir * pri; } const x = a[filter.sort], y = b[filter.sort]; return filter.dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))); });
    $('#list').innerHTML = `<table><thead><tr>${cols.map(c => `<th data-sort="${c[0]}" class="${c[2] ? 'num' : ''}">${c[1]}${filter.sort === c[0] ? (filter.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody>${list.map(l => `<tr data-id="${l.id}">
    <td><a href="#loan/${l.id}">${l.code}</a></td><td><button type="button" class="borrower-quick-trigger" data-quick-loan="${l.id}" aria-haspopup="true" aria-expanded="false">${esc(l.name)}</button><small>${esc(l.phone)}</small></td><td class="num">${rs(l.principal)}</td><td><span class="tag bank-tag">${esc(l.bank_name || 'CASH')}</span></td><td class="num roi-cell"><b>${Number(l.roi)}% - ${rs(roiChargeAmount(l))}</b></td><td>${dt(l.start)}</td><td>${l.next_date && l.next_date <= data.today && l.status !== 'Closed' ? `<span class="tag SMA-0">${dt(l.next_date)}</span>` : dt(l.next_date)}</td>
    <td>${tag(l)}</td><td class="num">${l.dpd}<small>${l.overdue_amount ? rs(l.overdue_amount) : ''}</small></td><td class="num">${rs(l.outstanding)}</td><td>${meter(l.cover_pct)}<small>${l.cover_pct}%${l.cover_pct >= 100 ? ' · break-even ✓' : ''}</small></td>
    <td>${esc(l.collateral_type)}</td><td>${esc(l.guarantor_name) || '—'}<small>${esc(l.guarantor_phone)}</small></td></tr>`).join('') || `<tr><td colspan="13">${closedTab ? 'No closed loans.' : 'No matching loans.'}</td></tr>`}</tbody></table><div class="loan-mobile-list">${list.map(l =>
      '<article class="loan-mobile-card" data-id="'+l.id+'">'+
        '<div class="loan-mobile-card-head"><div class="loan-mobile-identity">'+
          '<span class="loan-mobile-id">LOAN · '+esc(l.code || '—')+'</span>'+
          '<button type="button" class="borrower-quick-trigger loan-mobile-name" data-quick-loan="'+l.id+'" aria-haspopup="true" aria-expanded="false">'+esc(l.name || 'Name not available')+'</button>'+
          '<span class="loan-mobile-phone">'+esc(l.phone || 'Phone not available')+'</span>'+
        '</div><div class="loan-mobile-status">'+tag(l)+'</div></div>'+
        '<div class="loan-mobile-values">'+
          '<div><small>Principal</small><b>'+rs(l.principal)+'</b></div>'+
          '<div><small>Principal left</small><b>'+rs(l.outstanding)+'</b></div>'+
          '<div><small>ROI</small><b>'+Number(l.roi)+'% · '+rs(roiChargeAmount(l))+'</b></div>'+
          '<div><small>Days overdue</small><b>'+Number(l.dpd || 0)+(l.overdue_amount ? ' · '+rs(l.overdue_amount) : '')+'</b></div>'+
        '</div><div class="loan-mobile-details">'+
          '<div><small>Paid from</small><span>'+esc(l.bank_name || 'CASH')+'</span></div>'+
          '<div><small>Next interest date</small><span>'+dt(l.next_date)+'</span></div>'+
          '<div><small>Start date</small><span>'+dt(l.start)+'</span></div>'+
          '<div><small>Interest cover</small><span>'+Number(l.cover_pct || 0)+'%</span></div>'+
        '</div><a class="loan-mobile-open" href="#loan/'+l.id+'">View loan details <span aria-hidden="true">→</span></a>'+
      '</article>'
    ).join('') || '<div class="loan-mobile-empty">'+(closedTab ? 'No closed loans.' : 'No matching loans.')+'</div>'}</div></div>`;
    const quickCard = (() => {
      let el = document.getElementById('borrowerQuickCard');
      if (!el) { el = document.createElement('aside'); el.id = 'borrowerQuickCard'; el.className = 'borrower-quick-card'; el.hidden = true; el.setAttribute('role','dialog'); el.setAttribute('aria-label','Borrower loan summary'); document.body.appendChild(el); }
      return el;
    })();
    let quickTimer = null, quickPinned = false;
    const hideQuickCard = () => { quickCard.hidden = true; quickPinned = false; document.querySelectorAll('.borrower-quick-trigger[aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded','false')); };
    const showQuickCard = async trigger => {
      clearTimeout(quickTimer);
      const loanId = trigger.dataset.quickLoan;
      trigger.setAttribute('aria-expanded','true');
      quickCard.hidden = false;
      quickCard.innerHTML = '<div class="borrower-quick-loading">Loading loan summary…</div>';
      const rect = trigger.getBoundingClientRect();
      const place = () => {
        const w = Math.min(340, window.innerWidth - 24);
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - w - 12));
        const top = Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - quickCard.offsetHeight - 12));
        quickCard.style.left = left + 'px'; quickCard.style.top = top + 'px';
      };
      place();
      try {
        const detail = await call('loans/' + encodeURIComponent(loanId));
        if (!trigger.isConnected || trigger.dataset.quickLoan !== loanId || quickCard.hidden) return;
        const paidMonths = new Set((detail.ledger || []).filter(p => Number(p.to_interest || 0) > 0).map(p => String(p.date || '').slice(0,7)).filter(Boolean)).size;
        quickCard.innerHTML = `<div class="borrower-quick-head"><div><b>${esc(detail.name)}</b><small>${esc(detail.code)} · ${esc(detail.phone)}</small></div><span class="tag ${detail.status === 'Closed' ? 'Closed' : 'Current'}">${detail.status === 'Closed' ? 'Closed' : 'Active'}</span></div><div class="borrower-quick-grid"><div><small>Total interest paid</small><b>${rs(detail.interest_paid || 0)}</b></div><div><small>Months paid</small><b>${paidMonths}</b></div><div><small>Next interest date</small><b>${dt(detail.next_date)}</b></div><div><small>Loan status</small><b>${detail.status === 'Closed' ? 'Closed' : 'Active'}</b></div></div><p>Interest totals include only recorded interest received. Multiple payments in one calendar month count as one month.</p>`;
        place();
      } catch (error) {
        quickCard.innerHTML = '<div class="borrower-quick-loading">' + esc(error.message || 'Could not load loan summary.') + '</div>';
        place();
      }
    };
    $('#list').querySelectorAll('.borrower-quick-trigger').forEach(trigger => {
      trigger.addEventListener('mouseenter', () => { quickPinned = false; showQuickCard(trigger); });
      trigger.addEventListener('mouseleave', () => { quickTimer = setTimeout(() => { if (!quickPinned) hideQuickCard(); }, 180); });
      trigger.addEventListener('focus', () => { quickPinned = false; showQuickCard(trigger); });
      trigger.addEventListener('blur', () => { quickTimer = setTimeout(() => { if (!quickPinned) hideQuickCard(); }, 180); });
      trigger.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); if (!quickCard.hidden && trigger.getAttribute('aria-expanded') === 'true') hideQuickCard(); else { quickPinned = true; showQuickCard(trigger); } });
    });
    document.querySelectorAll('tr[data-id]').forEach(r => r.onclick = event => { if (event.target.closest('.borrower-quick-trigger')) return; location.hash = '#loan/' + r.dataset.id; });
    document.querySelectorAll('th[data-sort]').forEach(h => h.onclick = () => { filter.dir = filter.sort === h.dataset.sort ? -filter.dir : 1; filter.sort = h.dataset.sort; draw(); });
  };
  $('#q').oninput = e => { filter.q = e.target.value; draw(); };
  $('#st').onchange = e => { filter.status = e.target.value; draw(); };
  $('#loanBankFilter').onchange = e => { loanBank=e.target.value; draw(); };
  $('#loanFromFilter').onchange = e => { loanFrom=e.target.value; draw(); };
  $('#loanToFilter').onchange = e => { loanTo=e.target.value; draw(); };
  $('#loanFilterReset').onclick = () => { loanBank=loanFrom=loanTo=''; $('#loanBankFilter').value=''; $('#loanFromFilter').value=''; $('#loanToFilter').value=''; filter.status=''; $('#st').value=''; filter.q=''; $('#q').value=''; draw(); };
  $('#pdf').onclick = () => {
    const q = filter.q.toLowerCase();
    const reportLoans = records.filter(l => (filter.tab === 'closed' ? l.status === 'Closed' : l.status !== 'Closed') && (!q || [l.name, l.phone, l.code, l.guarantor_name, l.bank_name].join(' ').toLowerCase().includes(q)) && (!filter.status || l.status === filter.status || l.bucket === filter.status) && (!loanBank || String(l.bank_name||'CASH').toUpperCase()===loanBank) && (!loanFrom || String(l.start||'')>=loanFrom) && (!loanTo || String(l.start||'')<=loanTo))
      .sort((a, b) => { const x = a[filter.sort], y = b[filter.sort]; return filter.dir * (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))); });
    const headers = ['Loan ID','Borrower','Phone','Principal','ROI','Start date','Follow-up','Status','Days overdue','Principal left','Interest cover','Collateral','Guarantor'];
    const rows = reportLoans.map(l => [l.code,l.name,l.phone,rs(l.principal),basis(l),dt(l.start),dt(l.followup),l.status,l.dpd,rs(l.outstanding),l.cover_pct+'%',l.collateral_type,l.guarantor_name].map(v => '<td>'+esc(v == null || v === '' ? '—' : String(v))+'</td>').join(''));
    const totalPrincipal = reportLoans.reduce((sum,l)=>sum+l.principal,0), totalOutstanding = reportLoans.reduce((sum,l)=>sum+l.outstanding,0);
    const table = '<table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r+'</tr>').join('')+'</tbody><tfoot><tr><td colspan="3">TOTAL · '+reportLoans.length+' loan accounts</td><td class="num">'+rs(totalPrincipal)+'</td><td colspan="5"></td><td class="num">'+rs(totalOutstanding)+'</td><td colspan="3"></td></tr></tfoot></table>';
    const summary = '<span>Accounts: <b>'+reportLoans.length+'</b></span><span>Principal deployed: <b>'+rs(totalPrincipal)+'</b></span><span>Principal outstanding: <b>'+rs(totalOutstanding)+'</b></span><span>Overdue: <b>'+reportLoans.filter(l=>l.dpd>0).length+'</b></span>';
    openPrintableReport('Borrower portfolio report', 'Borrower and loan summary'+(filter.status?' · '+filter.status:'')+(filter.q?' · Search: '+filter.q:''), table, summary);
  };
  $('#add').onclick = () => loanForm(null, isSavings ? 'Saving' : isLending ? 'Lend' : 'Lend');
  draw();
}
function peoplePage(main) {
  const people = new Map();
  const slot = (name, phone) => { const key = String(name || '').trim().replace(/\s+/g, ' ').toLowerCase(); if (!people.has(key)) people.set(key, {key, name: String(name || '—').trim(), phone: phone || '', lend: 0, interest: 0, left: 0, items: 0, recs: []}); const row = people.get(key); if (!row.phone && phone) row.phone = phone; return row; };
  (data.allocations || []).filter(x => x.money_type === 'Lend' && Number(x.amount || 0) - Number(x.received || 0) > 0).forEach(x => { const r = slot(x.name, x.phone); r.lend += Number(x.amount || 0); r.left += Math.max(0, Number(x.amount || 0) - Number(x.received || 0)); r.items++; r.recs.push({kind: 'Lend · no interest', date: x.date, amount: Number(x.amount || 0), left: Math.max(0, Number(x.amount || 0) - Number(x.received || 0)), note: [x.bank_name].filter(Boolean).join(' · ')}); });
  (data.loans || []).filter(l => (l.money_type || 'Interest') !== 'Saving' && l.status !== 'Closed' && Number(l.outstanding || 0) > 0).forEach(l => { const r = slot(l.name, l.phone); r.interest += Number(l.principal || 0); r.left += Number(l.outstanding || 0); r.items++; r.recs.push({kind: 'Interest loan', date: l.start, amount: Number(l.principal || 0), left: Number(l.outstanding || 0), note: [l.status, l.bank_name].filter(Boolean).join(' · '), href: '#loan/' + l.id, code: l.code}); });
  const rows = [...people.values()].map(r => ({...r, total: r.lend + r.interest})).sort((a, b) => b.total - a.total);
  const sum = k => rows.reduce((t, r) => t + r[k], 0);
  main.innerHTML = `<div class="bar"><h1>People summary <small>Only people who still owe you · fully paid records are hidden</small></h1><input id="pq" type="search" placeholder="Search name or phone"></div>
  <div class="kpis">${kpi('People with pending money', rows.length, 'Fully paid are hidden')}${kpi('Lend · no interest', rs(sum('lend')), 'Pending records only')}${kpi('Interest loans', rs(sum('interest')), 'Pending records only')}${kpi('Total given', rs(sum('total')), 'Lend + interest loans, still pending')}${kpi('Still to receive', rs(sum('left')), 'Not yet returned', 'due')}</div>
  <div class="card"><div class="table"><table id="peopleTable"><thead><tr><th>Person</th><th class="num">Lend (no interest)</th><th class="num">Interest loans</th><th class="num">Total taken</th><th class="num">Still to receive</th></tr></thead><tbody>${rows.map(r => `<tr class="person-row" tabindex="0" data-person="${esc(r.key)}"><td data-label="Person"><b>${esc(r.name)}</b><small style="display:block;color:var(--muted)">${esc(r.phone)} · ${r.items} record${r.items === 1 ? '' : 's'}</small></td><td class="num" data-label="Lend (no interest)">${rs(r.lend)}</td><td class="num" data-label="Interest loans">${rs(r.interest)}</td><td class="num" data-label="Total taken"><b>${rs(r.total)}</b></td><td class="num" data-label="Still to receive">${rs(r.left)}</td></tr>`).join('') || '<tr><td colspan="5" class="panel-empty">Nothing pending. Everyone has paid.</td></tr>'}</tbody><tfoot><tr><th>Total</th><th class="num">${rs(sum('lend'))}</th><th class="num">${rs(sum('interest'))}</th><th class="num">${rs(sum('total'))}</th><th class="num">${rs(sum('left'))}</th></tr></tfoot></table></div></div>`;
  const openPerson = r => {
    document.querySelectorAll('.person-panel,.person-back').forEach(e => e.remove());
    const back = document.createElement('div'); back.className = 'person-back';
    const pan = document.createElement('aside'); pan.className = 'person-panel'; pan.setAttribute('role', 'dialog'); pan.setAttribute('aria-label', 'Records for ' + r.name);
    const recs = [...r.recs].sort((a, b) => String(b.date).localeCompare(String(a.date)));
    pan.innerHTML = `<div class="pp-head"><div><small>${esc(r.phone)}</small><h2>${esc(r.name)}</h2></div><button type="button" class="pp-close" aria-label="Close">×</button></div>
      <div class="pp-sum"><div><small>Lend (no interest)</small><b>${rs(r.lend)}</b></div><div><small>Interest loans</small><b>${rs(r.interest)}</b></div><div><small>Total taken</small><b>${rs(r.total)}</b></div><div><small>Still to receive</small><b>${rs(r.left)}</b></div></div>
      <h3>${recs.length} record${recs.length === 1 ? '' : 's'}</h3><ul class="pp-list">${recs.map(x => `<li><div><b>${rs(x.amount)}</b><span class="pp-kind ${x.kind.startsWith('Lend') ? 'lend' : 'int'}">${x.kind}</span></div><small>${dt(x.date)}${x.note ? ' · ' + esc(x.note) : ''}</small><small>Still to receive ${rs(x.left)}</small>${x.href ? `<a href="${x.href}">${esc(x.code)} · open loan →</a>` : ''}</li>`).join('')}</ul>`;
    const close = () => { pan.remove(); back.remove(); document.removeEventListener('keydown', esc2); };
    const esc2 = e => { if (e.key === 'Escape') close(); };
    back.onclick = close; pan.querySelector('.pp-close').onclick = close; pan.querySelector('.pp-list').onclick = e => { if (e.target.closest('a')) close(); };
    document.addEventListener('keydown', esc2); document.body.append(back, pan); pan.querySelector('.pp-close').focus();
  };
  const byKey = new Map(rows.map(r => [r.key, r]));
  document.querySelectorAll('#peopleTable .person-row').forEach(tr => { const go = () => openPerson(byKey.get(tr.dataset.person)); tr.onclick = go; tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
  $('#pq').oninput = e => { const q = e.target.value.trim().toLowerCase(); document.querySelectorAll('#peopleTable tbody tr').forEach(tr => { tr.hidden = !!q && !tr.textContent.toLowerCase().includes(q); }); };
}

// Portfolio health: read-only risk view built from the loans already loaded (no stored data or calculations change).
function healthPage(main) {
  const loans = (data.loans || []).filter(l => l.status !== 'Closed' && Number(l.outstanding) > 0 && l.money_type !== 'Saving');
  const out = loans.reduce((a, l) => a + Number(l.outstanding || 0), 0);
  const overdueAmt = loans.reduce((a, l) => a + Number(l.overdue_amount || 0), 0);
  const late = loans.filter(l => Number(l.dpd) > 0);
  const atRisk = late.reduce((a, l) => a + Number(l.outstanding || 0), 0);
  const par = out ? atRisk / out * 100 : 0;
  const pct = v => out ? (v / out * 100).toFixed(1) + '%' : '0%';
  const buckets = [['On time / due today', l => !(Number(l.dpd) > 0), 'ok'], ['1–30 days late', l => l.dpd >= 1 && l.dpd <= 30, 'warn'], ['31–60 days late', l => l.dpd >= 31 && l.dpd <= 60, 'warn'], ['61–90 days late', l => l.dpd >= 61 && l.dpd <= 90, 'bad'], ['90+ days late', l => l.dpd > 90, 'bad']];
  const rows = buckets.map(([name, f, c]) => { const g = loans.filter(f); const o = g.reduce((a, l) => a + Number(l.outstanding || 0), 0); const d = g.reduce((a, l) => a + Number(l.overdue_amount || 0), 0);
    return '<tr><td><b>' + name + '</b></td><td class="num">' + g.length + '</td><td class="num">' + rs(o) + '</td><td class="num">' + rs(d) + '</td><td class="num">' + pct(o) + '</td><td class="hbar-cell"><span class="hbar ' + c + '" style="width:' + (out ? Math.max(o / out * 100, o ? 2 : 0) : 0).toFixed(1) + '%"></span></td></tr>'; }).join('');
  const top = [...loans].sort((a, b) => Number(b.outstanding) - Number(a.outstanding)).slice(0, 5);
  const prio = [...late].sort((a, b) => Number(b.overdue_amount) - Number(a.overdue_amount) || b.dpd - a.dpd).slice(0, 8);
  const row = (l, expo) => '<a class="followup-row" href="#loan/' + l.id + '"><span class="followup-date"><b>' + esc((l.name || '?').slice(0, 1).toUpperCase()) + '</b></span><span><b>' + esc(l.name) + '</b><small>' + esc(l.code) + (l.dpd > 0 ? ' · ' + l.dpd + ' days late' : '') + '</small></span><span class="num"><b>' + rs(!expo && l.dpd > 0 ? l.overdue_amount : l.outstanding) + '</b><small>' + (!expo && l.dpd > 0 ? 'overdue' : pct(Number(l.outstanding)) + ' of portfolio') + '</small></span></a>';
  main.innerHTML = '<div class="bar"><h1>Portfolio health</h1><button type="button" class="btn alt" id="hPrint">Print / Save PDF</button></div>' +
    '<div class="kpis">' + kpi('Total outstanding', rs(out), loans.length + ' running loans') + kpi('Overdue amount', rs(overdueAmt), late.length + ' loan(s) late', 'due') +
    kpi('Portfolio at risk', par.toFixed(1) + '%', 'Principal left on late loans ' + rs(atRisk), par > 20 ? 'due' : '') + kpi('Largest exposure', top[0] ? pct(Number(top[0].outstanding)) : '0%', top[0] ? esc(top[0].name) : 'No loans') + '</div>' +
    '<div class="card"><div class="section-title"><h2>Ageing of the portfolio</h2><span class="hint">How much money sits in each lateness band</span></div><div class="table-wrap"><table><thead><tr><th>Band</th><th class="num">Loans</th><th class="num">Principal left</th><th class="num">Overdue</th><th class="num">Share</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div></div>' +
    '<div class="health-cols"><div class="card"><div class="section-title"><h2>Collect first</h2><span class="hint">Highest overdue amounts</span></div>' + (prio.map(l => row(l, false)).join('') || '<div class="panel-empty">Nothing overdue. 🎉</div>') + '</div>' +
    '<div class="card"><div class="section-title"><h2>Top 5 exposures</h2><span class="hint">Largest principal still with borrowers</span></div>' + (top.map(l => row(l, true)).join('') || '<div class="panel-empty">No running loans.</div>') + '</div></div>';
  $('#hPrint').onclick = () => window.print();
}

// Settlement quote: asks the server's own quote engine what a borrower must pay to close (or part-pay) a loan on a date. Read-only.
function settlePage(main) {
  const loans = (data.loans || []).filter(l => l.status !== 'Closed' && Number(l.outstanding) > 0 && l.money_type !== 'Saving')
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  main.innerHTML = '<div class="bar"><h1>Settlement quote</h1></div>' +
    '<div class="card settle"><p class="hint">Pick a borrower to see exactly what they must pay to close the loan on a chosen date. Nothing is saved here.</p>' +
    '<div class="fields"><label>Borrower / loan<select id="sLoan">' + (loans.length ? loans.map(l => '<option value="' + l.id + '">' + esc(l.name) + ' · ' + esc(l.code) + ' · ' + rs(l.outstanding) + '</option>').join('') : '<option value="">No running loans</option>') + '</select></label>' +
    '<label>Quote for date<input id="sDate" type="date" value="' + esc(data.today) + '"></label>' +
    '<label>Principal they will pay (₹) <small>leave empty = full closure</small><input id="sPrin" type="number" min="0" step="0.01" placeholder="Full principal"></label></div>' +
    '<div class="preview" id="sOut" aria-live="polite">Choose a loan…</div><p style="margin-top:10px"><a class="btn" id="sWa" target="_blank" rel="noopener noreferrer" hidden>Send on WhatsApp</a></p></div>';
  let turn = 0;
  const run = safely(async () => {
    const id = $('#sLoan').value; if (!id) return;
    const l = loans.find(x => String(x.id) === id); const mine = ++turn;
    const typed = $('#sPrin').value.trim();
    const full = typed === '' || Number(typed) * 100 >= Number(l.outstanding);
    const q = await call('loans/' + id + '/quote', 'POST', { date: $('#sDate').value || data.today, principal: full ? (Math.ceil(Number(l.outstanding)) / 100 + 0.01) : typed });
    if (mine !== turn) return;
    const payNow = full ? Number(q.outstanding) + Number(q.required) : Number(q.required) + Math.round(Number(typed) * 100);
    $('#sOut').innerHTML = '<table><tbody>' +
      '<tr><td>Principal outstanding</td><td class="num">' + rs(q.outstanding) + '</td></tr>' +
      '<tr><td>Billed interest unpaid</td><td class="num">' + rs(q.interest_due) + '</td></tr>' +
      '<tr><td>This month’s interest (not yet billed)</td><td class="num">' + rs(q.current_unbilled) + '</td></tr>' +
      '<tr><td>Interest compulsory ' + (full ? 'to close' : 'with this part-payment') + '</td><td class="num">' + rs(q.required) + '</td></tr>' +
      (full ? '' : '<tr><td>Principal after payment / new monthly interest</td><td class="num">' + rs(q.after) + ' / ' + rs(q.after_month_interest) + '</td></tr>') +
      '<tr><th>' + (full ? 'Total to close the loan' : 'Total to pay now') + '</th><th class="num">' + rs(payNow) + '</th></tr></tbody></table>';
    const digits = String(l.phone || '').replace(/\D/g, '');
    const phone = digits.length === 10 ? '91' + digits : digits;
    const msg = 'Hello ' + l.name + ', to ' + (full ? 'close' : 'part-pay') + ' your loan ' + l.code + ' on ' + dt($('#sDate').value || data.today) + ' the amount payable is ' + rs(payNow) + '. Please confirm.';
    const wa = $('#sWa'); wa.hidden = !phone; wa.href = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(msg);
  });
  ['#sLoan', '#sDate'].forEach(i => $(i).onchange = run); $('#sPrin').oninput = run; run();
}
function allocationPage(main) {
  const rows = data.allocations || [];
  const lendRows = rows.filter(x => x.money_type === 'Lend');
  const savingRows = rows.filter(x => x.money_type === 'Saving');
  const lendAllocated = lendRows.reduce((sum,x)=>sum+Number(x.amount||0),0);
  const lendReceived = lendRows.reduce((sum,x)=>sum+Number(x.received||0),0);
  const lendPending = lendRows.reduce((sum,x)=>sum+Number(x.pending||0),0);
  const savingsTotal = savingRows.reduce((sum,x)=>sum+Number(x.amount||0),0);
  let activeTab = 'lend';
  const allocationBankOptions=[...new Set(rows.map(x=>String(x.bank_name||'CASH').toUpperCase()))].sort().map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');
  main.innerHTML = '<div class="bar"><h1>Money allocations</h1><input id="allocation-q" type="search" placeholder="Search name, phone, bank" /><button class="btn" id="allocation-add">＋ Add lending record</button></div><div class="card bank-filter-bar"><label>Bank<select id="allocation-bank"><option value="">All banks</option>'+allocationBankOptions+'</select></label><label>From date<input id="allocation-from" type="date"></label><label>To date<input id="allocation-to" type="date"></label><button type="button" class="btn alt small" id="allocation-reset">Reset filters</button></div>' +
    '<div class="bank-tool-tabs allocation-tabs" role="tablist" aria-label="Money allocation type"><button type="button" class="btn alt on" data-allocation-tab="lend" aria-selected="true">Lending</button><button type="button" class="btn alt" data-allocation-tab="saving" aria-selected="false">Savings</button></div>' +
    '<div class="kpis" id="allocation-kpis"></div>' +
    '<div class="card allocation-list-card"><div class="allocation-list-summary"><b id="allocation-count"></b><strong id="allocation-summary"></strong></div><div class="table" id="allocation-list"></div></div>' +
    '<section class="card allocation-list-card" id="allocation-payment-history"><div class="allocation-list-summary"><b>Payment history</b><strong>' + (data.allocationPayments || []).length + ' payments recorded</strong></div><div class="table"><table><thead><tr><th>Date</th><th>Name</th><th>Phone</th><th class="num">Amount received</th><th>Bank</th><th></th></tr></thead><tbody>' +
    ((data.allocationPayments || []).map(p => '<tr><td>' + dt(p.date) + '</td><td><b>' + esc(p.name) + '</b></td><td>' + esc(p.phone || '—') + '</td><td class="num">' + rs(Number(p.amount)) + '</td><td>' + esc(p.bank_name || 'CASH') + '</td><td><button type="button" class="btn alt allocation-payment-delete" data-id="' + p.id + '">Delete</button></td></tr>').join('') || '<tr><td colspan="6" class="panel-empty">No lending payments recorded yet.</td></tr>') +
    '</tbody></table></div></section>';
  mountBankFilterDrawer(main, '.bank-filter-bar', 'Filter allocations');
  const draw = () => {
    const q = $('#allocation-q').value.trim().toLowerCase();
    const isLendTab = activeTab === 'lend';
    const source = isLendTab ? lendRows.filter(x => Number(x.pending ?? Math.max(0,Number(x.amount||0)-Number(x.received||0))) > 0) : savingRows;
    const bankFilter = $('#allocation-bank').value, fromFilter = $('#allocation-from').value, toFilter = $('#allocation-to').value;
    const list = source.filter(x => [x.name,x.phone,x.bank_name,x.money_type,x.saving_type].join(' ').toLowerCase().includes(q) && (!bankFilter || String(x.bank_name||'CASH').toUpperCase()===bankFilter) && (!fromFilter || String(x.date||'')>=fromFilter) && (!toFilter || String(x.date||'')<=toFilter));
    $('#allocation-add').textContent = isLendTab ? '＋ Add lending record' : '＋ Add savings record';
    $('#allocation-payment-history').hidden = !isLendTab;
    $('#allocation-kpis').innerHTML = isLendTab
      ? kpi('Lend allocated',rs(lendAllocated),lendRows.length+' lending records') + kpi('Lend received',rs(lendReceived),'Actual recovery received','rev') + kpi('Lend pending',rs(lendPending),'Outstanding recovery','due')
      : kpi('Savings invested',rs(savingsTotal),savingRows.length+' savings records');
    $('#allocation-count').textContent = list.length + (isLendTab ? ' lending records' : ' savings records');
    $('#allocation-summary').textContent = isLendTab
      ? 'Allocated: '+rs(lendAllocated)+' · Received: '+rs(lendReceived)+' · Pending: '+rs(lendPending)
      : 'Total savings: '+rs(savingsTotal);
    $('#allocation-list').innerHTML = list.length ? '<table><thead><tr>' +
      (isLendTab ? '<th>Name</th><th>Phone</th><th class="num">Lend allocation</th><th class="num">Received</th><th class="num">Pending</th><th>Date</th><th>Bank</th><th>Type</th><th></th>' : '<th>Name</th><th>Phone</th><th class="num">Savings amount</th><th>Date</th><th>Bank</th><th>Investment type</th><th></th>') +
      '</tr></thead><tbody>' + list.map(x => isLendTab
        ? '<tr><td><b><button type="button" class="allocation-person-pay" data-id="'+x.id+'">'+esc(x.name)+'</button></b></td><td>'+esc(x.phone||'—')+'</td><td class="num">'+rs(x.amount)+'</td><td class="num">'+rs(Number(x.received||0))+'</td><td class="num">'+rs(Number(x.pending||0))+'</td><td>'+dt(x.date)+'</td><td>'+esc(x.bank_name)+'</td><td><span class="tag Current">Lend</span></td><td><button class="btn alt allocation-edit" data-id="'+x.id+'">Edit</button> <button class="btn alt allocation-delete" data-id="'+x.id+'">Delete</button></td></tr>'
        : '<tr><td><b>'+esc(x.name)+'</b></td><td>'+esc(x.phone||'—')+'</td><td class="num">'+rs(x.amount)+'</td><td>'+dt(x.date)+'</td><td>'+esc(x.bank_name)+'</td><td><span class="tag SMA-0">'+esc(x.saving_type||'Unspecified')+'</span></td><td><button class="btn alt allocation-edit" data-id="'+x.id+'">Edit</button> <button class="btn alt allocation-delete" data-id="'+x.id+'">Delete</button></td></tr>'
      ).join('') + '</tbody><tfoot><tr><td colspan="'+(isLendTab?2:2)+'">Total</td><td class="num">'+rs(isLendTab?lendAllocated:savingsTotal)+'</td>'+(isLendTab?'<td class="num">'+rs(lendReceived)+'</td><td class="num">'+rs(lendPending)+'</td><td colspan="4"></td>':'<td colspan="4"></td>')+'</tr></tfoot></table>'
      : '<div class="panel-empty">No '+(isLendTab?'active lending':'savings')+' records match your search.</div>';
  };
  $('#allocation-list').addEventListener('click', event => {
    const edit = event.target.closest('.allocation-edit');
    if (!edit) return;
    const item = rows.find(x => Number(x.id) === Number(edit.dataset.id));
    if (item) allocationForm(item.money_type === 'Lend' ? 'Lend' : 'Saving', item);
  });
  const tabs = [...main.querySelectorAll('[data-allocation-tab]')];
  tabs.forEach(btn => btn.onclick = () => {
    activeTab = btn.dataset.allocationTab;
    tabs.forEach(b => {const selected=b===btn;b.classList.toggle('on',selected);b.setAttribute('aria-selected',String(selected));});
    draw();
  });
  $('#allocation-q').oninput = draw;
  ['#allocation-bank','#allocation-from','#allocation-to'].forEach(sel => $(sel).onchange = draw);
  $('#allocation-reset').onclick = () => { $('#allocation-q').value=''; $('#allocation-bank').value=''; $('#allocation-from').value=''; $('#allocation-to').value=''; draw(); };
  document.querySelectorAll('.allocation-payment-delete').forEach(btn => {
    btn.onclick = async () => {
      if (!confirm('Delete this payment entry? The received total and bank activity will be recalculated.')) return;
      await call('money-allocation-payments/' + btn.dataset.id, 'DELETE');
      await route();
    };
  });
  $('#allocation-add').onclick = () => allocationForm(activeTab === 'lend' ? 'Lend' : 'Saving');
  draw();
}
async function allocationPaymentDialog(id) {
  const allocation=(data.allocations||[]).find(x=>Number(x.id)===id);
  if(!allocation)throw new Error('Allocation not found. Refresh and try again.');
  const history=await call('money-allocations/'+id+'/payments');
  const pending=Number(allocation.pending??allocation.amount);
  const received=Number(allocation.received||0);
  if(pending<=0){toast('This allocation is fully paid.');return;}
  const form=modal('Record lender payment · '+allocation.name,`<p class="payment-balance-line">Allocated <b>${rs(allocation.amount)}</b> · Received <b>${rs(received)}</b> · Pending <b>${rs(pending)}</b></p>
    <div class="fields">
      <label>Payment date *<input name="date" type="date" value="${today()}" max="${today()}" required></label>
      <label>Bank name *<select name="bank_name">${bankChoices().map(x=>'<option value="'+x+'" '+(x===(allocation.bank_name||'CASH')?'selected':'')+'>'+x+'</option>').join('')}</select></label>
      <label>Payment status *<select name="payment_kind" id="allocation-payment-kind"><option value="partial">Partial payment</option><option value="full">Fully paid (remaining balance)</option></select></label>
      <label id="allocation-payment-amount-wrap">Amount received (₹) *<input name="amount" id="allocation-payment-amount" type="number" min="0.01" step="0.01" max="${(pending/100).toFixed(2)}" required></label>
    </div>
    <div class="allocation-payment-history"><strong>Previous payments</strong>${history.length?history.map(p=>'<div><span>'+dt(p.date)+'</span><b>'+rs(Number(p.amount))+'</b></div>').join(''):'<p>No payments recorded yet.</p>'}</div>`,
    'Save payment',async f=>{const payload={date:f.date,bank_name:f.bank_name,fully_paid:f.payment_kind==='full'};if(!payload.fully_paid)payload.amount=f.amount;await call('money-allocations/'+id+'/payments','POST',payload);dlg.close();await route();});
  const kind=$('#allocation-payment-kind',form),wrap=$('#allocation-payment-amount-wrap',form),amount=$('#allocation-payment-amount',form);
  const sync=()=>{const full=kind.value==='full';wrap.hidden=full;amount.required=!full;if(full)amount.value='';};
  kind.onchange=sync;sync();
}
function allocationForm(defaultType, existing = null) {
  const editing = Boolean(existing);
  const value = (key, fallback = '') => existing && existing[key] !== undefined ? existing[key] : fallback;
  const selectedBank = value('bank_name', 'SBI');
  const selectedSavingType = value('saving_type', 'RD');
  const form = modal(editing ? (defaultType === 'Lend' ? 'Edit lending record' : 'Edit savings record') : 'Add money allocation', `<div class="fields">
    <label>Name *<input name="name" required maxlength="100" value="${esc(value('name'))}"></label>
    <label>Phone<input name="phone" type="tel" maxlength="20" value="${esc(value('phone'))}"></label>
    <label>Amount (₹) *<input name="amount" required type="number" min="0.01" step="0.01" value="${editing ? esc((Number(existing.amount)/100).toFixed(2)) : ''}"></label>
    <label>Date *<input name="date" required type="date" value="${esc(value('date', today()))}" max="${today()}"></label>
    <label>Bank *<select name="bank_name">${bankChoices().map(x => `<option value="${x}" ${x===selectedBank?'selected':''}>${x}</option>`).join('')}</select></label>
    <label>Money purpose *<select name="money_type" id="allocation-money-type"><option value="Lend" ${defaultType==='Lend'?'selected':''}>Lend</option><option value="Saving" ${defaultType==='Saving'?'selected':''}>Saving</option></select></label>
    <label id="allocation-saving-type-wrap">Investment type *<select name="saving_type">${[['RD','Recurring Deposit (RD)'],['FD','Fixed Deposit (FD)'],['PPF','PPF'],['Gold','Gold'],['Mutual Fund','Mutual Fund'],['Other','Other']].map(([v,n])=>`<option value="${v}" ${v===selectedSavingType?'selected':''}>${n}</option>`).join('')}</select></label>
    <label id="allocation-transaction-type-wrap">Transaction type *<select name="transaction_type"><option value="debit">DR · Debit</option><option value="credit">CR · Credit</option></select></label>
    </div>`, editing ? 'Save changes' : 'Save allocation', async f => {
      if (editing) await call('money-allocations/' + existing.id, 'PUT', {...f, money_type: defaultType === 'Lend' ? 'Lend' : 'Saving'});
      else await call('money-allocations','POST',f);
      dlg.close(); await route();
    });
  const purpose = $('#allocation-money-type',form), transactionType = $('#allocation-transaction-type-wrap',form), savingType = $('#allocation-saving-type-wrap',form);
  if (editing) purpose.disabled = true;
  const sync = () => { transactionType.hidden = purpose.value === 'Saving'; savingType.hidden = purpose.value !== 'Saving'; };
  purpose.onchange = sync;
  sync();
  if (editing && defaultType === 'Lend') { transactionType.hidden = true; savingType.hidden = true; }
}
const TX_CATEGORIES = ['Lend','Interest','Principal received','Savings / RD','Salary / Income','Business','Transfer','Cash withdrawal','Bills & Utilities','Rent','Internet','Electricity','Water','Mobile recharge','Groceries','Food & Dining','Zomato / Swiggy','Fuel','Travel','Shopping','Medical','Insurance','EMI / Loan repayment','Education','Entertainment','Subscriptions','Repairs & Maintenance','Taxes','Donation','Other'];
const today = () => new Date(Date.now() + 5.5 * 36e5).toISOString().slice(0, 10);
function loanForm(l, defaultType = 'Lend') {
  const v = l || {period: 'month', method: 'reducing', tenure: 12, start: today(), collateral_type: 'None', bank_name: '', money_type: 'Interest'};
  const amt = x => x ? x / 100 : '';
  const input = (name, label, attrs = '', val = v[name]) => `<label>${label}<input name="${name}" value="${esc(val)}" ${attrs}></label>`;
  const select = (name, label, opts) => `<label>${label}<select name="${name}">${opts.map(([k, n]) => `<option value="${k}" ${v[name] === k ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
  const form = modal(l ? 'Edit ' + l.code : 'New loan', `<p class="form-lead">${l ? 'Change the details below and save.' : 'Fill the 3 sections. Fields marked * are required; the rest are optional.'}</p><div class="fields">
  <h3 class="fsec wide"><i>1</i> Who is the borrower?</h3>
  ${input('name', 'Borrower name *', 'required maxlength="100"')}${input('phone', 'Phone *', 'required type="tel"')}
  <h3 class="fsec wide"><i>2</i> Loan amount and interest</h3>
  ${input('principal', 'Principal given (₹) *', 'required type="number" min="1" step="0.01"', amt(v.principal))}${input('roi', v.period === 'month' ? 'ROI (% per month) *' : v.period === 'year' ? 'ROI (% per year) *' : 'ROI (% one-time) *', 'required type="number" min="0" max="200" step="0.01"')}
  <label class="wide">Principal given from (bank / cash) *<select name="bank_name" required><option value="" disabled ${v.bank_name ? '' : 'selected'}>Select the bank the principal was given from</option>${bankChoices(true).map(x => `<option value="${x}" ${v.bank_name === x ? 'selected' : ''}>${x === 'ICICI JOINT' || x === 'SBI JOINT' ? x.replace(' JOINT', ' · Joint A/C') : x}</option>`).join('')}</select></label>${select('money_type', 'Money purpose *', [['Interest', 'Interest']])}
  ${input('start', 'Start date *', `required type="date" max="${today()}"`)}${input('followup', 'Follow-up date (manual)', 'type="date"')}
  <details class="wide more-fields" ${l && (l.guarantor_name || l.address || l.notes || (l.collateral_type && l.collateral_type !== 'None')) ? 'open' : ''}><summary><i>3</i> More details <small>(collateral, guarantor, address, notes — optional)</small></summary><div class="fields">
  ${select('collateral_type', 'Collateral', ['None', 'Gold', 'Property', 'Vehicle', 'Document', 'Cheque', 'Other'].map(x => [x, x]))}
  ${input('guarantor_name', 'Guarantor name', 'maxlength="100"')}${input('guarantor_phone', 'Guarantor phone', 'type="tel"')}
  <div class="wide">${input('address', 'Borrower address', 'maxlength="300"')}</div><div class="wide">${input('notes', 'Notes', 'maxlength="1000"')}</div></div></details></div><div class="preview" id="pv"></div>
  <input type="hidden" name="period" value="${esc(v.period)}"><input type="hidden" name="method" value="${esc(v.method)}"><input type="hidden" name="tenure" value="${esc(v.tenure)}">`,
    'Save loan', async f => { const r = await call(l ? 'loans/' + l.id : 'loans', l ? 'PUT' : 'POST', f); dlg.close(); l ? route() : location.hash = '#loan/' + r.id; });
  const preview = () => {
    const p = +form.principal.value, r = +form.roi.value, per = form.period.value;
    const i = p * r / 100 / (per === 'year' ? 12 : 1);
    $('#pv', form).textContent = p && r ? `Interest on the full principal: ${rs(Math.round(i * 100))} ${per === 'once' ? 'once' : 'per month'}.` : 'Enter principal and ROI to preview interest.';

  };
  form.oninput = preview; preview();
}
function paymentForm(l) {
  const dailyEnabled = !(l.daily_interest_enabled === false || l.daily_interest_enabled === 0 || l.daily_interest_enabled === '0');
  const form = modal('Record payment · ' + l.code, `<div class="pay-facts"><div><small>Principal left</small><b>${rs(l.outstanding)}</b></div><div><small>Monthly interest</small><b>${rs(l.month_interest)}</b></div><div><small>Interest unpaid</small><b>${rs(l.interest_due)}</b></div></div><p class="form-lead">Enter what the borrower paid. Interest is filled in for you; add principal only if some principal came back too.</p><div class="fields">
    <details class="wide more-fields"><summary>Advanced <small>(daily late-interest setting)</small></summary><div class="fields"><label class="wide">Daily overdue interest exception<select name="daily_interest_enabled" id="paymentDailyInterestMode"><option value="1" ${dailyEnabled ? 'selected' : ''}>Apply daily overdue interest</option><option value="0" ${!dailyEnabled ? 'selected' : ''}>Exception — monthly interest only (daily interest ₹0)</option></select></label></div></details>
    <label>Interest received (₹) *<input name="interest" type="number" min="0" step="0.01" value="${(Number(l.interest_due || 0) / 100).toFixed(2)}" required></label>
    <label>Principal received (₹)<input name="principal" type="number" min="0" step="0.01" placeholder="0"></label>
    <label>Date<input name="date" type="date" value="${today()}" min="${l.start}" max="${today()}" required></label>
    <label>Mode<select name="mode"><option>Cash</option><option>UPI</option><option>Bank transfer</option><option>Cheque</option></select></label><label>Interest bank *<select name="bank_name">${bankChoices(true).map(x=>'<option value="'+x+'" '+(x===(l.bank_name||'CASH')?'selected':'')+'>'+x+'</option>').join('')}</select></label><label>Principal bank<select name="principal_bank_name"><option value="">Same as interest bank</option>${bankChoices(true).map(x=>'<option value="'+x+'">'+x+'</option>').join('')}</select></label><label class="wide">Note<input name="note" maxlength="200"></label></div>
    <div class="preview" id="quote" aria-live="polite">Checking interest…</div><p style="margin-bottom:12px"><button type="button" class="btn alt small" id="full">Close loan: fill full principal</button></p>`,
    'Save payment', async f => { await call(`loans/${l.id}/payments`, 'POST', f); dlg.close(); await route(); toast('Payment saved'); });
  let typed = false, latest = 0, outstanding = l.outstanding;
  const refresh = async () => {
    const turn = ++latest;
    try {
      const q = await call(`loans/${l.id}/quote`, 'POST', {date: form.date.value, principal: form.principal.value || 0, daily_interest_enabled: form.daily_interest_enabled.value});
      if (turn !== latest) return;
      outstanding = q.outstanding;
      // Suggest the compulsory amount until the user types their own.
      if (!typed) form.interest.value = (q.required || q.interest_due) / 100;
      form.interest.min = q.required / 100;
      $('#quote', form).innerHTML = `${q.required ? `<b>Interest compulsory now: ${rs(q.required)}</b>${q.closing ? `<br>Billed unpaid ${rs(q.interest_due)} + this month ${rs(q.current_unbilled)}` : '<br>Billed unpaid interest comes before principal.'}` : q.closing ? 'No interest is pending to close this loan.' : `Billed unpaid interest: ${rs(q.interest_due)}`}
        <br>Principal: ${rs(q.outstanding)} → <b>${rs(q.after)}</b><br>Monthly interest: ${rs(q.month_interest)} → <b>${rs(q.after_month_interest)}</b>${q.closing ? ' (loan closes)' : ''}`;
    } catch (e) { if (turn === latest) $('#quote', form).textContent = e.message; }
  };
  form.interest.oninput = () => { typed = true; };
  form.principal.oninput = form.date.onchange = refresh;
  form.daily_interest_enabled.onchange = () => { typed = false; refresh(); };
  $('#full', form).onclick = async () => { await refresh(); form.principal.value = outstanding / 100; typed = false; await refresh(); };
  refresh();
}
async function loanPage(main, id) {
  let l;
  try { l = await call('loans/' + encodeURIComponent(id)); } catch (e) { main.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const row = (a, b) => `<div class="row"><span>${a}</span><b>${b}</b></div>`;
  let digits = l.phone.replace(/\D/g, ''); if (digits.length === 10) digits = '91' + digits;
  const msg = `Dear ${l.name}, a payment of ${rs(l.overdue_amount || l.next_amount)} on loan ${l.code} ${l.overdue_amount ? `is overdue by ${l.dpd} days` : `is due on ${dt(l.next_date)}`}. Kindly arrange payment. - ${me.business || me.name}`;
  main.innerHTML = `<div class="bar loan-bar"><h1>${l.code} · ${esc(l.name)} ${tag(l)}</h1>
  ${l.status !== 'Closed' ? '<button class="btn" id="pay">+ Record payment</button>' : ''}
  ${l.overdue_amount || l.next_amount ? `<a class="btn alt" target="_blank" rel="noopener noreferrer" href="https://wa.me/${digits}?text=${encodeURIComponent(msg)}">WhatsApp reminder</a>` : ''}
  <button class="btn alt" id="print">Print statement</button><button class="btn alt" id="edit">Edit</button><button class="btn danger" id="del">Delete</button></div>
  <div class="kpis">${kpi('Principal given', rs(l.principal), basis(l))}${kpi('Principal left', rs(l.outstanding), rs(l.principal_paid) + ' repaid')}
  ${kpi('Monthly interest now', rs(l.month_interest), l.outstanding ? `${l.roi}% on ${rs(l.method === 'flat' ? l.principal : l.outstanding)}` : 'Loan closed')}
  ${kpi('Daily late interest', l.daily_interest_enabled === false || l.daily_interest_enabled === 0 || l.daily_interest_enabled === '0' ? 'Disabled' : rs(Math.round((l.daily_interest_rate || 0) * 100)) + ' / day', l.daily_interest_enabled === false || l.daily_interest_enabled === 0 || l.daily_interest_enabled === '0' ? 'Monthly interest only' : 'Current month estimate')}
  ${kpi('Revenue: interest received', rs(l.interest_paid), 'Principal is not counted', 'rev')}
  ${kpi('Billed, unpaid interest', rs(l.interest_due), 'Not revenue yet', 'due')}${kpi('Days overdue', l.dpd, l.overdue_amount ? rs(l.overdue_amount) + ' overdue' : 'Nothing overdue')}</div>
  <div class="card" style="margin-bottom:16px"><h2>Interest recovery against principal</h2>${row(`${rs(l.interest_paid)} of ${rs(l.principal)}`, l.cover_pct + '% covered')}${meter(l.cover_pct)}
  ${l.cover_pct >= 100 ? row('Break-even reached. Interest beyond it', rs(l.beyond_breakeven)) : row('Interest still needed to break even', rs(l.to_breakeven))}
  ${row('Net cash position (all received − principal given)', (l.net_cash < 0 ? '−' : '+') + rs(Math.abs(l.net_cash)))}</div>
  <div class="grid2"><div class="card"><h2>Borrower and loan</h2>${row('Phone', esc(l.phone))}${row('Address', esc(l.address) || '—')}${row('Start date', dt(l.start))}${row('Follow-up date', dt(l.followup))}${l.maturity ? row('Principal due', dt(l.maturity)) : ''}${row('Next interest / due', l.next_date ? `${dt(l.next_date)} · ${rs(l.next_amount)}` : '—')}${l.advance_interest ? row('Interest paid in advance', rs(l.advance_interest)) : ''}${row('Notes', esc(l.notes) || '—')}</div>
  <div class="card"><h2>Collateral and guarantor</h2>${row('Collateral', esc(l.collateral_type))}${row('Guarantor', esc(l.guarantor_name) || '—')}${row('Guarantor phone', esc(l.guarantor_phone) || '—')}</div></div>
  <div class="card timeline" style="margin-bottom:16px"><h2>Payment timeline</h2>${l.ledger.length ? '<ol class="tl">' + [...l.ledger].sort((a, b) => String(b.date).localeCompare(String(a.date))).map(p => `<li><i></i><div><b>${rs(p.amount)} received</b> · ${dt(p.date)}<small>${rs(p.to_interest)} interest · ${rs(p.to_principal)} principal · ${esc(p.mode)}</small></div></li>`).join('') + '</ol>' : '<p class="hint">No payments yet. Tap Record payment when money comes in.</p>'}</div>
  <div class="card" style="margin-bottom:16px"><h2>Payments</h2><div class="table"><table><thead><tr><th>Date</th><th>Mode</th><th class="num">Amount</th><th class="num">To interest</th><th class="num">To principal</th><th class="num">Principal left</th><th>Note</th><th class="no-print"></th></tr></thead><tbody>
  ${l.ledger.map(p => `<tr><td>${dt(p.date)}</td><td>${esc(p.mode)}</td><td class="num">${rs(p.amount)}</td><td class="num">${rs(p.to_interest)}</td><td class="num">${rs(p.to_principal)}</td><td class="num">${rs(p.balance)}</td><td>${esc(p.note)}</td><td class="no-print"><button class="btn danger small" data-pay="${p.id}">Delete</button></td></tr>`).join('') || '<tr><td colspan="8">No payments yet.</td></tr>'}</tbody></table></div></div>
  <div class="card"><h2>Interest billed</h2><div class="table"><table><thead><tr><th>Due date</th><th class="num">On principal</th><th class="num">Interest</th><th class="num">Daily overdue interest</th><th class="num">Unpaid total</th></tr></thead><tbody>${l.charges.map(c => `<tr><td>${dt(c.due)}</td><td class="num">${rs(c.base)}</td><td class="num">${rs(c.amount)}</td><td class="num">${rs(c.lateUnpaid || 0)}</td><td class="num">${rs(c.unpaid)}</td></tr>`).join('') || '<tr><td colspan="5">First interest date not reached yet.</td></tr>'}</tbody></table></div></div>`;
  $('#print').onclick = () => window.print();
  $('#edit').onclick = () => loanForm(l);
  $('#del').onclick = safely(async () => { if (confirm(`Delete ${l.code} and all its payments? This cannot be undone.`)) { await call('loans/' + l.id, 'DELETE'); location.hash = '#borrowers'; } });
  if ($('#pay')) $('#pay').onclick = () => paymentForm(l);
  document.querySelectorAll('[data-pay]').forEach(b => b.onclick = safely(async () => { if (confirm('Delete this payment?')) { await call(`loans/${l.id}/payments/${b.dataset.pay}`, 'DELETE'); await route(); } }));
}
// SQLite stores UTC without a zone; PostgreSQL adds one such as +00.
function atTime(v) {
  const s = v.replace(' ', 'T');
  return new Date(/[+-]\d\d(:\d\d)?$/.test(s) ? s.replace(/([+-]\d\d)$/, '$1:00') : s + 'Z');
}
async function dailyTransactions(main) {
  const [records, bankOverview] = await Promise.all([call('daily-transactions'), call('finance-overview')]);
  const bankAccounts = bankOverview.accounts || [];
  const credits = records.filter(x => x.type === 'credit'), debits = records.filter(x => x.type === 'debit');
  const creditTotal = credits.reduce((s,x)=>s+Number(x.amount||0),0), debitTotal = debits.reduce((s,x)=>s+Number(x.amount||0),0);
  const averageAmount = records.length ? records.reduce((s,x)=>s+Number(x.amount||0),0)/records.length : 0;
  const categories = TX_CATEGORIES;
  const txBankOptions=[...new Set(records.map(x=>String(x.bank_name||'CASH').toUpperCase()))].sort().map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');
  const txCategoryOptions=[...new Set(records.map(x=>String(x.category||'Other')))].sort().map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');
  main.innerHTML = '<div class="bar"><h1>Daily transactions <small>Daily cashflow ledger</small></h1><button class="btn alt" id="dailyPdf">Export PDF</button></div>' +
    '<div class="kpis">' + kpi('Total credit · CR',rs(creditTotal),credits.length+' entries','rev') + kpi('Total debit · DR',rs(debitTotal),debits.length+' entries','due') + kpi('Average transaction',rs(averageAmount),records.length+' transactions') + '</div>' +
    '<div class="card" style="margin-bottom:16px"><h2>Add daily transaction</h2><form id="dailyForm" class="fields"><div class="err" hidden></div>' +
    '<label>Date<input name="date" type="date" value="'+today()+'" required max="'+today()+'"></label>' +
    '<label>Name<input name="name" maxlength="100" required></label><label>Phone<input name="phone" type="tel" maxlength="20"></label>' +
    '<label>Bank name / type<select name="bank_name" id="daily-bank-select" required>'+bankChoices().map(x=>'<option value="'+x+'">'+x+'</option>').join('')+'</select></label>' +
    '<label>Current bank balance (₹)<input id="daily-current-balance" type="text" value="'+rs(bankAccounts.find(x=>x.bank_name==='SBI')?.live_balance||0)+'" readonly aria-readonly="true"></label>' +
    '<label>Amount (₹)<input name="amount" type="number" min="0.01" step="0.01" required></label>' +
    '<label>Type<select name="type" required><option value="credit">CR · Credit</option><option value="debit">DR · Debit</option></select></label>' +
    '<label>Category<select name="category" required>'+categories.map(x=>'<option value="'+esc(x)+'">'+esc(x)+'</option>').join('')+'</select></label>' +
    '<label class="wide">Note<input name="note" maxlength="200" placeholder="Optional details"></label><div class="wide"><button class="btn">Save transaction</button></div></form></div>' +
    '<div class="card"><h2>Transaction history</h2><div class="card bank-filter-bar"><label>Bank<select id="txBankFilter"><option value="">All banks</option>'+txBankOptions+'</select></label><label>Type<select id="txTypeFilter"><option value="">Credit & debit</option><option value="credit">Credit</option><option value="debit">Debit</option></select></label><label>Category<select id="txCategoryFilter"><option value="">All categories</option>'+txCategoryOptions+'</select></label><label>From<input id="txFromFilter" type="date"></label><label>To<input id="txToFilter" type="date"></label><label>Search<input id="txSearchFilter" type="search" placeholder="Name or note"></label><button type="button" class="btn alt small" id="txFilterReset">Reset</button><span class="hint" id="txFilterCount"></span></div><div class="table scroll"><table><thead><tr><th>Date</th><th>Name / Phone</th><th>Bank name / type</th><th>Category</th><th>Type</th><th class="num">Amount</th><th>Note</th><th class="no-print"></th></tr></thead><tbody>' +
    (records.map(x=>'<tr data-tx-row data-bank="'+esc(String(x.bank_name||'CASH').toUpperCase())+'" data-type="'+esc(x.type||'')+'" data-category="'+esc(x.category||'Other')+'" data-date="'+esc(x.date||'')+'" data-search="'+esc([x.name,x.phone,x.note].join(' '))+'"><td>'+dt(x.date)+'</td><td><b>'+esc(x.name)+'</b><small>'+(esc(x.phone)||'—')+'</small></td><td>'+esc(x.bank_name||'—')+(x.saving_type?' · '+esc(x.saving_type):'')+'</td><td>'+esc(x.category||'Other')+'</td><td><span class="tag '+(x.type==='credit'?'Current':'SMA-2')+'">'+(x.type==='credit'?'CR':'DR')+'</span></td><td class="num"><b>'+(x.type==='credit'?'+':'−')+rs(x.amount)+'</b></td><td>'+(esc(x.note)||'—')+'</td><td class="no-print"><button class="btn danger small" data-tx="'+x.id+'">Delete</button></td></tr>').join('')||'<tr><td colspan="9">No daily transactions yet. Add your first entry above.</td></tr>')+
    '<tr id="txNoMatches" hidden><td colspan="8" class="panel-empty">No transactions match these filters.</td></tr></tbody></table></div></div>';
  mountBankFilterDrawer(main, '.bank-filter-bar', 'Filter transactions');
  let visibleRecords = records;
  const drawDailyFilters = () => {
    const bank=$('#txBankFilter').value, type=$('#txTypeFilter').value, category=$('#txCategoryFilter').value;
    const from=$('#txFromFilter').value, to=$('#txToFilter').value, q=$('#txSearchFilter').value.trim().toLowerCase();
    visibleRecords=records.filter(x=>(!bank||String(x.bank_name||'CASH').toUpperCase()===bank)&&(!type||x.type===type)&&(!category||String(x.category||'Other')===category)&&(!from||String(x.date||'')>=from)&&(!to||String(x.date||'')<=to)&&(!q||[x.name,x.phone,x.note].join(' ').toLowerCase().includes(q)));
    main.querySelectorAll('[data-tx-row]').forEach(tr=>{tr.hidden=!visibleRecords.some(x=>String(x.id)===tr.querySelector('[data-tx]')?.dataset.tx);});
    $('#txFilterCount').textContent=visibleRecords.length+' of '+records.length+' entries';
    $('#txNoMatches').hidden=visibleRecords.length!==0;
  };
  ['#txBankFilter','#txTypeFilter','#txCategoryFilter','#txFromFilter','#txToFilter'].forEach(sel=>$(sel).onchange=drawDailyFilters);
  $('#txSearchFilter').oninput=drawDailyFilters;
  $('#txFilterReset').onclick=()=>{['#txBankFilter','#txTypeFilter','#txCategoryFilter','#txFromFilter','#txToFilter','#txSearchFilter'].forEach(sel=>$(sel).value='');drawDailyFilters();};
  drawDailyFilters();
  $('#dailyPdf').onclick=()=>{
    const headers=['Date','Name','Phone','Bank name / type','Category','Type','Amount','Note'];
    const rows=visibleRecords.map(x=>[dt(x.date),x.name,x.phone,x.bank_name||x.saving_type,x.category,x.type==='credit'?'CR':'DR',rs(x.amount),x.note].map(v=>'<td>'+esc(v==null||v===''?'—':String(v))+'</td>').join(''));
    const filteredCredits=visibleRecords.filter(x=>x.type==='credit').reduce((s,x)=>s+Number(x.amount||0),0), filteredDebits=visibleRecords.filter(x=>x.type==='debit').reduce((s,x)=>s+Number(x.amount||0),0);
    const table='<table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r+'</tr>').join('')+'</tbody><tfoot><tr><td colspan="6">TOTAL · '+visibleRecords.length+' entries</td><td>CR / DR</td><td class="num">'+rs(filteredCredits)+' / '+rs(filteredDebits)+'</td><td></td></tr></tfoot></table>';
    const summary='<span>Total credit (CR): <b>'+rs(filteredCredits)+'</b></span><span>Total debit (DR): <b>'+rs(filteredDebits)+'</b></span><span>Net: <b>'+rs(filteredCredits-filteredDebits)+'</b></span><span>Entries: <b>'+visibleRecords.length+'</b></span>';
    openPrintableReport('Daily transactions report','Daily cashflow ledger',table,summary);
  };
  const bankSelect=$('#daily-bank-select'), currentBalance=$('#daily-current-balance');
  const updateCurrentBalance=()=>{const account=bankAccounts.find(x=>x.bank_name===bankSelect.value);currentBalance.value=rs(Number(account?.live_balance||0));};
  bankSelect.addEventListener('change',updateCurrentBalance);
  updateCurrentBalance();
  submit($('#dailyForm'),async v=>{await call('daily-transactions','POST',v);toast('Transaction saved');await route();});
  document.querySelectorAll('[data-tx]').forEach(b=>b.onclick=safely(async()=>{if(confirm('Delete this transaction?')){await call('daily-transactions/'+b.dataset.tx,'DELETE');await route();toast('Transaction deleted');}}));
}
function bankAccountDialog(bankName) {
  const account=(data.bankOverview?.accounts||[]).find(x=>x.bank_name===bankName);
  if(!account)return;
  const rows=(account.transactions||[]).map(x=>'<tr><td>'+dt(x.date)+entryClock(x.at)+'</td><td><b>'+esc(x.label)+'</b><small>'+esc(x.source||'')+'</small></td><td class="num '+(Number(x.amount)>=0?'bank-credit':'bank-debit')+'">'+(Number(x.amount)>=0?'+':'−')+rs(Math.abs(Number(x.amount)))+'</td></tr>').join('');
  modal(bankName+' · Bank account',`<div class="payment-balance-line">Current balance <b>${rs(account.live_balance)}</b> · Baseline <b>${rs(account.baseline_balance)}</b></div>
    <div class="fields"><label class="wide">Baseline balance (₹)<input name="baseline_balance" type="number" min="0" step="0.01" value="${(Number(account.baseline_balance||0)/100).toFixed(2)}" required></label></div>
    <div class="bank-ledger-table"><table><thead><tr><th>Date</th><th>Transaction</th><th class="num">Amount</th></tr></thead><tbody>${rows||'<tr><td colspan="3">No transactions recorded for this bank yet.</td></tr>'}</tbody></table></div>
    <p class="hint">Bank balance includes daily CR/DR entries and payments actually received from Borrowers and the Ledger. New loans and pending lender allocations do not change it. Every recorded entry stays in this bank's transaction history.</p>`,
    'Save baseline',async f=>{await call('finance/banks','POST',{bank_name:bankName,saving_type:'',baseline_balance:f.baseline_balance});dlg.close();await route();toast('Bank baseline saved');});
}
function closePrincipalPanel() { document.querySelectorAll('.side-panel-backdrop,.side-panel').forEach(n => n.remove()); }
function openPrincipalPanel() {
  closePrincipalPanel();
  const loans = (data.loans || []).filter(l => Number(l.principal) > 0);
  const paid = loans.filter(l => Number(l.principal_paid || 0) > 0).sort((a, b) => Number(b.principal_paid) - Number(a.principal_paid) || String(a.name).localeCompare(b.name));
  const unpaid = loans.filter(l => Number(l.principal_paid || 0) <= 0).sort((a, b) => Number(b.outstanding ?? b.principal) - Number(a.outstanding ?? a.principal) || String(a.name).localeCompare(b.name));
  const sum = (list, f) => list.reduce((t, l) => t + f(l), 0);
  const left = l => Math.max(0, Number(l.outstanding ?? l.principal));
  const wrap = document.createElement('div');
  wrap.className = 'side-panel-backdrop';
  wrap.innerHTML = `<aside class="side-panel" role="dialog" aria-modal="true" aria-label="Principal paid and not paid">
    <div class="side-panel-head"><div><h2>Principal status</h2><p>${loans.length} loan accounts</p></div><button type="button" class="btn alt small" id="sidePanelClose" aria-label="Close panel">✕</button></div>
    <div class="interest-tabs" role="group" aria-label="Principal list"><button type="button" data-pview="paid"></button><button type="button" data-pview="unpaid"></button></div>
    <div class="side-panel-total" id="sidePanelTotal"></div>
    <div class="side-panel-list" id="sidePanelList"></div></aside>`;
  document.body.append(wrap);
  let view = 'unpaid';
  const draw = () => {
    wrap.querySelectorAll('[data-pview]').forEach(b => { const v = b.dataset.pview; b.textContent = (v === 'paid' ? 'Paid' : 'Not paid') + ' (' + (v === 'paid' ? paid : unpaid).length + ')'; b.setAttribute('aria-pressed', String(v === view)); });
    const list = view === 'paid' ? paid : unpaid;
    $('#sidePanelTotal', wrap).innerHTML = view === 'paid'
      ? 'Principal received <b>' + rs(sum(paid, l => Number(l.principal_paid))) + '</b> · still to receive <b>' + rs(sum(paid, left)) + '</b>'
      : 'Principal yet to receive <b>' + rs(sum(unpaid, left)) + '</b> from ' + unpaid.length + ' borrower(s)';
    $('#sidePanelList', wrap).innerHTML = list.map(l => '<a class="side-panel-row" href="#loan/' + l.id + '"><div><b>' + esc(l.name) + '</b><small>' + esc(l.code || '') + (l.phone ? ' · ' + esc(l.phone) : '') + '</small></div><div class="side-panel-amt">' +
      (view === 'paid' ? '<b>' + rs(Number(l.principal_paid)) + '</b><small>paid · ' + (left(l) > 0 ? rs(left(l)) + ' left' : 'fully repaid') + '</small>' : '<b>' + rs(left(l)) + '</b><small>of ' + rs(Number(l.principal)) + ' outstanding</small>') + '</div></a>').join('')
      || '<p class="panel-empty">' + (view === 'paid' ? 'No principal has been received yet.' : 'Every borrower has paid some principal.') + '</p>';
  };
  wrap.querySelectorAll('[data-pview]').forEach(b => b.onclick = () => { view = b.dataset.pview; draw(); });
  const close = () => { closePrincipalPanel(); document.removeEventListener('keydown', onKey); const t = $('#principalPanelOpen'); if (t) t.focus(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.onclick = e => { if (e.target === wrap) close(); };
  $('#sidePanelClose', wrap).onclick = close;
  draw();
  $('#sidePanelClose', wrap).focus();
}

// ---------- Collections desk: who to chase today, with ready-made messages, ratings and a forecast ----------
function borrowerRating(l) {
  const d = Number(l.dpd || 0);
  return d <= 0 ? ['A', 'Excellent', 'rate-a'] : d <= 7 ? ['B', 'Good', 'rate-b'] : d <= 30 ? ['C', 'Watch', 'rate-c'] : ['D', 'High risk', 'rate-d'];
}
async function collectionsPage(main) {
  const loans = (data.loans || []).filter(l => l.status !== 'Closed');
  const day = data.today, soon = new Date(Date.parse(day) + 3 * 864e5).toISOString().slice(0, 10);
  const amt = l => Number(l.overdue_amount || l.next_amount || 0);
  const overdue = loans.filter(l => Number(l.overdue_amount) > 0).sort((a, b) => Number(b.dpd) - Number(a.dpd));
  const dueSoon = loans.filter(l => !(Number(l.overdue_amount) > 0) && l.next_date && l.next_date <= soon && Number(l.next_amount) > 0).sort((a, b) => String(a.next_date).localeCompare(b.next_date));
  const key = 'll-contacted-' + day, getDone = () => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
  const setDone = list => { try { localStorage.setItem(key, JSON.stringify(list)); } catch {} };
  let tone = 'friendly';
  const who = me.business || me.name;
  const message = l => {
    const a = rs(amt(l)), late = Number(l.overdue_amount) > 0, when = late ? 'overdue by ' + l.dpd + ' day(s)' : 'due on ' + dt(l.next_date);
    return tone === 'friendly' ? `Hello ${l.name}, a gentle reminder that ${a} on loan ${l.code} is ${when}. Please pay when convenient. Thank you. - ${who}`
      : tone === 'firm' ? `Dear ${l.name}, your payment of ${a} on loan ${l.code} is ${when}. Please pay today and send the confirmation. - ${who}`
      : `Final reminder: ${l.name}, ${a} on loan ${l.code} is ${when}. Please clear it today or call me to settle. - ${who}`;
  };
  const phone = l => { let d = String(l.phone || '').replace(/\D/g, ''); if (d.length === 10) d = '91' + d; return d; };
  const row = l => { const [g, label, cls] = borrowerRating(l), done = getDone().includes(l.id), late = Number(l.overdue_amount) > 0;
    return '<div class="collect-row' + (done ? ' done' : '') + '"><span class="rate ' + cls + '" title="' + label + '">' + g + '</span><div class="collect-main"><a href="#loan/' + l.id + '"><b>' + esc(l.name) + '</b></a><small>' + esc(l.code) + ' · ' + (late ? l.dpd + ' days late' : 'due ' + dt(l.next_date)) + ' · ' + label + '</small></div><div class="collect-amt"><b>' + rs(amt(l)) + '</b><small>' + (late ? 'overdue' : 'upcoming') + '</small></div><div class="collect-actions">' +
      '<a class="btn alt small" href="tel:+' + phone(l) + '">Call</a><a class="btn small" target="_blank" rel="noopener noreferrer" href="https://wa.me/' + phone(l) + '?text=' + encodeURIComponent(message(l)) + '">WhatsApp</a><button type="button" class="btn alt small" data-copy="' + l.id + '">Copy</button><button type="button" class="btn alt small" data-done="' + l.id + '">' + (done ? 'Undo' : 'Done') + '</button></div></div>'; };
  // 6-month interest forecast at current rates (estimate)
  const months = Array.from({length: 6}, (_, n) => { const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); });
  const forecast = months.map(m => loans.filter(l => (l.money_type || 'Interest') === 'Interest').reduce((t, l) => {
    const end = l.tenure ? new Date(Date.UTC(+String(l.start).slice(0, 4), +String(l.start).slice(5, 7) - 1 + Number(l.tenure), 1)).toISOString().slice(0, 7) : '9999-12';
    return m <= end ? t + monthlyInterestEstimate(l) : t; }, 0));
  const fmax = Math.max(1, ...forecast);
  let collectionBank='', collectionView='', collectionSearch='';
  const render = () => {
    const done = getDone();
    const bankFilter=collectionBank, viewFilter=collectionView, searchFilter=collectionSearch.trim().toLowerCase();
    const matches=l=>(!bankFilter||String(l.bank_name||'CASH').toUpperCase()===bankFilter)&&(!searchFilter||[l.name,l.phone,l.code,l.bank_name].join(' ').toLowerCase().includes(searchFilter));
    const visibleOverdue=overdue.filter(matches), visibleDueSoon=dueSoon.filter(matches);
    const shownOverdue=viewFilter==='dueSoon'?[]:visibleOverdue, shownDueSoon=viewFilter==='overdue'?[]:visibleDueSoon;
    const shown=[...shownOverdue,...shownDueSoon], total=shown.reduce((t,l)=>t+amt(l),0), pend=shown.filter(l=>!done.includes(l.id)).length;
    main.innerHTML = '<div class="bank-page-head"><div><div class="eyebrow">COLLECTIONS DESK</div><h1>Who to collect from today</h1><p class="page-subtitle">Overdue borrowers and dues in the next 3 days, with ready-to-send messages. Nothing here changes your records.</p></div></div>' +
      '<div class="kpis">' + kpi('To collect', rs(total), shownOverdue.length + ' overdue · ' + shownDueSoon.length + ' due soon') + kpi('Still to contact', String(pend), (shown.length - pend) + ' marked done today') + kpi('Overdue', rs(shownOverdue.reduce((t, l) => t + amt(l), 0)), shownOverdue.length + ' borrower(s)', 'due') + kpi('Next 6 months', rs(forecast.reduce((a, b) => a + b, 0)), 'Estimated interest at current rates', 'rev') + '</div>' +
      '<div class="card bank-filter-bar collect-filter-bar"><label>View<select id="collectViewFilter"><option value="">All collections</option><option value="overdue">Overdue only</option><option value="dueSoon">Due in 3 days</option></select></label><label>Bank<select id="collectBankFilter"><option value="">All banks</option>'+[...new Set(loans.map(l=>String(l.bank_name||'CASH').toUpperCase()))].sort().map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('')+'</select></label><label>Borrower<input id="collectSearchFilter" type="search" placeholder="Name, phone or loan ID"></label><button type="button" class="btn alt small" id="collectFilterReset">Reset</button></div>' +
      '<div class="card collect-tools"><label>Message tone<select id="tone"><option value="friendly">Friendly reminder</option><option value="firm">Firm reminder</option><option value="final">Final reminder</option></select></label><span class="hint">Pick a tone, then tap WhatsApp or Copy. "Done" marks are saved on this device for today only.</span></div>' +
      '<div class="section-title"><h2>Overdue now</h2><span class="hint">Most days late first</span></div><div class="card collect-list">' + (shownOverdue.map(row).join('') || '<div class="panel-empty">No overdue borrowers match these filters.</div>') + '</div>' +
      '<div class="section-title"><h2>Due in the next 3 days</h2></div><div class="card collect-list">' + (shownDueSoon.map(row).join('') || '<div class="panel-empty">No upcoming collections match these filters.</div>') + '</div>' +
      '<div class="section-title"><h2>Interest forecast</h2><span class="hint">Estimate from current rates and loan tenure, before late interest</span></div><div class="card forecast">' + months.map((m, n) => '<div class="forecast-col"><b>' + rs(forecast[n]) + '</b><div class="forecast-bar"><i style="height:' + Math.max(4, Math.round(forecast[n] * 100 / fmax)) + '%"></i></div><small>' + monthName(m) + '</small></div>').join('') + '</div>' +
      '<div class="section-title"><h2>Borrower ratings</h2></div><div class="card rating-key"><span><i class="rate rate-a">A</i> On time</span><span><i class="rate rate-b">B</i> 1–7 days late</span><span><i class="rate rate-c">C</i> 8–30 days late</span><span><i class="rate rate-d">D</i> Over 30 days late</span></div>';
    $('#tone').value = tone;
    $('#collectViewFilter').value=collectionView; $('#collectBankFilter').value=collectionBank; $('#collectSearchFilter').value=collectionSearch;
    $('#tone').onchange = e => { tone = e.target.value; render(); };
    $('#collectViewFilter').onchange=e=>{collectionView=e.target.value;render();};
    $('#collectBankFilter').onchange=e=>{collectionBank=e.target.value;render();};
    $('#collectSearchFilter').oninput=e=>{collectionSearch=e.target.value;render();};
    $('#collectFilterReset').onclick=()=>{collectionView=collectionBank=collectionSearch='';render();};
    mountBankFilterDrawer(main, '.collect-filter-bar', 'Filter collections');
    main.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => { const l = loans.find(x => x.id === Number(b.dataset.copy)); try { await navigator.clipboard.writeText(message(l)); toast('Message copied'); } catch { toast('Copy not allowed here'); } });
    main.querySelectorAll('[data-done]').forEach(b => b.onclick = () => { const id = Number(b.dataset.done), cur = getDone(); setDone(cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]); render(); });
  };
  render();
}

async function bankToolsPage(main) {
  const [overview, toolsData] = await Promise.all([call('finance-overview'), call('banking-tools')]);
  const accounts = overview.accounts || [];
  const names = [...new Set([...bankChoices(), ...accounts.map(a=>String(a.bank_name||'').toUpperCase())])];
  const receipts = toolsData.receipts || [];
  const opt = names.map(n=>'<option value="'+esc(n)+'">'+esc(n)+'</option>').join('');
  main.innerHTML = `
    <div class="bank-page-head"><div><div class="eyebrow">BANKING WORKSPACE</div><h1>Bank tools</h1><p class="page-subtitle">Move money between your accounts and print payment receipts. Each record stays within your account.</p></div></div>
    <div class="bank-tool-tabs" role="tablist" aria-label="Bank tools sections">
      <button type="button" class="btn alt on" data-bank-tab="transfers" aria-selected="true">Transfers & receipts</button>
      <button type="button" class="btn alt" data-bank-tab="joint" aria-selected="false">Joint A/C Details</button>
    </div>
    <div id="bankPanelTransfers">
      <div class="bank-tools-grid">
        <section class="card bank-tool-card"><h2>Inter-bank transfer</h2><p class="hint">Creates a matching debit and credit entry together. Both balances update from the same transfer.</p>
          <form id="transferForm" class="fields bank-tool-form"><div class="err" hidden></div>
            <label>From account<select name="from_bank" id="transferFrom" required>${opt}</select></label>
            <label>To account<select name="to_bank" id="transferTo" required>${opt}</select></label>
            <label>Amount (₹)<input name="amount" type="number" min="0.01" step="0.01" required></label>
            <label>Date<input name="date" type="date" value="${today()}" min="2026-12-02" required></label>
            <label class="wide">Note<input name="note" maxlength="160" placeholder="Optional transfer reference"></label>
            <div class="wide transfer-balances" id="transferBalance" aria-live="polite"></div><button class="btn">Transfer money</button>
          </form>
        </section>
      </div>
      <section class="card bank-tool-card"><div class="bank-tool-heading"><div><h2>Payment receipts</h2><p class="hint">Print a receipt for any recorded borrower payment.</p></div><span class="tag Current">${receipts.length} recent</span></div>
        <div class="table scroll"><table><thead><tr><th>Receipt</th><th>Date</th><th>Borrower</th><th>Loan ID</th><th>Mode</th><th class="num">Amount</th><th></th></tr></thead><tbody>
        ${receipts.map(p=>'<tr><td><b>LL-RCP-'+p.id+'</b></td><td>'+dt(p.date)+'</td><td>'+esc(p.name)+'</td><td>'+esc(p.code)+'</td><td>'+esc(p.mode||'Cash')+'</td><td class="num">'+rs(p.amount)+'</td><td><button class="btn alt small" data-receipt="'+p.id+'">Print receipt</button></td></tr>').join('')||'<tr><td colspan="7">No borrower payments recorded yet.</td></tr>'}
        </tbody></table></div>
      </section>
    </div>
    <section id="bankPanelJoint" class="joint-account-panel" hidden>
      <div class="card bank-tool-card"><div class="bank-tool-heading"><div><h2>ICICI & SBI · Pensioner Joint Accounts</h2><p class="hint">Standalone register only. These entries do not affect your other bank accounts, balances or lending records.</p></div></div>
        <form id="jointEntryForm" class="fields bank-tool-form"><div class="err" hidden></div>
          <label>Bank<select name="bank_name" required><option value="ICICI">ICICI</option><option value="SBI">SBI</option></select></label>
          <label>Date<input name="date" type="date" value="${today()}" required></label>
          <label>Name<input name="name" maxlength="100" placeholder="Pension / salary / EMI recipient" required></label>
          <label>Debit / Credit<select name="direction" required><option value="credit">Credit</option><option value="debit">Debit</option></select></label>
          <label>Amount (₹)<input name="amount" type="number" min="0.01" step="0.01" placeholder="0.00" required></label>
          <label>Type<select name="entry_type" required><option>EMI</option><option>Interest</option><option>Principal</option></select></label>
          <div class="wide"><button class="btn">Add entry</button></div>
        </form>
      </div>
      <div class="joint-account-summary" id="jointAccountSummary"></div>
      <section class="card bank-tool-card"><div class="bank-tool-heading"><div><h2>Joint account transactions</h2><p class="hint">Only entries manually recorded in this separate register.</p></div><button type="button" class="btn alt small" id="jointCsv">Download CSV</button></div>
        <div class="table scroll"><table><thead><tr><th>Bank</th><th>Date</th><th>Name</th><th>Debit / Credit</th><th>Type</th><th class="num">Amount</th><th></th></tr></thead><tbody id="jointEntryRows"><tr><td colspan="7">Loading entries…</td></tr></tbody></table></div>
      </section>
    </section>
`;
  const tabButtons = [...main.querySelectorAll('[data-bank-tab]')];
  const setBankTab = tab => {
    tabButtons.forEach(b=>{const active=b.dataset.bankTab===tab;b.classList.toggle('on',active);b.setAttribute('aria-selected',String(active));});
    $('#bankPanelTransfers').hidden=tab!=='transfers'; $('#bankPanelJoint').hidden=tab!=='joint';
  };
  tabButtons.forEach(b=>b.onclick=()=>setBankTab(b.dataset.bankTab));
  async function loadJointEntries(){
    const rows=await call('joint-account-entries'), jl=await call('joint-account-summary');
    const banks=['ICICI','SBI'];
    $('#jointAccountSummary').innerHTML=banks.map(bank=>{const j=jl[bank]||{lent:0,received_interest:0,received_principal:0};const list=rows.filter(x=>(x.bank_name||'ICICI')===bank);const credits=list.filter(x=>x.direction==='credit').reduce((sum,x)=>sum+Number(x.amount),0);const debits=list.filter(x=>x.direction==='debit').reduce((sum,x)=>sum+Number(x.amount),0);return '<div class="joint-summary-bank"><h3>'+bank+'</h3><div class="joint-account-summary"><div class="joint-summary-card"><small>Credits</small><b>'+rs(credits)+'</b></div><div class="joint-summary-card"><small>Debits</small><b>'+rs(debits)+'</b></div><div class="joint-summary-card"><small>Net</small><b>'+rs(credits-debits)+'</b></div></div><div class="joint-account-summary"><div class="joint-summary-card"><small>Lent</small><b>'+rs(j.lent)+'</b></div><div class="joint-summary-card"><small>Received</small><b>'+rs(j.received_interest+j.received_principal)+'</b></div><div class="joint-summary-card"><small>Position</small><b>'+rs(credits-debits+j.received_interest+j.received_principal-j.lent)+'</b></div></div><p class="hint">Joint-account loans and repayments · Separate from other balances.</p></div>';}).join('');
    $('#jointEntryRows').innerHTML=rows.map(x=>'<tr><td>'+esc(x.bank_name||'ICICI')+'</td><td>'+dt(x.date)+'</td><td>'+esc(x.name)+'</td><td><span class="tag '+(x.direction==='credit'?'Current':'')+'">'+(x.direction==='credit'?'Credit':'Debit')+'</span></td><td>'+esc(x.entry_type)+'</td><td class="num">'+rs(x.amount)+'</td><td><button type="button" class="btn alt small" data-joint-edit="'+x.id+'">Edit</button> <button type="button" class="btn alt small" data-joint-delete="'+x.id+'">Delete</button></td></tr>').join('')||'<tr><td colspan="7">No joint account entries yet.</td></tr>';
    main.querySelectorAll('[data-joint-edit]').forEach(btn=>btn.onclick=()=>{const x=rows.find(r=>Number(r.id)===Number(btn.dataset.jointEdit));if(!x)return;const o=(list,cur)=>list.map(v=>'<option '+(v===cur?'selected':'')+'>'+v+'</option>').join('');
      modal('Edit joint account entry','<div class="fields"><label>Bank<select name="bank_name">'+o(['ICICI','SBI'],x.bank_name||'ICICI')+'</select></label><label>Date<input name="date" type="date" required max="'+today()+'" value="'+esc(x.date)+'"></label><label>Name<input name="name" required maxlength="100" value="'+esc(x.name)+'"></label><label>Debit / Credit<select name="direction"><option value="credit" '+(x.direction==='credit'?'selected':'')+'>Credit</option><option value="debit" '+(x.direction==='debit'?'selected':'')+'>Debit</option></select></label><label>Type<select name="entry_type">'+o(['EMI','Interest','Principal'],x.entry_type)+'</select></label><label>Amount (₹)<input name="amount" type="number" min="0.01" step="0.01" required value="'+(Number(x.amount)/100).toFixed(2)+'"></label></div>','Save changes',async f=>{await call('joint-account-entries/'+x.id,'PUT',f);dlg.close();toast('Joint account entry updated');await loadJointEntries();});});
    main.querySelectorAll('[data-joint-delete]').forEach(btn=>btn.onclick=async()=>{if(!confirm('Delete this joint account entry?'))return;await call('joint-account-entries/'+btn.dataset.jointDelete,'DELETE');toast('Joint account entry deleted');await loadJointEntries();});
    $('#jointCsv').onclick=()=>{const csv=[['Bank','Date','Name','Debit/Credit','Type','Amount'],...rows.map(x=>[x.bank_name||'ICICI',x.date,x.name,x.direction,x.entry_type,(Number(x.amount)/100).toFixed(2)])].map(r=>r.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\\n');const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='pensioner-joint-accounts.csv';a.click();URL.revokeObjectURL(a.href);};
  }
  submit($('#jointEntryForm'),async f=>{await call('joint-account-entries','POST',f);toast('Joint account entry saved');$('#jointEntryForm').reset();$('#jointEntryForm [name=date]').value=today();await loadJointEntries();});
  loadJointEntries().catch(e=>{$('#jointEntryRows').innerHTML='<tr><td colspan="6">'+esc(e.message)+'</td></tr>';});
  const balanceFor = name => Number(accounts.find(a=>String(a.bank_name).toUpperCase()===name)?.live_balance||0);
  const updateTransfer = () => {
    const from=$('#transferFrom').value, to=$('#transferTo').value, amt=Math.round(Number($('#transferForm [name=amount]').value||0)*100);
    const fb=balanceFor(from), tb=balanceFor(to), same=from===to, over=amt>fb;
    const tile=(role,name,bal,after,cls)=>'<div class="tb-tile '+cls+'"><small>'+role+' · '+esc(name)+'</small><b>'+rs(bal)+'</b><em>'+(amt>0&&!same?'After transfer: <b>'+rs(after)+'</b>':'Available balance')+'</em></div>';
    $('#transferBalance').innerHTML=tile('From',from,fb,fb-amt,over&&!same?'warn':'')+'<span class="tb-arrow" aria-hidden="true">→</span>'+tile('To',to,tb,tb+amt,'')+
      (same?'<p class="tb-note warn">Choose two different accounts.</p>':over&&amt>0?'<p class="tb-note warn">Amount is more than the available balance in '+esc(from)+'.</p>':'');
  };
  $('#transferFrom').onchange=$('#transferTo').onchange=updateTransfer; $('#transferForm [name=amount]').oninput=updateTransfer;
  if($('#transferTo').value===$('#transferFrom').value && $('#transferTo').options.length>1) $('#transferTo').selectedIndex=1;
  updateTransfer();
  submit($('#transferForm'),async f=>{if(f.from_bank===f.to_bank)throw new Error('Choose two different accounts.');const result=await call('bank-transfer','POST',f);toast('Transfer saved · '+result.reference);await bankToolsPage(main);});
  document.querySelectorAll('[data-receipt]').forEach(btn=>btn.onclick=()=>{
    const p=receipts.find(x=>Number(x.id)===Number(btn.dataset.receipt)); if(!p)return;
    const html='<main class="receipt-print"><div class="eyebrow">LOAN LEDGER · PAYMENT RECEIPT</div><h1>Receipt LL-RCP-'+p.id+'</h1><hr><p><b>Received from:</b> '+esc(p.name)+'</p><p><b>Phone:</b> '+esc(p.phone||'—')+'</p><p><b>Loan ID:</b> '+esc(p.code)+'</p><p><b>Date:</b> '+dt(p.date)+'</p><p><b>Payment mode:</b> '+esc(p.mode||'Cash')+'</p><p><b>Bank:</b> '+esc(p.bank_name||'—')+'</p><h2>Amount received: '+rs(p.amount)+'</h2><p><b>Allocation:</b> '+esc(p.kind||'Payment')+'</p><p><b>Note:</b> '+esc(p.note||'—')+'</p><hr><p>Thank you. This is a computer-generated receipt.</p></main>';
    const w=window.open('','_blank'); if(!w){toast('Allow pop-ups to print the receipt.');return;} w.document.write('<!doctype html><html><head><title>Receipt LL-RCP-'+p.id+'</title><style>body{font:16px Arial,sans-serif;color:#17243a;padding:36px}.receipt-print{max-width:650px;margin:auto;border:1px solid #d7deea;padding:32px;border-radius:12px}h1{font-size:26px}.eyebrow{letter-spacing:2px;color:#9b741e;font-weight:bold}hr{border:0;border-top:1px solid #d7deea;margin:22px 0}@media print{body{padding:0}}</style></head><body>'+html+'<script>window.onload=()=>window.print()<\/script></body></html>'); w.document.close();
  });
}

const entryClock = at => at ? '<small>' + new Date(at).toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata'}) + '</small>' : '';
async function statementsPage(main) {
  const overview = await call('finance-overview');
  const accounts = overview.accounts || [], num = v => Number(v ?? 0) || 0;
  const names = accounts.map(a => a.bank_name);
  const f = {bank: names[0] || '', from: '', to: '', type: '', q: ''};
  main.innerHTML = `<div class="bank-page-head"><div><div class="eyebrow">STATEMENTS</div><h1>Account statement</h1><p class="page-subtitle">Read-only view of every credit and debit on an account. Nothing here changes your records.</p></div>
    <div class="bank-head-actions"><button type="button" class="btn alt" id="stCsv">Download CSV</button><button type="button" class="btn" id="stPrint">Print / save PDF</button></div></div>
    <div class="card statement-filters"><div class="fields">
      <label>Account<select id="stBank">${names.map(n => '<option>' + esc(n) + '</option>').join('')}<option value="">All accounts</option></select></label>
      <label>From date<input id="stFrom" type="date"></label><label>To date<input id="stTo" type="date"></label>
      <label>Type<select id="stType"><option value="">Credit and debit</option><option value="cr">Credit only</option><option value="dr">Debit only</option></select></label>
      <label class="wide">Search description<input id="stQ" type="search" placeholder="Name, purpose, loan ID…"></label></div></div>
    <div class="kpis" id="stKpis"></div><div class="card"><div class="table scroll" id="stTable"></div></div>`;
  let rows = [];
  const draw = () => {
    const sel = f.bank ? accounts.filter(a => a.bank_name === f.bank) : accounts;
    const ev = sel.flatMap(a => (a.transactions || []).map(t => ({...t, bank: a.bank_name, amount: num(t.amount)}))).sort((p, q) => String(p.date).localeCompare(q.date) || String(p.at || '').localeCompare(String(q.at || '')) || num(p.id) - num(q.id));
    const opening0 = sel.reduce((t, a) => t + num(a.baseline_balance), 0);
    const before = ev.filter(t => f.from && t.date < f.from).reduce((t, v) => t + v.amount, 0);
    let bal = opening0 + before;
    const opening = bal, q = f.q.toLowerCase();
    rows = ev.filter(t => (!f.from || t.date >= f.from) && (!f.to || t.date <= f.to)).map(t => ({...t, bal: (bal += t.amount)}))
      .filter(t => (!f.type || (f.type === 'cr' ? t.amount > 0 : t.amount < 0)) && (!q || [t.label, t.detail, t.source, t.bank].join(' ').toLowerCase().includes(q)));
    const cr = rows.filter(t => t.amount > 0).reduce((t, v) => t + v.amount, 0), dr = rows.filter(t => t.amount < 0).reduce((t, v) => t + Math.abs(v.amount), 0);
    $('#stKpis').innerHTML = kpi('Opening balance', rs(opening), f.from ? 'On ' + dt(f.from) : 'Baseline') + kpi('Total credits', rs(cr), rows.filter(t => t.amount > 0).length + ' entries', 'rev') + kpi('Total debits', rs(dr), rows.filter(t => t.amount < 0).length + ' entries', 'due') + kpi('Closing balance', rs(opening + (rows.length && !f.type && !f.q ? rows[rows.length - 1].bal - opening : cr - dr)), f.type || f.q ? 'Of the filtered entries' : 'After last entry');
    $('#stTable').innerHTML = '<table><thead><tr><th>Date</th>' + (f.bank ? '' : '<th>Account</th>') + '<th>Description</th><th>Source</th><th class="num">Credit</th><th class="num">Debit</th>' + (f.bank && !f.type && !f.q ? '<th class="num">Balance</th>' : '') + '</tr></thead><tbody>' +
      ([...rows].reverse().map(t => '<tr><td>' + dt(t.date) + entryClock(t.at) + '</td>' + (f.bank ? '' : '<td><b>' + esc(t.bank) + '</b></td>') + '<td><b>' + esc(t.label) + '</b></td><td>' + esc(t.source || t.detail || '') + '</td><td class="num bank-credit">' + (t.amount > 0 ? rs(t.amount) : '—') + '</td><td class="num bank-debit">' + (t.amount < 0 ? rs(Math.abs(t.amount)) : '—') + '</td>' + (f.bank && !f.type && !f.q ? '<td class="num"><b>' + rs(t.bal) + '</b></td>' : '') + '</tr>').join('') || '<tr><td colspan="7" class="panel-empty">No entries match these filters.</td></tr>') + '</tbody></table>';
  };
  const bind = (id, k) => { $(id).oninput = e => { f[k] = e.target.value; draw(); }; };
  bind('#stBank', 'bank'); bind('#stFrom', 'from'); bind('#stTo', 'to'); bind('#stType', 'type'); bind('#stQ', 'q');
  $('#stPrint').onclick = () => window.print();
  $('#stCsv').onclick = () => {
    const cell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
    const csv = ['Date,Time,Account,Description,Source,Credit,Debit', ...rows.map(t => [t.date, t.at ? new Date(t.at).toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata'}) : '', t.bank, t.label, t.source || t.detail || '', t.amount > 0 ? (t.amount / 100).toFixed(2) : '', t.amount < 0 ? (Math.abs(t.amount) / 100).toFixed(2) : ''].map(cell).join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], {type: 'text/csv'})); a.download = 'statement-' + (f.bank || 'all') + '.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  draw();
}

let eodTimer = null;
async function eodPage(main) {
  let overview = await call('finance-overview');
  let accounts = overview.accounts || [];
  let allTx = (await call('daily-transactions')).sort((a, b) => String(b.date).localeCompare(a.date) || b.id - a.id);
  const recent = allTx.slice(0, 25);
  const notJoint = l => !/ JOINT$/.test(String(l.bank_name || '').toUpperCase());
  let loans = (data.loans || []).filter(notJoint), allocs = data.allocations || [];
  const left = l => Math.max(0, Number(l.outstanding ?? l.principal));
  const byType = t => loans.filter(l => (l.money_type || 'Interest') === t).reduce((a, l) => a + left(l), 0);
  let principalDue, savings, lendDue, banks, totalLive, totalPosition;
  const order = bankChoices();
  const recompute = () => {
    accounts = overview.accounts || []; loans = (data.loans || []).filter(notJoint); allocs = data.allocations || [];
    principalDue = byType('Interest');
    savings = allocs.filter(x => x.money_type === 'Saving').reduce((a, x) => a + Number(x.amount || 0), 0) + byType('Saving');
    lendDue = allocs.filter(x => x.money_type === 'Lend').reduce((a, x) => a + Math.max(0, Number(x.pending ?? x.amount)), 0) + byType('Lend');
    banks = [...accounts].sort((a, b) => (order.indexOf(a.bank_name) < 0 ? 99 : order.indexOf(a.bank_name)) - (order.indexOf(b.bank_name) < 0 ? 99 : order.indexOf(b.bank_name)));
    totalLive = banks.reduce((a, b) => a + Number(b.live_balance || 0), 0);
    totalPosition = principalDue + savings + lendDue + totalLive;
  };
  recompute();
  main.innerHTML = `
    <div class="bank-page-head eod-page-head"><div><div class="eyebrow">ACCOUNTS OVERVIEW</div><h1>Good ${new Date(Date.now() + 5.5 * 36e5).getUTCHours() < 12 ? 'morning' : new Date(Date.now() + 5.5 * 36e5).getUTCHours() < 17 ? 'afternoon' : 'evening'}, ${esc(me.business || me.name)}</h1><p class="page-subtitle">${dt(data.today)} · all your accounts, what you are owed and what you have saved</p></div>
      <button type="button" class="eod-total-kpi" id="eodTotalPositionCard"><span class="metric-label">Total net position</span><b data-k="position">${rs(totalPosition)}</b><small>Principal + Savings + Lend + Live bank balance</small></button></div>
    <div class="quick-actions" role="group" aria-label="Quick actions"><a class="qa" href="#eod-tx" id="qaTx"><span>＋</span>Add transaction</a><button type="button" class="qa" id="qaLoan"><span>₹</span>New loan</button><a class="qa" href="#borrowers"><span>⇄</span>Record payment</a><button type="button" class="qa" id="qaMini"><span>≡</span>Mini statement</button><a class="qa" href="#statements"><span>⭳</span>Statements</a><a class="qa" href="#follow-ups"><span>⏰</span>Reminders</a></div>
    <div class="acct-split"><aside class="acct-side"><div class="section-title"><h2>My accounts</h2><span class="hint"><b id="liveStamp">live</b></span></div>
    <div class="acct-cards" id="acctCards"></div><p class="hint">Hover a card for the summary, click for full details.</p></aside><div class="acct-body">
    <div class="section-title"><h2>Insights &amp; alerts</h2><span class="hint">Upcoming collections · spending analysis · low-balance alerts</span></div>
    <div class="insight-grid" id="acctInsights"></div>
    <div class="kpis eod-action-kpis">
      <button type="button" class="metric-card eod-detail-card" id="eodPrincipalCard"><span class="metric-label">Principal yet to receive</span><b data-k="principal">${rs(principalDue)}</b><small>Outstanding on interest loans</small></button>
      <button type="button" class="metric-card eod-detail-card" id="eodLendCard"><span class="metric-label">Lend amount due</span><b data-k="lend">${rs(lendDue)}</b><small>Click to see who paid and who has pending dues</small></button>
      <button type="button" class="metric-card eod-detail-card" id="eodSavingsCard"><span class="metric-label">Savings</span><b data-k="savings">${rs(savings)}</b><small>Click to see each savings / RD investment</small></button>
      <button type="button" class="metric-card eod-detail-card" id="eodBankCard"><span class="metric-label">Live bank balance</span><b data-k="live">${rs(totalLive)}</b><small>Click to choose a bank and view credit, debit & last 10 transactions</small></button>
    </div>
    <div class="card eod-banks"><div class="finance-section-head eod-bank-heading"><div><h2>Live balance by bank</h2><p class="hint">Balances update automatically from recorded credits, debits and payments received. Baselines remain at ₹0.</p></div></div>
      <div class="table"><table><thead><tr><th>Bank</th><th class="num"><button type="button" class="bank-person-pay" id="eodBaselinePicker">Baseline · choose bank</button></th><th class="num">Activity</th><th class="num">Live balance</th></tr></thead><tbody>
      ${banks.map(b => '<tr><td><b>' + esc(b.bank_name) + '</b></td><td class="num">' + rs(Number(b.baseline_balance || 0)) + '</td><td class="num">' + rs(Number(b.live_balance || 0) - Number(b.baseline_balance || 0)) + '</td><td class="num"><b>' + rs(Number(b.live_balance || 0)) + '</b></td></tr>').join('')}
      </tbody><tfoot><tr><td>Total</td><td class="num">${rs(banks.reduce((a, b) => a + Number(b.baseline_balance || 0), 0))}</td><td class="num">${rs(banks.reduce((a, b) => a + Number(b.live_balance || 0) - Number(b.baseline_balance || 0), 0))}</td><td class="num">${rs(totalLive)}</td></tr></tfoot></table></div>
      <p class="hint" style="margin-top:10px">Live balance = ₹0 baseline + recorded credits/debits + payments received. <button type="button" class="bank-person-pay" id="eodResetBaselines">Reset all baselines to ₹0</button></p></div>
    <div class="card eod-tx" id="eod-tx" style="margin-top:18px"><h2>Add transaction</h2><p class="hint" style="margin-bottom:6px">Credit adds to the selected bank, debit takes from it. Entries dated before 02 Dec 2026 do not change bank balances.</p>
      <form id="eodTxForm" class="fields"><div class="err wide" hidden></div>
        <label>Name<input name="name" maxlength="100" required></label>
        <label>Credit / Debit<select name="type" required><option value="credit">CR · Credit (money in)</option><option value="debit">DR · Debit (money out)</option></select></label>
        <label>Bank<select name="bank_name" id="eod-tx-bank" required>${bankChoices().map(x => '<option>' + x + '</option>').join('')}</select></label>
        <label>Current balance (₹)<input id="eod-tx-current-balance" type="text" readonly aria-readonly="true"></label>
        <label>Date<input name="date" type="date" value="${today()}" min="2026-12-02" max="${today()}" required></label>
        <label>Amount (₹)<input name="amount" type="number" min="0.01" step="0.01" required></label>
        <label>Purpose<select name="category" required>${TX_CATEGORIES.map(x => '<option>' + esc(x) + '</option>').join('')}</select></label>
        <label class="wide">Note<input name="note" maxlength="200" placeholder="Optional"></label>
        <div class="wide"><button class="btn">Save transaction</button></div></form></div>
    <div class="card" style="margin-top:18px"><h2>Recent transactions</h2><div class="table scroll"><table><thead><tr><th>Date</th><th>Name</th><th>Bank</th><th>Purpose</th><th>CR / DR</th><th class="num">Amount</th><th></th></tr></thead><tbody>
      ${recent.map(x => '<tr data-d="' + esc(x.date) + '"><td>' + dt(x.date) + entryClock(x.at) + '</td><td><b>' + esc(x.name) + '</b></td><td>' + esc(x.bank_name || '—') + '</td><td>' + esc(x.category) + '</td><td><span class="' + (x.type === 'credit' ? 'bank-credit' : 'bank-debit') + '">' + (x.type === 'credit' ? 'CR' : 'DR') + '</span></td><td class="num">' + rs(x.amount) + '</td><td><button type="button" class="btn danger small" data-eod-del="' + x.id + '">Delete</button></td></tr>').join('') || '<tr><td colspan="7" class="panel-empty">No transactions yet.</td></tr>'}
      </tbody></table></div></div>
    </div></div>`;

  if (me.access?.full === false) {
    // Limited accounts: only the add-transaction form and the transaction history.
    const formCard = $('#eod-tx'), recentCard = formCard.nextElementSibling;
    main.innerHTML = '<div class="bank-page-head eod-page-head"><div><span class="eyebrow">ACCOUNTS</span><h1>Add transaction</h1></div></div>';
    main.append(formCard); if (recentCard) main.append(recentCard);
    formCard.style.marginTop = '0';
    const bankSel = $('#eod-tx-bank'), balBox = $('#eod-tx-current-balance');
    const showBal = () => { const account = banks.find(b => b.bank_name === bankSel.value); balBox.value = rs(Number(account?.live_balance || 0)); };
    bankSel.addEventListener('change', showBal); showBal();
    submit($('#eodTxForm'), async f => { await call('daily-transactions', 'POST', f); toast('Transaction saved'); await route(); });
    main.querySelectorAll('[data-eod-del]').forEach(btn => btn.onclick = safely(async () => { if (!confirm('Delete this transaction? The bank balance will change.')) return; await call('daily-transactions/' + btn.dataset.eodDel, 'DELETE'); await route(); }));
  recentFilter(main);
    return;
  }
  // Declutter: rarely needed blocks start folded (their contents and wiring are unchanged).
  {
    const fold = (summary, nodes) => { const d = document.createElement('details'); d.className = 'fold'; const sm = document.createElement('summary'); sm.textContent = summary; d.append(sm); nodes[0].before(d); nodes.forEach(n => d.append(n)); };
    const ins = main.querySelector('#acctInsights'), insHead = ins?.previousElementSibling;
    if (ins && insHead) fold('Insights & alerts · upcoming collections, spending, low-balance warnings', [insHead, ins]);
    const bankCard = main.querySelector('.eod-banks');
    if (bankCard) fold('Balance by bank & baselines', [bankCard]);
  }
  const detailDialog = (title, body) => modal(title, body, 'Close', async () => dlg.close());
  const moneyTable = (items, headers, rowFn, empty) => '<div class="table scroll"><table><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+(items.length?items.map(rowFn).join(''):'<tr><td colspan="'+headers.length+'" class="panel-empty">'+empty+'</td></tr>')+'</tbody></table></div>';
  const loanLendRows = loans.filter(x => (x.money_type || 'Interest') === 'Lend');
  const allocationLendRows = allocs.filter(x => x.money_type === 'Lend');
  const lendDetails = [...allocationLendRows.map(x=>({name:x.name,phone:x.phone||'',date:x.date,bank:x.bank_name||'CASH',amount:Number(x.amount||0),received:Number(x.received||0),pending:Number(x.pending??x.amount??0),type:'Lending record'})),...loanLendRows.map(x=>({name:x.name,phone:x.phone||'',date:x.start,bank:x.bank_name||'CASH',amount:Number(x.principal||0),received:Number(x.principal_paid||0),pending:Number(x.outstanding??x.principal??0),type:'Lend loan'}))].sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  $('#eodLendCard').onclick=()=>detailDialog('Lending · paid and pending',moneyTable(lendDetails,['Name','Date','Bank','Type','Allocated','Received','Pending'],x=>'<tr><td><b>'+esc(x.name)+'</b><small>'+esc(x.phone)+'</small></td><td>'+dt(x.date)+'</td><td>'+esc(x.bank)+'</td><td>'+x.type+'</td><td class="num">'+rs(x.amount)+'</td><td class="num">'+rs(x.received)+'</td><td class="num"><b>'+rs(x.pending)+'</b></td></tr>','No lending records found.'));
  $('#eodSavingsCard').onclick=()=>{const items=[...allocs.filter(x=>x.money_type==='Saving').map(x=>({name:x.name,date:x.date,bank:x.bank_name||'CASH',type:x.saving_type||'Unspecified savings',amount:Number(x.amount||0)})),...loans.filter(x=>(x.money_type||'Interest')==='Saving').map(x=>({name:x.name,date:x.start,bank:x.bank_name||'CASH',type:'Savings loan',amount:Number(x.outstanding??x.principal??0)}))].sort((a,b)=>String(b.date).localeCompare(String(a.date)));detailDialog('Savings · investments',moneyTable(items,['Investment / Name','Date','Bank','Type','Amount invested'],x=>'<tr><td><b>'+esc(x.name)+'</b></td><td>'+dt(x.date)+'</td><td>'+esc(x.bank)+'</td><td>'+esc(x.type)+'</td><td class="num">'+rs(x.amount)+'</td></tr>','No savings investments found.'));};
  const showBankDashboard = bankName => {const account=accounts.find(x=>x.bank_name===bankName)||{bank_name:bankName,baseline_balance:0,live_balance:0,transactions:[]};const tx=(account.transactions||[]).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))||Number(b.id||0)-Number(a.id||0)).slice(0,10);const credits=(account.transactions||[]).filter(x=>Number(x.amount)>0).reduce((s,x)=>s+Number(x.amount),0);const debits=(account.transactions||[]).filter(x=>Number(x.amount)<0).reduce((s,x)=>s+Math.abs(Number(x.amount)),0);const txRows=moneyTable(tx,['Date','Transaction','Credit','Debit'],x=>'<tr><td>'+dt(x.date)+'</td><td><b>'+esc(x.label)+'</b><small>'+esc(x.source||x.detail||'')+'</small></td><td class="num bank-credit">'+(Number(x.amount)>0?rs(x.amount):'—')+'</td><td class="num bank-debit">'+(Number(x.amount)<0?rs(Math.abs(Number(x.amount))):'—')+'</td></tr>','No transactions recorded for this bank.');const body='<div class="kpis"><div class="metric-card"><span class="metric-label">Credit received</span><b>'+rs(credits)+'</b></div><div class="metric-card"><span class="metric-label">Debit / expenditure</span><b>'+rs(debits)+'</b></div><div class="metric-card"><span class="metric-label">Baseline</span><b>'+rs(account.baseline_balance||0)+'</b></div><div class="metric-card"><span class="metric-label">Live balance</span><b>'+rs(account.live_balance||0)+'</b></div></div><h3 style="margin:16px 0 8px">Last 10 transactions</h3>'+txRows;detailDialog(bankName+' · bank dashboard',body);};
  const chooseBank = () => modal('Choose a bank','<label class="wide">Bank account<select name="bank_name" required>'+banks.map(b=>'<option value="'+esc(b.bank_name)+'">'+esc(b.bank_name)+'</option>').join('')+'</select></label>','View bank',async f=>{dlg.close();showBankDashboard(f.bank_name);});
  $('#eodBankCard').onclick=chooseBank;
  $('#eodTotalPositionCard').onclick=()=>detailDialog('Total balance · breakdown',moneyTable([
    {label:'Principal yet to receive',amount:principalDue},
    {label:'Savings',amount:savings},
    {label:'Lend amount due',amount:lendDue},
    {label:'Live bank balance',amount:totalLive},
    {label:'Total balance',amount:totalPosition}
  ],['Component','Amount'],x=>'<tr><td><b>'+esc(x.label)+'</b></td><td class="num">'+rs(x.amount)+'</td></tr>','No balance components found.'));
  $('#eodBaselinePicker').onclick=chooseBank;
  $('#eodPrincipalCard').onclick=()=>detailDialog('Principal yet to receive',moneyTable(loans.filter(x=>(x.money_type||'Interest')==='Interest'&&Number(x.outstanding??x.principal)>0),['Borrower','Loan ID','Start date','Principal outstanding'],x=>'<tr><td><b>'+esc(x.name)+'</b></td><td>'+esc(x.code)+'</td><td>'+dt(x.start)+'</td><td class="num">'+rs(x.outstanding??x.principal)+'</td></tr>','No outstanding principal.'));
  // ---- account cards: hover summary + click for complete details (shared by the whole page) ----
  const num = v => Number(v ?? 0) || 0;
  const up = v => String(v || 'CASH').trim().toUpperCase();
  const bankMetrics = bank => {
    const bl = loans.filter(x => up(x.bank_name) === bank), ba = allocs.filter(x => up(x.bank_name) === bank);
    const interestLoans = bl.filter(x => (x.money_type || 'Interest') === 'Interest');
    const principal = interestLoans.reduce((t, x) => t + num(x.outstanding ?? x.principal), 0);
    // Interest belongs to the bank selected on each recorded payment, not the loan's disbursement bank.
    const interestPayments = (overview.interestPayments || []).filter(q => up(q.bank_name) === bank);
    const interest = interestPayments.reduce((t, q) => t + num(q.amount), 0);
    const lendLoans = bl.filter(x => x.money_type === 'Lend'), lendAlloc = ba.filter(x => x.money_type === 'Lend');
    const lend = lendLoans.reduce((t, x) => t + num(x.outstanding ?? x.principal), 0) + lendAlloc.reduce((t, x) => t + Math.max(0, num(x.pending ?? x.amount)), 0);
    const saveLoans = bl.filter(x => x.money_type === 'Saving'), saveAlloc = ba.filter(x => x.money_type === 'Saving');
    const sav = saveLoans.reduce((t, x) => t + num(x.outstanding ?? x.principal), 0) + saveAlloc.reduce((t, x) => t + num(x.amount), 0);
    const account = accounts.find(x => up(x.bank_name) === bank) || {};
    return {bank, bl, ba, interestLoans, principal, interest, interestPayments, lend, savings: sav, total: principal + lend + sav,
      live: num(account.live_balance), baseline: num(account.baseline_balance), transactions: account.transactions || [],
      lendCount: lendLoans.length + lendAlloc.length, saveCount: saveLoans.length + saveAlloc.length};
  };
  const tip = document.createElement('div');
  tip.className = 'bank-hover'; tip.hidden = true; tip.setAttribute('role', 'tooltip');
  document.querySelectorAll('.bank-hover').forEach(x => x.remove());
  document.body.append(tip);
  const hideTip = () => { tip.hidden = true; };
  const showTip = (el, x) => {
    const top = x.interestLoans.filter(l => num(l.outstanding) > 0).sort((p, q) => num(q.outstanding) - num(p.outstanding)).slice(0, 3);
    const last = x.transactions.slice().sort((p, q) => String(q.date).localeCompare(p.date)).slice(0, 3);
    tip.innerHTML = '<h4>' + esc(x.bank) + ' <small>Live ' + rs(x.live) + '</small></h4>' +
      '<dl><dt>Principal outstanding</dt><dd>' + rs(x.principal) + '</dd><dt>Lend outstanding</dt><dd>' + rs(x.lend) + '</dd><dt>Savings / investments</dt><dd>' + rs(x.savings) + '</dd><dt>Interest earned</dt><dd class="bank-credit">' + rs(x.interest) + '</dd><dt>Total portfolio</dt><dd><b>' + rs(x.total) + '</b></dd></dl>' +
      '<p class="bank-hover-meta">' + x.interestLoans.filter(l => num(l.outstanding) > 0).length + ' active loan(s) · ' + x.lendCount + ' lending · ' + x.saveCount + ' saving(s)</p>' +
      (top.length ? '<h5>Largest loans</h5>' + top.map(l => '<div class="bank-hover-row"><span>' + esc(l.name) + '</span><b>' + rs(num(l.outstanding)) + '</b></div>').join('') : '') +
      (last.length ? '<h5>Latest activity</h5>' + last.map(t => '<div class="bank-hover-row"><span>' + dt(t.date) + ' · ' + esc(t.label) + '</span><b class="' + (num(t.amount) > 0 ? 'bank-credit' : 'bank-debit') + '">' + (num(t.amount) > 0 ? '+' : '−') + rs(Math.abs(num(t.amount))) + '</b></div>').join('') : '') +
      '<p class="bank-hover-meta">Click the card for complete details</p>';
    tip.hidden = false;
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + 'px';
    tip.style.top = Math.max(8, Math.min(r.bottom + 8, window.innerHeight - h - 8)) + 'px';
  };
  const openBankDetails = bank => {
    const x = bankMetrics(bank);
    const rows = [
      ...x.interestLoans.map(l => ({date: l.start, name: l.name, kind: 'Interest loan · principal', detail: l.code, amount: num(l.outstanding ?? l.principal), received: num(l.principal_paid), pending: num(l.outstanding ?? l.principal)})),
      ...x.bl.filter(l => l.money_type === 'Lend').map(l => ({date: l.start, name: l.name, kind: 'Lend loan', detail: l.code, amount: num(l.principal), received: num(l.principal_paid), pending: num(l.outstanding ?? l.principal)})),
      ...x.ba.map(a => ({date: a.date, name: a.name, kind: a.money_type === 'Saving' ? 'Savings · ' + (a.saving_type || 'Investment') : 'Lending allocation', detail: a.phone || '', amount: num(a.amount), received: num(a.received), pending: num(a.pending ?? a.amount)}))
    ].sort((p, q) => String(q.date).localeCompare(p.date));
    const tx = x.transactions.slice().sort((p, q) => String(q.date).localeCompare(p.date) || num(q.id) - num(p.id));
    const credits = tx.filter(t => num(t.amount) > 0).reduce((t, v) => t + num(v.amount), 0), debits = tx.filter(t => num(t.amount) < 0).reduce((t, v) => t + Math.abs(num(v.amount)), 0);
    const tbl = (items, headers, row, empty) => '<div class="table scroll"><table><thead><tr>' + headers.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>' + (items.length ? items.map(row).join('') : '<tr><td colspan="' + headers.length + '" class="panel-empty">' + empty + '</td></tr>') + '</tbody></table></div>';
    const loanIds = [...new Map(x.interestPayments.map(q => [q.loan_id, q])).values()];
    const body = '<div class="kpis">' + kpi('Live balance', rs(x.live), 'Baseline ' + rs(x.baseline)) + kpi('Credit received', rs(credits), 'All CR entries') + kpi('Debit / expenditure', rs(debits), 'All DR entries') + kpi('Interest earned', rs(x.interest), 'Received in ' + esc(bank), 'rev') + '</div>' +
      '<div class="kpis">' + kpi('Principal outstanding', rs(x.principal), 'Interest loans') + kpi('Lend outstanding', rs(x.lend), 'Unrecovered') + kpi('Savings / investments', rs(x.savings), 'Invested') + kpi('Total portfolio', rs(x.total), 'Principal + lend + savings') + '</div>' +
      '<h3 style="margin:18px 0 8px">Last 10 transactions</h3>' + tbl(tx.slice(0, 10), ['Date', 'Transaction', 'Credit', 'Debit'], t => '<tr><td>' + dt(t.date) + '</td><td><b>' + esc(t.label) + '</b><small>' + esc(t.source || t.detail || '') + '</small></td><td class="num bank-credit">' + (num(t.amount) > 0 ? rs(t.amount) : '—') + '</td><td class="num bank-debit">' + (num(t.amount) < 0 ? rs(Math.abs(num(t.amount))) : '—') + '</td></tr>', 'No transactions recorded for this bank.') +
      '<h3 style="margin:18px 0 8px">Principal, lending & investments</h3>' + tbl(rows, ['Date', 'Name', 'Category', 'Reference', 'Amount', 'Received', 'Outstanding / value'], r => '<tr><td>' + dt(r.date) + '</td><td><b>' + esc(r.name) + '</b></td><td>' + esc(r.kind) + '</td><td>' + esc(r.detail) + '</td><td class="num">' + rs(r.amount) + '</td><td class="num">' + rs(r.received) + '</td><td class="num">' + rs(r.pending) + '</td></tr>', 'No principal, lending or investment records for this bank.') +
      '<h3 style="margin:18px 0 8px">Interest earned by loan</h3>' + tbl(loanIds, ['Borrower', 'Loan ID', 'Principal outstanding', 'Interest received in ' + esc(bank), 'Interest due'], l => { const loan = loans.find(v => Number(v.id) === Number(l.loan_id)); const got = x.interestPayments.filter(q => Number(q.loan_id) === Number(l.loan_id)).reduce((t, q) => t + num(q.amount), 0); return '<tr><td><b>' + esc(l.name) + '</b></td><td>' + esc(l.code) + '</td><td class="num">' + rs(loan?.outstanding || 0) + '</td><td class="num">' + rs(got) + '</td><td class="num">' + rs(loan?.interest_due || 0) + '</td></tr>'; }, 'No interest payments have been received into this bank.');
    hideTip(); modal(bank + ' · account details', body, 'Close', async () => dlg.close());
  };
  // ---- bank-style insights: upcoming collections, spending analysis, low-balance alerts (read-only) ----
  const minBal = () => { try { return JSON.parse(localStorage.getItem('ll-minbal') || '{}') || {}; } catch { return {}; } };
  const setMinBal = (bank, rupees) => { try { const m = minBal(); if (rupees > 0) m[bank] = Math.round(rupees * 100); else delete m[bank]; localStorage.setItem('ll-minbal', JSON.stringify(m)); } catch {} };
  const NON_SPEND = ['Lend', 'Transfer', 'Savings / RD', 'Cash withdrawal', 'EMI / Loan repayment'];
  const renderInsights = () => {
    const box = $('#acctInsights'); if (!box) return;
    const nowDay = data.today, horizon = new Date(Date.parse(nowDay) + 30 * 864e5).toISOString().slice(0, 10);
    const due = loans.filter(l => l.status !== 'Closed' && l.next_date && l.next_date <= horizon).sort((a, b) => String(a.next_date).localeCompare(b.next_date));
    const dueTotal = due.reduce((t, l) => t + num(l.next_amount), 0);
    const ym = nowDay.slice(0, 7), prev = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 2, 1)).toISOString().slice(0, 7);
    const spend = m => allTx.filter(x => x.type === 'debit' && String(x.date).slice(0, 7) === m && !NON_SPEND.includes(x.category));
    const cur = spend(ym), last = spend(prev), curTotal = cur.reduce((t, x) => t + num(x.amount), 0), lastTotal = last.reduce((t, x) => t + num(x.amount), 0);
    const byCat = {}; cur.forEach(x => { byCat[x.category || 'Other'] = (byCat[x.category || 'Other'] || 0) + num(x.amount); });
    const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]).slice(0, 5), top = cats.length ? cats[0][1] : 1;
    const credits = allTx.filter(x => x.type === 'credit' && String(x.date).slice(0, 7) === ym).reduce((t, x) => t + num(x.amount), 0);
    const mins = minBal();
    box.innerHTML =
      '<section class="bank-panel insight"><div class="panel-heading"><div><h3>Upcoming collections</h3><p>Next 30 days · ' + rs(dueTotal) + ' expected</p></div><span class="panel-period">' + due.length + ' DUE</span></div>' +
        (due.slice(0, 6).map(l => '<a class="account-row" href="#loan/' + l.id + '"><span class="account-avatar">' + esc((l.name || '?').slice(0, 1).toUpperCase()) + '</span><span class="account-details"><b>' + esc(l.name) + '</b><small>' + esc(l.code) + ' · ' + (l.next_date < nowDay ? 'overdue since ' : 'due ') + dt(l.next_date) + '</small></span><span class="account-balance"><b>' + rs(num(l.next_amount)) + '</b><small>' + (l.next_date < nowDay ? 'overdue' : 'upcoming') + '</small></span><span class="account-chevron">›</span></a>').join('') || '<div class="panel-empty">Nothing falls due in the next 30 days.</div>') + '</section>' +
      '<section class="bank-panel insight"><div class="panel-heading"><div><h3>Spending this month</h3><p>' + rs(curTotal) + ' spent · ' + rs(credits) + ' received</p></div><span class="panel-period">' + (lastTotal ? (curTotal >= lastTotal ? '▲ ' : '▼ ') + Math.abs(Math.round((curTotal - lastTotal) * 100 / lastTotal)) + '% VS LAST' : 'THIS MONTH') + '</span></div>' +
        (cats.map(([k, v]) => '<div class="spend-row"><span>' + esc(k) + '</span><div class="spend-bar"><i style="width:' + Math.max(4, Math.round(v * 100 / top)) + '%"></i></div><b>' + rs(v) + '</b></div>').join('') || '<div class="panel-empty">No spending recorded this month. Lending, transfers and savings are not counted as spending.</div>') + '</section>' +
      '<section class="bank-panel insight"><div class="panel-heading"><div><h3>Low-balance alerts</h3><p>Warn me when an account drops below</p></div><span class="panel-period">THIS DEVICE</span></div>' +
        banks.map(b => { const n = up(b.bank_name), min = mins[n] || 0, low = min > 0 && num(b.live_balance) < min;
          return '<label class="alert-row' + (low ? ' low' : '') + '"><span><b>' + esc(n) + '</b><small>' + (low ? 'Low · ' : '') + rs(num(b.live_balance)) + '</small></span><input type="number" min="0" step="1" inputmode="numeric" placeholder="Minimum ₹" value="' + (min ? min / 100 : '') + '" data-minbal="' + esc(n) + '" aria-label="Minimum balance for ' + esc(n) + '"></label>'; }).join('') + '</section>';
    box.querySelectorAll('[data-minbal]').forEach(inp => inp.onchange = () => { setMinBal(inp.dataset.minbal, Number(inp.value)); renderAccounts(); renderInsights(); });
  };
  const renderAccounts = () => {
    const box = $('#acctCards'); if (!box) return;
    const cardOrder = [...new Set([...order, ...banks.map(b => up(b.bank_name))])];
    box.innerHTML = cardOrder.map((name, n) => { const x = bankMetrics(name); const min = minBal()[name] || 0; const low = min > 0 && x.live < min;
      return '<button type="button" class="acct-card t' + (n % 5) + (low ? ' low' : '') + '" data-acct="' + esc(name) + '"><span class="acct-top"><b>' + esc(name) + '</b><i class="acct-chip" aria-hidden="true"></i></span><span class="acct-label">' + (low ? '⚠ Low balance' : 'Available balance') + '</span><span class="acct-bal">' + rs(x.live) + '</span><span class="acct-foot"><span>•••• ' + esc(name.slice(0, 4)) + '</span><span>Portfolio ' + rs(x.total) + '</span></span></button>'; }).join('');
    box.querySelectorAll('[data-acct]').forEach(el => {
      const name = el.dataset.acct;
      el.onmouseenter = el.onfocus = () => showTip(el, bankMetrics(name));
      el.onmouseleave = el.onblur = hideTip;
      el.onclick = () => openBankDetails(name);
    });
  };
  renderAccounts(); renderInsights();
  $('#qaLoan').onclick = () => loanForm(null, 'Lend');
  $('#qaMini').onclick = () => {
    const all = accounts.flatMap(a => (a.transactions || []).map(t => ({...t, bank: a.bank_name}))).sort((p, q) => String(q.date).localeCompare(p.date)).slice(0, 10);
    modal('Mini statement · last 10 transactions across all accounts', '<div class="table scroll"><table><thead><tr><th>Date</th><th>Account</th><th>Description</th><th class="num">Credit</th><th class="num">Debit</th></tr></thead><tbody>' +
      (all.map(t => '<tr><td>' + dt(t.date) + '</td><td><b>' + esc(t.bank) + '</b></td><td>' + esc(t.label) + '</td><td class="num bank-credit">' + (num(t.amount) > 0 ? rs(t.amount) : '—') + '</td><td class="num bank-debit">' + (num(t.amount) < 0 ? rs(Math.abs(num(t.amount))) : '—') + '</td></tr>').join('') || '<tr><td colspan="5" class="panel-empty">No transactions yet.</td></tr>') + '</tbody></table></div>', 'Close', async () => dlg.close());
  };
  $('#qaTx').onclick = e => { e.preventDefault(); $('#eod-tx').scrollIntoView({behavior: 'smooth', block: 'start'}); $('#eodTxForm [name=name]').focus({preventScroll: true}); };
  // ---- live refresh: any change made elsewhere updates the cards and totals without a reload ----
  let signature = JSON.stringify([data.loans, data.allocations, overview.accounts, overview.interestPayments, allTx.length]);
  const setK = (k, v) => { const el = main.querySelector('[data-k="' + k + '"]'); if (el) el.textContent = rs(v); };
  const alive = () => document.body.contains(main) && location.hash.slice(1).split('/')[0] === 'eod';
  const stop = () => { clearInterval(eodTimer); document.removeEventListener('visibilitychange', onVisible); tip.remove(); };
  const tick = async () => {
    if (!alive()) return stop(); if (document.hidden) return;
    try {
      const [d, al, ov, tx] = await Promise.all([call('dashboard').then(markDueToday), call('money-allocations'), call('finance-overview'), call('daily-transactions')]);
      const sig = JSON.stringify([d.loans, al, ov.accounts, ov.interestPayments, tx.length]);
      if (sig === signature) return;
      signature = sig; data = d; data.allocations = al; overview = ov; allTx = tx; recompute(); hideTip(); renderAccounts(); renderInsights();
      setK('position', totalPosition); setK('principal', principalDue); setK('lend', lendDue); setK('savings', savings); setK('live', totalLive);
      const st = $('#liveStamp'); if (st) st.textContent = 'updated ' + new Date().toLocaleTimeString('en-IN', {hour: '2-digit', minute: '2-digit', second: '2-digit'});
    } catch {}
  };
  const onVisible = () => { if (!document.hidden) tick(); };
  clearInterval(eodTimer); document.addEventListener('visibilitychange', onVisible); eodTimer = setInterval(tick, 8000);
  const eodTxBank=$('#eod-tx-bank'), eodTxBalance=$('#eod-tx-current-balance');
  const refreshEodTxBalance=()=>{const account=banks.find(b=>b.bank_name===eodTxBank.value);eodTxBalance.value=rs(Number(account?.live_balance||0));};
  eodTxBank.addEventListener('change',refreshEodTxBalance);
  refreshEodTxBalance();
  submit($('#eodTxForm'), async f => { await call('daily-transactions', 'POST', f); toast('Transaction saved'); await route(); });
  main.querySelectorAll('[data-eod-del]').forEach(btn => btn.onclick = safely(async () => { if (!confirm('Delete this transaction? The bank balance will change.')) return; await call('daily-transactions/' + btn.dataset.eodDel, 'DELETE'); await route(); }));
  recentFilter(main);
  $('#eodResetBaselines').onclick = safely(async () => {
    if (!confirm('Set the baseline of every bank to ₹0? Live balances will then show only recorded activity.')) return;
    for (const b of banks) await call('finance/banks', 'POST', {bank_name: b.bank_name, saving_type: '', baseline_balance: '0'});
    toast('All baselines set to ₹0'); await route();
  });

}

async function financeOverview(main) {
  const records = await call('finance-overview');
  const banks = records.banks || [], inflows = records.inflows || [];
  const savingTypes = [...new Set(['RD','Gold','PPF','FD','Mutual Fund','Other',...banks.map(b=>b.saving_type).filter(Boolean)])].sort((a,b)=>a.localeCompare(b));
  const totalBaseline = banks.reduce((s,b)=>s+Number(b.baseline_balance||0),0);
  const totalDisbursed = banks.reduce((s,b)=>s+Number(b.total_disbursed||0),0);
  const totalRecovered = banks.reduce((s,b)=>s+Number(b.total_recovered||0),0);
  const available = banks.reduce((s,b)=>s+Number(b.live_balance||0),0);
  const totalInflow = inflows.reduce((s,x)=>s+Number(x.amount||0),0);
  const keys = ['lend','interest','expenses','investment','savings','personal'];
  const labels = {lend:'Lend',interest:'Interest',expenses:'Expenses',investment:'Investment',savings:'Savings',personal:'Personal'};
  const allocationTotal = key => inflows.reduce((s,x)=>s+Number(x[key]||0),0);
  const allocationCells = x => keys.map(k=>'<td class="num">'+rs(x[k]||0)+'</td>').join('');
  main.innerHTML = '<div class="bar"><h1>Cash & bank overview <small>Bank balances · inflows · allocation</small></h1></div>' +
    '<div class="kpis">'+kpi('Baseline balance',rs(totalBaseline),banks.length+' bank / cash accounts')+
    kpi('Total debit (DR)',rs(totalDisbursed),'All recorded debit transactions')+
    kpi('Total credit (CR)',rs(totalRecovered),'All recorded credit transactions','rev')+
    kpi('Live available balance',rs(available),'Baseline − disbursed + recovered','rev')+'</div>' +
    '<div class="card finance-card"><div class="finance-section-head"><h2>Bank balances</h2><span>Live balance is calculated automatically</span></div>' +
    '<form id="bankForm" class="fields finance-form"><div class="err" hidden></div>' +
    '<label>Bank Name<select name="bank_name" required>'+bankChoices().map(x=>'<option value="'+x+'">'+x+'</option>').join('')+'</select></label>' +
    '<input type="hidden" name="saving_type" value="">' +
    '<label>Baseline balance (₹)<input name="baseline_balance" type="number" min="0" step=".01" value="0" required></label>' +
    '<p class="wide hint">Debit and credit totals update from all mapped daily transactions.</p>' +
    '<div class="wide"><button class="btn">Add bank / cash account</button></div></form>' +
    '<div class="table"><table><thead><tr><th>Bank name</th><th>Saving type</th><th class="num">Baseline balance</th><th class="num">Total debit (DR)</th><th class="num">Total credit (CR)</th><th class="num">Live available balance</th><th></th></tr></thead><tbody>' +
    (banks.map(b=>'<tr><td><b>'+esc(b.bank_name)+'</b></td><td>'+esc(b.saving_type||'—')+'</td><td class="num">'+rs(b.baseline_balance)+'</td><td class="num">'+rs(b.total_disbursed)+'</td><td class="num">'+rs(b.total_recovered)+'</td><td class="num"><b>'+rs(b.live_balance)+'</b></td><td><button class="btn danger small" data-bank="'+b.id+'">Delete</button></td></tr>').join('') ||
    '<tr><td colspan="7">No bank accounts added yet.</td></tr>')+
    '<tr class="finance-total"><td>Total</td><td>—</td><td class="num">'+rs(totalBaseline)+'</td><td class="num">'+rs(totalDisbursed)+'</td><td class="num">'+rs(totalRecovered)+'</td><td class="num">'+rs(available)+'</td><td></td></tr></tbody></table></div></div>' +
    '<div class="card finance-card"><div class="finance-section-head"><h2>Inflow details & allocation categories</h2><span>Allocation amounts are entered manually</span></div>' +
    '<form id="inflowForm" class="fields finance-form"><div class="err" hidden></div>' +
    '<label>Date<input name="date" type="date" value="'+today()+'" required></label>' +
    '<label>Inflow source<input name="source" maxlength="100" placeholder="Bonus, cash, bank transfer…" required></label>' +
    '<label>Inflow amount (₹)<input name="amount" type="number" min=".01" step=".01" required></label>' +
    keys.map(k=>'<label>'+labels[k]+' allocation (₹)<input name="'+k+'" type="number" min="0" step=".01" value="0"></label>').join('')+
    '<label class="wide">Note<input name="note" maxlength="200"></label><div class="wide"><button class="btn">Add inflow</button></div></form>' +
    '<div class="kpis finance-inflow-kpis">'+kpi('Total inflows',rs(totalInflow),inflows.length+' entries')+
    keys.map(k=>kpi(labels[k]+' allocation',rs(allocationTotal(k)),'Total assigned')).join('')+'</div>' +
    '<div class="table"><table><thead><tr><th>Date</th><th>Inflow source</th><th class="num">Inflow amount</th>'+keys.map(k=>'<th class="num">'+labels[k]+'</th>').join('')+'<th>Note</th><th></th></tr></thead><tbody>' +
    (inflows.map(x=>'<tr><td>'+dt(x.date)+'</td><td><b>'+esc(x.source)+'</b></td><td class="num">'+rs(x.amount)+'</td>'+allocationCells(x)+'<td>'+esc(x.note||'—')+'</td><td><button class="btn danger small" data-inflow="'+x.id+'">Delete</button></td></tr>').join('') ||
    '<tr><td colspan="11">No inflows recorded yet.</td></tr>')+
    '<tr class="finance-total"><td colspan="2">Total</td><td class="num">'+rs(totalInflow)+'</td>'+keys.map(k=>'<td class="num">'+rs(allocationTotal(k))+'</td>').join('')+'<td></td><td></td></tr></tbody></table></div></div>';
  submit($('#bankForm'),async v=>{await call('finance/banks','POST',v);toast('Bank account added');await financeOverview(main);});
  submit($('#inflowForm'),async v=>{await call('finance/inflows','POST',v);toast('Inflow added');await financeOverview(main);});
  document.querySelectorAll('[data-bank]').forEach(b=>b.onclick=safely(async()=>{if(confirm('Delete this bank / cash account?')){await call('finance/banks/'+b.dataset.bank,'DELETE');await financeOverview(main);}}));
  document.querySelectorAll('[data-inflow]').forEach(b=>b.onclick=safely(async()=>{if(confirm('Delete this inflow entry?')){await call('finance/inflows/'+b.dataset.inflow,'DELETE');await financeOverview(main);}}));
}

async function activity(main) {
  const a = await call('activity');
  main.innerHTML = `<div class="bar"><h1>All records · latest first</h1><p class="hint">A combined timeline of records created across Borrowers, Lending, Savings, payments, and daily credit / debit forms. Sorted by the time each record was saved, not the transaction date entered.</p></div><div class="table scroll"><table><thead><tr><th>Recorded at (IST)</th><th>Form / action</th><th>Record details</th></tr></thead><tbody>${a.map(x => `<tr data-d="${atTime(x.at).toLocaleDateString('en-CA', {timeZone: 'Asia/Kolkata'})}"><td>${atTime(x.at).toLocaleString('en-IN', {timeZone: 'Asia/Kolkata',hour12:true})}</td><td><b>${esc(x.action)}</b></td><td>${esc(x.detail)}</td></tr>`).join('') || '<tr><td colspan="3">No activity yet.</td></tr>'}</tbody></table></div>`;
  tableFilter(main.querySelector('table'), {selects: [{label: 'Form / action', col: 1}]});
}
async function account(main) {
  const status = await call('2fa/status');
  const security = enabled => enabled ? `<h2>Two-step verification</h2><p class="good">Authenticator app is enabled.</p><p>Sign-in now requires your password and a current 6-digit authenticator code.</p><form id="disable2fa" class="fields" style="grid-template-columns:1fr"><div class="err" hidden></div><label>Current password<input name="password" type="password" autocomplete="current-password" required></label><label>Authenticator code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><button class="btn danger">Turn off two-step verification</button></form>` : `<h2>Two-step verification</h2><p>Add an authenticator app such as Google Authenticator or Microsoft Authenticator. You will enter a 6-digit code after your password when signing in.</p><button class="btn" id="setup2fa">Set up authenticator</button><div id="setupDetails"></div>`;
  main.innerHTML = `<div class="grid2"><div class="card"><h2>Change password</h2><form id="pw" class="fields" style="grid-template-columns:1fr"><div class="err" hidden></div><label>Current password<input type="password" name="old" required></label><label>New password<input type="password" name="new" minlength="8" required></label><button class="btn">Update password</button></form></div>
  <div class="card" id="security">${security(status.enabled)}</div>
  <div class="card"><h2>Your data</h2><p>Download all your loans, or a complete backup of everything in your ledger (loans, payments, lending, savings, joint entries, transactions and activity), or remove the sample records.</p><p style="margin-top:12px"><a class="btn alt" href="/api/export.csv">Export CSV</a> <button class="btn alt" id="settingsPdf">Export PDF</button> <button class="btn" id="fullBackup">Download full backup</button> <button class="btn danger" id="rm">Remove sample data</button></p></div></div>`;
  $('#settingsPdf').onclick = safely(async () => {
    const reportData = await call('dashboard');
    const loans = reportData.loans || [];
    const headers = ['Loan ID','Borrower','Phone','Principal','ROI','Start date','Follow-up','Status','Days overdue','Principal left','Interest cover','Collateral','Guarantor'];
    const rows = loans.map(l => [l.code,l.name,l.phone,rs(l.principal),basis(l),dt(l.start),dt(l.followup),l.status,l.dpd,rs(l.outstanding),l.cover_pct+'%',l.collateral_type,l.guarantor_name].map(v => '<td>'+esc(v == null || v === '' ? '—' : String(v))+'</td>').join(''));
    const totalPrincipal = loans.reduce((sum,l)=>sum+l.principal,0);
    const totalOutstanding = loans.reduce((sum,l)=>sum+l.outstanding,0);
    const table = '<table><thead><tr>'+headers.map(h=>'<th>'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r+'</tr>').join('')+'</tbody><tfoot><tr><td colspan="3">TOTAL · '+loans.length+' loan accounts</td><td class="num">'+rs(totalPrincipal)+'</td><td colspan="5"></td><td class="num">'+rs(totalOutstanding)+'</td><td colspan="3"></td></tr></tfoot></table>';
    const summary = '<span>Accounts: <b>'+loans.length+'</b></span><span>Principal deployed: <b>'+rs(totalPrincipal)+'</b></span><span>Principal outstanding: <b>'+rs(totalOutstanding)+'</b></span><span>Overdue: <b>'+loans.filter(l=>l.dpd>0).length+'</b></span>';
    openPrintableReport('Complete borrower portfolio', 'All borrower and loan records · account export', table, summary);
  });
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


// Phones: give every table cell its column title so CSS can stack rows as compact cards (no sideways scrolling).
(() => {
  let queued = false;
  const label = () => {
    queued = false;
    document.querySelectorAll('table').forEach(t => {
      const heads = [...t.querySelectorAll('thead th')].map(h => h.textContent.replace(/[▲▼]/g, '').trim());
      if (!heads.length) return;
      t.querySelectorAll('tbody tr').forEach(tr => [...tr.children].forEach((td, i) => { if (td.tagName === 'TD' && !td.hasAttribute('data-label') && heads[i]) td.setAttribute('data-label', heads[i]); }));
    });
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(label); } }).observe(document.body, {childList: true, subtree: true});
})();

// Full ledger backup: read-only download of everything the signed-in user can see. Changes nothing.
document.addEventListener('click', async e => {
  const btn = e.target.closest && e.target.closest('#fullBackup'); if (!btn) return;
  btn.disabled = true; const old = btn.textContent; btn.textContent = 'Preparing…';
  try {
    const grab = async path => { try { return await call(path); } catch { return null; } };
    const [dash, allocations, allocPayments, joint, daily, activity] = await Promise.all(['dashboard', 'money-allocations', 'money-allocation-payments', 'joint-account-entries', 'daily-transactions', 'activity'].map(grab));
    const backup = { app: 'LendLedger', exported_at: new Date().toISOString(), note: 'Amounts are in paise (100 paise = ₹1).', loans: dash && dash.loans, money_allocations: allocations, money_allocation_payments: allocPayments, joint_account_entries: joint, daily_transactions: daily, activity_log: activity };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'LendLedger-backup-' + today() + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Backup downloaded ✓');
  } catch (err) { toast('Could not prepare the backup. Please try again.'); }
  btn.disabled = false; btn.textContent = old;
});

// Name suggestions: while typing a name, offer names already used (loans, lending, savings). New names can still be typed freely.
document.addEventListener('focusin', e => {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || el.name !== 'name' || el.closest('#auth') || typeof data === 'undefined' || !data) return;
  const seen = new Map();
  [...(data.loans || []), ...(data.allocations || [])].forEach(r => { const n = String(r.name || '').trim(); if (n && !seen.has(n.toLowerCase())) seen.set(n.toLowerCase(), n); });
  let dl = document.getElementById('nameSuggest');
  if (!dl) { dl = document.createElement('datalist'); dl.id = 'nameSuggest'; document.body.appendChild(dl); }
  dl.innerHTML = [...seen.values()].sort((a, b) => a.localeCompare(b)).map(n => '<option value="' + esc(n) + '"></option>').join('');
  el.setAttribute('list', 'nameSuggest');
  el.setAttribute('autocomplete', 'off');
});
