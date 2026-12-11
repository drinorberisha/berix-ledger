/* Berix Ledger: core (state, money, home, history, reports, settings, add/edit sheet).
   All data stays on this device: ledger in localStorage, documents in IndexedDB. */
'use strict';

const APP_VERSION = '1.3.1';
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
  expense: ['Food', 'Fuel / Transport', 'Rent', 'Utilities', 'Software', 'Office', 'Salaries', 'Taxes', 'VAT', 'Marketing', 'Bank fees / interest', 'Shopping', 'Family', 'Health', 'Other'],
  income: ['Client payment', 'Salary', 'Refund', 'Other'],
};
const TYPE_LABEL = { business: 'Business', personal: 'Personal', cash: 'Cash' };
const KIND_LABEL = { all: 'All', expense: 'Expenses', income: 'Income', transfer: 'Transfers', debt: 'Loans', adjust: 'Adjustments', nodoc: 'No receipt' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CURRENCIES = ['USD', 'GBP', 'CHF', 'ALL', 'MKD', 'RSD', 'TRY'];
const CLIP = '<svg class="clip" viewBox="0 0 24 24" aria-label="has document"><path d="M8.5 12.5l6-6a3 3 0 014.2 4.2l-7.6 7.6a5 5 0 01-7-7L11.5 4"/></svg>';

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const dateStr = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const todayStr = () => dateStr(new Date());
const parseDate = (ds) => { const [y, m, d] = ds.split('-').map(Number); return new Date(y, m - 1, d); };
const daysUntil = (ds) => Math.round((parseDate(ds) - parseDate(todayStr())) / DAY);
const buzz = (ms = 12) => { try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(ms); } catch (e) {} };
const fmtSize = (b) => (b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

/* ---------- state ---------- */
function defaultState() {
  return {
    schema: 2,
    onboarded: false,
    accounts: DEFAULT_ACCOUNTS.map((a, i) => ({ id: uid() + i, ...a, opening: 0, archived: false, order: i })),
    tx: [],
    cats: JSON.parse(JSON.stringify(DEFAULT_CATS)),
    usage: {},
    taxCats: ['Taxes', 'VAT'],
    recurring: [],
    debts: [],
    settings: { theme: 'dark', fmt: 'eu', lastAcc: {}, lastBackupAt: null, backupEvery: 7, pinHash: null, pinSalt: null, lockAfter: 60, balStart: null },
  };
}
function migrate(s) {
  const d = defaultState();
  if (!s || typeof s !== 'object') return d;
  const from = s.schema || 1;
  if (!Array.isArray(s.accounts) || !s.accounts.length) s.accounts = d.accounts;
  if (!Array.isArray(s.tx)) s.tx = [];
  if (!s.cats || !Array.isArray(s.cats.expense) || !Array.isArray(s.cats.income)) s.cats = d.cats;
  s.usage = s.usage || {};
  if (!Array.isArray(s.taxCats)) s.taxCats = ['Taxes', 'VAT'];
  if (!Array.isArray(s.recurring)) s.recurring = [];
  if (!Array.isArray(s.debts)) s.debts = [];
  s.settings = Object.assign(d.settings, s.settings || {});
  s.settings.lastAcc = s.settings.lastAcc || {};
  if (from < 2) ['VAT', 'Bank fees / interest'].forEach((c) => { if (!s.cats.expense.includes(c)) s.cats.expense.push(c); });
  if (s.onboarded === undefined) s.onboarded = true;
  s.schema = 2;
  return s;
}
function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return defaultState();
  try {
    const parsed = JSON.parse(raw);
    if ((parsed.schema || 1) < 2) localStorage.setItem(KEY + '-v1-copy', raw); // safety copy before upgrade
    return migrate(parsed);
  } catch (e) {
    localStorage.setItem(KEY + '-unreadable-' + Date.now(), raw);
    return defaultState();
  }
}
let S = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save: storage full?'); }
}

const UI = { view: 'home', ym: thisMonth(), filter: { kind: 'all', acc: 'all', q: '' }, reportMode: 'month', docFilter: { year: null, type: 'all' } };
function thisMonth() { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; }
const ymKey = ({ y, m }) => y + '-' + pad(m + 1);
function shiftYM({ y, m }, n) { const d = new Date(y, m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; }

/* documents cache (filled by docs.js) */
let DOCS = [];
let DOCS_BY_TX = {};

/* ---------- money ---------- */
function groupInt(n, sep) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, sep); }
function fmt(c, { sign = false } = {}) {
  c = Math.round(c || 0);
  const neg = c < 0, a = Math.abs(c), eu = S.settings.fmt === 'eu';
  const body = groupInt(Math.floor(a / 100), eu ? '.' : ',') + (eu ? ',' : '.') + pad(a % 100);
  return (neg ? '−' : sign && c > 0 ? '+' : '') + '€ ' + body;
}
/** compact for small tiles: drop cents from €1.000 up */
function fmtTile(c) {
  if (Math.abs(c) < 100000) return fmt(c);
  const eu = S.settings.fmt === 'eu';
  return (c < 0 ? '−' : '') + '€ ' + groupInt(Math.round(Math.abs(c) / 100), eu ? '.' : ',');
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
function fmtCur(c, cur) {
  const eu = S.settings.fmt === 'eu', a = Math.abs(c);
  return (c < 0 ? '−' : '') + cur + ' ' + groupInt(Math.floor(a / 100), eu ? '.' : ',') + (eu ? ',' : '.') + pad(a % 100);
}
/** "1.234,56" / "1234.56" / "-20" / "€ 15" → cents, or null */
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
    else if (count === 1 && after === 3) dec = ch === (S.settings.fmt === 'eu' ? ',' : '.') ? p : -1;
  }
  let int = dec > -1 ? s.slice(0, dec) : s;
  const frac = dec > -1 ? s.slice(dec + 1) : '';
  int = int.replace(/[.,]/g, '');
  if (!/^\d*$/.test(int) || !/^\d*$/.test(frac) || (!int && !frac)) return null;
  const c = Number(int || '0') * 100 + Math.round(Number('0.' + (frac || '0')) * 100);
  return neg ? -c : c;
}

/* ---------- data queries ---------- */
const accsSorted = (all = false) => S.accounts.filter((a) => all || !a.archived).sort((a, b) => a.order - b.order);
const accById = (id) => S.accounts.find((a) => a.id === id);
const accName = (id) => (accById(id) || { name: '?' }).name;
const debtById = (id) => S.debts.find((d) => d.id === id);
const isTaxCat = (c) => !!c && S.taxCats.includes(c);

