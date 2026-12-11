/* Berix Ledger: import scanned bills (berix-import.zip from tools/make_import_pack.py) and review them.
   Each imported file is a document with an `rv` record. It stays out of the Docs vault until accepted.
   Status: rejected (rv.rejected) / accepted (linked to a transaction) / pending (anything else). */
'use strict';

UI.review = 'pending';
let IMP = null;

// No `accept` filter: Android pickers grey out zips that the file provider labels with another type.
// Several files may be picked: the unzipped pack (berix-import.json + the PDFs) works too.
const packInput = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
document.body.appendChild(packInput);
packInput.addEventListener('change', (e) => { const files = [...(e.target.files || [])]; if (files.length) readPack(files); e.target.value = ''; });
const baseName = (p) => String(p).split('/').pop();
async function isZipFile(f) {
  const b = new Uint8Array(await f.slice(0, 2).arrayBuffer());
  return b[0] === 0x50 && b[1] === 0x4b; // "PK"
}

function rvStatus(d) {
  if (d.rv.rejected) return 'rejected';
  return d.txId && S.tx.some((t) => t.id === d.txId) ? 'accepted' : 'pending';
}
function reviewCounts() {
  const c = { pending: 0, accepted: 0, rejected: 0, all: 0 };
  DOCS.forEach((d) => { if (d.rv) { c[rvStatus(d)]++; c.all++; } });
  return c;
}
const rvByImport = (importId) => DOCS.find((d) => d.rv && d.rv.importId === importId);

