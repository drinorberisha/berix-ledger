/* Berix Ledger: documents vault (invoices, receipts), year-end pack, full backup & restore. */
'use strict';

const DOC_TYPES = { expense: 'Receipt / bill', income: 'Invoice I issued', other: 'Other' };
const THUMBS = new Map();

async function refreshDocs() {
  try { DOCS = await docsAll(); } catch (e) { DOCS = []; }
  const ids = new Set(S.tx.map((t) => t.id));
  DOCS_BY_TX = {};
  DOCS.forEach((d) => { if (d.txId && ids.has(d.txId)) (DOCS_BY_TX[d.txId] = DOCS_BY_TX[d.txId] || []).push(d.id); });
}
function thumbURL(d) {
  if (!/^image\//.test(d.mime) || !d.blob) return null;
  if (!THUMBS.has(d.id)) THUMBS.set(d.id, URL.createObjectURL(d.blob));
  return THUMBS.get(d.id);
}
function docThumb(d) {
  const u = thumbURL(d);
  return u ? `<span class="thumb"><img src="${u}" alt="" loading="lazy" /></span>` : `<span class="thumb pdf">${/pdf/.test(d.mime) ? 'PDF' : 'FILE'}</span>`;
}
/** imported bills (d.rv) belong to the vault only once accepted (linked to a transaction) */
function inVault(d) {
  if (d.inbox) return false;
  if (!d.rv) return true;
  return !d.rv.rejected && !!d.txId && S.tx.some((t) => t.id === d.txId);
}
function safeName(s) { return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001F]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 60); }

async function makeDoc(file, extra = {}) {
  const f = await compressImage(file);
  return {
    id: uid(), name: f.name || 'document', mime: f.type || 'application/octet-stream', size: f.size, blob: f,
    addedAt: Date.now(), date: todayStr(), type: 'expense', party: '', amt: null, note: '', txId: null, inbox: false, ...extra,
  };
}
async function storeFilesForTx(files, t) {
  if (!files.length) return;
  const docs = [];
  for (const f of files) docs.push(await makeDoc(f, { date: t.date, type: t.kind === 'income' ? 'income' : 'expense', party: t.party || '', amt: t.amt, txId: t.id }));
  await docsPutMany(docs);
}
async function linkDocsToTx(ids, t) {
  for (const id of ids) {
    const d = await docGet(id);
    if (d) { Object.assign(d, { txId: t.id, inbox: false, date: t.date, amt: d.amt || t.amt, party: d.party || t.party || '' }); await docPut(d); }
  }
}
async function addDocFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  toast(`Saving ${files.length} file${files.length > 1 ? 's' : ''}…`);
  const docs = [];
  for (const f of files) docs.push(await makeDoc(f, { inbox: true }));
  await docsPutMany(docs);
  await refreshDocs();
  UI.view = 'docs';
  render();
  toast(`${files.length} added ✓ Now tap each one to sort it`);
}