function balances() {
  const b = {};
  S.accounts.forEach((a) => (b[a.id] = a.opening || 0));
  const add = (id, v) => { if (id in b) b[id] += v; };
  const start = S.settings.balStart;
  for (const t of S.tx) {
    if (start && t.date < start) continue; // already inside the starting balances
    if (t.kind === 'income') add(t.acc, t.amt);
    else if (t.kind === 'expense') add(t.acc, -t.amt);
    else if (t.kind === 'transfer') { add(t.acc, -t.amt); add(t.to, t.amt); }
    else if (t.kind === 'adjust') add(t.acc, t.amt);
    else if (t.kind === 'debt') add(t.acc, t.flow === 'in' ? t.amt : -t.amt);
  }
  return b;
}
function totalsByType(b = balances()) {
  const tot = { business: 0, personal: 0, cash: 0 };
  S.accounts.forEach((a) => (tot[a.type] = (tot[a.type] || 0) + (b[a.id] || 0)));
  return tot;
}
function debtOutstanding(d) {
  let v = d.opening || 0;
  for (const t of S.tx) {
    if (t.kind !== 'debt' || t.debtId !== d.id) continue;
    v += ((d.dir === 'owe') === (t.flow === 'in') ? 1 : -1) * t.amt;
  }
  return v;
}
function debtTotals() {
  let owe = 0, owed = 0;
  S.debts.forEach((d) => { const v = debtOutstanding(d); if (v > 0) { if (d.dir === 'owe') owe += v; else owed += v; } });
  return { owe, owed };
}
/** prefix 'YYYY-MM' or 'YYYY'. Taxes (tax categories) are kept apart from expenses. */
function periodStats(prefix) {
  const z = () => ({ in: 0, out: 0, tax: 0 });
  const r = { business: z(), personal: z(), cash: z() };
  for (const t of flowTx()) {
    if (!t.date.startsWith(prefix) || (t.kind !== 'income' && t.kind !== 'expense')) continue;
    const a = accById(t.acc); if (!a) continue;
    const g = r[a.type];
    if (t.kind === 'income') g.in += t.amt;
    else if (isTaxCat(t.cat)) g.tax += t.amt;
    else g.out += t.amt;
  }
  const sum = (k) => r.business[k] + r.personal[k] + r.cash[k];
  r.all = { in: sum('in'), out: sum('out'), tax: sum('tax') };
  r.private = { in: r.personal.in + r.cash.in, out: r.personal.out + r.cash.out + r.personal.tax + r.cash.tax };
  return r;
}
const monthStats = (ym) => periodStats(ymKey(ym));
const sortedTx = () => [...S.tx].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.createdAt - a.createdAt));
const bizToPrivate = (from, to) => accById(from)?.type === 'business' && !!accById(to) && accById(to).type !== 'business';
const isSalary = (t) => t.kind === 'transfer' && t.pay === 'salary';
const isOwnerDraw = (t) => t.kind === 'transfer' && !isSalary(t) && bizToPrivate(t.acc, t.to);
/** The ledger as reports see it: a salary is one transfer (money moves once), but it counts as a
    business expense (Salaries) on the paying account and as income (Salary) on the receiving one. */
function flowTx(list = S.tx) {
  return list.flatMap((t) => (isSalary(t)
    ? [{ ...t, kind: 'expense', cat: 'Salaries', to: null, virt: true }, { ...t, kind: 'income', acc: t.to, cat: 'Salary', to: null, virt: true }]
    : [t]));
}
function debtFlowLabel(t) {
  const d = debtById(t.debtId);
  if (!d || d.dir === 'owe') return t.flow === 'out' ? 'Loan payment' : 'Borrowed';
  return t.flow === 'in' ? 'Repaid to you' : 'Lent';
}
function txTitle(t) {
  if (t.kind === 'transfer') return isSalary(t) ? 'Salary' : isOwnerDraw(t) ? 'Owner draw' : 'Transfer';
  if (t.kind === 'adjust') return 'Balance adjustment';
  if (t.kind === 'debt') return (debtById(t.debtId) || { name: 'Loan' }).name;
  return t.cat || (t.kind === 'income' ? 'Income' : 'Expense');
}
function shortDate(ds) {
  const [y, m, d] = ds.split('-').map(Number);
  return MONTHS[m - 1].slice(0, 3).toUpperCase() + ' ' + d + (y !== new Date().getFullYear() ? ' ' + y : '');
}
function dayLabel(ds) {
  const n = daysUntil(ds);
  if (n === 0) return 'Today';
  if (n === -1) return 'Yesterday';
  return parseDate(ds).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}
function catsSorted(kind) {
  return [...S.cats[kind]].sort((a, b) => (S.usage[kind + ':' + b] || 0) - (S.usage[kind + ':' + a] || 0));
}
function knownParties() {
  const c = {};
  S.tx.forEach((t) => { if (t.party) c[t.party] = (c[t.party] || 0) + 1; });
  DOCS.forEach((d) => { if (d.party) c[d.party] = (c[d.party] || 0) + 1; });
  return Object.keys(c).sort((a, b) => c[b] - c[a]);
}
function refreshPartyList() {
  $('#parties').innerHTML = knownParties().slice(0, 60).map((p) => `<option value="${esc(p)}"></option>`).join('');
}

