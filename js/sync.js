// Talking to the sheet: loading, the changes on their way (act, api.write, api.flush), and covers found on the way.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { coverInner, safeCover, isPhoto, findCover, fillMissing, applyFound, onDeadCover } from './covers.js';
import { $$, plural, toast, tick } from './ui.js';
import { S, sigOf, setData, derive, mergeBook, ref, editionsOf, editionWith, workReadBy } from './state.js';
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
// `undo`: the writes that take the change back (the builders below), offered
// as Annulla in the toast.
// `more`: the toast's extras (ui.js toast), or a function of the answer that gives them.
export async function act(action, payload, okMsg, undo, more) {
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
    const back = undo?.length ? () => runUndo(undo) : undefined;
    const extra = (typeof more === 'function' ? more(r) : more) || {};
    if (r.queued && S.offline)
      toast(`${msg ? msg + ' · ' : ''}salvato sul telefono, lo invio quando torna la connessione`, 3600, back, extra);
    else if (msg) toast(msg, undefined, back, extra);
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
// Waiting for a book made a moment ago (its 'tmp:…' id) to be on the sheet: fn(the book).
// Kept while the app is open: a cover photo is too big to wait on the phone.
const onSheet = new Map();
export const whenOnSheet = (tmp, fn) => onSheet.set(tmp, fn);
api.onAnswer((item, r) => {
  let redraw = false;
  const waiting = item.tmp && onSheet.get(item.tmp);
  if (waiting) {
    onSheet.delete(item.tmp);
    setTimeout(() => r.book && waiting(S.byId.get(r.book.id) || r.book), 0);
  }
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

/* ---------- undo (U7) ---------- */
// Annulla sends the inverse change through act, as any other write: shown at
// once, sent in order after the change it takes back. Each builder below
// reads the book as it is before the change and returns the writes that put
// it back, [[action, payload], …], or nothing when it can't be put back
// exactly (then no Annulla). Lending, returning, adding and removing a book
// have no inverse: those keep their own way back.
export async function runUndo(steps) {
  try {
    for (let i = 0; i < steps.length; i++)
      await act(steps[i][0], steps[i][1], i === steps.length - 1 ? 'Annullato' : undefined);
  } catch {
    /* act told the person */
  }
}
const live = (b) => S.byId.get(b.id) || b;

// The fields of a book an updateBook patch can change, as they are now.
const PATCH_OF = {
  title: (b) => b.title,
  author: (b) => b.author,
  publisher: (b) => b.publisher,
  year: (b) => b.year,
  language: (b) => b.lang,
  isbn: (b) => b.isbn,
  notes: (b) => b.notes,
  seriesName: (b) => b.series,
  seriesOrder: (b) => b.seriesNo,
  cover: (b) => b.cover,
  copies: (b) => b.copies,
  library: (b) => b.shelves.join(', '),
  format: (b) => (b.formats || []).join(', '),
  borrowedFrom: (b) => b.borrowedFrom,
  subjects: (b) => b.subjects,
};
export const undoPatch = (b, patch) => {
  const old = {};
  for (const k in patch) if (PATCH_OF[k]) old[k] = PATCH_OF[k](b);
  // A shelf back: its copies too.
  if ('library' in patch) old.copies = b.copies;
  if ('title' in patch) return [['updateBook', { ...withId(b, { patch: old }), title: patch.title }]];
  return [['updateBook', withId(b, { patch: old })]];
};

// Letto, Sto leggendo and Da leggere as they are for you on this work.
function readingNow(b) {
  const out = [];
  const now = editionWith(b, 'reading');
  if (now) out.push(['setReading', withId(now, { member: S.me, on: true, date: now.reading[S.me] })]);
  const listed = editionWith(b, 'toRead');
  if (listed) out.push(['setToRead', withId(listed, { member: S.me, on: true })]);
  return out;
}
// Marked read (`b` the edition marked). Not after an earlier read of the
// work: taking "Letto" away takes every read of it with it.
export const undoRead = (b) =>
  S.me && !workReadBy(b) ? [['setRead', withId(b, { member: S.me, read: false })], ...readingNow(b)] : undefined;
// "Letto" taken away: each edition's read back, with its day. Not while
// you're reading it again: marking it read would finish that.
export const undoUnread = (b) =>
  S.me && !editionWith(b, 'reading')
    ? editionsOf(b)
        .filter((e) => e.readBy.includes(S.me))
        .map((e) => ['setRead', withId(e, { member: S.me, read: true, date: e.readOn[S.me] || undefined })])
    : undefined;
// Sto leggendo on (`b` the edition), or its day changed.
export const undoStart = (b) => {
  const now = editionWith(b, 'reading');
  if (now) return [['setReading', withId(now, { member: S.me, on: true, date: now.reading[S.me] })]];
  const listed = editionWith(b, 'toRead');
  return [
    ['setReading', withId(b, { member: S.me, on: false })],
    ...(listed ? [['setToRead', withId(listed, { member: S.me, on: true })]] : []),
  ];
};
// Sto leggendo off (`now` the edition being read).
export const undoStop = (now) =>
  now?.reading?.[S.me] ? [['setReading', withId(now, { member: S.me, on: true, date: now.reading[S.me] })]] : undefined;
// Da leggere switched (`b` the edition switched), and Sto leggendo with it.
export const undoToRead = (b, on) => [
  ['setToRead', withId(b, { member: S.me, on: !on })],
  ...(on && editionWith(b, 'reading') ? readingNow(b).filter((x) => x[0] === 'setReading') : []),
];
// A copy taken: back where it was, or to whoever had it.
export const undoTake = (b, s) =>
  s.takeFrom
    ? [['setHeldBy', withId(live(b), { member: s.takeFrom, on: true, takeFrom: S.me })]]
    : [['setHeldBy', withId(live(b), { member: S.me, on: false })]];
// A copy put back on the shelf it came from: taken again. Put back elsewhere, the copy moved: no Annulla.
export const undoPutBack = (b, who, shelf) => [['setHeldBy', withId(live(b), { member: who, on: true, from: shelf })]];
// One copy moved from `from` to `to`.
export const undoMove = (b, from, to) =>
  from && from !== to ? [['setLibrary', withId(live(b), { library: from, from: to })]] : undefined;
export const undoAddCopy = (b, shelf) => [['removeShelf', withId(live(b), { library: shelf })]];
export const undoRemoveCopy = (b, shelf) => [
  ['addCopyToShelf', { ...withId(live(b)), isbn: b.isbn, library: shelf, __id: undefined }],
];
export const undoCover = (b) => [['setCover', withId(b, { cover: b.cover })]];
// No longer ours (or given back): in the house again, on its shelves. Who had a copy in hand isn't kept.
export const undoGone = (b) => {
  const out = [['markGone', withId(b, { reason: '' })]];
  const patch = {};
  if (b.shelves.length) Object.assign(patch, { library: b.shelves.join(', '), copies: b.copies });
  if ((b.formats || []).length) patch.format = b.formats.join(', ');
  if (Object.keys(patch).length) out.push(['updateBook', withId(b, { patch })]);
  return out;
};
export const undoNotGone = (b) => [['markGone', withId(b, { reason: b.gone })]];
// Linked as another edition: unlinked again, if it was a book on its own.
export const undoLink = (other) =>
  editionsOf(other).length === 1 ? [['unlinkEdition', { id: other.bookId, title: other.title }]] : undefined;
export const undoUnlink = (b) => {
  const rest = editionsOf(b).find((e) => e.id !== b.id);
  return rest ? [['linkEditions', { main: rest.bookId, other: b.bookId, title: b.title }]] : undefined;
};
export const undoRemoveWish = (w) => [
  [
    'saveWish',
    {
      title: w.title,
      author: w.author,
      isbn: w.isbn,
      cover: w.cover,
      link: w.link,
      requestedBy: w.by,
      notes: w.notes,
    },
  ],
];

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