/* ---------- reading the pack ---------- */
async function readPack(files) {
  let entries;
  if (files.length === 1 && (await isZipFile(files[0]))) {
    toast('Opening ' + files[0].name + '\u2026');
    try { entries = await readZip(files[0]); } catch (e) { return toast('Could not open that zip file'); }
  } else {
    if (!files.some((f) => f.name === 'berix-import.json')) {
      return toast(files.length === 1 ? 'Pick berix-import.zip, or all the unzipped files together' : 'Select berix-import.json together with the PDFs');
    }
    toast('Reading ' + files.length + ' files\u2026');
    entries = await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) })));
  }
  const byName = {};
  entries.forEach((e) => { byName[e.name] = e.data; byName[baseName(e.name)] = byName[baseName(e.name)] || e.data; });
  if (!byName['berix-import.json']) return toast(byName['ledger.json'] ? 'That is a backup: restore it in Settings' : 'No bill list (berix-import.json) in this zip');
  let ix;
  try { ix = JSON.parse(new TextDecoder().decode(byName['berix-import.json'])); } catch (e) { return toast('The bill list in this zip is damaged'); }
  if (ix.format !== 'berix-bills' || !Array.isArray(ix.items)) return toast('This zip is not a Berix bill import');
  await refreshDocs();
  const have = new Set(DOCS.filter((d) => d.rv).map((d) => d.rv.importId));
  const fresh = ix.items.filter((i) => !have.has(i.id));
  const items = fresh.filter((i) => byName[i.file] || byName[baseName(i.file)]);
  const skipped = ix.items.length - fresh.length, missing = fresh.length - items.length;
  if (!items.length) return toast(missing ? `The PDFs are missing: select berix-import.json and the PDFs together` : skipped ? `All ${skipped} bills were imported before` : 'No bills in this zip');
  if (missing) toast(`${missing} PDF${missing > 1 ? 's were' : ' was'} not found and will be skipped`);
  const map = {};
  [...new Set(items.map((i) => i.account))].forEach((email) => { map[email] = guessAcc(email); });
  IMP = { items, files: byName, skipped, map };
  openImportSheet();
}
function guessAcc(email) {
  const saved = (S.importMap || {})[email];
  if (saved && accById(saved)) return saved;
  const accs = accsSorted();
  const user = (email || '').split('@')[0].toLowerCase();
  const byName = accs.find((a) => a.type === 'business' && a.name.toLowerCase().split(/\W+/).some((w) => w.length > 3 && user.includes(w)));
  const biz = accs.find((a) => a.type === 'business');
  if (byName) return byName.id;
  if (biz && /business|company|systems|llc|shpk|office|work/.test(user)) return biz.id;
  return (accs.find((a) => a.type === 'personal') || accs[0] || {}).id;
}
function guessStart() {
  const all = S.tx.flatMap((t) => [t.date, dateStr(new Date(t.createdAt))]).filter(Boolean).sort();
  return all[0] || todayStr();
}
function openImportSheet() {
  const emails = Object.keys(IMP.map);
  const count = (e) => IMP.items.filter((i) => i.account === e).length;
  const dups = IMP.items.filter((i) => i.dupOf).length, inc = IMP.items.filter((i) => i.kind === 'income').length;
  const start = S.settings.balStart || guessStart();
  const dates = IMP.items.map((i) => i.date).filter(Boolean).sort();
  const before = dates.filter((d) => d < start).length;
  openSheet(`
    <div class="sheet-head"><h2>Import ${IMP.items.length} bills</h2><button class="icon-btn" data-act="close">✕</button></div>
    <p class="note">${dates.length ? `${shortDate(dates[0])} to ${shortDate(dates[dates.length - 1])}. ` : ''}${dups} marked as likely duplicates, ${inc} look like income.${IMP.skipped ? ` ${IMP.skipped} already imported earlier are skipped.` : ''} Nothing is added to your money until you accept it.</p>
    ${emails.map((e) => `<div class="field"><span class="label">Bills from ${esc(e)} (${count(e)}) go to</span>
      <div class="chips wrap">${accsSorted().map((a) => `<button class="chip ${IMP.map[e] === a.id ? 'on' : ''}" data-act="impAcc" data-email="${esc(e)}" data-id="${a.id}">${esc(a.name)}</button>`).join('')}</div></div>`).join('')}
    <div class="field"><span class="label">Balances start on</span><input type="date" class="input" id="impStart" value="${start}" /></div>
    <p class="note" id="impStartNote">${startNote(before)}</p>
    <button class="btn-save" data-act="doImport">Import for review</button>`);
}
function startNote(before) {
  return `The day you typed your starting balances. ${before} bill${before === 1 ? '' : 's'} dated before it will count in Reports and profit but will not lower your balances (you already paid them).`;
}
async function doImport() {
  const start = $('#impStart').value || null;
  S.settings.balStart = start;
  S.importMap = Object.assign(S.importMap || {}, IMP.map);
  save();
  const now = Date.now();
  const docs = IMP.items.map((i) => {
    const data = IMP.files[i.file] || IMP.files[baseName(i.file)];
    const mime = /\.pdf$/i.test(i.name) ? 'application/pdf' : /\.png$/i.test(i.name) ? 'image/png' : /\.jpe?g$/i.test(i.name) ? 'image/jpeg' : 'application/octet-stream';
    return {
      id: uid(), name: i.name, mime, size: data.length, blob: new Blob([data], { type: mime }),
      addedAt: now, date: i.date || '', type: i.kind, party: i.short || i.vendor || '', amt: i.eur ?? null, note: '', txId: null, inbox: false,
      rv: {
        importId: i.id, title: i.title, desc: i.desc, kind: i.kind, cat: i.cat, email: i.account,
        acc: (i.issued && accById(IMP.map[i.account])?.type !== 'business' ? (accsSorted().find((a) => a.type === 'business') || {}).id : IMP.map[i.account]) || null,
        cur: i.currency || 'EUR', orig: i.amount != null ? Math.round(i.amount * 100) : null, rate: i.rate, rateDate: i.rateDate, eur: i.eur ?? null,
        dupOf: i.dupOf, dupWhy: i.dupWhy, paid: i.paid, docKind: i.docKind, issued: !!i.issued, item: i.item || '', invNo: i.invNo || '',
        rejected: false, importedAt: now,
      },
    };
  });
  closeSheet();
  toast('Saving ' + docs.length + ' bills…');
  await docsPutMany(docs);
  IMP = null;
  await refreshDocs();
  UI.review = 'pending';
  go('review');
  toast(`${docs.length} bills ready to review ✓`);
}