/* ---------- small renderers ---------- */
function txRow(t, ctxAcc) {
  let sign = '', cls = '';
  if (t.kind === 'income') { sign = '+'; cls = 'inc'; }
  else if (t.kind === 'expense') { sign = '−'; cls = 'exp'; }
  else if (t.kind === 'transfer' && ctxAcc) sign = t.to === ctxAcc ? '+' : '−';
  else if (t.kind === 'debt') sign = t.flow === 'in' ? '+' : '−';
  const amt = t.kind === 'adjust' ? fmt(t.amt, { sign: true }) : sign + fmt(t.amt);
  let where = esc(accName(t.acc));
  if (t.kind === 'transfer') where = esc(accName(t.acc)) + ' → ' + esc(accName(t.to));
  if (t.kind === 'debt') where = esc(debtFlowLabel(t)) + ' · ' + esc(accName(t.acc));
  const extra = [t.party, t.fx ? fmtCur(t.fx.amt, t.fx.cur) : '', t.note].filter(Boolean).map(esc).join(' · ');
  const mark = { income: '+', expense: '−', transfer: '⇄', adjust: '≈', debt: 'L' }[t.kind];
  const hasDoc = DOCS_BY_TX[t.id] ? CLIP : '';
  return `<button class="row" data-act="edit" data-id="${t.id}">
    <span class="mark k-${t.kind}">${mark}</span>
    <span class="grow"><div class="title">${esc(txTitle(t))}${hasDoc}${isTaxCat(t.cat) ? ' <span class="tag">TAX</span>' : ''}</div>
    <div class="sub">${shortDate(t.date)} · ${where}${extra ? ' · ' + extra : ''}${S.settings.balStart && t.date < S.settings.balStart ? ' · <span class="tag" title="Before balances start: counts in reports only">REPORT ONLY</span>' : ''}</div></span>
    <span class="amt ${cls}">${amt}</span></button>`;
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
  const dt = debtTotals();
  const ms = monthStats(UI.ym), bus = ms.business, profit = bus.in - bus.out, after = profit - bus.tax;
  const recent = sortedTx().slice(0, 10);
  const last = S.settings.lastBackupAt;
  const needBackup = (S.tx.length >= 3 || DOCS.length) && (!last || Date.now() - last > S.settings.backupEvery * DAY);
  const inbox = DOCS.filter((d) => d.inbox).length;
  const toReview = typeof reviewCounts === 'function' ? reviewCounts().pending : 0;
  const tile = (label, v, type) => `<button class="tile t-${type}" data-act="goType" data-type="${type}"><div class="label">${label}</div><b class="${v < 0 ? 'exp' : ''}">${fmtTile(v)}</b></button>`;
  return `
  ${needBackup ? `<div class="card banner"><p>${last ? `No backup in ${Math.floor((Date.now() - last) / DAY)} days.` : 'No backup yet.'} Save one to Google Drive so you never lose data.</p><button class="btn small amber" data-act="backup">Back up</button></div>` : ''}
  ${inbox ? `<button class="card banner" data-act="go" data-view="docs"><p><b>${inbox} new document${inbox > 1 ? 's' : ''}</b> to sort in Docs.</p><span class="link">Open</span></button>` : ''}
  ${toReview ? `<button class="card banner" data-act="go" data-view="review"><p><b>${toReview} imported bill${toReview > 1 ? 's' : ''}</b> to accept or reject.</p><span class="link">Review</span></button>` : ''}
  <section class="card hero">
    <div class="label">Total money // all accounts</div>
    <div class="big ${all < 0 ? 'exp' : ''}">${fmt(all)}</div>
    <div class="tiles">${tile('Business', tot.business, 'business')}${tile('Personal', tot.personal, 'personal')}${tile('Cash', tot.cash, 'cash')}</div>
    ${dt.owe || dt.owed ? `<button class="networth" data-act="go" data-view="plan">
      ${dt.owe ? `<span><span class="label">You owe</span><b class="exp">${fmt(dt.owe)}</b></span>` : ''}
      ${dt.owed ? `<span><span class="label">Owed to you</span><b class="inc">${fmt(dt.owed)}</b></span>` : ''}
      <span><span class="label">Net worth</span><b>${fmt(all - dt.owe + dt.owed)}</b></span></button>` : ''}
  </section>
  ${typeof upcomingHTML === 'function' ? upcomingHTML() : ''}
  <section class="card">
    <div class="label">${MONTHS[UI.ym.m]} // Business</div>
    <div class="pl">
      <div><span class="label">Income</span><b class="inc">${fmt(bus.in)}</b></div>
      <div><span class="label">Expenses</span><b class="exp">${fmt(bus.out)}</b></div>
    </div>
    <div class="profit"><span class="label">Profit</span><b class="${profit < 0 ? 'exp' : 'inc'}">${fmt(profit, { sign: true })}</b></div>
    <div class="subline" style="margin-top:10px"><span class="label">Taxes paid</span><span><b>${fmt(bus.tax)}</b> · after tax <b class="${after < 0 ? 'exp' : 'inc'}">${fmt(after, { sign: true })}</b></span></div>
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
      <div class="acc-head">
        <div><div class="acc-name">${esc(acc.name)}</div>
        <div class="display acc-bal ${bal < 0 ? 'exp' : ''}">${fmt(bal)}</div></div>
        <button class="btn small" data-act="adjust" data-id="${acc.id}">Adjust</button>
      </div></section>` : ''}
  <input class="input" id="searchIn" type="search" placeholder="Search note, client, category" value="${esc(f.q)}" autocomplete="off" />
  <div class="chips">${Object.keys(KIND_LABEL).map((k) => chip(KIND_LABEL[k], f.kind === k, 'fkind', `data-k="${k}"`)).join('')}</div>
  <div class="chips">${chip('All accounts', f.acc === 'all', 'facc', 'data-id="all"')}${accsSorted(true).map((a) => chip(a.name, f.acc === a.id, 'facc', `data-id="${a.id}"`, `<span class="dot t-${a.type}"></span>`)).join('')}</div>
  <div id="histResults"></div>`;
}
function histResultsHTML() {
  const f = UI.filter, key = ymKey(UI.ym);
  let list = sortedTx().filter((t) => t.date.startsWith(key));
  if (f.acc !== 'all') list = list.filter((t) => t.acc === f.acc || t.to === f.acc);
  if (f.kind === 'nodoc') list = list.filter((t) => (t.kind === 'expense' || t.kind === 'income') && !DOCS_BY_TX[t.id]);
  else if (f.kind !== 'all') list = list.filter((t) => t.kind === f.kind);
  if (f.q) {
    const q = f.q.toLowerCase();
    list = list.filter((t) => [t.note, t.party, txTitle(t)].some((v) => (v || '').toLowerCase().includes(q)));
  }
  let inSum = 0, outSum = 0;
  list.forEach((t) => { if (t.kind === 'income') inSum += t.amt; if (t.kind === 'expense') outSum += t.amt; });
  if (!list.length) return `<div class="card"><div class="empty">Nothing in ${MONTHS[UI.ym.m]} ${UI.ym.y}${f.kind !== 'all' || f.acc !== 'all' || f.q ? ' for this filter' : ''}.</div></div>`;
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

function barList(entries, cls, empty) {
  if (!entries.length) return `<div class="empty">${empty}</div>`;
  const max = entries[0][1] || 1;
  return entries.map(([label, v]) => `<div class="bar-row"><div class="top"><span>${esc(label)}</span><b>${fmt(v)}</b></div><div class="bar"><i class="${cls}" style="width:${Math.max(2, (v / max) * 100)}%"></i></div></div>`).join('');
}
function groupSum(list, keyFn) {
  const m = {};
  list.forEach((t) => { const k = keyFn(t); m[k] = (m[k] || 0) + t.amt; });
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
function vReports() {
  const seg = `<div class="seg">${['month', 'year'].map((m) => `<button class="${UI.reportMode === m ? 'on' : ''}" data-act="repMode" data-v="${m}">${m === 'month' ? 'Month' : 'Year ' + UI.ym.y}</button>`).join('')}</div>`;
  return seg + (UI.reportMode === 'year' ? vYear() : vMonthReport());
}
function vMonthReport() {
  const cur = monthStats(UI.ym), prevYM = shiftYM(UI.ym, -1), prev = monthStats(prevYM);
  const mShort = (ym) => MONTHS[ym.m].slice(0, 3);
  const row = (label, a, b, cls) => `<tr><td>${label}</td><td class="${cls}">${fmt(a)}</td><td class="muted">${fmt(b)}</td></tr>`;
  const net = cur.all.in - cur.all.out - cur.all.tax, netPrev = prev.all.in - prev.all.out - prev.all.tax;
  const bp = (s) => s.business.in - s.business.out;
  const key = ymKey(UI.ym);
  const exps = flowTx().filter((t) => t.kind === 'expense' && t.date.startsWith(key));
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
      ${row('Taxes paid', cur.all.tax, prev.all.tax, '')}
      <tr><td>Net</td><td class="${net < 0 ? 'exp' : 'inc'}">${fmt(net, { sign: true })}</td><td class="muted">${fmt(netPrev, { sign: true })}</td></tr>
      ${row('Business profit', bp(cur), bp(prev), bp(cur) < 0 ? 'exp' : 'inc')}
    </table>
  </section>
  <section class="card">
    <div class="label">Business profit // last 6 months</div>
    <div class="months">${six.map((x) => `<div class="col"><small>${x.p ? fmtShort(x.p) : '0'}</small><i class="${x.p < 0 ? 'neg' : ''}" style="height:${Math.round((Math.abs(x.p) / maxP) * 100)}px"></i><span>${mShort(x.ym)}</span></div>`).join('')}</div>
  </section>
  <section class="card"><div class="label">Spending by category // ${MONTHS[UI.ym.m]}</div>${barList(groupSum(exps, (t) => t.cat || 'Uncategorized'), 'exp', 'No expenses this month.')}</section>
  <section class="card"><div class="label">Spending by account // ${MONTHS[UI.ym.m]}</div>${barList(groupSum(exps, (t) => accName(t.acc)), '', 'No expenses this month.')}</section>`;
}
function vYear() {
  const y = String(UI.ym.y), st = periodStats(y), b = st.business;
  const profit = b.in - b.out, after = profit - b.tax;
  const yearTx = flowTx(S.tx.filter((t) => t.date.startsWith(y)));
  const busTx = yearTx.filter((t) => accById(t.acc)?.type === 'business');
  const months = [];
  for (let m = 0; m < 12; m++) { const s = periodStats(y + '-' + pad(m + 1)).business; if (s.in || s.out || s.tax) months.push({ m, ...s }); }
  const incomes = yearTx.filter((t) => t.kind === 'income' && !t.virt);
  const busExp = busTx.filter((t) => t.kind === 'expense' && !isTaxCat(t.cat));
  const taxes = yearTx.filter((t) => t.kind === 'expense' && isTaxCat(t.cat));
  const noDoc = busTx.filter((t) => (t.kind === 'expense' || t.kind === 'income') && !t.virt && !DOCS_BY_TX[t.id]);
  const docsYear = DOCS.filter((d) => (d.date || '').startsWith(y)).length;
  return `
  <section class="card">
    <div class="label">${y} // Business</div>
    <table class="cmp" style="margin-top:10px">
      <tr><td>Income</td><td class="inc">${fmt(b.in)}</td></tr>
      <tr><td>Expenses</td><td class="exp">${fmt(b.out)}</td></tr>
      <tr><td>Profit before tax</td><td class="${profit < 0 ? 'exp' : 'inc'}">${fmt(profit, { sign: true })}</td></tr>
      <tr><td>Taxes paid</td><td>${fmt(b.tax)}</td></tr>
      <tr><td><b>After tax</b></td><td class="${after < 0 ? 'exp' : 'inc'}"><b>${fmt(after, { sign: true })}</b></td></tr>
    </table>
    <div class="divider"></div>
    <div class="subline"><span class="label">Personal + cash</span><span>in <b class="inc">${fmt(st.private.in)}</b> · spent <b class="exp">${fmt(st.private.out)}</b></span></div>
  </section>
  <section class="card">
    <div class="label">Receipts check // ${y}</div>
    <p class="note" style="margin-top:8px">${docsYear} documents stored. ${noDoc.length ? `<b class="exp">${noDoc.length} business transactions (${fmt(noDoc.reduce((s, t) => s + t.amt, 0))}) have no receipt or invoice attached.</b>` : '<b class="inc">Every business transaction has a document. ✓</b>'}</p>
    <div class="btn-row" style="margin-top:12px">
      ${noDoc.length ? '<button class="btn" data-act="showNoDoc">Show missing</button>' : '<span></span>'}
      <button class="btn amber" data-act="yearPack" data-y="${y}">Year-end pack</button>
    </div>
  </section>
  <section class="card">
    <div class="label">Business by month // ${y}</div>
    ${months.length ? `<table class="cmp mini" style="margin-top:10px"><tr><th>Month</th><th>In</th><th>Out</th><th>Profit</th><th>Tax</th></tr>
      ${months.map((r) => `<tr><td>${MONTHS[r.m].slice(0, 3)}</td><td class="inc">${fmtShort(r.in)}</td><td class="exp">${fmtShort(r.out)}</td><td class="${r.in - r.out < 0 ? 'exp' : ''}">${fmtShort(r.in - r.out)}</td><td>${fmtShort(r.tax)}</td></tr>`).join('')}</table>` : '<div class="empty">No business activity this year.</div>'}
  </section>
  <section class="card"><div class="label">Income by client // ${y}</div>${barList(groupSum(incomes, (t) => t.party || '(no client set)').slice(0, 12), 'inc', 'No income this year.')}</section>
  <section class="card"><div class="label">Business expenses by category // ${y}</div>${barList(groupSum(busExp, (t) => t.cat || 'Uncategorized'), 'exp', 'No business expenses.')}</section>
  <section class="card"><div class="label">Taxes paid // ${y}</div>${barList(groupSum(taxes, (t) => t.cat + ' · ' + MONTHS[Number(t.date.slice(5, 7)) - 1].slice(0, 3)), '', 'No tax payments logged. Log them as an expense with category Taxes or VAT.')}</section>`;
}

