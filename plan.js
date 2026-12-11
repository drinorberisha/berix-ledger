/* Berix Ledger: recurring bills & income, debts & loans (the "Bills" tab). */
'use strict';

const FREQ_LABEL = { weekly: 'Weekly', monthly: 'Monthly', yearly: 'Yearly' };

/* ---------- dates ---------- */
function addPeriod(ds, freq, day) {
  const [y, m, d] = ds.split('-').map(Number);
  if (freq === 'weekly') return dateStr(new Date(y, m - 1, d + 7));
  const months = freq === 'yearly' ? 12 : 1;
  const target = new Date(y, m - 1 + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day || d, last));
  return dateStr(target);
}
function dueLabel(ds) {
  const n = daysUntil(ds);
  if (n < -1) return `Overdue ${-n} days`;
  if (n === -1) return 'Overdue 1 day';
  if (n === 0) return 'Due today';
  if (n === 1) return 'Due tomorrow';
  if (n < 14) return `In ${n} days`;
  return shortDate(ds);
}

/* ---------- recurring ---------- */
function recTitle(r) {
  if (r.name) return r.name;
  if (r.kind === 'salary') return 'Salary';
  if (r.kind === 'debt') return (debtById(r.debtId) || { name: 'Loan' }).name + ' payment';
  return r.cat || (r.kind === 'income' ? 'Income' : 'Bill');
}
function createRecurringFromTx(t, freq) {
  const day = Number(t.date.slice(8, 10));
  S.recurring.push({
    id: uid(), name: isSalary(t) ? 'Salary' : t.cat || t.party || '', kind: isSalary(t) ? 'salary' : t.kind, amt: t.amt, acc: t.acc, to: t.to || null, cat: t.cat, party: t.party || '', note: t.note || '',
    debtId: null, freq, day, nextDue: addPeriod(t.date, freq, day), active: true,
  });
}
function advanceRecurring(id) {
  const r = S.recurring.find((x) => x.id === id);
  if (r) r.nextDue = addPeriod(r.nextDue, r.freq, r.day);
}
/** occurrences of a recurring item from today to end of the current month (incl. overdue) */
function occurrencesThisMonth(r) {
  const end = dateStr(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0));
  let n = 0, d = r.nextDue;
  while (d <= end && n < 40) { n++; d = addPeriod(d, r.freq, r.day); }
  return n;
}
function upcomingHTML() {
  const due = S.recurring.filter((r) => r.active && daysUntil(r.nextDue) <= 7).sort((a, b) => (a.nextDue < b.nextDue ? -1 : 1));
  if (!due.length) return '';
  return `<section>
    <div class="sec-head"><span class="label">Upcoming // next 7 days</span><button class="link" data-act="go" data-view="plan">All bills</button></div>
    <div class="card list">${due.slice(0, 5).map(recRow).join('')}</div>
  </section>`;
}
function recRow(r) {
  const n = daysUntil(r.nextDue);
  const cls = r.kind === 'income' ? 'inc' : 'exp';
  const sign = r.kind === 'income' ? '+' : '−';
  return `<div class="row ${r.active ? '' : 'inactive'}">
    <button class="grow rec-main" data-act="editRec" data-id="${r.id}">
      <div class="title">${esc(recTitle(r))}</div>
      <div class="sub"><span class="${n < 0 && r.active ? 'exp' : ''}">${r.active ? dueLabel(r.nextDue).toUpperCase() : 'PAUSED'}</span> · ${FREQ_LABEL[r.freq].toUpperCase()} · ${esc(accName(r.acc))}${r.kind === 'salary' ? ' → ' + esc(accName(r.to)) : ''}</div>
    </button>
    <span class="amt ${cls}">${r.amt ? sign + fmt(r.amt) : '—'}</span>
    ${r.active ? `<button class="btn small ${r.kind === 'income' ? 'primary' : 'amber'}" data-act="payRec" data-id="${r.id}">${r.kind === 'income' ? 'Got it' : 'Pay'}</button>` : ''}
  </div>`;
}
function payRec(id) {
  const r = S.recurring.find((x) => x.id === id);
  if (!r) return;
  if (r.kind === 'debt') {
    const d = debtById(r.debtId);
    if (!d) return toast('The loan for this payment was deleted');
    return openDebtFlow(d.id, d.dir === 'owe' ? 'out' : 'in', { amt: r.amt, acc: r.acc, templateId: r.id, note: r.note });
  }
  openTx({ template: r });
}

