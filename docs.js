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
    if (d) { Object.assign(d, { txId: t.id, inbox: false, amt: d.amt || t.amt, party: d.party || t.party || '' }); await docPut(d); }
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
  const years = [...new Set(DOCS.filter(inVault).map((d) => (d.date || '').slice(0, 4)).filter(Boolean).concat(String(new Date().getFullYear())))].sort().reverse();
  const f = UI.docFilter;
  if (!f.year || !years.includes(f.year)) f.year = years[0];
  const inbox = DOCS.filter((d) => d.inbox).sort((a, b) => b.addedAt - a.addedAt);
  const ids = new Set(S.tx.map((t) => t.id));
  let list = DOCS.filter((d) => inVault(d) && (d.date || '').startsWith(f.year));
  if (f.type === 'unlinked') list = list.filter((d) => !d.txId || !ids.has(d.txId));
  else if (f.type !== 'all') list = list.filter((d) => d.type === f.type);
  list.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.addedAt - a.addedAt));
  const groups = [];
  list.forEach((d) => { const m = d.date.slice(0, 7), g = groups[groups.length - 1]; if (g && g.m === m) g.items.push(d); else groups.push({ m, items: [d] }); });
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
    <p class="note">One zip with every document of ${f.year} sorted into folders, plus all transactions (CSV) and a summary. Send it to your accountant or keep it in Drive.</p>
    <button class="btn primary block" data-act="yearPack" data-y="${f.year}">Make ${f.year} pack (.zip)</button>
  </section>
  <p class="label" style="text-align:center">${DOCS.filter(inVault).length} documents · ${fmtSize(total)}</p>`;
}
function docRow(d, inbox) {
  const t = d.txId ? S.tx.find((x) => x.id === d.txId) : null;
  const sub = [d.date ? shortDate(d.date) : '', DOC_TYPES[d.type] || '', d.amt ? fmt(d.amt) : '', inbox ? fmtSize(d.size) : ''].filter(Boolean).join(' · ');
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

/* ---------- year-end pack ---------- */
async function yearPack(y) {
  toast('Building ' + y + ' pack…');
  await refreshDocs();
  const docs = DOCS.filter((d) => (d.date || '').startsWith(y) && inVault(d));
  const folder = { expense: '1 Receipts and bills', income: '2 Invoices issued', other: '3 Other' };
  const entries = docs.map((d) => {
    const ext = (d.name.match(/\.[a-z0-9]{2,5}$/i) || [''])[0] || (/pdf/.test(d.mime) ? '.pdf' : /image/.test(d.mime) ? '.jpg' : '');
    const base = [d.date, d.party || d.name.replace(/\.[^.]+$/, ''), d.amt ? (d.amt / 100).toFixed(2) + 'EUR' : ''].filter(Boolean).map(safeName).join(' ');
    return { name: `${folder[d.type] || folder.other}/${base}${ext}`, data: d.blob };
  });
  const tx = S.tx.filter((t) => t.date.startsWith(y));
  const st = periodStats(y), b = st.business;
  const noDoc = tx.filter((t) => accById(t.acc)?.type === 'business' && (t.kind === 'expense' || t.kind === 'income') && !DOCS_BY_TX[t.id]);
  const dt = debtTotals();
  const e = (c) => (c / 100).toFixed(2) + ' EUR';
  const summary = [
    `BERIX LEDGER // YEAR ${y}`, `Made ${new Date().toLocaleString('en-GB')}`, '',
    'BUSINESS', `  Income              ${e(b.in)}`, `  Expenses            ${e(b.out)}`, `  Profit before tax   ${e(b.in - b.out)}`, `  Taxes paid          ${e(b.tax)}`, `  After tax           ${e(b.in - b.out - b.tax)}`, '',
    'PERSONAL + CASH', `  In                  ${e(st.private.in)}`, `  Spent               ${e(st.private.out)}`, '',
    'DEBTS (today)', `  I owe               ${e(dt.owe)}`, `  Owed to me          ${e(dt.owed)}`, '',
    `DOCUMENTS: ${docs.length} files   TRANSACTIONS: ${tx.length}`, `BUSINESS TRANSACTIONS WITHOUT A DOCUMENT: ${noDoc.length}`,
    ...noDoc.map((t) => `  ${t.date}  ${t.kind.padEnd(7)}  ${(t.amt / 100).toFixed(2).padStart(10)}  ${txTitle(t)}${t.party ? ' / ' + t.party : ''}${t.note ? ' / ' + t.note : ''}`),
  ].join('\r\n');
  entries.push({ name: `Transactions ${y}.csv`, data: txCSV(tx) }, { name: `Summary ${y}.txt`, data: summary });
  const zip = await makeZip(entries);
  // date + time in the name, so a new pack is never mistaken for an older one with the same name
  const n = new Date(), p2 = (v) => String(v).padStart(2, '0');
  const made = `${n.getFullYear()}-${p2(n.getMonth() + 1)}-${p2(n.getDate())} ${p2(n.getHours())}${p2(n.getMinutes())}`;
  const what = `${docs.length} document${docs.length === 1 ? '' : 's'} \u00B7 ${tx.length} transaction${tx.length === 1 ? '' : 's'}`;
  toast(`${y} pack: ${what}`);
  const ok = await shareFile(`Berix Ledger ${y} year-end (made ${made}).zip`, zip, 'application/zip');
  if (ok) toast(`${y} pack ready \u2713 ${what}`);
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