function vSettings() {
  const b = balances(), st = S.settings;
  const catBlock = (kind) => `<div class="chips wrap" style="margin-top:8px">${S.cats[kind].map((c) => `<button class="chip" data-act="catMenu" data-kind="${kind}" data-name="${esc(c)}">${esc(c)}${isTaxCat(c) && kind === 'expense' ? ' <span class="tag">TAX</span>' : ''}</button>`).join('')}<button class="chip ghost" data-act="addCat" data-kind="${kind}">+ Add</button></div>`;
  const segOpt = (act, cur, opts) => `<div class="seg">${opts.map(([v, l]) => `<button class="${String(cur) === String(v) ? 'on' : ''}" data-act="${act}" data-v="${v}">${l}</button>`).join('')}</div>`;
  return `
  <section class="card stack">
    <div class="label">Appearance</div>
    ${segOpt('theme', st.theme, [['dark', 'Dark'], ['light', 'Light']])}
    ${segOpt('fmt', st.fmt, [['eu', '€ 1.234,56'], ['en', '€ 1,234.56']])}
  </section>
  <section class="card stack">
    <div class="label">Security // PIN lock</div>
    ${st.pinHash ? `<p class="note">PIN is on. The app locks when opened and after being in the background for:</p>
      ${segOpt('lockAfter', st.lockAfter, [[0, 'At once'], [60, '1 min'], [300, '5 min']])}
      <div class="btn-row"><button class="btn" data-act="setPin">Change PIN</button><button class="btn danger" data-act="removePin">Turn off</button></div>`
      : `<p class="note">Hide your numbers from anyone holding your phone.</p><button class="btn primary block" data-act="setPin">Set a 4-digit PIN</button>`}
  </section>
  <section>
    <div class="sec-head"><span class="label">Accounts</span><button class="link" data-act="openings">Starting balances</button></div>
    <div class="card list">${accsSorted(true).map((a) => `<button class="row t-${a.type}" data-act="editAcc" data-id="${a.id}"><span class="dot"></span><span class="grow"><div class="title">${esc(a.name)}${a.archived ? ' <span class="label">(hidden)</span>' : ''}</div><div class="sub">${TYPE_LABEL[a.type].toUpperCase()} // START ${fmt(a.opening)}</div></span><span class="amt">${fmt(b[a.id])}</span></button>`).join('')}
    <button class="row" data-act="editAcc" data-id=""><span class="mark">+</span><span class="grow title">Add account</span></button></div>
    <div class="card stack" style="margin-top:10px">
      <div class="field"><span class="label">Balances start on</span><input type="date" class="input" id="balStartIn" value="${st.balStart || ''}" /></div>
      <p class="note">The day you typed your starting balances. Older transactions (like imported bills) count in Reports and profit but do not change balances, because the starting balances already include them.${st.balStart ? '' : ' Not set: every transaction changes balances.'}</p>
    </div>
  </section>
  <section class="card">
    <div class="label">Expense categories // tap to edit</div>${catBlock('expense')}
    <p class="note" style="margin-top:8px">Categories marked <span class="tag">TAX</span> count as "Taxes paid", not as business expenses.</p>
    <div class="label" style="margin-top:16px">Income categories</div>${catBlock('income')}
  </section>
  <section class="card stack">
    <div class="label">Backup // your data lives only on this phone</div>
    <p class="note">Last backup: ${st.lastBackupAt ? new Date(st.lastBackupAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : 'never'} · ${S.tx.length} transactions · ${DOCS.length} documents</p>
    <button class="btn amber block" data-act="backup">Back up now (incl. documents)</button>
    <div class="btn-row">
      <button class="btn" data-act="download">Save to phone</button>
      <button class="btn" data-act="import">Restore backup</button>
    </div>
    <span class="label">Remind me every</span>
    ${segOpt('backupEvery', st.backupEvery, [[7, '7 days'], [14, '14 days'], [30, '30 days']])}
    <button class="btn block" data-act="csv">Export CSV for accountant</button>
    <button class="btn block" data-act="jsonBackup">Data-only backup (.json, small)</button>
    <button class="btn block" data-act="exportAll">Export everything to review (.zip, readable)</button>
    <p class="note" id="storageNote"></p>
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
  const yearMode = UI.view === 'reports' && UI.reportMode === 'year';
  $('#monthLabel').textContent = yearMode ? String(UI.ym.y) : MONTHS[UI.ym.m].slice(0, 3) + ' ' + UI.ym.y;
  $('#monthbar').hidden = !['home', 'history', 'reports'].includes(UI.view);
  const withActions = UI.view === 'home' || UI.view === 'history';
  $('#actions').hidden = !withActions;
  $('#view').classList.toggle('no-actions', !withActions);
  $$('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === (UI.view === 'review' ? 'docs' : UI.view)));
  $('#gearBtn').classList.toggle('on', UI.view === 'settings');
  $('#view').innerHTML = VIEWS[UI.view]();
  if (UI.view === 'history') $('#histResults').innerHTML = histResultsHTML();
  if (UI.view === 'settings') showStorage();
  if (typeof afterRenderDocs === 'function' && UI.view === 'docs') afterRenderDocs();
}
function go(view) {
  UI.view = view;
  render();
  window.scrollTo(0, 0);
}
async function showStorage() {
  try {
    const est = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    const el = $('#storageNote');
    if (el) el.textContent = `Using ${fmtSize(est.usage || 0)} on this phone${persisted ? ' · protected from auto-cleanup ✓' : ''}.`;
  } catch (e) {}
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
  if (!$('#viewer').hidden) { closeViewer(true); return; }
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
  toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 5000 : 2800);
}

/* ---------- add / edit transaction ---------- */
let F = null;
function firstAcc(exclude) { const a = accsSorted().find((x) => x.id !== exclude); return a ? a.id : null; }
function validAcc(id) { const a = accById(id); return a && !a.archived ? id : null; }

/** opts: { mode, editId, template, prefill: { amt, date, party, note, docIds } } */
function openTx({ mode = 'expense', editId = null, template = null, prefill = null } = {}) {
  if (editId) {
    const t = S.tx.find((x) => x.id === editId);
    if (!t) return;
    if (t.kind === 'adjust') return openAdjustTx(t);
    if (t.kind === 'debt') return openDebtFlow(t.debtId, t.flow, { editId: t.id });
    F = { mode: t.kind, pay: t.pay === 'salary' ? 'salary' : 'draw', expr: String(t.amt / 100), acc: t.acc, to: t.to || null, cat: t.cat || null, note: t.note || '', party: t.party || '', fx: t.fx || null, date: t.date, editId, showMore: !!(t.note || t.party || t.fx), repeat: 'once', templateId: null, files: [], linkDocIds: [] };
  } else {
    F = { mode, pay: S.settings.lastAcc.tpay || 'salary', expr: '', acc: null, to: null, cat: null, note: '', party: '', fx: null, date: todayStr(), editId: null, showMore: false, repeat: 'once', templateId: null, files: [], linkDocIds: [] };
    setDefaultAccs();
    if (template) {
      Object.assign(F, { mode: template.kind === 'salary' ? 'transfer' : template.kind, expr: template.amt ? String(template.amt / 100) : '', acc: validAcc(template.acc) || F.acc, cat: template.cat || null, note: template.note || '', party: template.party || '', templateId: template.id });
      F.showMore = !!(F.note || F.party);
      if (template.kind === 'salary') { F.to = validAcc(template.to) || F.to; F.pay = 'salary'; F.cat = null; }
    }
    if (prefill) {
      if (prefill.amt) F.expr = String(prefill.amt / 100);
      if (prefill.date) F.date = prefill.date;
      if (prefill.party) F.party = prefill.party;
      if (prefill.note) F.note = prefill.note;
      F.linkDocIds = prefill.docIds || [];
      F.showMore = !!(F.note || F.party);
    }
  }
  refreshPartyList();
  openSheet(txSheetHTML());
  renderTxFields();
  renderAttList();
  updateTx();
}
function setDefaultAccs() {
  const la = S.settings.lastAcc;
  if (F.mode === 'transfer') {
    F.acc = validAcc(la.tfrom) || firstAcc();
    F.to = validAcc(la.tto) && la.tto !== F.acc ? la.tto : firstAcc(F.acc);
  } else F.acc = validAcc(la[F.mode]) || firstAcc();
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
  ${F.templateId ? `<div class="label" style="text-align:center">Paying recurring bill // check the amount</div>` : ''}
  <div class="amount-wrap"><div class="expr" id="expr"></div><div class="amount" id="amt"></div></div>
  <div id="fields" class="stack"></div>
  <div class="meta-row">
    <button class="chip ghost" data-act="toggleMore" id="moreBtn">+ Details</button>
    <button class="chip ghost" data-act="attach" id="attachBtn">${CLIP}<span id="attachCount">Receipt</span></button>
    <button class="chip ghost" data-act="repeat" id="repeatBtn"></button>
    <span style="flex:1"></span>
    <input type="date" class="input" id="dateIn" value="${F.date}" max="2100-12-31" />
  </div>
  <div id="moreBox" class="stack" ${F.showMore ? '' : 'hidden'}>
    <input class="input" id="partyIn" list="parties" maxlength="40" value="${esc(F.party)}" autocomplete="off" />
    <input class="input" id="noteIn" placeholder="Note (optional)" maxlength="80" value="${esc(F.note)}" autocomplete="off" />
    <div class="fx-row">
      <select class="input" id="curSel"><option value="">Paid in EUR</option>${CURRENCIES.map((c) => `<option ${F.fx && F.fx.cur === c ? 'selected' : ''}>${c}</option>`).join('')}</select>
      <input class="input" id="curAmt" inputmode="decimal" placeholder="Original amount" value="${F.fx ? fmtPlain(F.fx.amt) : ''}" autocomplete="off" />
    </div>
  </div>
  <div id="attList" class="chips wrap" hidden></div>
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
    if (bizToPrivate(F.acc, F.to)) {
      html += `<div><span class="label sm">This money is</span><div class="seg two-line">${[['salary', 'Salary', 'business expense'], ['draw', 'Owner draw', 'not an expense']]
        .map(([v, l, s]) => `<button data-act="pay" data-v="${v}" class="${F.pay === v ? 'on' : ''}">${l}<small>${s}</small></button>`).join('')}</div></div>`;
    }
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
function txDocs() {
  const linked = DOCS.filter((d) => (F.editId && d.txId === F.editId) || F.linkDocIds.includes(d.id));
  return { linked, pending: F.files };
}
function renderAttList() {
  const { linked, pending } = txDocs();
  const el = $('#attList');
  if (!el) return;
  el.hidden = !linked.length && !pending.length;
  el.innerHTML = linked.map((d) => `<span class="chip att">${CLIP}<button data-act="viewDoc" data-id="${d.id}">${esc(d.name.slice(0, 22))}</button><button class="x" data-act="unlinkDoc" data-id="${d.id}" aria-label="Remove">×</button></span>`).join('') +
    pending.map((f, i) => `<span class="chip att">${CLIP}<span>${esc(f.name.slice(0, 22))}</span><button class="x" data-act="dropFile" data-i="${i}" aria-label="Remove">×</button></span>`).join('');
  const n = linked.length + pending.length;
  $('#attachCount').textContent = n ? n + ' attached' : 'Receipt';
}
function evalExpr(expr) {
  const parts = expr.match(/[+-]?[0-9.]+/g) || [];
  let sum = 0;
  parts.forEach((p) => { const n = parseFloat(p); if (!isNaN(n)) sum += n; });
  return Math.round(sum * 100);
}
const REPEAT_LABEL = { once: '↻ Once', monthly: '↻ Monthly', yearly: '↻ Yearly', weekly: '↻ Weekly' };
function updateTx() {
  $$('.seg.mode button').forEach((b) => b.classList.toggle('on', b.dataset.mode === F.mode));
  const cents = evalExpr(F.expr);
  const amtEl = $('#amt');
  amtEl.textContent = fmt(cents);
  amtEl.className = 'amount ' + (cents === 0 ? 'zero' : F.mode === 'income' ? 'inc' : F.mode === 'expense' ? 'exp' : '');
  const dec = S.settings.fmt === 'eu' ? ',' : '.';
  $('#expr').textContent = /[0-9.][+-]/.test(F.expr) ? F.expr.replace(/-/g, ' − ').replace(/\+/g, ' + ').replace(/\./g, dec) : '';
  const btn = $('#saveBtn');
  const salary = F.mode === 'transfer' && F.pay === 'salary' && bizToPrivate(F.acc, F.to);
  btn.textContent = (F.editId ? 'Update ' : 'Save ') + (salary ? 'salary' : F.mode) + (cents > 0 ? ' · ' + fmt(cents) : '');
  btn.className = 'btn-save' + (F.mode === 'income' ? ' inc' : '');
  $('#moreBtn').hidden = F.showMore;
  const rb = $('#repeatBtn');
  rb.hidden = !!(F.editId || F.templateId || (F.mode === 'transfer' && !salary));
  rb.textContent = REPEAT_LABEL[F.repeat];
  rb.classList.toggle('on', F.repeat !== 'once');
  $('#attachBtn').hidden = F.mode === 'transfer';
  const p = $('#partyIn');
  if (p) p.placeholder = F.mode === 'income' ? 'Client (who paid you)' : 'Vendor / paid to (optional)';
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
async function saveTx() {
  const amt = evalExpr(F.expr);
  const sheet = $('#sheet');
  const fail = (msg) => { sheet.classList.remove('shake'); void sheet.offsetWidth; sheet.classList.add('shake'); buzz([20, 40, 20]); toast(msg); };
  if (amt <= 0) return fail('Enter an amount first');
  if (!F.acc) return fail('Pick an account');
  if (F.mode === 'transfer' && (!F.to || F.to === F.acc)) return fail('Pick two different accounts');
  const cur = $('#curSel').value;
  let fx = null;
  if (cur && F.mode !== 'transfer') {
    const fa = parseMoney($('#curAmt').value);
    if (fa === null || fa <= 0) return fail('Type the original ' + cur + ' amount');
    fx = { cur, amt: Math.abs(fa) };
  }
  const prev = F.editId ? S.tx.find((x) => x.id === F.editId) : null;
  const t = {
    id: F.editId || uid(),
    kind: F.mode,
    amt,
    acc: F.acc,
    to: F.mode === 'transfer' ? F.to : null,
    pay: F.mode === 'transfer' && F.pay === 'salary' && bizToPrivate(F.acc, F.to) ? 'salary' : undefined,
    cat: F.mode === 'transfer' ? null : F.cat,
    party: F.mode === 'transfer' ? '' : $('#partyIn').value.trim(),
    note: $('#noteIn').value.trim(),
    fx,
    date: $('#dateIn').value || todayStr(),
    createdAt: prev ? prev.createdAt : Date.now(),
  };
  if (prev) S.tx[S.tx.indexOf(prev)] = t;
  else {
    S.tx.push(t);
    if (t.cat) S.usage[t.kind + ':' + t.cat] = (S.usage[t.kind + ':' + t.cat] || 0) + 1;
  }
  const la = S.settings.lastAcc;
  if (t.kind === 'transfer') { la.tfrom = t.acc; la.tto = t.to; if (bizToPrivate(t.acc, t.to)) la.tpay = t.pay ? 'salary' : 'draw'; } else la[t.kind] = t.acc;
  let extraMsg = '';
  if (F.templateId) advanceRecurring(F.templateId);
  if (!prev && F.repeat !== 'once' && (t.kind !== 'transfer' || isSalary(t))) { createRecurringFromTx(t, F.repeat); extraMsg = ' · repeats ' + F.repeat; }
  save();
  const files = F.files, links = F.linkDocIds;
  closeSheet();
  buzz(18);
  const where = t.kind === 'transfer' ? accName(t.acc) + ' → ' + accName(t.to) : accName(t.acc);
  toast(`${fmt(amt)} · ${txTitle(t)} · ${where}${extraMsg} ✓`);
  render();
  if (files.length || links.length) {
    try {
      await storeFilesForTx(files, t);
      await linkDocsToTx(links, t);
    } catch (e) { toast('Saved, but the document could not be stored'); }
    await refreshDocs();
    render();
  }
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
  F = { editId: t.id };
  openSheet(`
    <div class="sheet-head"><h2>Balance adjustment</h2><button class="icon-btn" data-act="close">✕</button></div>
    <p class="note">${esc(accName(t.acc))} · ${shortDate(t.date)}</p>
    <div class="amount ${t.amt < 0 ? 'exp' : 'inc'}" style="text-align:center">${fmt(t.amt, { sign: true })}</div>
    <button class="btn danger block" data-act="delTx" data-id="${t.id}">Delete adjustment</button>`);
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
    Object.assign(accById(AF.id), { name, type: AF.type, country: $('#aCountry').value.trim(), opening, archived: $('#aArch').checked });
  } else {
    const order = Math.max(-1, ...S.accounts.map((x) => x.order)) + 1;
    S.accounts.push({ id: uid(), name, type: AF.type, country: $('#aCountry').value.trim(), opening, archived: false, order });
  }
  save(); closeSheet(); render(); toast('Account saved ✓');
}
function moveAcc(d) {
  const list = accsSorted(true);
  const i = list.findIndex((a) => a.id === AF.id), j = i + d;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
  list.forEach((a, k) => (a.order = k));
  save(); render(); toast('Moved ' + (d < 0 ? 'up' : 'down'));
}

/* ---------- category editor ---------- */
function openCatMenu(kind, name) {
  openSheet(`
    <div class="sheet-head"><h2>Category</h2><button class="icon-btn" data-act="close">✕</button></div>
    <div class="field"><span class="label">Name</span><input class="input" id="catName" value="${esc(name)}" maxlength="30" /></div>
    ${kind === 'expense' ? `<label class="check"><input type="checkbox" id="catTax" ${isTaxCat(name) ? 'checked' : ''} /> Counts as tax (shown as "Taxes paid")</label>` : ''}
    <button class="btn-save" data-act="saveCat" data-kind="${kind}" data-name="${esc(name)}">Save</button>
    <button class="btn danger block" data-act="delCat" data-kind="${kind}" data-name="${esc(name)}">Remove category</button>
    <p class="note">Removing only hides it from the list. Past transactions keep their category.</p>`);
}
function saveCat(kind, oldName) {
  const nn = $('#catName').value.trim();
  if (!nn) return toast('Name cannot be empty');
  if (nn !== oldName) {
    if (S.cats[kind].includes(nn)) return toast('That category already exists');
    S.cats[kind] = S.cats[kind].map((c) => (c === oldName ? nn : c));
    S.tx.forEach((t) => { if (t.kind === kind && t.cat === oldName) t.cat = nn; });
    S.recurring.forEach((r) => { if (r.kind === kind && r.cat === oldName) r.cat = nn; });
    const u = S.usage[kind + ':' + oldName];
    if (u) { S.usage[kind + ':' + nn] = u; delete S.usage[kind + ':' + oldName]; }
    S.taxCats = S.taxCats.map((c) => (c === oldName ? nn : c));
  }
  if (kind === 'expense') {
    const tax = $('#catTax').checked;
    S.taxCats = S.taxCats.filter((c) => c !== nn);
    if (tax) S.taxCats.push(nn);
  }
  save(); closeSheet(); render(); toast('Category saved ✓');
}

/* ---------- export helpers ---------- */
const stamp = () => todayStr();
async function shareFile(filename, data, mime) {
  try {
    const file = new File([data], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
  }
  return downloadFile(filename, data, mime);
}
function downloadFile(filename, data, mime) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}
function txCSV(list) {
  const q = (v) => { v = String(v ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['Date', 'Type', 'Account', 'Account type', 'To account / loan', 'Category', 'Client / vendor', 'Note', 'Amount EUR', 'Original currency', 'Original amount', 'Is tax', 'Has document']];
  [...list].sort((a, b) => (a.date > b.date ? 1 : a.date < b.date ? -1 : a.createdAt - b.createdAt)).forEach((t) => {
    let signed = t.amt;
    if (t.kind === 'expense') signed = -t.amt;
    if (t.kind === 'debt' && t.flow === 'out') signed = -t.amt;
    const type = isSalary(t) ? 'salary (business expense)' : t.kind === 'transfer' && isOwnerDraw(t) ? 'owner draw' : t.kind === 'debt' ? debtFlowLabel(t).toLowerCase() : t.kind;
    const to = t.kind === 'transfer' ? accName(t.to) : t.kind === 'debt' ? txTitle(t) : '';
    rows.push([t.date, type, accName(t.acc), TYPE_LABEL[accById(t.acc)?.type] || '', to, isSalary(t) ? 'Salaries' : t.cat || '', t.party || '', t.note || '', (signed / 100).toFixed(2), t.fx ? t.fx.cur : '', t.fx ? (t.fx.amt / 100).toFixed(2) : '', isTaxCat(t.cat) ? 'yes' : '', DOCS_BY_TX[t.id] ? 'yes' : '']);
  });
  return '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n');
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
  month: (el) => { UI.ym = shiftYM(UI.ym, Number(el.dataset.d) * (UI.view === 'reports' && UI.reportMode === 'year' ? 12 : 1)); render(); },
  monthNow: () => { UI.ym = thisMonth(); render(); },
  repMode: (el) => { UI.reportMode = el.dataset.v; render(); },
  showNoDoc: () => { UI.filter = { kind: 'nodoc', acc: 'all', q: '' }; go('history'); toast('Showing this month. Use ‹ › to check other months.'); },
  add: (el) => openTx({ mode: el.dataset.mode }),
  edit: (el) => openTx({ editId: el.dataset.id }),
  close: () => closeSheet(),
  mode: (el) => {
    const was = F.mode;
    F.mode = el.dataset.mode;
    if (was !== F.mode) {
      F.cat = null;
      if (was === 'transfer' || F.mode === 'transfer') setDefaultAccs();
      if (F.mode === 'transfer') F.repeat = 'once';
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
  pay: (el) => { F.pay = el.dataset.v; if (F.pay !== 'salary') F.repeat = 'once'; renderTxFields(); updateTx(); },
  pickCat: (el) => { F.cat = F.cat === el.dataset.name ? null : el.dataset.name; renderTxFields(); updateTx(); },
  newCat: () => {
    const n = (prompt('New ' + F.mode + ' category') || '').trim();
    if (!n) return;
    if (!S.cats[F.mode].includes(n)) S.cats[F.mode].push(n);
    F.cat = n; save(); renderTxFields(); updateTx();
  },
  toggleMore: () => { F.showMore = true; $('#moreBox').hidden = false; updateTx(); $('#partyIn').focus(); },
  repeat: () => {
    const order = ['once', 'monthly', 'yearly', 'weekly'];
    F.repeat = order[(order.indexOf(F.repeat) + 1) % order.length];
    updateTx();
  },
  attach: () => $('#attachFile').click(),
  dropFile: (el) => { F.files.splice(Number(el.dataset.i), 1); renderAttList(); },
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
  backupEvery: (el) => { S.settings.backupEvery = Number(el.dataset.v); save(); render(); },
  catMenu: (el) => openCatMenu(el.dataset.kind, el.dataset.name),
  saveCat: (el) => saveCat(el.dataset.kind, el.dataset.name),
  delCat: (el) => {
    const { kind, name } = el.dataset;
    S.cats[kind] = S.cats[kind].filter((c) => c !== name);
    save(); closeSheet(); render(); toast('Removed ' + name);
  },
  addCat: (el) => {
    const n = (prompt('New ' + el.dataset.kind + ' category') || '').trim();
    if (!n || S.cats[el.dataset.kind].includes(n)) return;
    S.cats[el.dataset.kind].push(n); save(); render();
  },
  csv: () => shareFile(`berix-ledger-${stamp()}.csv`, txCSV(S.tx), 'text/csv'),
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const fn = ACT[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'balStartIn') { S.settings.balStart = e.target.value || null; save(); render(); toast('Balances start ' + (S.settings.balStart ? 'on ' + shortDate(S.settings.balStart) : ': not set')); }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'searchIn') {
    UI.filter.q = e.target.value;
    $('#histResults').innerHTML = histResultsHTML();
  }
});
document.addEventListener('keydown', (e) => {
  if (document.documentElement.classList.contains('locked')) { if (typeof lockKey === 'function') lockKey(e); return; }
  if (!sheetOpen || !F || !F.mode || !$('#sheet .keypad')) return;
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') { if (e.key === 'Enter' && e.target.tagName === 'INPUT') saveTx(); return; }
  if (/^[0-9]$/.test(e.key)) pressKey(e.key);
  else if (e.key === '.' || e.key === ',') pressKey('.');
  else if (e.key === '+' || e.key === '-') pressKey(e.key);
  else if (e.key === 'Backspace') pressKey('back');
  else if (e.key === 'Enter') saveTx();
  else if (e.key === 'Escape') closeSheet();
  else return;
  e.preventDefault();
});
$('#attachFile').addEventListener('change', (e) => {
  if (F && e.target.files) { F.files.push(...e.target.files); renderAttList(); }
  e.target.value = '';
});