/* ---------- review screen ---------- */
function vReview() {
  const c = reviewCounts(), mode = UI.review;
  const list = DOCS.filter((d) => d.rv && rvStatus(d) === mode)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.rv.dupOf ? 1 : 0) - (b.rv.dupOf ? 1 : 0) || a.rv.title.localeCompare(b.rv.title)));
  const dupsPending = mode === 'pending' ? list.filter((d) => d.rv.dupOf && (() => { const p = rvByImport(d.rv.dupOf); return p && rvStatus(p) !== 'rejected'; })()) : [];
  const body = !list.length
    ? `<div class="card"><div class="empty">${mode === 'pending' ? (c.all ? 'All done: nothing left to review.' : 'No imported bills yet.') : 'Nothing here.'}</div></div>`
    : list.map((d) => (mode === 'pending' ? rvCard(d) : mode === 'accepted' ? rvAcceptedRow(d) : rvRejectedRow(d))).join('');
  return `
  <div class="sec-head"><span class="label">Imported bills // review</span><button class="link" data-act="importPack">Import more</button></div>
  <div class="seg">${[['pending', 'To review'], ['accepted', 'Accepted'], ['rejected', 'Rejected']].map(([v, l]) => `<button class="${mode === v ? 'on' : ''}" data-act="rvMode" data-v="${v}">${l} ${c[v]}</button>`).join('')}</div>
  ${mode === 'pending' && list.length ? `<p class="note">Accept adds it as an expense or income in the account shown, with the PDF attached. Reject keeps it out of your numbers.${S.settings.balStart ? ` Bills before ${shortDate(S.settings.balStart)} count in Reports only.` : ''}</p>` : ''}
  ${dupsPending.length ? `<button class="btn block" data-act="rvRejectDups">Reject the ${dupsPending.length} marked duplicates</button>` : ''}
  ${mode === 'rejected' && list.length ? `<button class="btn danger block" data-act="rvPurge">Delete the ${list.length} rejected files from this phone</button>` : ''}
  ${body}`;
}
function rvTags(d) {
  const rv = d.rv, t = [];
  if (rv.kind === 'income') t.push('<span class="tag ok">INCOME</span>');
  if (rv.paid === 'paid') t.push('<span class="tag ok">PAID</span>');
  else if (rv.paid === 'due') t.push('<span class="tag">AMOUNT DUE</span>');
  if (rv.dupOf) t.push('<span class="tag warn">DUPLICATE?</span>');
  if (S.settings.balStart && d.date && d.date < S.settings.balStart) t.push('<span class="tag">REPORT ONLY</span>');
  return t.join(' ');
}
function rvCard(d) {
  const rv = d.rv;
  const cats = [...S.cats[rv.kind]];
  if (rv.cat && !cats.includes(rv.cat)) cats.unshift(rv.cat);
  const prim = rv.dupOf ? rvByImport(rv.dupOf) : null;
  const fx = rv.cur && rv.cur !== 'EUR' && rv.orig != null
    ? `<p class="note">${esc(fmtCur(rv.orig, rv.cur))}${rv.rate ? ` at the ECB rate of ${esc(shortDate(rv.rateDate))} (${rv.rate})` : ': type what your bank charged in €'}. Change it to the exact bank amount if you know it.</p>` : '';
  return `<div class="card rv-card" data-id="${d.id}">
    <div class="rv-head"><b>${esc(rv.title)}</b></div>
    <div class="rv-tags">${rvTags(d)} <span class="label">${esc((rv.email || '').split('@')[0])}</span></div>
    <p class="note">${esc(rv.desc)}</p>
    ${prim ? `<p class="note rv-dup">Same payment as <b>${esc(prim.rv.title)}</b> (${esc(rv.dupWhy || 'similar')}), which is ${rvStatus(prim) === 'accepted' ? 'already accepted' : rvStatus(prim) === 'rejected' ? 'rejected' : 'also waiting'}. Usually you keep one and reject the other.</p>` : ''}
    <div class="seg small">${['expense', 'income'].map((k) => `<button class="${rv.kind === k ? 'on' : ''}" data-act="rvKind" data-id="${d.id}" data-v="${k}">${k === 'expense' ? 'Expense' : 'Income'}</button>`).join('')}</div>
    <div class="rv-grid">
      <select class="input" data-f="acc" aria-label="Account">${rv.acc && accById(rv.acc) ? '' : '<option value="">Account…</option>'}${accsSorted().map((a) => `<option value="${a.id}" ${a.id === rv.acc ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      <select class="input" data-f="cat" aria-label="Category">${cats.map((c) => `<option ${c === rv.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <input class="input ${rv.eur > 0 ? '' : 'bad'}" data-f="amt" inputmode="decimal" value="${rv.eur ? fmtPlain(rv.eur) : ''}" placeholder="€ amount" autocomplete="off" aria-label="Amount in euro" />
      <input type="date" class="input ${d.date ? '' : 'bad'}" data-f="date" value="${d.date || ''}" aria-label="Date" />
    </div>
    ${fx}
    <div class="btn-row rv-actions">
      <button class="btn small" data-act="viewDoc" data-id="${d.id}">PDF</button>
      <button class="btn small" data-act="rvReject" data-id="${d.id}">Reject</button>
      <button class="btn small amber" data-act="rvAccept" data-id="${d.id}">Accept</button>
    </div>
  </div>`;
}
function rvAcceptedRow(d) {
  const t = S.tx.find((x) => x.id === d.txId);
  return `<div class="card rv-card done"><div class="list">${txRow(t)}</div>
    <div class="btn-row rv-actions"><span class="label grow">${esc(d.rv.title)}</span><button class="btn small" data-act="viewDoc" data-id="${d.id}">PDF</button><button class="btn small" data-act="rvUndo" data-id="${d.id}">Undo</button></div></div>`;
}
function rvRejectedRow(d) {
  return `<div class="card rv-card done"><div class="rv-head"><b>${esc(d.rv.title)}</b></div><p class="note">${esc(d.rv.desc)}</p>
    <div class="btn-row rv-actions"><button class="btn small" data-act="viewDoc" data-id="${d.id}">PDF</button><button class="btn small" data-act="rvRestore" data-id="${d.id}">Restore</button></div></div>`;
}
function reviewCardHTML() {
  const c = reviewCounts();
  if (!c.all) return '';
  return `<button class="card banner" data-act="go" data-view="review"><p><b>Imported bills:</b> ${c.pending} to review · ${c.accepted} accepted · ${c.rejected} rejected</p><span class="link">Review</span></button>`;
}

/* ---------- actions ---------- */
const docById = (id) => DOCS.find((d) => d.id === id);
function shakeCard(id, msg, field) {
  const card = $(`.rv-card[data-id="${id}"]`);
  if (card) { card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); if (field) { const f = card.querySelector(`[data-f="${field}"]`); if (f) { f.classList.add('bad'); f.focus(); } } }
  buzz([20, 40, 20]);
  toast(msg);
}
async function rvAccept(id) {
  const d = docById(id);
  if (!d) return;
  const rv = d.rv;
  if (!(rv.eur > 0)) return shakeCard(id, 'Type the amount in euro first', 'amt');
  if (!d.date) return shakeCard(id, 'Pick the date first', 'date');
  if (!rv.acc || !accById(rv.acc)) return shakeCard(id, 'Pick an account first', 'acc');
  {
    const prim = rv.dupOf ? rvByImport(rv.dupOf) : null;
    const twin = DOCS.find((x) => x.rv && x !== d && rvStatus(x) === 'accepted' && (x.rv.dupOf === rv.importId || x.rv.importId === rv.dupOf));
    if ((prim && rvStatus(prim) === 'accepted') || twin) {
      const other = twin || prim;
      if (!confirm(`This looks like the same payment as "${other.rv.title}", which you already accepted.\n\nAccept this one too? (It would count twice.)`)) return;
    }
    const linked = new Set(Object.keys(DOCS_BY_TX));
    const tol = Math.max(100, Math.round(rv.eur * 0.03));
    const match = S.tx.find((t) => t.kind === rv.kind && !linked.has(t.id) && Math.abs(t.amt - rv.eur) <= tol && Math.abs(daysUntil(t.date) - daysUntil(d.date)) <= 5);
    if (match) return openMatchSheet(d, match);
  }
  await createFromDoc(d);
}
function openMatchSheet(d, t) {
  openSheet(`
    <div class="sheet-head"><h2>Already in your list?</h2><button class="icon-btn" data-act="close">✕</button></div>
    <p class="note">You already have a similar ${t.kind} around that date. If it is the same payment, link the bill to it instead of adding it again.</p>
    <div class="card list">${txRow(t).replace('data-act="edit"', 'data-act="noop"')}</div>
    <p class="note">Bill: <b>${esc(d.rv.title)}</b> · ${fmt(d.rv.eur)}</p>
    <button class="btn-save" data-act="rvLink" data-id="${d.id}" data-tx="${t.id}">Same payment: link the bill to it</button>
    <button class="btn block" data-act="rvAddNew" data-id="${d.id}">Different payment: add as new</button>`);
}
async function linkToTx(d, txId) {
  d.txId = txId; d.type = d.rv.kind;
  await docPut(d);
  await refreshDocs();
  closeSheet(); render();
  toast('Bill linked to the existing ' + d.rv.kind + ' ✓', () => rvUndo(d.id, true));
}
async function createFromDoc(d) {
  const rv = d.rv;
  const list = S.cats[rv.kind];
  const cat = list.includes(rv.cat) ? rv.cat : list.includes('Other') ? 'Other' : list[0];
  const t = {
    id: uid(), kind: rv.kind, amt: rv.eur, acc: rv.acc, to: null, cat,
    party: d.party || '', note: rv.item || rv.docKind || '',
    fx: rv.cur && rv.cur !== 'EUR' && rv.orig ? { cur: rv.cur, amt: rv.orig } : null,
    date: d.date, createdAt: Date.now(), src: 'import',
  };
  S.tx.push(t);
  S.usage[t.kind + ':' + t.cat] = (S.usage[t.kind + ':' + t.cat] || 0) + 1;
  save();
  d.txId = t.id; d.type = t.kind; d.amt = t.amt;
  await docPut(d);
  await refreshDocs();
  closeSheet(); render(); buzz(18);
  const reportOnly = S.settings.balStart && t.date < S.settings.balStart;
  toast(`Accepted · ${fmt(t.amt)} · ${accName(t.acc)}${reportOnly ? ' · reports only' : ''} ✓`, () => rvUndo(d.id, true));
}
async function rvUndo(id, quiet) {
  await refreshDocs();
  const d = docById(id);
  if (!d) return;
  const t = S.tx.find((x) => x.id === d.txId);
  if (t && t.src === 'import' && (DOCS_BY_TX[t.id] || []).length <= 1) { S.tx = S.tx.filter((x) => x !== t); save(); }
  d.txId = null;
  await docPut(d);
  await refreshDocs();
  render();
  if (!quiet) toast('Moved back to review');
}
async function rvSetRejected(ids, rejected) {
  for (const id of ids) { const d = docById(id); if (d) { d.rv.rejected = rejected; await docPut(d); } }
  await refreshDocs();
  render();
}

Object.assign(ACT, {
  importPack: () => packInput.click(),
  impAcc: (el) => {
    IMP.map[el.dataset.email] = el.dataset.id;
    $$(`[data-act="impAcc"][data-email="${CSS.escape(el.dataset.email)}"]`).forEach((b) => b.classList.toggle('on', b === el));
  },
  doImport: () => doImport(),
  rvMode: (el) => { UI.review = el.dataset.v; render(); },
  rvKind: async (el) => {
    const d = docById(el.dataset.id);
    if (!d || d.rv.kind === el.dataset.v) return;
    d.rv['cat_' + d.rv.kind] = d.rv.cat;
    d.rv.kind = el.dataset.v; d.type = d.rv.kind;
    d.rv.cat = d.rv['cat_' + d.rv.kind] || (d.rv.kind === 'income' ? (d.rv.issued ? 'Client payment' : 'Refund') : 'Other');
    await docPut(d); render();
  },
  rvAccept: (el) => rvAccept(el.dataset.id),
  rvAddNew: (el) => { const d = docById(el.dataset.id); if (d) createFromDoc(d); },
  rvLink: (el) => { const d = docById(el.dataset.id); if (d) linkToTx(d, el.dataset.tx); },
  rvReject: (el) => {
    const id = el.dataset.id;
    rvSetRejected([id], true).then(() => toast('Rejected', () => rvSetRejected([id], false)));
  },
  rvRestore: (el) => rvSetRejected([el.dataset.id], false).then(() => toast('Back in review')),
  rvUndo: (el) => rvUndo(el.dataset.id),
  rvRejectDups: () => {
    const ids = DOCS.filter((d) => d.rv && rvStatus(d) === 'pending' && d.rv.dupOf && (() => { const p = rvByImport(d.rv.dupOf); return p && rvStatus(p) !== 'rejected'; })()).map((d) => d.id);
    if (!ids.length || !confirm(`Reject ${ids.length} bills marked as likely duplicates?\n\nThe first copy of each payment stays in review. You can restore any of them from Rejected.`)) return;
    rvSetRejected(ids, true).then(() => toast(`${ids.length} duplicates rejected`, () => rvSetRejected(ids, false)));
  },
  rvPurge: async () => {
    const ids = DOCS.filter((d) => d.rv && rvStatus(d) === 'rejected').map((d) => d.id);
    if (!ids.length || !confirm(`Delete ${ids.length} rejected bills from this phone?\n\nThis cannot be undone. If you import the same zip again they will come back for review.`)) return;
    for (const id of ids) { await docDel(id); THUMBS.delete(id); }
    await refreshDocs(); render(); toast(ids.length + ' files deleted');
  },
});
VIEWS.review = vReview;

document.addEventListener('change', async (e) => {
  if (e.target.id === 'impStart') {
    const v = e.target.value || '';
    const n = IMP ? IMP.items.filter((i) => i.date && v && i.date < v).length : 0;
    const note = $('#impStartNote'); if (note) note.textContent = startNote(n);
    return;
  }
  const el = e.target.closest && e.target.closest('.rv-card [data-f]');
  if (!el) return;
  const d = docById(el.closest('.rv-card').dataset.id);
  if (!d) return;
  const f = el.dataset.f;
  if (f === 'acc') d.rv.acc = el.value || null;
  else if (f === 'cat') d.rv.cat = el.value;
  else if (f === 'amt') { const v = parseMoney(el.value); d.rv.eur = v > 0 ? v : null; d.amt = d.rv.eur; el.classList.toggle('bad', !(v > 0)); }
  else if (f === 'date') { d.date = el.value; el.classList.toggle('bad', !el.value); }
  else return;
  if (f !== 'amt' && f !== 'date') el.classList.remove('bad');
  await docPut(d);
});