/* ---------- view ---------- */
function vDocs() {
  const years = [...new Set(DOCS.filter(inVault).map((d) => docDate(d).slice(0, 4)).filter(Boolean).concat(String(new Date().getFullYear())))].sort().reverse();
  const f = UI.docFilter;
  if (!f.year || !years.includes(f.year)) f.year = years[0];
  const inbox = DOCS.filter((d) => d.inbox).sort((a, b) => b.addedAt - a.addedAt);
  const ids = new Set(S.tx.map((t) => t.id));
  let list = DOCS.filter((d) => inVault(d) && docDate(d).startsWith(f.year));
  if (f.type === 'unlinked') list = list.filter((d) => !d.txId || !ids.has(d.txId));
  else if (f.type !== 'all') list = list.filter((d) => d.type === f.type);
  list.sort((a, b) => (docDate(a) < docDate(b) ? 1 : docDate(a) > docDate(b) ? -1 : b.addedAt - a.addedAt));
  const groups = [];
  list.forEach((d) => { const m = docDate(d).slice(0, 7), g = groups[groups.length - 1]; if (g && g.m === m) g.items.push(d); else groups.push({ m, items: [d] }); });
  const total = DOCS.reduce((s, d) => s + (d.size || 0), 0);
  return `
  <section class="card stack">
    <div class="label">Documents // invoices & receipts</div>
    <p class="note">One place for every invoice and receipt. Add PDFs from Downloads or Drive, take a photo of a paper receipt, or in Gmail open the attachment and tap <b>Share → Berix Ledger</b>.</p>
    <div class="btn-row"><button class="btn amber" data-act="docAdd">+ Add files</button><button class="btn" data-act="docCam">Photo of receipt</button></div>
    <button class="btn block" data-act="importPack">Import bills (.zip from the bill scanner)</button>
  </section>
  ${typeof reviewCardHTML === 'function' ? reviewCardHTML() : ''}
  ${inbox.length ? `<section><div class="sec-head"><span class="label">To sort // ${inbox.length} new</span></div>
    <div class="card list">${inbox.map((d) => docRow(d, true)).join('')}</div></section>` : ''}
  <div class="chips">${years.map((y) => chip(y, f.year === y, 'docYear', `data-v="${y}"`)).join('')}</div>
  <div class="chips">${[['all', 'All'], ['expense', 'Receipts / bills'], ['income', 'Invoices issued'], ['other', 'Other'], ['unlinked', 'Not linked']].map(([v, l]) => chip(l, f.type === v, 'docType', `data-v="${v}"`)).join('')}</div>
  ${groups.length ? groups.map((g) => `<div class="day-head"><span class="label">${MONTHS[Number(g.m.slice(5)) - 1]} ${g.m.slice(0, 4)}</span><span class="label">${g.items.length}</span></div><div class="card list">${g.items.map((d) => docRow(d)).join('')}</div>`).join('')
    : `<div class="card"><div class="empty">No documents for ${f.year}${f.type !== 'all' ? ' in this filter' : ''} yet.</div></div>`}
  <section class="card stack">
    <div class="label">Year-end // ${f.year}</div>
    <p class="note">One zip with every document of ${f.year} sorted into folders, plus all transactions (CSV), a list of which document belongs to which transaction, and a summary. Send it to your accountant or keep it in Drive.</p>
    <button class="btn primary block" data-act="yearPack" data-y="${f.year}">Make ${f.year} pack (.zip)</button>
  </section>
  <section class="card stack">
    <div class="label">Everything // all years</div>
    <p class="note">Every transaction and every document of every year, also the ones not sorted, waiting for review or rejected. With balances, debts and bills. For checking all of it on a computer.</p>
    <button class="btn block" data-act="exportAll">Export everything (.zip)</button>
  </section>
  <p class="label" style="text-align:center">${DOCS.filter(inVault).length} documents · ${fmtSize(total)}</p>`;
}
function docRow(d, inbox) {
  const t = d.txId ? S.tx.find((x) => x.id === d.txId) : null;
  const sub = [docDate(d) ? shortDate(docDate(d)) : '', DOC_TYPES[d.type] || '', d.amt ? fmt(d.amt) : '', inbox ? fmtSize(d.size) : ''].filter(Boolean).join(' · ');
  return `<button class="row" data-act="openDocSheet" data-id="${d.id}">
    ${docThumb(d)}
    <span class="grow"><div class="title">${esc(d.party || d.name)}</div><div class="sub">${esc(sub)}</div></span>
    ${inbox ? '<span class="tag">SORT</span>' : t ? '<span class="tag ok">LINKED</span>' : '<span class="tag">NO TX</span>'}
  </button>`;
}
function afterRenderDocs() {}

