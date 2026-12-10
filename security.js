/* Berix Ledger: PIN lock, delete-all, boot. */
'use strict';

/* ---------- PIN lock ----------
   The PIN is a privacy screen: it keeps people holding your phone out of the app.
   Only a salted SHA-256 hash is stored. */
const LOCK = { entry: '', fails: 0, until: 0, hiddenAt: 0 };
const LOGO_SVG = $('.brand svg').outerHTML;

function lockPadHTML(title, sub) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'];
  return `<div class="lock-inner">
    <div class="lock-logo">${LOGO_SVG}</div>
    <div class="lock-title">${title}</div>
    <div class="label lock-sub" id="pinSub">${sub || ''}</div>
    <div class="pin-dots" id="pinDots">${'<i></i>'.repeat(4)}</div>
    <div class="pinpad">${keys.map((k) => k ? `<button data-act="pinKey" data-k="${k}">${k === 'back' ? '⌫' : k}</button>` : '<span></span>').join('')}</div>
  </div>`;
}
function paintDots(n) { $$('#pinDots i').forEach((d, i) => d.classList.toggle('on', i < n)); }
function lock() {
  if (!S.settings.pinHash) return;
  document.documentElement.classList.add('locked');
  LOCK.entry = '';
  LOCK.mode = 'unlock';
  $('#lock').innerHTML = lockPadHTML('Berix Ledger', 'Enter your PIN') + '<button class="link lock-forgot" data-act="forgotPin">Forgot PIN?</button>';
}
function unlock() {
  document.documentElement.classList.remove('locked');
  $('#lock').innerHTML = '';
  LOCK.fails = 0;
  runPendingIntent();
}
async function pinKey(k) {
  const target = LOCK.mode === 'unlock' ? $('#lock') : $('#sheet');
  if (!target) return;
  if (Date.now() < LOCK.until) { $('#pinSub').textContent = `Too many tries. Wait ${Math.ceil((LOCK.until - Date.now()) / 1000)}s`; return; }
  if (k === 'back') LOCK.entry = LOCK.entry.slice(0, -1);
  else if (LOCK.entry.length < 4) LOCK.entry += k;
  buzz(6);
  paintDots(LOCK.entry.length);
  if (LOCK.entry.length < 4) return;
  const pin = LOCK.entry;
  LOCK.entry = '';
  if (LOCK.mode === 'unlock') {
    const ok = (await sha256(S.settings.pinSalt + pin)) === S.settings.pinHash;
    if (ok) return unlock();
    LOCK.fails++;
    if (LOCK.fails >= 5) { LOCK.until = Date.now() + 30000; LOCK.fails = 0; }
    failPin('Wrong PIN');
  } else if (LOCK.mode === 'set1') {
    LOCK.first = pin; LOCK.mode = 'set2';
    $('#pinSub').textContent = 'Type it again to confirm';
    paintDots(0);
  } else if (LOCK.mode === 'set2') {
    if (pin !== LOCK.first) { LOCK.mode = 'set1'; return failPin('PINs did not match. Start again'); }
    const salt = uid();
    S.settings.pinSalt = salt;
    S.settings.pinHash = await sha256(salt + pin);
    save(); closeSheet(); render(); toast('PIN set ✓ Do not forget it');
  }
}
function failPin(msg) {
  const box = LOCK.mode === 'unlock' ? $('#lock') : $('#sheet');
  buzz([30, 50, 30]);
  box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake');
  $('#pinSub').textContent = msg;
  setTimeout(() => paintDots(0), 150);
}
function openSetPin() {
  LOCK.mode = 'set1'; LOCK.entry = '';
  openSheet(`<div class="sheet-head"><h2>${S.settings.pinHash ? 'Change PIN' : 'Set PIN'}</h2><button class="icon-btn" data-act="close">✕</button></div>
    ${lockPadHTML('', 'Choose 4 digits')}
    <p class="note">There is no way to recover a forgotten PIN except deleting the app data. Keep a backup.</p>`);
}
function lockKey(e) {
  if (/^[0-9]$/.test(e.key)) pinKey(e.key);
  else if (e.key === 'Backspace') pinKey('back');
}
document.addEventListener('visibilitychange', () => {
  if (!S.settings.pinHash) return;
  if (document.hidden) LOCK.hiddenAt = Date.now();
  else if (LOCK.hiddenAt && Date.now() - LOCK.hiddenAt >= (S.settings.lockAfter || 0) * 1000) { closeSheet(); closeViewer(); lock(); }
});

async function wipeAll() {
  localStorage.removeItem(KEY);
  try { await docsClear(); } catch (e) {}
  THUMBS.clear();
  S = defaultState();
  DOCS = []; DOCS_BY_TX = {};
  UI.view = 'home';
  document.documentElement.classList.remove('locked');
  $('#lock').innerHTML = '';
  render();
  openOpenings(true);
}

Object.assign(ACT, {
  pinKey: (el) => pinKey(el.dataset.k),
  setPin: () => openSetPin(),
  removePin: () => {
    if (!confirm('Turn off the PIN lock?')) return;
    S.settings.pinHash = null; S.settings.pinSalt = null;
    save(); render(); toast('PIN turned off');
  },
  lockAfter: (el) => { S.settings.lockAfter = Number(el.dataset.v); save(); render(); },
  forgotPin: () => {
    if (!confirm('A forgotten PIN cannot be recovered.\n\nYou can delete everything on this phone and restore from your last backup file. Continue?')) return;
    if (!confirm('Really delete all data and documents on this phone?')) return;
    wipeAll();
  },
  wipe: () => {
    if (!confirm('Delete ALL accounts, transactions and documents on this phone?')) return;
    if (!confirm('Are you really sure? This cannot be undone unless you have a backup.')) return;
    wipeAll();
  },
});

/* ---------- intents from URL (shortcuts, shared files) ---------- */
let PENDING = null;
function readIntent() {
  const p = new URLSearchParams(location.search);
  if (![...p.keys()].length) return;
  PENDING = { add: p.get('add'), view: p.get('view'), shared: Number(p.get('shared') || 0) };
  history.replaceState(history.state, '', location.pathname);
}
function runPendingIntent() {
  if (!PENDING || !S.onboarded) return;
  const p = PENDING; PENDING = null;
  if (p.view && VIEWS[p.view]) go(p.view);
  if (p.shared) toast(`${p.shared} document${p.shared > 1 ? 's' : ''} received ✓ Tap to sort`);
  if (p.add && ['expense', 'income', 'transfer'].includes(p.add)) openTx({ mode: p.add });
}

/* ---------- boot ---------- */
(async function boot() {
  readIntent();
  render();
  await refreshDocs();
  render();
  if (S.settings.pinHash) lock(); else document.documentElement.classList.remove('locked');
  if (!S.onboarded) openOpenings(true);
  else if (!S.settings.pinHash) runPendingIntent();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
