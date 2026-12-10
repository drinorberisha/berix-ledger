/* Berix Ledger: offline money tracker. All data stays on this device (localStorage). */
'use strict';

const APP_VERSION = '1.0.0';
const KEY = 'berix-ledger';
const DAY = 864e5;

const DEFAULT_ACCOUNTS = [
  { name: 'Business 1', type: 'business', country: 'Kosovo' },
  { name: 'Business 2', type: 'business', country: 'Kosovo' },
  { name: 'Personal 1', type: 'personal', country: 'Kosovo' },
  { name: 'Personal 2', type: 'personal', country: 'Kosovo' },
  { name: 'Revolut', type: 'personal', country: 'Germany' },
  { name: 'Cash', type: 'cash', country: '' },
];
const DEFAULT_CATS = {
  expense: ['Food', 'Fuel / Transport', 'Rent', 'Utilities', 'Software', 'Office', 'Salaries', 'Taxes', 'Marketing', 'Shopping', 'Family', 'Health', 'Other'],
  income: ['Client payment', 'Salary', 'Refund', 'Other'],
};
const TYPE_LABEL = { business: 'Business', personal: 'Personal', cash: 'Cash' };
const KIND_LABEL = { all: 'All', expense: 'Expenses', income: 'Income', transfer: 'Transfers', adjust: 'Adjustments' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const dateStr = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const todayStr = () => dateStr(new Date());
const buzz = (ms = 12) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };

/* ---------- state ---------- */
function defaultState() {
  return {
    schema: 1,
    onboarded: false,
    accounts: DEFAULT_ACCOUNTS.map((a, i) => ({ id: uid() + i, ...a, opening: 0, archived: false, order: i })),
    tx: [],
    cats: JSON.parse(JSON.stringify(DEFAULT_CATS)),
    usage: {},
    settings: { theme: 'dark', fmt: 'eu', lastAcc: {}, lastBackupAt: null },
  };
}

function migrate(s) {
  const d = defaultState();
  if (!s || typeof s !== 'object') return d;
  s.schema = s.schema || 1;
  if (!Array.isArray(s.accounts) || !s.accounts.length) s.accounts = d.accounts;
  if (!Array.isArray(s.tx)) s.tx = [];
  if (!s.cats || !Array.isArray(s.cats.expense) || !Array.isArray(s.cats.income)) s.cats = d.cats;
  s.usage = s.usage || {};
  s.settings = Object.assign(d.settings, s.settings || {});
  s.settings.lastAcc = s.settings.lastAcc || {};
  if (s.onboarded === undefined) s.onboarded = true;
  return s;
}

function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return defaultState();
  try {
    return migrate(JSON.parse(raw));
  } catch (e) {
    // Never silently lose data: keep the unreadable copy aside.
    localStorage.setItem(KEY + '-unreadable-' + Date.now(), raw);
    return defaultState();
  }
}

let S = load();
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(S));
  } catch (e) {
    toast('Could not save: storage full?');
  }
}

const UI = { view: 'home', ym: thisMonth(), filter: { kind: 'all', acc: 'all', q: '' } };
function thisMonth() { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; }
const ymKey = ({ y, m }) => y + '-' + pad(m + 1);
function shiftYM({ y, m }, n) { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; }

/* ---------- money ---------- */
function groupInt(n, sep) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep); }
function fmt(c, { sign = false } = {}) {
  c = Math.round(c || 0);
  const neg = c < 0, a = Math.abs(c), eu = S.settings.fmt === 'eu';
  const body = groupInt(Math.floor(a / 100), eu ? '.' : ',') + (eu ? ',' : '.') + pad(a % 100);
  return (neg ? '−' : sign && c > 0 ? '+' : '') + '€ ' + body;
}
function fmtShort(c) {
  const a = Math.abs(c) / 100, s = c < 0 ? '−' : '';
  if (a >= 1e6) return s + (a / 1e6).toFixed(1) + 'M';
  if (a >= 1e4) return s + Math.round(a / 1e3) + 'k';
  if (a >= 1e3) return s + (a / 1e3).toFixed(1) + 'k';
  return s + Math.round(a);
}
function fmtPlain(c) {
  if (!c) return '';
  const eu = S.settings.fmt === 'eu', neg = c < 0, a = Math.abs(c);
  return (neg ? '-' : '') + Math.floor(a / 100) + (eu ? ',' : '.') + pad(a % 100);
}
/** Parse "1.234,56", "1234.56", "-20", "€ 15" into cents. Returns null if not a number. */
function parseMoney(s) {
  s = String(s ?? '').replace(/[€\s ]/g, '').replace(/−/g, '-');
  if (!s) return null;
  let neg = false;
  if (s[0] === '-') { neg = true; s = s.slice(1); }
  if (s[0] === '+') s = s.slice(1);
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  let dec = -1;
  if (lc > -1 && ld > -1) dec = Math.max(lc, ld);
  else if (lc > -1 || ld > -1) {
    const p = Math.max(lc, ld), ch = s[p], count = s.split(ch).length - 1, after = s.length - p - 1;
    if (count === 1 && after !== 3) dec = p;
    else if (count === 1 && after === 3) {
      const euDecimal = S.settings.fmt === 'eu' ? ',' : '.';
      dec = ch === euDecimal ? p : -1;
    }
  }
  let int = dec > -1 ? s.slice(0, dec) : s;
  let frac = dec > -1 ? s.slice(dec + 1) : '';
  int = int.replace(/[.,]/g, '');
  if (!/^\d*$/.test(int) || !/^\d*$/.test(frac) || (!int && !frac)) return null;
  const c = Number(int || '0') * 100 + Math.round(Number('0.' + (frac || '0')) * 100);
  return neg ? -c : c;
}

/* ---------- data queries ---------- */
const accsSorted = (all = false) => S.accounts.filter((a) => all || !a.archived).sort((a, b) => a.order - b.order);
const accById = (id) => S.accounts.find((a) => a.id === id);
const accName = (id) => (accById(id) || { name: '?' }).name;