/* ---------- doc sheet ---------- */
let DS = null;
async function openDocSheet(id) {
  const d = await docGet(id);
  if (!d) return;
  DS = { id, type: d.type, txId: d.txId };
  refreshPartyList();
  const u = thumbURL(d);
  openSheet(`
    <div class="sheet-head"><h2>${d.inbox ? 'Sort document' : 'Document'}</h2><button class="icon-btn" data-act="close">✕</button></div>
    <div class="doc-preview">${u ? `<img src="${u}" alt="" data-act="viewDoc" data-id="${d.id}" />` : `<div class="thumb pdf big">PDF</div>`}
      <div class="doc-meta"><div class="title">${esc(d.name)}</div><div class="note">${fmtSize(d.size)}</div>
      <div class="btn-row" style="margin-top:8px"><button class="btn small" data-act="viewDoc" data-id="${d.id}">Open</button><button class="btn small" data-act="shareDoc" data-id="${d.id}">Share</button></div></div>
    </div>
    <div class="seg" id="dsType">${Object.entries(DOC_TYPES).map(([v, l]) => `<button data-act="dsType" data-v="${v}" class="${d.type === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="open-row" style="grid-template-columns:1fr 1fr">
      <div class="field"><span class="label">Date on invoice</span><input type="date" class="input" id="dsDate" value="${d.date || todayStr()}" /></div>
      <div class="field"><span class="label">Amount €</span><input class="input" id="dsAmt" inputmode="decimal" value="${fmtPlain(d.amt)}" placeholder="0" autocomplete="off" /></div>
    </div>
    <div class="field"><span class="label">From / to (company or person)</span><input class="input" id="dsParty" list="parties" maxlength="40" value="${esc(d.party)}" placeholder="e.g. KEDS, Client GmbH" /></div>
    <input class="input" id="dsNote" maxlength="80" value="${esc(d.note)}" placeholder="Note (optional)" />
    <div class="field"><span class="label">Transaction</span><div id="dsTx"></div></div>
    <button class="btn-save" data-act="saveDocSheet">${d.inbox ? 'Save to documents' : 'Save'}</button>
    <button class="btn danger block" data-act="delDoc" data-id="${d.id}">Delete document</button>`);
  renderDocTx();
}
function renderDocTx() {
  const el = $('#dsTx');
  if (!el) return;
  const t = DS.txId ? S.tx.find((x) => x.id === DS.txId) : null;
  if (t) {
    el.innerHTML = `<div class="card list linked-tx">${txRow(t).replace('data-act="edit"', 'data-act="noop"')}</div><button class="btn small" data-act="dsUnlink" style="margin-top:6px">Unlink</button>`;
    return;
  }
  const amt = parseMoney($('#dsAmt').value) || 0, date = $('#dsDate').value || todayStr();
  const kind = DS.type === 'income' ? 'income' : 'expense';
  const linkedIds = new Set(Object.keys(DOCS_BY_TX));
  const cands = S.tx.filter((x) => x.kind === kind && Math.abs(daysUntil(x.date) - daysUntil(date)) <= 60)
    .map((x) => ({ x, score: (amt && x.amt === amt ? 0 : 1000) + Math.abs(daysUntil(x.date) - daysUntil(date)) + (linkedIds.has(x.id) ? 500 : 0) }))
    .sort((a, b) => a.score - b.score).slice(0, 4);
  el.innerHTML = `${cands.length ? `<span class="note">Link to an existing ${kind}:</span><div class="card list">${cands.map(({ x }) => txRow(x).replace('data-act="edit"', `data-act="dsLink" data-tx="${x.id}"`)).join('')}</div>` : ''}
    <button class="btn block" data-act="dsCreateTx" style="margin-top:8px">+ Create ${kind} from this document</button>`;
}
function readDocForm(d) {
  d.type = DS.type;
  d.date = $('#dsDate').value || d.date;
  const t = DS.txId ? S.tx.find((x) => x.id === DS.txId) : null;
  d.amt = parseMoney($('#dsAmt').value) ?? (t ? t.amt : null);
  d.party = $('#dsParty').value.trim() || (t && t.party) || '';
  d.note = $('#dsNote').value.trim();
  d.txId = DS.txId || null;
  d.inbox = false;
  return d;
}
async function saveDocSheet(close = true) {
  const d = await docGet(DS.id);
  if (!d) return;
  await docPut(readDocForm(d));
  await refreshDocs();
  if (close) { closeSheet(); render(); toast('Document saved ✓'); }
}

/* ---------- viewer ---------- */
async function viewDoc(id) {
  const d = await docGet(id);
  if (!d) return;
  if (/^image\//.test(d.mime)) {
    const v = $('#viewer');
    v.innerHTML = `<img src="${thumbURL(d)}" alt="" /><div class="viewer-bar"><span>${esc(d.name)}</span><button class="btn small" data-act="shareDoc" data-id="${d.id}">Share</button><button class="btn small" data-act="closeViewer">Close</button></div>`;
    v.hidden = false;
    history.pushState({ viewer: true }, '');
  } else shareDoc(id, true);
}
function closeViewer(fromPop) {
  const v = $('#viewer');
  if (v.hidden) return;
  v.hidden = true;
  v.innerHTML = '';
  if (!fromPop && history.state && history.state.viewer) { ignorePop++; history.back(); }
}
async function shareDoc(id, open) {
  const d = await docGet(id);
  if (!d) return;
  const file = new File([d.blob], d.name, { type: d.mime });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: d.name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  if (open) { const u = URL.createObjectURL(d.blob); window.open(u, '_blank'); setTimeout(() => URL.revokeObjectURL(u), 60000); }
  else downloadFile(d.name, d.blob, d.mime);
}

/* ---------- year-end pack & full export ---------- */
/** a linked document belongs to its transaction's date; an unlinked one to the date typed on it */
function docDate(d) {
  const t = d.txId ? S.tx.find((x) => x.id === d.txId) : null;
  return (t && t.date) || d.date || '';
}
/** vault = sorted and kept; inbox = added but not sorted; pending / rejected = imported bills */
function docStatus(d) {
  if (d.inbox) return 'inbox';
  if (d.rv && typeof rvStatus === 'function') { const s = rvStatus(d); if (s !== 'accepted') return s; }
  return 'vault';
}
const PACK_FOLDER = { expense: '1 Receipts and bills', income: '2 Invoices issued', other: '3 Other', inbox: '4 Not sorted yet', pending: '5 Imported - waiting for review', rejected: '6 Imported - rejected' };
function docFolder(d) {
  const s = docStatus(d);
  if (s !== 'vault') return PACK_FOLDER[s];
  // a refund or credit note a supplier sent me is a bill, not an invoice I issued
  if (d.type === 'income' && d.rv && !d.rv.issued) return PACK_FOLDER.expense;
  return PACK_FOLDER[d.type] || PACK_FOLDER.other;
}
const DOC_STATUS_LABEL = { inbox: 'not sorted', pending: 'imported, waiting for review', rejected: 'imported, rejected' };
function docStatusLabel(d) {
  const s = docStatus(d);
  if (s !== 'vault') return DOC_STATUS_LABEL[s];
  return d.txId && S.tx.some((t) => t.id === d.txId) ? 'linked' : 'not linked';
}
/** zip entries for documents, each under folderOf(d), plus one index row per document */
function packDocs(docs, folderOf) {
  const used = new Set(), entries = [], rows = [];
  [...docs].sort((a, b) => (docDate(a) > docDate(b) ? 1 : docDate(a) < docDate(b) ? -1 : a.addedAt - b.addedAt)).forEach((d) => {
    const ext = (d.name.match(/\.[a-z0-9]{2,5}$/i) || [''])[0] || (/pdf/.test(d.mime) ? '.pdf' : /image/.test(d.mime) ? '.jpg' : '');
    const base = [docDate(d), d.party || d.name.replace(/\.[^.]+$/, ''), d.amt ? (d.amt / 100).toFixed(2) + 'EUR' : ''].filter(Boolean).map(safeName).join(' ') || 'document';
    const dir = folderOf(d);
    let path = `${dir}/${base}${ext}`;
    for (let i = 2; used.has(path); i++) path = `${dir}/${base} (${i})${ext}`;
    used.add(path);
    entries.push({ name: path, data: d.blob });
    const t = d.txId ? S.tx.find((x) => x.id === d.txId) : null;
    rows.push([path, docStatusLabel(d), docDate(d), d.type === 'income' && d.rv && !d.rv.issued ? 'Refund / credit note' : DOC_TYPES[d.type] || '', d.party || '', d.amt ? (d.amt / 100).toFixed(2) : '', d.note || '', d.name,
      t ? t.date : '', t ? txTitle(t) : '', t ? accName(t.acc) : '', t ? (t.amt / 100).toFixed(2) : '']);
  });
  return { entries, rows };
}
function docsIndexCSV(rows) {
  const q = (v) => { v = String(v ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const head = ['File in this zip', 'Status', 'Date', 'Kind', 'From / to', 'Amount EUR', 'Note', 'Original file name', 'Transaction date', 'Transaction', 'Transaction account', 'Transaction amount EUR'];
  return '﻿' + [head, ...rows].map((r) => r.map(q).join(',')).join('\r\n');
}
const eur = (c) => (c / 100).toFixed(2) + ' EUR';
function nowStamp() {
  const n = new Date(), p2 = (v) => String(v).padStart(2, '0');
  return `${n.getFullYear()}-${p2(n.getMonth() + 1)}-${p2(n.getDate())} ${p2(n.getHours())}${p2(n.getMinutes())}`;
}
function yearLines(y) {
  const st = periodStats(y), b = st.business;
  return [
    `${y} BUSINESS`, `  Income              ${eur(b.in)}`, `  Expenses            ${eur(b.out)}`, `  Profit before tax   ${eur(b.in - b.out)}`, `  Taxes paid          ${eur(b.tax)}`, `  After tax           ${eur(b.in - b.out - b.tax)}`,
    `${y} PERSONAL + CASH`, `  In                  ${eur(st.private.in)}`, `  Spent               ${eur(st.private.out)}`, '',
  ];
}
function noDocLines(tx) {
  const noDoc = tx.filter((t) => accById(t.acc)?.type === 'business' && (t.kind === 'expense' || t.kind === 'income') && !DOCS_BY_TX[t.id]);
  return [`BUSINESS TRANSACTIONS WITHOUT A DOCUMENT: ${noDoc.length}`,
    ...noDoc.map((t) => `  ${t.date}  ${t.kind.padEnd(7)}  ${(t.amt / 100).toFixed(2).padStart(10)}  ${txTitle(t)}${t.party ? ' / ' + t.party : ''}${t.note ? ' / ' + t.note : ''}`)];
}
function docCountLines(docs) {
  const c = {};
  docs.forEach((d) => { const k = docFolder(d); c[k] = (c[k] || 0) + 1; });
  return [`DOCUMENTS: ${docs.length} files`, ...Object.keys(c).sort().map((k) => `  ${k.padEnd(34)} ${c[k]}`)];
}
async function sendZip(filename, entries, what) {
  toast(`Packing ${what}…`);
  const zip = await makeZip(entries);
  const ok = await shareFile(filename, zip, 'application/zip');
  if (ok) toast(`Ready ✓ ${what} (${fmtSize(zip.size)})`);
}

async function yearPack(y) {
  toast('Building ' + y + ' pack…');
  await refreshDocs();
  const inYear = DOCS.filter((d) => docDate(d).startsWith(y));
  // sorted documents, plus ones added but not sorted yet (own folder, so nothing goes missing silently)
  const docs = inYear.filter((d) => ['vault', 'inbox'].includes(docStatus(d)));
  const waiting = inYear.filter((d) => docStatus(d) === 'pending').length;
  const unsorted = docs.filter((d) => docStatus(d) === 'inbox').length;
  const { entries, rows } = packDocs(docs, docFolder);
  const tx = S.tx.filter((t) => t.date.startsWith(y));
  const dt = debtTotals();
  const summary = [
    `BERIX LEDGER // YEAR ${y}`, `Made ${new Date().toLocaleString('en-GB')}`, '',
    ...yearLines(y),
    'DEBTS (today)', `  I owe               ${eur(dt.owe)}`, `  Owed to me          ${eur(dt.owed)}`, '',
    ...docCountLines(docs), `TRANSACTIONS: ${tx.length}`,
    ...(unsorted ? [`! ${unsorted} document(s) are not sorted yet (folder 4). Sort them in the app: Docs > To sort.`] : []),
    ...(waiting ? [`! ${waiting} imported bill(s) are still waiting for review and are NOT in this pack.`] : []),
    '', ...noDocLines(tx),
  ].join('\r\n');
  entries.push({ name: `Transactions ${y}.csv`, data: txCSV(tx) }, { name: `Documents ${y}.csv`, data: docsIndexCSV(rows) }, { name: `Summary ${y}.txt`, data: summary });
  const what = `${docs.length} document${docs.length === 1 ? '' : 's'} · ${tx.length} transaction${tx.length === 1 ? '' : 's'}`;
  await sendZip(`Berix Ledger ${y} year-end (made ${nowStamp()}).zip`, entries, what);
}

