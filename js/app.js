// Home Library — the family's books, on the phone, like Apple Books.
//
// The page's entry: it loads every screen and starts the app. One module per
// concern: api.js (the sheet), rules.js (its write rules, in the browser),
// covers.js (artwork), scanner.js (barcodes), ui.js (helpers and app chrome),
// family.js (who and where); and one per screen:
//   state.js     the state and what every screen reads from a book
//   sync.js      talking to the sheet: loading, the queue of changes
//   chrome.js    shared building blocks, the tabs
//   libreria.js  io.js  prestiti.js  famiglia.js  wishlist.js   the tabs
//   book.js      a book's page        add.js  add-scan.js   adding books
//   menu.js      the ⋯ menu           check.js              the shelf check
// Each sets up its own listeners when it loads, so all are loaded here, in
// the order they were in when this was one file.
import './state.js';
import './sync.js';
import './chrome.js';
import './libreria.js';
import './io.js';
import './prestiti.js';
import './famiglia.js';
import './wishlist.js';
import './book.js';
import './add.js';
import './add-scan.js';
import './menu.js';
import './check.js';
import * as api from './api.js';
import * as scanner from './scanner.js';
import { $, LS, closeMenu, closeModal, modalOpen, toast } from './ui.js';
import { S, setData } from './state.js';
import { refresh } from './sync.js';
import { setTab, renderAll } from './chrome.js';
import { D, dismissDetail } from './book.js';
import { openAdd } from './add.js';

/* =====================================================================
   Keyboard, lifecycle, start
   ===================================================================== */

// No pinch zoom (style.css: html's touch-action). Safari's own gesture events
// too, for iPhones where touch-action alone lets a pinch through.
for (const t of ['gesturestart', 'gesturechange'])
  document.addEventListener(t, (e) => e.preventDefault(), { passive: false });

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#menu').hidden) return closeMenu();
    if (!$('#scan').hidden) {
      scanner.closeScanner();
      return renderAll();
    }
    if (modalOpen()) return closeModal();
    if (D.open) return dismissDetail();
  }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
  if (e.key === '/' && !typing && !modalOpen() && !D.open) {
    e.preventDefault();
    $('#searchTab').click();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.loaded && (Date.now() - S.lastLoad > 60000 || api.pending()))
    refresh(true);
});
addEventListener('online', () => refresh(true));
// "Riprova ora" on the offline notice.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-retry]');
  if (!b || b.disabled) return;
  b.disabled = true;
  b.textContent = 'Riprovo…';
  // Still offline, the notice is the same and stays on screen: give it its button back.
  refresh().finally(() => {
    b.disabled = false;
    b.textContent = 'Riprova ora';
  });
});
if ('serviceWorker' in navigator && location.protocol === 'https:' && !api.demo)
  navigator.serviceWorker.register('sw.js').catch(() => {});
// The script is newer than this copy of the app (a cached one on the home
// screen): fetch the new app now, and switch to it the next time the app comes
// back to the screen, not in the middle of something. Changes waiting to be
// sent are kept on the phone and survive the reload.
api.onNewerVersion(() => {
  navigator.serviceWorker
    ?.getRegistration()
    .then((r) => r?.update())
    .catch(() => {});
  S.newer = true;
  renderAll();
  toast("C'è una versione nuova dell'app: si aggiorna quando la riapri", 4200);
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-reload]')) location.reload();
  });
  document.addEventListener('visibilitychange', function again() {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', again);
    location.reload();
  });
});

function boot() {
  // The previous version's keys: their values are already in S, keep them under the new names.
  if (S.me) LS.set('hl.me', S.me);
  if (S.addShelf) LS.set('hl.addShelf', S.addShelf);
  ['hl_cache_v1', 'hl_selected_member', 'hl_last_tab', 'hl_scan_shelf'].forEach((k) => LS.del(k));
  if (api.readConnectHash()) setTimeout(() => toast('Dispositivo collegato'), 500);
  // The saved copy only on a connected device.
  const cache = !api.demo && api.canWrite() && api.cached();
  if (cache) {
    setData(cache);
    S.loaded = true;
  }
  setTab(S.tab);
  refresh(!!cache);
  // Home-screen shortcuts (long press on the icon, Android): manifest.json "shortcuts".
  const jump = location.hash.slice(1);
  if (jump === 'aggiungi' || jump === 'cerca') {
    history.replaceState(null, '', location.pathname + location.search);
    if (jump === 'aggiungi') setTimeout(openAdd, 300);
    else $('#searchTab').click();
  }
}
boot();
