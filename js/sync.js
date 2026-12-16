// Talking to the sheet: loading, the changes on their way (act, api.write, api.flush), and covers found on the way.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { coverInner, safeCover, isPhoto, findCover, fillMissing, applyFound, onDeadCover } from './covers.js';
import { $$, plural, toast, tick } from './ui.js';
import { S, sigOf, setData, derive, mergeBook, ref } from './state.js';
import { renderAll } from './chrome.js';
import { mergeWish } from './wishlist.js';
import { D, refreshDetail } from './book.js';
import { coverProgress, openConnect } from './check.js';

/* =====================================================================
   Talking to the sheet
   ===================================================================== */

export async function refresh(quiet) {
  try {
    if (!(await sendQueued(quiet))) {
      // Still offline: keep what's on screen (it has the changes waiting).
      S.offline = true;
      renderAll();
      return;
    }
    const d = await api.load();
    applyFound(d.books); // as setData would: covers this device found but couldn't save
    const changed = S.offline || !S.loaded || sigOf(d) !== sigOf(api.snapshot(S));
    if (changed) setData(d);
    else S.updatedAt = d.updatedAt || S.updatedAt;
    S.loaded = true;
    S.offline = false;
    S.lastLoad = Date.now();
    if (changed) {
      api.saveCache(S);
      renderAll();
      refreshDetail();
    }
  } catch (e) {
    console.warn(e);
    // Not connected, or the link was replaced: the library isn't shown at all.
    if (e.message === 'NOT_CONNECTED' || e.message === 'UNAUTHORIZED' || e.message === 'NO_TOKEN') {
      if (e.message === 'UNAUTHORIZED') toast(unauthorizedMsg(), 5200);
      // Drops the key and the saved copy (also one saved before the library
      // became private), not the changes waiting: the new link sends them.
      api.disconnect({ keepOutbox: true });
      S.locked = true;
      S.loaded = false;
      setData({ books: [], loans: [], review: [] });
      return renderAll();
    }
    S.offline = true;
    renderAll();
    if (!quiet)
      toast(
        S.loaded ? "Il foglio non risponde: vedi l'ultima copia" : 'Il foglio non risponde: riprova tra poco',
        4200,
      );
  }
}

// Every write goes through here. It's shown at once, as the script will do
// it (api.write's guess), and sent to the sheet in the background, in order:
// the script takes seconds to answer, and nobody should wait for it. Its
// answer comes back through api.onAnswer (below). Rejects, after telling the
// person, only when the change can't be made at all (the guess refuses it).
export async function act(action, payload, okMsg) {
  if (!api.canWrite()) {
    openConnect(true);
    throw new Error('NO_TOKEN');
  }
  try {
    const r = await api.write(action, payload, S, { background: true });
    if (r.queued) queuedNow();
    if (r.book) mergeBook(r.book, payload.__id);
    // The other editions of a work the change touched too (F8).
    for (const nb of r.books || []) if (nb.id !== r.book?.id) mergeBook(nb, nb.id);
    if (r.apart) S.apart = r.apart;
    if (r.loan) {
      S.loans.push(r.loan);
      S.borrowers = [r.loan.borrowedBy, ...(S.borrowers || []).filter((n) => n !== r.loan.borrowedBy)];
      derive();
    }
    if (r.wish) mergeWish(r.wish);
    if (r.wishGone?.length) S.wish = S.wish.filter((w) => !r.wishGone.includes(w.id));
    api.saveCache(S);
    renderAll();
    refreshDetail();
    const msg = okMsg ? (typeof okMsg === 'function' ? okMsg(r) : okMsg) : '';
    if (r.queued && S.offline)
      toast(`${msg ? msg + ' · ' : ''}salvato sul telefono, lo invio quando torna la connessione`, 3600);
    else if (msg) toast(msg);
    tick(true);
    return r;
  } catch (e) {
    console.error(e);
    tick(false);
    if (e.message === 'UNAUTHORIZED') {
      toast(unauthorizedMsg(), 5200);
      openConnect(true);
    } else toast(humanError(e.message), 4200);
    throw e;
  }
}