/** everything in the app: all years, every document whatever its state, and what is linked to what */
async function exportAll() {
  toast('Collecting everything…');
  await refreshDocs();
  const { entries, rows } = packDocs(DOCS, (d) => 'Documents/' + (docStatus(d) === 'vault' ? (docDate(d).slice(0, 4) || 'No date') + '/' : '') + docFolder(d));
  const bal = balances();
  const accs = accsSorted(true);
  const years = [...new Set(S.tx.map((t) => t.date.slice(0, 4)))].sort();
  const byType = (ty) => accs.filter((a) => a.type === ty).reduce((s, a) => s + (bal[a.id] || 0), 0);
  const summary = [
    'BERIX LEDGER // EVERYTHING', `Made ${new Date().toLocaleString('en-GB')} · app ${APP_VERSION}`, '',
    'ACCOUNTS (balance today)',
    ...accs.map((a) => `  ${(a.name + (a.archived ? ' (archived)' : '')).padEnd(22)} ${(TYPE_LABEL[a.type] || '').padEnd(9)} ${eur(bal[a.id] || 0).padStart(16)}`),
    `  ${'Business'.padEnd(32)} ${eur(byType('business')).padStart(16)}`, `  ${'Personal'.padEnd(32)} ${eur(byType('personal')).padStart(16)}`, `  ${'Cash'.padEnd(32)} ${eur(byType('cash')).padStart(16)}`,
    `  ${'TOTAL'.padEnd(32)} ${eur(accs.reduce((s, a) => s + (bal[a.id] || 0), 0)).padStart(16)}`,
    ...(S.settings.balStart ? [`  (balances count transactions from ${S.settings.balStart}; older ones count in reports only)`] : []), '',
    ...years.flatMap(yearLines),
    'DEBTS & LOANS',
    ...(S.debts.length ? S.debts.map((d) => { const s = debtStats(d); return `  ${d.name.padEnd(22)} ${d.dir === 'owe' ? 'I owe    ' : 'owed to me'} left ${eur(s.left)} of ${eur(s.total)}`; }) : ['  none']), '',
    'RECURRING',
    ...(S.recurring.length ? S.recurring.map((r) => `  ${recTitle(r).padEnd(22)} ${(r.amt ? eur(r.amt) : '-').padStart(14)}  ${FREQ_LABEL[r.freq] || r.freq}  next ${r.nextDue}  ${accName(r.acc)}${r.to ? ' -> ' + accName(r.to) : ''}${r.active ? '' : '  (paused)'}`) : ['  none']), '',
    ...docCountLines(DOCS), `TRANSACTIONS: ${S.tx.length}`, '',
    ...noDocLines(S.tx),
  ].join('\r\n');
  entries.push({ name: 'Transactions (all).csv', data: txCSV(S.tx) }, { name: 'Documents.csv', data: docsIndexCSV(rows) }, { name: 'Summary.txt', data: summary });
  await sendZip(`Berix Ledger everything (made ${nowStamp()}).zip`, entries, `${DOCS.length} documents · ${S.tx.length} transactions`);
}