function balances() {
  const b = {};
  S.accounts.forEach((a) => (b[a.id] = a.opening || 0));
  const add = (id, v) => { if (id in b) b[id] += v; };
  for (const t of S.tx) {
    if (t.kind === 'income') add(t.acc, t.amt);
    else if (t.kind === 'expense') add(t.acc, -t.amt);
    else if (t.kind === 'transfer') { add(t.acc, -t.amt); add(t.to, t.amt); }
    else if (t.kind === 'adjust') add(t.acc, t.amt);
  }
  return b;
}
function totalsByType(b = balances()) {
  const tot = { business: 0, personal: 0, cash: 0 };
  S.accounts.forEach((a) => (tot[a.type] = (tot[a.type] || 0) + (b[a.id] || 0)));
  return tot;
}
function monthStats(ym) {
  const key = ymKey(ym);
  const r = { business: { in: 0, out: 0 }, personal: { in: 0, out: 0 }, cash: { in: 0, out: 0 } };
  for (const t of S.tx) {
    if (!t.date.startsWith(key) || (t.kind !== 'income' && t.kind !== 'expense')) continue;
    const a = accById(t.acc); if (!a) continue;
    r[a.type][t.kind === 'income' ? 'in' : 'out'] += t.amt;
  }
  r.all = { in: r.business.in + r.personal.in + r.cash.in, out: r.business.out + r.personal.out + r.cash.out };
  r.private = { in: r.personal.in + r.cash.in, out: r.personal.out + r.cash.out };
  return r;
}
const sortedTx = () => [...S.tx].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt));
const isOwnerDraw = (t) => t.kind === 'transfer' && accById(t.acc)?.type === 'business' && accById(t.to) && accById(t.to).type !== 'business';
function txTitle(t) {
  if (t.kind === 'transfer') return isOwnerDraw(t) ? 'Owner draw' : 'Transfer';
  if (t.kind === 'adjust') return 'Balance adjustment';
  return t.cat || (t.kind === 'income' ? 'Income' : 'Expense');
}
function shortDate(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  return MONTHS[m - 1].slice(0, 3).toUpperCase() + ' ' + d + (y !== new Date().getFullYear() ? ' ' + y : '');
}
function dayLabel(ds) {
  const t = todayStr(), y = dateStr(new Date(Date.now() - DAY));
  if (ds === t) return 'Today';
  if (ds === y) return 'Yesterday';
  const d = new Date(ds + 'T12:00:00');
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
function catsSorted(kind) {
  return [...S.cats[kind]].sort((a, b) => (S.usage[kind + ':' + b] || 0) - (S.usage[kind + ':' + a] || 0));
}

/* ---------- small renderers ---------- */
function txRow(t, ctxAcc) {
  let sign = '', cls = '';
  if (t.kind === 'income') { sign = '+'; cls = 'inc'; }
  else if (t.kind === 'expense') { sign = '−'; cls = 'exp'; }
  else if (t.kind === 'transfer' && ctxAcc) { sign = t.to === ctxAcc ? '+' : '−'; }
  const amt = t.kind === 'adjust' ? fmt(t.amt, { sign: true }) : sign + fmt(t.amt);
  const where = t.kind === 'transfer' ? esc(accName(t.acc)) + ' → ' + esc(accName(t.to)) : esc(accName(t.acc));
  const mark = { income: '+', expense: '−', transfer: '⇄', adjust: '≈' }[t.kind];
  return `<button class="row" data-act="edit" data-id="${t.id}">
    <span class="mark k-${t.kind}">${mark}</span>
    <span class="grow"><div class="title">${esc(txTitle(t))}</div>
    <div class="sub">${shortDate(t.date)} · ${where}${t.note ? ' · ' + esc(t.note) : ''}</div></span>
    <span class="amt ${cls}">${amt.replace('−−', '−')}</span></button>`;
}
function accRow(a, bal) {
  return `<button class="row t-${a.type}" data-act="openAcc" data-id="${a.id}">
    <span class="dot"></span>
    <span class="grow"><div class="title">${esc(a.name)}</div>
    <div class="sub">${TYPE_LABEL[a.type].toUpperCase()}${a.country ? ' // ' + esc(a.country).toUpperCase() : ''}</div></span>
    <span class="amt ${bal < 0 ? 'exp' : ''}">${fmt(bal)}</span></button>`;
}
const chip = (label, on, act, data = '', extra = '') => `<button class="chip ${on ? 'on' : ''}" data-act="${act}" ${data}>${extra}${esc(label)}</button>`;

/* ---------- views ---------- */
function vHome() {
  const b = balances(), tot = totalsByType(b), all = tot.business + tot.personal + tot.cash;
  const ms = monthStats(UI.ym), bus = ms.business, profit = bus.in - bus.out;
  const recent = sortedTx().slice(0, 10);
  const mName = MONTHS[UI.ym.m];
  const last = S.settings.lastBackupAt;
  const needBackup = S.tx.length >= 5 && (!last || Date.now() - last > 14 * DAY);
  const tile = (label, v, type) => `<button class="tile t-${type}" data-act="goType" data-type="${type}"><div class="label">${label}</div><b class="${v < 0 ? 'exp' : ''}">${fmt(v)}</b></button>`;
  return `
  ${needBackup ? `<div class="card banner"><p>${last ? 'No backup in over 2 weeks.' : 'You have not made a backup yet.'} Save one so you never lose data.</p><button class="btn small amber" data-act="backup">Back up</button></div>` : ''}
  <section class="card hero">
    <div class="label">Total money // all accounts</div>
    <div class="big ${all < 0 ? 'exp' : ''}">${fmt(all)}</div>
    <div class="tiles">${tile('Business', tot.business, 'business')}${tile('Personal', tot.personal, 'personal')}${tile('Cash', tot.cash, 'cash')}</div>
  </section>
  <section class="card">
    <div class="label">${mName} // Business</div>
    <div class="pl">
      <div><span class="label">Income</span><b class="inc">${fmt(bus.in)}</b></div>
      <div><span class="label">Expenses</span><b class="exp">${fmt(bus.out)}</b></div>
    </div>
    <div class="profit"><span class="label">Profit</span><b class="${profit < 0 ? 'exp' : 'inc'}">${fmt(profit, { sign: true })}</b></div>
    <div class="divider"></div>
    <div class="subline"><span class="label">Personal + cash</span>
      <span>in <b class="inc">${fmt(ms.private.in)}</b> · spent <b class="exp">${fmt(ms.private.out)}</b></span></div>
  </section>
  <section>
    <div class="sec-head"><span class="label">Accounts</span><button class="link" data-act="go" data-view="settings">Edit</button></div>
    <div class="card list">${accsSorted().map((a) => accRow(a, b[a.id])).join('')}</div>
  </section>
  <section>
    <div class="sec-head"><span class="label">Recent</span>${S.tx.length ? '<button class="link" data-act="go" data-view="history">See all</button>' : ''}</div>
    <div class="card list">${recent.length ? recent.map((t) => txRow(t)).join('') : '<div class="empty">Nothing yet. Tap <b>Expense</b> or <b>Income</b> below.</div>'}</div>
  </section>`;
}

function vHistory() {
  const f = UI.filter;
  const acc = f.acc !== 'all' ? accById(f.acc) : null;
  const bal = acc ? balances()[acc.id] : 0;
  return `
  ${acc ? `<section class="card t-${acc.type}">
      <div class="label">${TYPE_LABEL[acc.type]}${acc.country ? ' // ' + esc(acc.country) : ''}</div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:10px;margin-top:6px">
        <div><div style="font:600 18px var(--f-display)">${esc(acc.name)}</div>
        <div class="display ${bal < 0 ? 'exp' : ''}" style="font-size:30px;font-weight:700;margin-top:4px">${fmt(bal)}</div></div>
        <button class="btn small" data-act="adjust" data-id="${acc.id}">Adjust</button>
      </div></section>` : ''}
  <input class="input" id="searchIn" type="search" placeholder="Search note or category" value="${esc(f.q)}" autocomplete="off" />
  <div class="chips">${Object.keys(KIND_LABEL).map((k) => chip(KIND_LABEL[k], f.kind === k, 'fkind', `data-k="${k}"`)).join('')}</div>
  <div class="chips">${chip('All accounts', f.acc === 'all', 'facc', 'data-id="all"')}${accsSorted(true).map((a) => chip(a.name, f.acc === a.id, 'facc', `data-id="${a.id}"`, `<span class="dot t-${a.type}"></span>`)).join('')}</div>
  <div id="histResults"></div>`;
}
function histResultsHTML() {
  const f = UI.filter, key = ymKey(UI.ym);
  let list = sortedTx().filter((t) => t.date.startsWith(key));
  if (f.acc !== 'all') list = list.filter((t) => t.acc === f.acc || t.to === f.acc);
  if (f.kind !== 'all') list = list.filter((t) => t.kind === f.kind);
  if (f.q) {
    const q = f.q.toLowerCase();
    list = list.filter((t) => (t.note || '').toLowerCase().includes(q) || txTitle(t).toLowerCase().includes(q));
  }
  let inSum = 0, outSum = 0;
  list.forEach((t) => {
    if (t.kind === 'income') inSum += t.amt;
    if (t.kind === 'expense') outSum += t.amt;
  });
  if (!list.length) return `<div class="card"><div class="empty">No transactions in ${MONTHS[UI.ym.m]} ${UI.ym.y}${f.kind !== 'all' || f.acc !== 'all' || f.q ? ' for this filter' : ''}.</div></div>`;
  const groups = [];
  list.forEach((t) => {
    const g = groups[groups.length - 1];
    if (g && g.date === t.date) g.items.push(t); else groups.push({ date: t.date, items: [t] });
  });
  return `<div class="subline" style="padding:0 2px"><span class="label">${list.length} items</span>
    <span>in <b class="inc">${fmt(inSum)}</b> · out <b class="exp">${fmt(outSum)}</b></span></div>` +
    groups.map((g) => `<div class="day-head"><span class="label">${dayLabel(g.date)}</span></div>
      <div class="card list">${g.items.map((t) => txRow(t, f.acc !== 'all' ? f.acc : null)).join('')}</div>`).join('');
}

function vReports() {
  const cur = monthStats(UI.ym), prevYM = shiftYM(UI.ym, -1), prev = monthStats(prevYM);
  const mShort = (ym) => MONTHS[ym.m].slice(0, 3);
  const row = (label, a, b, cls) => `<tr><td>${label}</td><td class="${cls}">${fmt(a)}</td><td class="muted">${fmt(b)}</td></tr>`;
  const net = cur.all.in - cur.all.out, netPrev = prev.all.in - prev.all.out;

  // expenses by category (selected month)
  const key = ymKey(UI.ym), byCat = {}, byAcc = {};
  S.tx.forEach((t) => {
    if (t.kind !== 'expense' || !t.date.startsWith(key)) return;
    const c = t.cat || 'Uncategorized';
    byCat[c] = (byCat[c] || 0) + t.amt;
    byAcc[t.acc] = (byAcc[t.acc] || 0) + t.amt;
  });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const maxCat = cats.length ? cats[0][1] : 1;
  const accs = Object.entries(byAcc).sort((a, b) => b[1] - a[1]);
  const maxAcc = accs.length ? accs[0][1] : 1;

  // business profit, last 6 months
  const six = [];
  for (let i = 5; i >= 0; i--) { const ym = shiftYM(UI.ym, -i), s = monthStats(ym).business; six.push({ ym, p: s.in - s.out }); }
  const maxP = Math.max(1, ...six.map((x) => Math.abs(x.p)));

  return `
  <section class="card">
    <div class="label">All accounts // ${MONTHS[UI.ym.m]} vs ${MONTHS[prevYM.m]}</div>
    <table class="cmp" style="margin-top:12px">
      <tr><th></th><th>${mShort(UI.ym)}</th><th>${mShort(prevYM)}</th></tr>
      ${row('Income', cur.all.in, prev.all.in, 'inc')}
      ${row('Expenses', cur.all.out, prev.all.out, 'exp')}
      <tr><td>Net</td><td class="${net < 0 ? 'exp' : 'inc'}">${fmt(net, { sign: true })}</td><td class="muted">${fmt(netPrev, { sign: true })}</td></tr>
      ${row('Business profit', cur.business.in - cur.business.out, prev.business.in - prev.business.out, cur.business.in - cur.business.out < 0 ? 'exp' : 'inc')}
    </table>
  </section>
  <section class="card">
    <div class="label">Business profit // last 6 months</div>
    <div class="months">${six.map((x) => `<div class="col"><small>${x.p ? fmtShort(x.p) : '0'}</small><i class="${x.p < 0 ? 'neg' : ''}" style="height:${Math.round((Math.abs(x.p) / maxP) * 100)}px"></i><span>${mShort(x.ym)}</span></div>`).join('')}</div>
  </section>
  <section class="card">
    <div class="label">Spending by category // ${MONTHS[UI.ym.m]}</div>
    ${cats.length ? cats.map(([c, v]) => `<div class="bar-row"><div class="top"><span>${esc(c)}</span><b>${fmt(v)}</b></div><div class="bar"><i class="exp" style="width:${Math.max(2, (v / maxCat) * 100)}%"></i></div></div>`).join('') : '<div class="empty">No expenses this month.</div>'}
  </section>
  <section class="card">
    <div class="label">Spending by account // ${MONTHS[UI.ym.m]}</div>
    ${accs.length ? accs.map(([id, v]) => `<div class="bar-row"><div class="top"><span>${esc(accName(id))}</span><b>${fmt(v)}</b></div><div class="bar"><i style="width:${Math.max(2, (v / maxAcc) * 100)}%"></i></div></div>`).join('') : '<div class="empty">No expenses this month.</div>'}
  </section>`;
}

function vSettings() {
  const b = balances();
  const st = S.settings;
  const catBlock = (kind) => `<div class="chips wrap" style="margin-top:8px">${S.cats[kind].map((c) => `<button class="chip" data-act="delCat" data-kind="${kind}" data-name="${esc(c)}">${esc(c)}<span class="x">×</span></button>`).join('')}<button class="chip ghost" data-act="addCat" data-kind="${kind}">+ Add</button></div>`;
  return `
  <section class="card stack">
    <div class="label">Appearance</div>
    <div class="seg">${['dark', 'light'].map((t) => `<button class="${st.theme === t ? 'on' : ''}" data-act="theme" data-v="${t}">${t}</button>`).join('')}</div>
    <div class="seg"><button class="${st.fmt === 'eu' ? 'on' : ''}" data-act="fmt" data-v="eu">€ 1.234,56</button><button class="${st.fmt === 'en' ? 'on' : ''}" data-act="fmt" data-v="en">€ 1,234.56</button></div>
  </section>
  <section>
    <div class="sec-head"><span class="label">Accounts</span><button class="link" data-act="openings">Starting balances</button></div>
    <div class="card list">${accsSorted(true).map((a) => `<button class="row t-${a.type}" data-act="editAcc" data-id="${a.id}"><span class="dot"></span><span class="grow"><div class="title">${esc(a.name)}${a.archived ? ' <span class="label">(hidden)</span>' : ''}</div><div class="sub">${TYPE_LABEL[a.type].toUpperCase()} // START ${fmt(a.opening)}</div></span><span class="amt">${fmt(b[a.id])}</span></button>`).join('')}
    <button class="row" data-act="editAcc" data-id=""><span class="mark">+</span><span class="grow title">Add account</span></button></div>
  </section>
  <section class="card">
    <div class="label">Expense categories</div>${catBlock('expense')}
    <div class="label" style="margin-top:16px">Income categories</div>${catBlock('income')}
  </section>
  <section class="card stack">
    <div class="label">Backup // your data lives only on this phone</div>
    <p class="note">Last backup: ${st.lastBackupAt ? new Date(st.lastBackupAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never'} · ${S.tx.length} transactions</p>
    <button class="btn amber block" data-act="backup">Back up now (share to Drive, email…)</button>
    <div class="btn-row">
      <button class="btn" data-act="download">Download file</button>
      <button class="btn" data-act="import">Restore backup</button>
    </div>
    <button class="btn block" data-act="csv">Export CSV for accountant</button>
  </section>
  <section class="card stack">
    <div class="label">Danger zone</div>
    <button class="btn danger block" data-act="wipe">Delete all data</button>
  </section>
  <p class="label" style="text-align:center;padding:6px 0">Berix Ledger v${APP_VERSION} // Berix Systems</p>`;
}

const VIEWS = { home: vHome, history: vHistory, reports: vReports, settings: vSettings };

function render() {
  const dark = S.settings.theme === 'dark';
  document.documentElement.classList.toggle('dark-theme', dark);
  $('meta[name="theme-color"]').setAttribute('content', dark ? '#1B1F24' : '#EBE8DF');
  $('#monthLabel').textContent = MONTHS[UI.ym.m].slice(0, 3) + ' ' + UI.ym.y;
  $('#monthbar').hidden = UI.view === 'settings';
  const withActions = UI.view === 'home' || UI.view === 'history';
  $('#actions').hidden = !withActions;
  $('#view').classList.toggle('no-actions', !withActions);
  $$('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === UI.view));
  $('#view').innerHTML = VIEWS[UI.view]();
  if (UI.view === 'history') $('#histResults').innerHTML = histResultsHTML();
}
function go(view) {
  UI.view = view;
  render();
  window.scrollTo(0, 0);
}

/* ---------- sheet ---------- */
let sheetOpen = false;
let ignorePop = 0;
function openSheet(html) {
  if (!sheetOpen) history.pushState({ sheet: true }, '');
  sheetOpen = true;
  const el = $('#sheet');
  el.innerHTML = html;
  el.scrollTop = 0;
  requestAnimationFrame(() => { if (!sheetOpen) return; el.classList.add('open'); $('#backdrop').classList.add('open'); });
}
function closeSheet(fromPop) {
  if (!sheetOpen) return;
  sheetOpen = false;
  $('#sheet').classList.remove('open');
  $('#backdrop').classList.remove('open');
  if (document.activeElement) document.activeElement.blur();
  if (!fromPop && history.state && history.state.sheet) { ignorePop++; history.back(); }
}
window.addEventListener('popstate', () => {
  if (ignorePop) { ignorePop--; return; }
  if (sheetOpen) closeSheet(true);
});

/* ---------- toast ---------- */
let toastTimer;
function toast(msg, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button id="undoBtn">Undo</button>' : ''}`;
  if (undo) $('#undoBtn').onclick = () => { undo(); el.classList.remove('show'); };
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 5000 : 2600);
}

/* ---------- add / edit transaction ---------- */
let F = null;
function firstAcc(exclude) { const a = accsSorted().find((x) => x.id !== exclude); return a ? a.id : null; }
function validAcc(id) { const a = accById(id); return a && !a.archived ? id : null; }

function openTx({ mode = 'expense', editId = null } = {}) {
  const la = S.settings.lastAcc;
  if (editId) {
    const t = S.tx.find((x) => x.id === editId);
    if (!t) return;
    if (t.kind === 'adjust') return openAdjustTx(t);
    F = { mode: t.kind, expr: String(t.amt / 100), acc: t.acc, to: t.to || null, cat: t.cat || null, note: t.note || '', date: t.date, editId, showNote: !!t.note };
  } else {
    F = { mode, expr: '', acc: null, to: null, cat: null, note: '', date: todayStr(), editId: null, showNote: false };
    setDefaultAccs();
  }
  openSheet(txSheetHTML());
  renderTxFields();
  updateTx();
}
function setDefaultAccs() {
  const la = S.settings.lastAcc;
  if (F.mode === 'transfer') {
    F.acc = validAcc(la.tfrom) || firstAcc();
    F.to = validAcc(la.tto) && la.tto !== F.acc ? la.tto : firstAcc(F.acc);
  } else {
    F.acc = validAcc(la[F.mode]) || firstAcc();
  }
}
function txSheetHTML() {
  const keys = ['1', '2', '3', 'back', '4', '5', '6', '+', '7', '8', '9', '-', '.', '0', '00', 'C'];
  const dec = S.settings.fmt === 'eu' ? ',' : '.';
  const label = { back: '⌫', '+': '+', '-': '−', '.': dec, C: 'C' };
  return `
  <div class="sheet-head">
    <div class="seg mode">${['expense', 'income', 'transfer'].map((m) => `<button data-act="mode" data-mode="${m}">${m}</button>`).join('')}</div>
    ${F.editId ? '<button class="icon-btn danger" data-act="delTx">Delete</button>' : ''}
    <button class="icon-btn" data-act="close" aria-label="Close">✕</button>
  </div>
  <div class="amount-wrap"><div class="expr" id="expr"></div><div class="amount" id="amt"></div></div>
  <div id="fields" class="stack"></div>
  <div class="meta-row">
    <button class="chip ghost" data-act="toggleNote" id="noteBtn">+ Note</button>
    <span style="flex:1"></span>
    <input type="date" class="input" id="dateIn" value="${F.date}" max="2100-12-31" />
  </div>
  <input class="input" id="noteIn" placeholder="Note (optional)" maxlength="80" value="${esc(F.note)}" ${F.showNote ? '' : 'hidden'} autocomplete="off" />
  <div class="keypad">${keys.map((k) => `<button class="${/[+\-C]|back/.test(k) ? 'op' : ''}" data-act="key" data-k="${k}">${label[k] || k}</button>`).join('')}</div>
  <button class="btn-save" data-act="saveTx" id="saveBtn">Save</button>`;
}
function renderTxFields() {
  const accChips = (sel, act, exclude) => accsSorted().filter((a) => a.id !== exclude).map((a) =>
    chip(a.name, sel === a.id, act, `data-id="${a.id}"`, `<span class="dot t-${a.type}"></span>`)).join('');
  let html;
  if (F.mode === 'transfer') {
    html = `<div><span class="label sm">From</span><div class="chips wrap">${accChips(F.acc, 'pickAcc')}</div></div>
            <div><span class="label sm">To</span><div class="chips wrap">${accChips(F.to, 'pickTo', F.acc)}</div></div>`;
  } else {
    html = `<div><span class="label sm">Account</span><div class="chips wrap">${accChips(F.acc, 'pickAcc')}</div></div>
            <div><span class="label sm">Category</span><div class="chips two">${catsSorted(F.mode).map((c) => chip(c, F.cat === c, 'pickCat', `data-name="${esc(c)}"`)).join('')}<button class="chip ghost" data-act="newCat">+ New</button></div></div>`;
  }
  $('#fields').innerHTML = html;
  $$('#fields .chips:not(.wrap) .chip.on').forEach((c) => {
    const row = c.parentElement;
    if (c.offsetLeft + c.offsetWidth > row.clientWidth) row.scrollLeft = c.offsetLeft - 8;
  });
}
function evalExpr(expr) {
  const parts = expr.match(/[+-]?[0-9.]+/g) || [];
  let sum = 0;
  parts.forEach((p) => { const n = parseFloat(p); if (!isNaN(n)) sum += n; });
  return Math.round(sum * 100);
}
function updateTx() {
  $$('.seg.mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === F.mode));
  const cents = evalExpr(F.expr);
  const amtEl = $('#amt');
  amtEl.textContent = fmt(cents);
  amtEl.className = 'amount ' + (cents === 0 ? 'zero' : F.mode === 'income' ? 'inc' : F.mode === 'expense' ? 'exp' : '');
  const hasOp = /[0-9.][+-]/.test(F.expr);
  const dec = S.settings.fmt === 'eu' ? ',' : '.';
  $('#expr').textContent = hasOp ? F.expr.replace(/-/g, ' − ').replace(/\+/g, ' + ').replace(/\./g, dec) : '';
  const btn = $('#saveBtn');
  const what = { expense: 'expense', income: 'income', transfer: 'transfer' }[F.mode];
  btn.textContent = (F.editId ? 'Update ' : 'Save ') + what + (cents > 0 ? ' · ' + fmt(cents) : '');
  btn.className = 'btn-save' + (F.mode === 'income' ? ' inc' : '');
  $('#noteBtn').hidden = F.showNote;
}
function pressKey(k) {
  let e = F.expr;
  const seg = e.split(/[+-]/).pop();
  if (/^\d$/.test(k) || k === '00') {
    if (seg.includes('.') && seg.split('.')[1].length >= 2) return;
    if (k === '00' && (seg === '' || seg === '0')) return;
    if (seg === '0' && k !== '00') e = e.slice(0, -1);
    if (e.length > 18) return;
    e += k;
  } else if (k === '.') {
    if (seg.includes('.')) return;
    e += seg === '' ? '0.' : '.';
  } else if (k === '+' || k === '-') {
    if (!e) return;
    if (/[+-]$/.test(e)) e = e.slice(0, -1);
    e += k;
  } else if (k === 'back') e = e.slice(0, -1);
  else if (k === 'C') e = '';
  F.expr = e;
  buzz(6);
  updateTx();
}
function saveTx() {
  const amt = evalExpr(F.expr);
  const sheet = $('#sheet');
  const fail = (msg) => { sheet.classList.remove('shake'); void sheet.offsetWidth; sheet.classList.add('shake'); buzz([20, 40, 20]); toast(msg); };
  if (amt <= 0) return fail('Enter an amount first');
  if (!F.acc) return fail('Pick an account');
  if (F.mode === 'transfer' && (!F.to || F.to === F.acc)) return fail('Pick two different accounts');
  F.note = $('#noteIn').value.trim();
  F.date = $('#dateIn').value || todayStr();
  const prev = F.editId ? S.tx.find((x) => x.id === F.editId) : null;
  const t = {
    id: F.editId || uid(),
    kind: F.mode,
    amt,
    acc: F.acc,
    to: F.mode === 'transfer' ? F.to : null,
    cat: F.mode === 'transfer' ? null : F.cat,
    note: F.note,
    date: F.date,
    createdAt: prev ? prev.createdAt : Date.now(),
  };
  if (prev) S.tx[S.tx.indexOf(prev)] = t;
  else {
    S.tx.push(t);
    if (t.cat) S.usage[t.kind + ':' + t.cat] = (S.usage[t.kind + ':' + t.cat] || 0) + 1;
  }
  const la = S.settings.lastAcc;
  if (t.kind === 'transfer') { la.tfrom = t.acc; la.tto = t.to; } else la[t.kind] = t.acc;
  save();
  closeSheet();
  buzz(18);
  const where = t.kind === 'transfer' ? accName(t.acc) + ' → ' + accName(t.to) : accName(t.acc);
  toast(`${fmt(amt)} · ${txTitle(t)} · ${where} ✓`);
  render();
}
function deleteTx(id) {
  const i = S.tx.findIndex((x) => x.id === id);
  if (i < 0) return;
  const [t] = S.tx.splice(i, 1);
  save();
  closeSheet();
  render();
  toast('Deleted ' + txTitle(t) + ' ' + fmt(t.amt), () => { S.tx.push(t); save(); render(); });
}

/* ---------- adjust balance ---------- */
function openAdjust(accId) {
  const a = accById(accId), bal = balances()[accId];
  openSheet(`
    <div class="sheet-head"><h2>Adjust balance</h2><button class="icon-btn" data-act="close">✕</button></div>
    <p class="note"><b>${esc(a.name)}</b> shows <b>${fmt(bal)}</b> here. Type what your bank app (or wallet) shows right now. The difference is saved as an adjustment, not as income or expense.</p>
    <input class="input big" id="adjIn" inputmode="decimal" placeholder="${fmtPlain(bal) || '0'}" autocomplete="off" />
    <button class="btn-save" data-act="saveAdjust" data-id="${accId}">Save real balance</button>`);
  setTimeout(() => $('#adjIn') && $('#adjIn').focus(), 280);
}
function saveAdjust(accId) {
  const real = parseMoney($('#adjIn').value);
  if (real === null) return toast('Type a number, e.g. 1250,40');
  const diff = real - balances()[accId];
  closeSheet();
  if (diff === 0) return toast('Already matches ✓');
  S.tx.push({ id: uid(), kind: 'adjust', amt: diff, acc: accId, to: null, cat: null, note: '', date: todayStr(), createdAt: Date.now() });
  save();
  render();
  toast(`${accName(accId)} adjusted ${fmt(diff, { sign: true })} ✓`);
}
function openAdjustTx(t) {
  openSheet(`
    <div class="sheet-head"><h2>Balance adjustment</h2><button class="icon-btn" data-act="close">✕</button></div>
    <p class="note">${esc(accName(t.acc))} · ${shortDate(t.date)}</p>
    <div class="amount ${t.amt < 0 ? 'exp' : 'inc'}" style="text-align:center">${fmt(t.amt, { sign: true })}</div>
    <button class="btn danger block" data-act="delTx" data-id="${t.id}">Delete adjustment</button>`);
  F = { editId: t.id };
}

/* ---------- starting balances / onboarding ---------- */
function openOpenings(first) {
  openSheet(`
    <div class="sheet-head"><h2>${first ? 'Welcome. Starting balances' : 'Starting balances'}</h2>${first ? '' : '<button class="icon-btn" data-act="close">✕</button>'}</div>
    <p class="note">Type how much is in each account <b>right now</b>. You can also rename them (e.g. your bank's name). Leave empty for 0.</p>
    <div class="stack">${accsSorted().map((a) => `<div class="open-row t-${a.type}">
      <input class="input" data-name="${a.id}" value="${esc(a.name)}" maxlength="28" />
      <input class="input" data-open="${a.id}" inputmode="decimal" placeholder="0" value="${fmtPlain(a.opening)}" autocomplete="off" /></div>`).join('')}</div>
    <button class="btn-save" data-act="saveOpenings">${first ? 'Start tracking' : 'Save'}</button>`);
}
function saveOpenings() {
  for (const el of $$('[data-open]')) {
    const v = el.value.trim();
    if (v && parseMoney(v) === null) { el.focus(); return toast('Check this number: ' + v); }
  }
  $$('[data-name]').forEach((el) => { const a = accById(el.dataset.name); if (a && el.value.trim()) a.name = el.value.trim(); });
  $$('[data-open]').forEach((el) => { const a = accById(el.dataset.open); if (a) a.opening = parseMoney(el.value) || 0; });
  S.onboarded = true;
  save();
  closeSheet();
  render();
  toast('Balances saved ✓');
}

/* ---------- account editor ---------- */
let AF = null;
function openAccEditor(id) {
  const a = id ? accById(id) : null;
  AF = { id, type: a ? a.type : 'personal' };
  const used = a && S.tx.some((t) => t.acc === a.id || t.to === a.id);
  openSheet(`
    <div class="sheet-head"><h2>${a ? 'Edit account' : 'New account'}</h2><button class="icon-btn" data-act="close">✕</button></div>
    <div class="field"><span class="label">Name</span><input class="input" id="aName" value="${esc(a ? a.name : '')}" maxlength="28" placeholder="e.g. ProCredit Business" /></div>
    <div class="field"><span class="label">Type</span><div class="seg" id="aType">${['business', 'personal', 'cash'].map((t) => `<button data-act="aType" data-v="${t}" class="${AF.type === t ? 'on' : ''}">${t}</button>`).join('')}</div></div>
    <div class="field"><span class="label">Country</span><input class="input" id="aCountry" value="${esc(a ? a.country : '')}" maxlength="24" placeholder="Kosovo" /></div>
    <div class="field"><span class="label">Starting balance</span><input class="input" id="aOpen" inputmode="decimal" value="${a ? fmtPlain(a.opening) : ''}" placeholder="0" autocomplete="off" /></div>
    ${a ? `<label class="check"><input type="checkbox" id="aArch" ${a.archived ? 'checked' : ''} /> Hide this account (keeps its history)</label>` : ''}
    ${a ? `<div class="btn-row"><button class="btn" data-act="moveAcc" data-d="-1">↑ Move up</button><button class="btn" data-act="moveAcc" data-d="1">↓ Move down</button></div>` : ''}
    <button class="btn-save" data-act="saveAcc">${a ? 'Save account' : 'Add account'}</button>
    ${a && !used ? '<button class="btn danger block" data-act="delAcc">Delete account</button>' : ''}`);
}
function saveAcc() {
  const name = $('#aName').value.trim();
  if (!name) return toast('Give the account a name');
  const openStr = $('#aOpen').value.trim();
  const opening = openStr ? parseMoney(openStr) : 0;
  if (opening === null) return toast('Check the starting balance');
  if (AF.id) {
    const a = accById(AF.id);
    Object.assign(a, { name, type: AF.type, country: $('#aCountry').value.trim(), opening, archived: $('#aArch').checked });
  } else {
    const order = Math.max(-1, ...S.accounts.map((x) => x.order)) + 1;
    S.accounts.push({ id: uid(), name, type: AF.type, country: $('#aCountry').value.trim(), opening, archived: false, order });
  }
  save();
  closeSheet();
  render();
  toast('Account saved ✓');
}
function moveAcc(d) {
  const list = accsSorted(true);
  const i = list.findIndex((a) => a.id === AF.id), j = i + d;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((a, k) => (a.order = k));
  save();
  render();
  toast('Moved ' + (d < 0 ? 'up' : 'down'));
}

/* ---------- backup / export ---------- */
function stamp() { return todayStr(); }
async function shareFile(filename, text, mime) {
  try {
    const file = new File([text], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
  }
  return downloadFile(filename, text, mime);
}
function downloadFile(filename, text, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
function backupJSON() { return JSON.stringify({ app: 'berix-ledger', version: APP_VERSION, exportedAt: new Date().toISOString(), data: S }, null, 1); }
async function doBackup(share) {
  const name = `berix-ledger-backup-${stamp()}.json`;
  const ok = share ? await shareFile(name, backupJSON(), 'application/json') : downloadFile(name, backupJSON(), 'application/json');
  if (ok) { S.settings.lastBackupAt = Date.now(); save(); render(); toast('Backup ready ✓'); }
}
function exportCSV() {
  const q = (v) => { v = String(v ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['Date', 'Type', 'Account', 'Account type', 'To account', 'Category', 'Note', 'Amount EUR']];
  [...S.tx].sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : a.createdAt - b.createdAt)).forEach((t) => {
    const signed = t.kind === 'expense' ? -t.amt : t.amt;
    rows.push([t.date, t.kind === 'transfer' && isOwnerDraw(t) ? 'owner draw' : t.kind, accName(t.acc), TYPE_LABEL[accById(t.acc)?.type] || '', t.to ? accName(t.to) : '', t.cat || '', t.note || '', (signed / 100).toFixed(2)]);
  });
  shareFile(`berix-ledger-${stamp()}.csv`, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n'), 'text/csv');
}
function importBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const obj = JSON.parse(reader.result);
      const d = obj && obj.data ? obj.data : obj;
      if (!d || !Array.isArray(d.accounts) || !Array.isArray(d.tx)) throw new Error('bad');
      const when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleString('en-GB') : 'unknown date';
      if (!confirm(`Replace ALL current data with this backup?\n\nBackup from: ${when}\n${d.accounts.length} accounts, ${d.tx.length} transactions`)) return;
      localStorage.setItem(KEY + '-before-restore', JSON.stringify(S));
      S = migrate(d);
      S.onboarded = true;
      save();
      render();
      toast('Backup restored ✓');
    } catch (e) {
      toast('That file is not a Berix Ledger backup');
    }
  };
  reader.readAsText(file);
}

/* ---------- events ---------- */
const ACT = {
  go: (el) => { if (el.dataset.view === 'history') UI.filter = { kind: 'all', acc: 'all', q: '' }; go(el.dataset.view); },
  goType: (el) => {
    const first = accsSorted().find((a) => a.type === el.dataset.type);
    if (!first) return;
    UI.filter = { kind: 'all', acc: first.id, q: '' };
    go('history');
  },
  openAcc: (el) => { UI.filter = { kind: 'all', acc: el.dataset.id, q: '' }; go('history'); },
  month: (el) => { UI.ym = shiftYM(UI.ym, Number(el.dataset.d)); render(); },
  monthNow: () => { UI.ym = thisMonth(); render(); },
  add: (el) => openTx({ mode: el.dataset.mode }),
  edit: (el) => openTx({ editId: el.dataset.id }),
  close: () => closeSheet(),
  mode: (el) => {
    const was = F.mode;
    F.mode = el.dataset.mode;
    if (was !== F.mode) {
      F.cat = null;
      if (was === 'transfer' || F.mode === 'transfer') setDefaultAccs();
      renderTxFields();
    }
    updateTx();
  },
  key: (el) => pressKey(el.dataset.k),
  pickAcc: (el) => {
    F.acc = el.dataset.id;
    if (F.mode === 'transfer' && F.to === F.acc) F.to = firstAcc(F.acc);
    renderTxFields(); updateTx();
  },
  pickTo: (el) => { F.to = el.dataset.id; renderTxFields(); updateTx(); },
  pickCat: (el) => { F.cat = F.cat === el.dataset.name ? null : el.dataset.name; renderTxFields(); updateTx(); },
  newCat: () => {
    const n = (prompt('New ' + F.mode + ' category') || '').trim();
    if (!n) return;
    if (!S.cats[F.mode].includes(n)) S.cats[F.mode].push(n);
    F.cat = n; save(); renderTxFields(); updateTx();
  },
  toggleNote: () => { F.showNote = true; $('#noteIn').hidden = false; $('#noteIn').focus(); updateTx(); },
  saveTx: () => saveTx(),
  delTx: (el) => deleteTx(el.dataset.id || F.editId),
  fkind: (el) => { UI.filter.kind = el.dataset.k; render(); },
  facc: (el) => { UI.filter.acc = el.dataset.id; render(); },
  adjust: (el) => openAdjust(el.dataset.id),
  saveAdjust: (el) => saveAdjust(el.dataset.id),
  openings: () => openOpenings(false),
  saveOpenings: () => saveOpenings(),
  editAcc: (el) => openAccEditor(el.dataset.id || null),
  aType: (el) => { AF.type = el.dataset.v; $$('#aType button').forEach((b) => b.classList.toggle('on', b === el)); },
  saveAcc: () => saveAcc(),
  moveAcc: (el) => moveAcc(Number(el.dataset.d)),
  delAcc: () => {
    if (!confirm('Delete this account?')) return;
    S.accounts = S.accounts.filter((a) => a.id !== AF.id);
    save(); closeSheet(); render(); toast('Account deleted');
  },
  theme: (el) => { S.settings.theme = el.dataset.v; save(); render(); },
  fmt: (el) => { S.settings.fmt = el.dataset.v; save(); render(); },
  delCat: (el) => {
    const { kind, name } = el.dataset;
    if (!confirm(`Remove category "${name}"? Past transactions keep it.`)) return;
    S.cats[kind] = S.cats[kind].filter((c) => c !== name);
    save(); render();
  },
  addCat: (el) => {
    const n = (prompt('New ' + el.dataset.kind + ' category') || '').trim();
    if (!n || S.cats[el.dataset.kind].includes(n)) return;
    S.cats[el.dataset.kind].push(n); save(); render();
  },
  backup: () => doBackup(true),
  download: () => doBackup(false),
  import: () => $('#importFile').click(),
  csv: () => exportCSV(),
  wipe: () => {
    if (!confirm('Delete ALL accounts and transactions on this phone?')) return;
    if (!confirm('Are you really sure? This cannot be undone unless you have a backup.')) return;
    localStorage.removeItem(KEY);
    S = defaultState();
    UI.view = 'home';
    render();
    openOpenings(true);
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACT[el.dataset.act];
  if (fn) fn(el, e);
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'searchIn') {
    UI.filter.q = e.target.value;
    $('#histResults').innerHTML = histResultsHTML();
  }
});
document.addEventListener('keydown', (e) => {
  // Hardware/desktop keyboard support for the keypad
  if (!sheetOpen || !F || !F.mode || !$('.keypad')) return;
  if (e.target.tagName === 'INPUT') { if (e.key === 'Enter') saveTx(); return; }
  if (/^[0-9]$/.test(e.key)) pressKey(e.key);
  else if (e.key === '.' || e.key === ',') pressKey('.');
  else if (e.key === '+' || e.key === '-') pressKey(e.key);
  else if (e.key === 'Backspace') pressKey('back');
  else if (e.key === 'Enter') saveTx();
  else if (e.key === 'Escape') closeSheet();
  else return;
  e.preventDefault();
});
$('#importFile').addEventListener('change', (e) => {
  const f = e.target.files && e.target.files[0];
  if (f) importBackup(f);
  e.target.value = '';
});

/* ---------- boot ---------- */
render();
if (!S.onboarded) openOpenings(true);
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