/* ---------- changes on their way to the sheet (api.write, api.flush) ---------- */
let syncTimer = 0;
// A change just went into the queue: send it now, behind the others. If the
// sheet doesn't answer, it waits on the phone (the notice says so) and the
// app tries again in a while.
export function queuedNow() {
  clearTimeout(syncTimer);
  if (navigator.onLine === false) {
    S.offline = true;
    renderAll();
    syncTimer = setTimeout(() => refresh(true), 30000);
    return;
  }
  syncInBackground();
}
const bookSig = (b) =>
  JSON.stringify([
    b.title,
    b.author,
    b.shelves,
    b.copies,
    b.perShelf,
    b.held,
    b.cover,
    b.subjects,
    b.readBy,
    b.readOn,
    b.reading,
    b.toRead,
    b.formats,
    b.borrowedFrom,
    b.gone,
    b.editionOf,
    b.series,
    b.seriesNo,
    b.year,
    b.publisher,
    b.isbn,
    b.notes,
    b.lang,
  ]);
let syncing = null;
function syncInBackground() {
  if (syncing) return syncing;
  syncing = (async () => {
    try {
      const r = await api.flush();
      if (r.failed.length) {
        const f = r.failed[0];
        toast(
          `${plural(r.failed.length, 'modifica non è andata', 'modifiche non sono andate')}: ${f.title ? '«' + f.title + '» · ' : ''}${humanError(f.error)}`,
          6000,
        );
        refresh(true); // the sheet's state, instead of the guess it refused
      }
      if (r.left) {
        // no answer: keep them, say so, try again later
        if (!S.offline) {
          S.offline = true;
          renderAll();
        }
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => refresh(true), 30000);
      } else if (S.offline) refresh(true); // back: what the others changed meanwhile too
    } catch (e) {
      if (e.message === 'UNAUTHORIZED') {
        toast(unauthorizedMsg(), 5200);
        openConnect(true);
      }
    } finally {
      syncing = null;
      if (api.pending() && !S.offline) syncInBackground(); // queued while this one was sending
    }
  })();
  return syncing;
}
// The sheet did a change the app has already shown. What it made gets its real
// id; the sheet's version of the book replaces the guess, unless another change
// to it is still on its way (the guess already has that one too).
api.onAnswer((item, r) => {
  let redraw = false;
  if (item.tmp) {
    const b = S.byId.get(item.tmp);
    if (b && r.book) {
      if (api.waitingFor(r.book)) {
        b.id = r.book.id;
        b.bookId = r.book.bookId;
        b.row = r.book.row;
      } else mergeBook(r.book, item.tmp);
      if (D.open?.id === item.tmp) D.open = { id: r.book.id, b: S.byId.get(r.book.id) || b };
      redraw = true;
    }
    const l = S.loans.find((x) => x.id === item.tmp);
    if (l && r.loan) {
      Object.assign(l, r.loan);
      redraw = true;
    }
    const w = S.wish.find((x) => x.id === item.tmp);
    if (w && r.wish) {
      Object.assign(w, r.wish);
      redraw = true;
    }
    derive();
  } else if (r.book && !api.waitingFor(r.book)) {
    const now = S.books.find(
      (x) => (r.book.bookId && x.bookId === r.book.bookId) || (x.row === r.book.row && x.title === r.book.title),
    );
    // The same as the guess (almost always): nothing to redraw.
    if (!now || bookSig(now) !== bookSig(r.book)) {
      mergeBook(r.book, now?.id);
      redraw = true;
    }
  }
  // The other editions of a work the change touched (F8), unless a change to one is on its way.
  for (const nb of r.books || []) {
    if (nb.id === r.book?.id || api.waitingFor(nb)) continue;
    const now = S.byId.get(nb.id);
    if (!now || bookSig(now) !== bookSig(nb)) {
      mergeBook(nb, nb.id);
      redraw = true;
    }
  }
  if (r.apart) S.apart = r.apart;
  if (r.wish && !item.tmp && !api.waitingFor({ title: r.wish.title })) {
    mergeWish(r.wish);
    redraw = true;
  }
  api.saveCache(S);
  if (redraw) {
    renderAll();
    refreshDetail();
  }
});
// Before reading the sheet, send what's waiting: otherwise the fresh copy
// would hide changes it doesn't have yet. false while some are still waiting.
async function sendQueued(quiet) {
  if (!api.pending() || !api.canWrite()) return true; // no key: they wait for the link
  const r = await api.flush();
  if (r.failed.length) {
    const f = r.failed[0];
    toast(
      `${plural(r.failed.length, 'modifica fatta offline non è andata', 'modifiche fatte offline non sono andate')}: ${f.title ? '«' + f.title + '» · ' : ''}${humanError(f.error)}`,
      6000,
    );
  } else if (r.sent && !r.left && !quiet) toast(`${plural(r.sent, 'modifica inviata', 'modifiche inviate')} al foglio`);
  else if (r.sent && !r.left && S.offline)
    toast(`Tornata la connessione: ${plural(r.sent, 'modifica inviata', 'modifiche inviate')}`);
  if (r.left) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => refresh(true), 30000);
  }
  return !r.left;
}
const unauthorizedMsg = () =>
  'Il collegamento di questo dispositivo non è più valido' +
  (api.pending()
    ? `: ${plural(api.pending(), 'modifica resta', 'modifiche restano')} sul telefono finché non apri il nuovo link`
    : '');