/* ---------- full backup / restore ---------- */
async function fullBackupZip() {
  await refreshDocs();
  const meta = DOCS.map(({ blob, ...m }) => ({ ...m, file: `docs/${m.id}-${safeName(m.name) || 'file'}` }));
  const entries = [
    { name: 'ledger.json', data: JSON.stringify({ app: 'berix-ledger', version: APP_VERSION, exportedAt: new Date().toISOString(), data: S }) },
    { name: 'docs.json', data: JSON.stringify(meta) },
    ...DOCS.map((d, i) => ({ name: meta[i].file, data: d.blob })),
  ];
  return makeZip(entries);
}
async function doBackup(share) {
  try {
    toast('Preparing backup…');
    const zip = await fullBackupZip();
    const name = `berix-ledger-backup-${stamp()}.zip`;
    const ok = share ? await shareFile(name, zip, 'application/zip') : downloadFile(name, zip, 'application/zip');
    if (ok) { S.settings.lastBackupAt = Date.now(); save(); render(); toast(`Backup ready ✓ (${fmtSize(zip.size)})`); }
  } catch (e) {
    toast('Backup failed: ' + (e.message || e));
  }
}
async function jsonBackup() {
  const name = `berix-ledger-data-${stamp()}.json`;
  const ok = await shareFile(name, JSON.stringify({ app: 'berix-ledger', version: APP_VERSION, exportedAt: new Date().toISOString(), data: S }, null, 1), 'application/json');
  if (ok) { S.settings.lastBackupAt = Date.now(); save(); render(); }
}
async function importBackup(file) {
  try {
    let obj, docsMeta = null, files = null;
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    if (/\.zip$/i.test(file.name) || /zip/.test(file.type) || (head[0] === 0x50 && head[1] === 0x4b)) {
      const entries = await readZip(file);
      const byName = Object.fromEntries(entries.map((e) => [e.name, e.data]));
      if (!byName['ledger.json']) throw new Error('no ledger.json');
      const dec = new TextDecoder();
      obj = JSON.parse(dec.decode(byName['ledger.json']));
      docsMeta = byName['docs.json'] ? JSON.parse(dec.decode(byName['docs.json'])) : [];
      files = byName;
    } else {
      obj = JSON.parse(await file.text());
    }
    const d = obj && obj.data ? obj.data : obj;
    if (!d || !Array.isArray(d.accounts) || !Array.isArray(d.tx)) throw new Error('bad');
    const when = obj.exportedAt ? new Date(obj.exportedAt).toLocaleString('en-GB') : 'unknown date';
    const docNote = docsMeta ? `\n${docsMeta.length} documents (current documents will be replaced)` : '\nDocuments on this phone are kept.';
    if (!confirm(`Replace ALL current data with this backup?\n\nBackup from: ${when}\n${d.accounts.length} accounts, ${d.tx.length} transactions${docNote}`)) return;
    localStorage.setItem(KEY + '-before-restore', JSON.stringify(S));
    S = migrate(d);
    S.onboarded = true;
    save();
    if (docsMeta) {
      await docsClear();
      THUMBS.forEach((u) => URL.revokeObjectURL(u)); THUMBS.clear();
      const docs = docsMeta.filter((m) => files[m.file]).map(({ file: path, ...m }) => ({ ...m, blob: new Blob([files[path]], { type: m.mime }) }));
      await docsPutMany(docs);
    }
    await refreshDocs();
    render();
    toast('Backup restored ✓');
  } catch (e) {
    toast('That file is not a Berix Ledger backup');
  }
}