let RF = null;
function openRecEditor(id, preset) {
  const r = id ? S.recurring.find((x) => x.id === id) : null;
  RF = r ? { ...r } : Object.assign({ id: null, name: '', kind: 'expense', amt: 0, acc: S.settings.lastAcc.expense || firstAcc(), to: null, cat: null, party: '', note: '', debtId: null, freq: 'monthly', day: null, nextDue: todayStr(), active: true }, preset || {});
  if (!validAcc(RF.acc)) RF.acc = firstAcc();
  openSheet(recEditorHTML(!!r));
  renderRecFields();
}
function recEditorHTML(editing) {
  return `
    <div class="sheet-head"><h2>${editing ? 'Recurring' : 'New recurring'}</h2><button class="icon-btn" data-act="close">✕</button></div>
    <div class="seg" id="rKind">${[['expense', 'Bill'], ['income', 'Income'], ['salary', 'Salary'], ['debt', 'Loan']].map(([v, l]) => `<button data-act="rKind" data-v="${v}" class="${RF.kind === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="field"><span class="label">Name</span><input class="input" id="rName" maxlength="40" value="${esc(RF.name)}" placeholder="e.g. Office rent, Adobe, Kosovo Telecom" /></div>
    <div class="field"><span class="label">Usual amount</span><input class="input big" id="rAmt" inputmode="decimal" value="${fmtPlain(RF.amt)}" placeholder="0" autocomplete="off" /><span class="note">For bills that change (electricity), put a typical amount. You confirm the real one when paying.</span></div>
    <div id="rFields" class="stack"></div>
    <div class="field"><span class="label">How often</span><div class="seg" id="rFreq">${Object.entries(FREQ_LABEL).map(([v, l]) => `<button data-act="rFreq" data-v="${v}" class="${RF.freq === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="field"><span class="label">Next due date</span><input type="date" class="input" id="rDue" value="${RF.nextDue}" /></div>
    ${editing ? `<label class="check"><input type="checkbox" id="rActive" ${RF.active ? 'checked' : ''} /> Active (uncheck to pause)</label>` : ''}
    <button class="btn-save" data-act="saveRec">${editing ? 'Save' : 'Add recurring'}</button>
    ${editing ? `<div class="btn-row"><button class="btn" data-act="skipRec">Skip next one</button><button class="btn danger" data-act="delRec">Delete</button></div>` : ''}`;
}
function renderRecFields() {
  if (RF.kind === 'salary') {
    const pick = (sel, act, ok) => accsSorted().filter(ok).map((a) => chip(a.name, sel === a.id, act, `data-id="${a.id}"`, `<span class="dot t-${a.type}"></span>`)).join('') || '<span class="note">Add that account first in Settings.</span>';
    $('#rFields').innerHTML = `<div><span class="label sm">Paid by (business)</span><div class="chips wrap">${pick(RF.acc, 'rAcc', (a) => a.type === 'business')}</div></div>
      <div><span class="label sm">Paid to (your account)</span><div class="chips wrap">${pick(RF.to, 'rTo', (a) => a.type !== 'business')}</div></div>
      <p class="note">Counts as a business expense (Salaries) and as your personal income. The money moves once.</p>`;
    return;
  }
  const accChips = accsSorted().map((a) => chip(a.name, RF.acc === a.id, 'rAcc', `data-id="${a.id}"`, `<span class="dot t-${a.type}"></span>`)).join('');
  let html = `<div><span class="label sm">${RF.kind === 'income' ? 'Paid into' : 'Paid from'}</span><div class="chips wrap">${accChips}</div></div>`;
  if (RF.kind === 'debt') {
    const owes = S.debts.filter((d) => d.dir === 'owe' || d.id === RF.debtId);
    html += `<div><span class="label sm">Which loan</span><div class="chips wrap">${owes.length ? owes.map((d) => chip(d.name, RF.debtId === d.id, 'rDebt', `data-id="${d.id}"`)).join('') : '<span class="note">Add the loan first under Debts & loans.</span>'}</div></div>`;
  } else {
    html += `<div><span class="label sm">Category</span><div class="chips two">${catsSorted(RF.kind).map((c) => chip(c, RF.cat === c, 'rCat', `data-name="${esc(c)}"`)).join('')}</div></div>`;
  }
  $('#rFields').innerHTML = html;
}
function saveRec() {
  const amt = parseMoney($('#rAmt').value) || 0;
  if (amt < 0) return toast('Amount should be positive');
  if (RF.kind === 'debt' && !RF.debtId) return toast('Pick the loan');
  if (RF.kind === 'salary' && !bizToPrivate(RF.acc, RF.to)) return toast('Pick the business account and your account');
  if (!RF.acc) return toast('Pick an account');
  const due = $('#rDue').value || todayStr();
  const r = {
    ...RF, name: $('#rName').value.trim(), amt, nextDue: due, day: Number(due.slice(8, 10)),
    active: $('#rActive') ? $('#rActive').checked : true,
    cat: RF.kind === 'debt' || RF.kind === 'salary' ? null : RF.cat, to: RF.kind === 'salary' ? RF.to : null, debtId: RF.kind === 'debt' ? RF.debtId : null,
  };
  if (!r.name && !r.cat && r.kind !== 'debt' && r.kind !== 'salary') return toast('Give it a name or pick a category');
  if (r.id) S.recurring[S.recurring.findIndex((x) => x.id === r.id)] = r;
  else { r.id = uid(); S.recurring.push(r); }
  save(); closeSheet(); render(); toast(`${recTitle(r)} · ${FREQ_LABEL[r.freq].toLowerCase()} ✓`);
}

/* ---------- debts & loans ---------- */
function debtStats(d) {
  let paid = 0, added = 0;
  S.tx.forEach((t) => {
    if (t.kind !== 'debt' || t.debtId !== d.id) return;
    const reduces = (d.dir === 'owe') !== (t.flow === 'in');
    if (reduces) paid += t.amt; else added += t.amt;
  });
  const total = (d.opening || 0) + added;
  return { paid, total, left: total - paid };
}
function debtRow(d) {
  const s = debtStats(d), pct = s.total > 0 ? Math.min(100, Math.round((s.paid / s.total) * 100)) : 0;
  const done = s.left <= 0;
  return `<button class="row debt-row" data-act="openDebt" data-id="${d.id}">
    <span class="grow">
      <div class="title">${esc(d.name)}${done ? ' <span class="tag ok">PAID OFF</span>' : ''}</div>
      <div class="sub">${d.lender === 'bank' ? 'BANK' : 'PERSON'} // ${d.dir === 'owe' ? 'I OWE' : 'OWES ME'} · ${pct}% ${d.dir === 'owe' ? 'repaid' : 'received'}</div>
      <div class="bar" style="margin-top:8px"><i class="${d.dir === 'owe' ? 'inc' : ''}" style="width:${pct}%"></i></div>
    </span>
    <span class="amt ${d.dir === 'owe' && !done ? 'exp' : done ? 'muted' : 'inc'}">${fmt(Math.max(0, s.left))}</span>
  </button>`;
}
function vPlan() {
  const recs = [...S.recurring].sort((a, b) => (a.active !== b.active ? (a.active ? -1 : 1) : a.nextDue < b.nextDue ? -1 : 1));
  let toPay = 0, toGet = 0;
  S.recurring.filter((r) => r.active && r.kind !== 'income').forEach((r) => (toPay += r.amt * occurrencesThisMonth(r)));
  S.recurring.filter((r) => r.active && r.kind === 'income').forEach((r) => (toGet += r.amt * occurrencesThisMonth(r)));
  const dt = debtTotals();
  const open = S.debts.filter((d) => debtStats(d).left > 0), closed = S.debts.filter((d) => debtStats(d).left <= 0);
  return `
  <section>
    <div class="sec-head"><span class="label">Recurring bills & income</span><button class="link" data-act="addRec">+ Add</button></div>
    ${recs.length ? `<div class="card subline"><span class="label">Rest of ${MONTHS[new Date().getMonth()]}</span><span>to pay <b class="exp">${fmt(toPay)}</b> · to receive <b class="inc">${fmt(toGet)}</b></span></div>
      <div class="card list" style="margin-top:8px">${recs.map(recRow).join('')}</div>`
      : `<div class="card empty-card"><p>Add rent, salaries, subscriptions, phone, Trust pension, loan payments… They show up on Home before they're due, and paying one takes a single tap.</p><button class="btn primary block" data-act="addRec">+ Add first recurring bill</button>
        <p class="note">Tip: when adding any expense, tap <b>↻ Once</b> to make it repeat.</p></div>`}
  </section>
  <section>
    <div class="sec-head"><span class="label">Debts & loans</span><button class="link" data-act="addDebt">+ Add</button></div>
    ${S.debts.length ? `<div class="card subline"><span>You owe <b class="exp">${fmt(dt.owe)}</b></span><span>Owed to you <b class="inc">${fmt(dt.owed)}</b></span></div>
      ${open.length ? `<div class="card list" style="margin-top:8px">${open.map(debtRow).join('')}</div>` : ''}
      ${closed.length ? `<div class="day-head"><span class="label">Paid off</span></div><div class="card list">${closed.map(debtRow).join('')}</div>` : ''}`
      : `<div class="card empty-card"><p>Track money you borrowed (bank loans, family, friends) and money people owe you. Payments come out of your accounts but are not counted as expenses.</p><button class="btn primary block" data-act="addDebt">+ Add a debt or loan</button></div>`}
  </section>`;
}

let DF = null;
function openDebtEditor(id) {
  const d = id ? debtById(id) : null;
  DF = d ? { ...d } : { id: null, name: '', dir: 'owe', lender: 'person', opening: 0, note: '', startAcc: '' };
  openSheet(`
    <div class="sheet-head"><h2>${d ? 'Edit debt' : 'New debt or loan'}</h2><button class="icon-btn" data-act="close">✕</button></div>
    <div class="seg" id="dDir">${[['owe', 'I owe'], ['owed', 'Owed to me']].map(([v, l]) => `<button data-act="dDir" data-v="${v}" class="${DF.dir === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="seg" id="dLender">${[['person', 'Person'], ['bank', 'Bank']].map(([v, l]) => `<button data-act="dLender" data-v="${v}" class="${DF.lender === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="field"><span class="label">Name</span><input class="input" id="dName" maxlength="40" value="${esc(DF.name)}" placeholder="e.g. Raiffeisen loan, Arben" /></div>
    <div class="field"><span class="label">${d ? 'Starting amount' : 'Amount still open today'}</span><input class="input big" id="dOpen" inputmode="decimal" value="${fmtPlain(DF.opening)}" placeholder="0" autocomplete="off" /></div>
    ${d ? '' : `<div class="field"><span class="label" id="dAccLabel">Is this new money that just moved?</span>
      <div class="chips wrap" id="dAcc">${chip('No, older debt', !DF.startAcc, 'dAcc', 'data-id=""')}${accsSorted().map((a) => chip(a.name, DF.startAcc === a.id, 'dAcc', `data-id="${a.id}"`, `<span class="dot t-${a.type}"></span>`)).join('')}</div>
      <span class="note">Pick an account if the money just arrived (loan) or just left (you lent it). Its balance changes, but it is not income or expense.</span></div>`}
    <div class="field"><span class="label">Note</span><input class="input" id="dNote" maxlength="80" value="${esc(DF.note)}" placeholder="Interest, end date, terms…" /></div>
    <button class="btn-save" data-act="saveDebt">${d ? 'Save' : 'Add'}</button>
    ${d ? '<button class="btn danger block" data-act="delDebt">Delete</button>' : ''}`);
}
function saveDebt() {
  const name = $('#dName').value.trim();
  if (!name) return toast('Give it a name');
  const amt = parseMoney($('#dOpen').value) || 0;
  if (amt < 0) return toast('Amount should be positive');
  const isNew = !DF.id;
  const d = { id: DF.id || uid(), name, dir: DF.dir, lender: DF.lender, note: $('#dNote').value.trim(), opening: amt, createdAt: DF.createdAt || Date.now() };
  if (isNew && DF.startAcc && amt > 0) {
    d.opening = 0;
    S.tx.push({ id: uid(), kind: 'debt', debtId: d.id, flow: d.dir === 'owe' ? 'in' : 'out', amt, acc: DF.startAcc, to: null, cat: null, note: '', date: todayStr(), createdAt: Date.now() });
  }
  if (isNew) S.debts.push(d); else S.debts[S.debts.findIndex((x) => x.id === d.id)] = d;
  save(); closeSheet(); render(); toast(name + ' saved ✓');
}
function openDebt(id) {
  const d = debtById(id);
  if (!d) return;
  const s = debtStats(d);
  const list = sortedTx().filter((t) => t.kind === 'debt' && t.debtId === id);
  const [a1, a2] = d.dir === 'owe' ? [['out', 'Pay back'], ['in', 'Borrowed more']] : [['in', 'Got repaid'], ['out', 'Lent more']];
  const rec = S.recurring.find((r) => r.kind === 'debt' && r.debtId === id);
  openSheet(`
    <div class="sheet-head"><h2>${esc(d.name)}</h2><button class="icon-btn" data-act="editDebt" data-id="${id}">Edit</button><button class="icon-btn" data-act="close">✕</button></div>
    <div class="label">${d.lender === 'bank' ? 'Bank' : 'Person'} // ${d.dir === 'owe' ? 'I owe' : 'Owes me'}</div>
    <div class="amount ${d.dir === 'owe' ? 'exp' : 'inc'}" style="text-align:left">${fmt(Math.max(0, s.left))}</div>
    <p class="note">${fmt(s.paid)} of ${fmt(s.total)} ${d.dir === 'owe' ? 'repaid' : 'received back'}${d.note ? ' · ' + esc(d.note) : ''}</p>
    <div class="btn-row">
      <button class="btn ${d.dir === 'owe' ? 'amber' : 'primary'}" data-act="debtFlow" data-id="${id}" data-flow="${a1[0]}">${a1[1]}</button>
      <button class="btn" data-act="debtFlow" data-id="${id}" data-flow="${a2[0]}">${a2[1]}</button>
    </div>
    ${d.dir === 'owe' ? (rec ? `<button class="btn block" data-act="editRec" data-id="${rec.id}">Monthly payment: ${fmt(rec.amt)} · ${dueLabel(rec.nextDue)}</button>` : `<button class="btn block" data-act="debtRec" data-id="${id}">+ Set a monthly payment reminder</button>`) : ''}
    <div class="label">History</div>
    <div class="list">${list.length ? list.map((t) => txRow(t)).join('') : '<div class="empty">No payments yet.</div>'}</div>`);
}
function openDebtFlow(debtId, flow, { editId = null, amt = 0, acc = null, templateId = null, note = '' } = {}) {
  const d = debtById(debtId);
  if (!d) return toast('Loan not found');
  const t = editId ? S.tx.find((x) => x.id === editId) : null;
  DF = { debtId, flow: t ? t.flow : flow, editId, templateId, acc: t ? t.acc : validAcc(acc) || S.settings.lastAcc.debt || firstAcc() };
  const label = debtFlowLabel({ debtId, flow: DF.flow });
  openSheet(`
    <div class="sheet-head"><h2>${esc(label)} · ${esc(d.name)}</h2>${t ? '<button class="icon-btn danger" data-act="delTx" data-id="' + t.id + '">Delete</button>' : ''}<button class="icon-btn" data-act="close">✕</button></div>
    <input class="input big" id="fAmt" inputmode="decimal" value="${fmtPlain(t ? t.amt : amt)}" placeholder="Amount" autocomplete="off" />
    <div><span class="label sm">${DF.flow === 'in' ? 'Into account' : 'From account'}</span><div class="chips wrap" id="fAcc">${accsSorted().map((a) => chip(a.name, DF.acc === a.id, 'fAcc', `data-id="${a.id}"`, `<span class="dot t-${a.type}"></span>`)).join('')}</div></div>
    <div class="meta-row"><input class="input" id="fNote" maxlength="80" placeholder="Note (optional)" value="${esc(t ? t.note : note)}" style="flex:1" /><input type="date" class="input" id="fDate" value="${t ? t.date : todayStr()}" /></div>
    <p class="note">Interest or fees? Log them separately as an expense (category "Bank fees / interest").</p>
    <button class="btn-save ${DF.flow === 'in' ? 'inc' : ''}" data-act="saveDebtFlow">${t ? 'Update' : 'Save'}</button>`);
  if (!t && !amt) setTimeout(() => $('#fAmt') && $('#fAmt').focus(), 280);
}
function saveDebtFlow() {
  const amt = parseMoney($('#fAmt').value);
  if (!amt || amt <= 0) return toast('Type the amount');
  if (!DF.acc) return toast('Pick an account');
  const prev = DF.editId ? S.tx.find((x) => x.id === DF.editId) : null;
  const t = { id: DF.editId || uid(), kind: 'debt', debtId: DF.debtId, flow: DF.flow, amt, acc: DF.acc, to: null, cat: null, note: $('#fNote').value.trim(), date: $('#fDate').value || todayStr(), createdAt: prev ? prev.createdAt : Date.now() };
  if (prev) S.tx[S.tx.indexOf(prev)] = t; else S.tx.push(t);
  S.settings.lastAcc.debt = t.acc;
  if (DF.templateId) advanceRecurring(DF.templateId);
  save(); closeSheet(); render();
  buzz(18);
  toast(`${debtFlowLabel(t)} ${fmt(amt)} · ${txTitle(t)} ✓`);
}

/* ---------- wiring ---------- */
VIEWS.plan = vPlan;
Object.assign(ACT, {
  addRec: () => openRecEditor(null),
  editRec: (el) => openRecEditor(el.dataset.id),
  payRec: (el) => payRec(el.dataset.id),
  rTo: (el) => { RF.to = el.dataset.id; renderRecFields(); },
  rKind: (el) => {
    if (el.dataset.v === 'salary') {
      if (accById(RF.acc)?.type !== 'business') RF.acc = (accsSorted().find((a) => a.type === 'business') || {}).id || RF.acc;
      if (!accById(RF.to) || accById(RF.to).type === 'business') RF.to = (accsSorted().find((a) => a.type !== 'business') || {}).id || null;
    }
    RF.kind = el.dataset.v; RF.cat = null; $$('#rKind button').forEach((b) => b.classList.toggle('on', b === el)); renderRecFields(); },
  rFreq: (el) => { RF.freq = el.dataset.v; $$('#rFreq button').forEach((b) => b.classList.toggle('on', b === el)); },
  rAcc: (el) => { RF.acc = el.dataset.id; renderRecFields(); },
  rCat: (el) => { RF.cat = RF.cat === el.dataset.name ? null : el.dataset.name; renderRecFields(); },
  rDebt: (el) => { RF.debtId = el.dataset.id; renderRecFields(); },
  saveRec: () => saveRec(),
  skipRec: () => { advanceRecurring(RF.id); save(); closeSheet(); render(); toast('Skipped. Next one: ' + dueLabel(S.recurring.find((x) => x.id === RF.id).nextDue)); },
  delRec: () => {
    if (!confirm('Delete this recurring item? Past payments stay.')) return;
    S.recurring = S.recurring.filter((x) => x.id !== RF.id);
    save(); closeSheet(); render(); toast('Deleted');
  },
  addDebt: () => openDebtEditor(null),
  editDebt: (el) => openDebtEditor(el.dataset.id),
  openDebt: (el) => openDebt(el.dataset.id),
  dDir: (el) => { DF.dir = el.dataset.v; $$('#dDir button').forEach((b) => b.classList.toggle('on', b === el)); },
  dLender: (el) => { DF.lender = el.dataset.v; $$('#dLender button').forEach((b) => b.classList.toggle('on', b === el)); },
  dAcc: (el) => { DF.startAcc = el.dataset.id; $$('#dAcc .chip').forEach((b) => b.classList.toggle('on', b === el)); },
  saveDebt: () => saveDebt(),
  delDebt: () => {
    const used = S.tx.some((t) => t.kind === 'debt' && t.debtId === DF.id);
    if (!confirm(used ? 'Delete this debt AND all its payments? Account balances will change back.' : 'Delete this debt?')) return;
    S.tx = S.tx.filter((t) => !(t.kind === 'debt' && t.debtId === DF.id));
    S.recurring = S.recurring.filter((r) => !(r.kind === 'debt' && r.debtId === DF.id));
    S.debts = S.debts.filter((x) => x.id !== DF.id);
    save(); closeSheet(); render(); toast('Deleted');
  },
  debtFlow: (el) => openDebtFlow(el.dataset.id, el.dataset.flow),
  fAcc: (el) => { DF.acc = el.dataset.id; $$('#fAcc .chip').forEach((b) => b.classList.toggle('on', b === el)); },
  saveDebtFlow: () => saveDebtFlow(),
  debtRec: (el) => {
    const d = debtById(el.dataset.id);
    const next = new Date(); next.setMonth(next.getMonth() + 1);
    openRecEditor(null, { kind: 'debt', debtId: d.id, name: d.name + ' payment', nextDue: dateStr(next), acc: S.settings.lastAcc.debt || firstAcc() });
  },
});