export function humanError(m) {
  if (/book not found/.test(m || '')) return 'Nel foglio non trovo più questo libro: aggiorna e riprova';
  if (/loan not found/.test(m || '')) return 'Questo prestito non è più nel foglio: aggiorna e riprova';
  return m || 'Operazione non riuscita';
}
export const withId = (b, extra) => ({ ...ref(b), ...extra, __id: b.id });

/* ---------- covers ---------- */
// Missing covers are the sheet's job (backfillBooks, apps-script/covers.gs):
// phones don't search for them on their own, over mobile data. ⋯ → Cerca le
// copertine still does it by hand.

// A cover link that answers 404 (many old Open Library ones do): look for
// another, or clear it so the sheet's own backfill tries again later.
const healing = new Set();
// One at a time: a screen full of placeholders shouldn't start a dozen searches at once.
let healQueue = Promise.resolve();
onDeadCover((url) => {
  healQueue = healQueue.then(() => heal(url)).catch(() => {});
});
async function heal(url) {
  // A photo that doesn't load (Drive slow, the file just shared) is still the cover.
  if (S.offline || !S.loaded || isPhoto(url)) return;
  for (const b of S.books.filter((x) => safeCover(x.cover) === url && !healing.has(x.id))) {
    healing.add(b.id);
    const found = await findCover({ ...b, cover: '' }).catch(() => '');
    const next = found && found !== url ? found : '';
    b.cover = next;
    paintCover(b);
    if (api.canWrite() && b.row) {
      const r = await api.call('setCover', { ...ref(b), cover: next }).catch(() => null);
      if (r?.book) mergeBook(r.book, b.id);
    }
    api.saveCache(S);
  }
}
// ⋯ → Cerca le copertine. Resolves to the number of covers found, or null when the sheet can't be reached.
export async function backgroundCovers(force) {
  if (S.offline || !S.loaded) return force ? null : 0;
  const save = async (b, url) => {
    paintCover(b);
    if (api.canWrite() && b.row) await api.call('setCover', { ...ref(b), cover: url }).catch(() => {});
  };
  const hits = await fillMissing(S.books, {
    save,
    limit: force ? 400 : 60,
    force,
    progress: force ? coverProgress : null,
  });
  if (hits) api.saveCache(S);
  return hits;
}
export function paintCover(b) {
  for (const cv of $$(`[data-id="${CSS.escape(b.id)}"] .cv`)) cv.innerHTML = coverInner(b);
  if (D.open?.id === b.id) refreshDetail();
}