/* ---------- wiring ---------- */
VIEWS.docs = vDocs;
Object.assign(ACT, {
  docAdd: () => $('#docFiles').click(),
  docCam: () => $('#camFile').click(),
  docYear: (el) => { UI.docFilter.year = el.dataset.v; render(); },
  docType: (el) => { UI.docFilter.type = el.dataset.v; render(); },
  openDocSheet: (el) => openDocSheet(el.dataset.id),
  dsType: (el) => { DS.type = el.dataset.v; $$('#dsType button').forEach((b) => b.classList.toggle('on', b === el)); renderDocTx(); },
  dsLink: (el) => { DS.txId = el.dataset.tx; renderDocTx(); },
  dsUnlink: () => { DS.txId = null; renderDocTx(); },
  dsCreateTx: async () => {
    const d = await docGet(DS.id);
    readDocForm(d);
    await docPut(d);
    await refreshDocs();
    openTx({ mode: d.type === 'income' ? 'income' : 'expense', prefill: { amt: d.amt, date: d.date, party: d.party, note: d.note, docIds: [d.id] } });
  },
  saveDocSheet: () => saveDocSheet(),
  delDoc: async (el) => {
    if (!confirm('Delete this document from the phone?')) return;
    await docDel(el.dataset.id);
    THUMBS.delete(el.dataset.id);
    await refreshDocs();
    closeSheet(); render(); toast('Document deleted');
  },
  viewDoc: (el) => viewDoc(el.dataset.id),
  shareDoc: (el) => shareDoc(el.dataset.id),
  closeViewer: () => closeViewer(),
  unlinkDoc: async (el) => {
    F.linkDocIds = F.linkDocIds.filter((x) => x !== el.dataset.id);
    const d = await docGet(el.dataset.id);
    if (d && d.txId) { d.txId = null; await docPut(d); }
    await refreshDocs();
    renderAttList();
  },
  yearPack: (el) => yearPack(el.dataset.y),
  exportAll: () => exportAll(),
  backup: () => doBackup(true),
  download: () => doBackup(false),
  jsonBackup: () => jsonBackup(),
  import: () => $('#importFile').click(),
  noop: () => {},
});
$('#docFiles').addEventListener('change', (e) => { addDocFiles(e.target.files); e.target.value = ''; });
$('#camFile').addEventListener('change', (e) => { addDocFiles(e.target.files); e.target.value = ''; });
$('#importFile').addEventListener('change', (e) => { const f = e.target.files && e.target.files[0]; if (f) importBackup(f); e.target.value = ''; });
document.addEventListener('input', (e) => { if (e.target.id === 'dsAmt' || e.target.id === 'dsDate') renderDocTx(); });
