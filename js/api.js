// Talks to the Google Apps Script web app that sits on top of the family
// spreadsheet (apps-script/api.gs), and turns its compact JSON into the
// objects the rest of the app uses.
//
// The library is private: reading it and writing to it both need the sheet's
// WRITE_TOKEN, which never appears in this public repository. Each device
// receives it once through a connection link (sheet menu 📚 Libreria → Link
// per collegare l'app, or ⋯ → Collegamento on a device that already has it)
// and keeps it in localStorage, with the last copy of the library.
//
// `?demo` runs the whole app on an invented library (data/demo/) with an
// in-memory stand-in for the script, so nothing is ever written anywhere.

import { LS, toISO, todayISO, sleep, fold } from './ui.js';
import { VERSION } from './version.js';

export const DEFAULT_URL =
  'https://script.google.com/macros/s/AKfycbwLQtleZ5vkGoxp9N_3UsejNOIAlzVv6Hw_9u5pY6t4vhKXIWVJ1BX-aZm1ygC-mcJz/exec';

const CFG_KEY = 'hl.cfg';
const CACHE_KEY = 'hl.cache';

export const demo = new URLSearchParams(location.search).has('demo');
let cfg = LS.get(CFG_KEY, {}) || {};

/* ---------- connection ---------- */

// #connect=<base64url of {"t": token, "u"?: url}> — what the sheet's menu
// produces. Read once at startup, stored, and wiped from the address bar.
export function readConnectHash() {
  const m = location.hash.match(/#connect=([\w-]+)/);
  if (!m) return false;
  const parsed = parseConnect(m[1]);
  history.replaceState(null, '', location.pathname + location.search);
  if (!parsed) return false;
  setConfig(parsed);
  return true;
}
function parseConnect(code) {
  try {
    const j = JSON.parse(atob(code.replace(/-/g, '+').replace(/_/g, '/')));
    if (!j.t) return null;
    if (j.u && !/^https:\/\/script\.google(usercontent)?\.com\//.test(j.u)) return null;
    return { t: String(j.t), u: j.u || '' };
  } catch {
    return null;
  }
}
// Accepts a whole link pasted into the app, or just its code.
export function connectFromText(text) {
  const m = String(text).match(/#connect=([\w-]+)/) || String(text).trim().match(/^([\w-]{8,})$/);
  const parsed = m && parseConnect(m[1]);
  if (!parsed) return false;
  setConfig(parsed);
  return true;
}
function setConfig(c) {
  cfg = c;
  LS.set(CFG_KEY, c);
}
/** Forgets the key and the saved copy of the library. The changes still
 *  waiting are deleted too when the person disconnects the device; when the
 *  sheet refuses the key (it was replaced: `keepOutbox`), they stay, and go
 *  as soon as the new link is opened. */
export function disconnect({ keepOutbox = false } = {}) {
  cfg = {};
  if (!keepOutbox) { outbox = []; saveOutbox(); }
  LS.del(CFG_KEY);
  LS.del(CACHE_KEY); // the library stays private on a device that's no longer connected
}
export const apiUrl = () => cfg.u || DEFAULT_URL;
export const canWrite = () => demo || !!cfg.t;
export function connectLink() {
  const code = btoa(JSON.stringify(cfg.u ? { t: cfg.t, u: cfg.u } : { t: cfg.t })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return location.origin + location.pathname + '#connect=' + code;
}

/* ---------- shapes ---------- */

// Server/sync format (see parseBooks in apps-script/api.gs):
//   { r, id, t, a, l, lang, h, sn, so, isbn, pub, year, cover, subjects, notes, copies, f, bf, g, rb, rd, tr, rn, added }
// `f` lists the digital copies we own ("Kindle, Apple Books"); with no shelf the book is digital only.
// `f` "Da altri" with no shelf: a book someone lent us to read, not ours; `bf` says who.
// `g`: why a book is no longer in the house (Regalato, Venduto, Perso; Restituito for one lent to us).
// `l` lists the book's shelves, "A, B"; `copies` is never fewer than them.
// `id` here is the app's own key: the BookID when the row has one.
export const FORMATS = ['Kindle', 'Apple Books', 'eBook', 'Audiolibro'];
export const NOT_OURS = 'Da altri';
export const GONE_REASONS = ['Regalato', 'Venduto', 'Perso'];
export const GIVEN_BACK = 'Restituito';
export const splitShelves = (v) => [...new Set(String(v || '').split(',').map((x) => x.trim()).filter(Boolean))];
const copiesFor = (raw, shelves) => Math.max(1, shelves.length, Math.floor(Number(raw)) || 1);
export function fromApi(c, i = 0) {
  const shelves = splitShelves(c.l);
  return {
    id: c.id ? String(c.id) : c.r ? 'r' + c.r : 'i' + i + ':' + c.t,
    bookId: String(c.id || ''),
    row: c.r || 0,
    title: String(c.t || ''),
    author: String(c.a || ''),
    shelves,
    shelf: shelves[0] || '', // the first, where a copy goes back when nothing says otherwise
    lang: c.lang || 'Italian',
    heldBy: String(c.h || ''),
    series: String(c.sn || ''),
    seriesNo: c.so === undefined || c.so === null ? '' : String(c.so),
    isbn: c.isbn ? String(c.isbn).replace(/\.0$/, '') : '',
    publisher: String(c.pub || ''),
    year: c.year ? String(c.year).replace(/\.0$/, '') : '',
    cover: String(c.cover || ''),
    subjects: String(c.subjects || ''),
    notes: String(c.notes || ''),
    copies: copiesFor(c.copies, shelves),
    formats: splitShelves(c.f),
    borrowedFrom: String(c.bf || ''),
    gone: String(c.g || ''),
    readBy: Array.isArray(c.rb) ? c.rb : [],
    readOn: c.rd && typeof c.rd === 'object' ? c.rd : {}, // { reader: 'yyyy-mm-dd' finished }
    toRead: c.tr && typeof c.tr === 'object' ? c.tr : {}, // { reader: 'yyyy-mm-dd' added to their Da leggere }
    toReadOrder: c.tp && typeof c.tp === 'object' ? c.tp : {}, // { reader: n } their Da leggere order, 1 first
    reading: c.rn && typeof c.rn === 'object' ? c.rn : {}, // { reader: 'yyyy-mm-dd' started reading it }
    added: toISO(c.added),
  };
}
function loanFromApi(l) {
  return {
    id: String(l.id || ''),
    bookId: String(l.bookId || ''),
    title: String(l.book || ''),
    shelf: String(l.library || ''),
    lentBy: String(l.lentBy || ''),
    borrowedBy: String(l.borrowedBy || ''),
    date: toISO(l.dateLent),
    due: toISO(l.expectedReturn),
    notes: String(l.notes || ''),
  };
}
// Scanned ISBNs no catalogue knew, waiting in the ToReview sheet for someone to type the book in.
function reviewFromApi(r) {
  return { isbn: String(r.isbn || ''), shelf: String(r.library || ''), title: String(r.title || ''), author: String(r.author || ''), status: String(r.status || ''), added: toISO(r.added) };
}
// The family's wishlist (Wishlist sheet): books to buy, and who asked for each.
function wishFromApi(w) {
  return { id: String(w.w || ''), title: String(w.t || ''), author: String(w.a || ''), isbn: String(w.isbn || ''), cover: String(w.cover || ''), link: String(w.link || ''), by: String(w.by || ''), added: toISO(w.added), notes: String(w.notes || '') };
}
const wishToApi = (w) => Object.fromEntries(Object.entries({ w: w.id, t: w.title, a: w.author, isbn: w.isbn, cover: w.cover, link: w.link, by: w.by, added: w.added, notes: w.notes }).filter(([, v]) => v));
function normalize(raw) {
  return {
    books: (raw.books || []).map(fromApi),
    loans: (raw.loans || []).map(loanFromApi),
    borrowers: Array.isArray(raw.borrowers) ? raw.borrowers.map(String) : [], // everyone ever lent a book, the latest first
    review: (raw.review || []).map(reviewFromApi),
    wish: (raw.wish || []).map(wishFromApi),
    settings: raw.settings || null, // the sheet's Settings tab: shelves, family, subjects (family.js applySettings)
    updatedAt: raw.updatedAt || null,
  };
}

/* ---------- transport ---------- */

async function fetchJSON(url, opt, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...opt, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    // The script was deployed after this copy of the app: a newer app is waiting.
    if (VERSION && j.v > VERSION && onNewer) { const f = onNewer; onNewer = null; f(j.v); }
    // busy: this very change is still being written by an earlier try; it
    // stays queued and the next try gets that try's answer.
    if (j.error === 'busy') throw offline('Il foglio sta ancora salvando questa modifica');
    // unknown action: the app is newer than the script (the two deploy
    // separately, a minute or two apart). The change waits for the script.
    if (j.error === 'unknown action') throw offline('Il foglio si sta aggiornando: riprovo tra poco');
    if (j.error) throw new Error(j.error === 'unauthorized' ? 'UNAUTHORIZED' : j.error);
    return j;
  } catch (e) {
    // No answer at all (no network, or the script too slow): the change may be
    // kept and sent again later (see write); the script's own errors are not.
    if (e.name === 'AbortError') throw offline('Il foglio non risponde: riprova tra poco');
    if (e instanceof TypeError || navigator.onLine === false) throw offline(navigator.onLine === false ? 'Sei offline' : 'Il foglio non risponde: riprova tra poco');
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const offline = (m) => Object.assign(new Error(m), { offline: true });

let onNewer = null;
/** `fn(version)` runs once, the first time the script answers with a version newer than this app. */
export const onNewerVersion = (fn) => { onNewer = fn; };

/** Last copy this device saw, for an instant start and for offline use. */
export function cached() {
  const c = LS.get(CACHE_KEY, null);
  return c ? normalize(c) : null;
}

/** Fresh data from the sheet. Throws NOT_CONNECTED without a token, UNAUTHORIZED with a wrong one. */
export async function load() {
  if (demo) return normalize(await demoServer.books());
  if (!cfg.t) throw new Error('NOT_CONNECTED');
  // A POST, so the token isn't in the URL (and in the script's logs).
  const raw = await ask({ action: 'books' }, 45000);
  LS.set(CACHE_KEY, raw);
  return normalize(raw);
}

// A question to the script that changes nothing: a POST like the writes, so
// the key never goes in a URL (URLs end up in logs and histories).
const ask = (fields, ms) => fetchJSON(apiUrl(), {
  method: 'POST',
  headers: { 'Content-Type': 'text/plain;charset=utf-8' },
  body: JSON.stringify({ ...fields, token: cfg.t }),
  cache: 'no-store',
}, ms);

/** Catalogue lookup (SBN → Open Library → Google Books) done by the script. */
export async function lookup(isbn) {
  if (demo) return demoServer.lookup(isbn);
  if (!cfg.t) return null;
  // nocover: findIsbn looks for the cover from the browser at the same time.
  const j = await ask({ action: 'lookup', isbn: String(isbn), nocover: '1' }, 30000);
  return j.info || null;
}

/** What a pasted Amazon link points at: { link, asin, isbn, info } (info may be null). Throws with a reason. */
export async function amazon(url) {
  if (demo) return demoServer.amazon(url);
  if (!cfg.t) throw new Error('NO_TOKEN');
  return ask({ action: 'amazon', url: String(url) }, 45000);
}

/** A write. Resolves to the script's answer, with `book`/`loan` already converted.
 *  `rid` names the write: the script answers a write it has already done
 *  with the same answer instead of doing it again (one sent twice from the queue). */
export async function call(action, fields, rid = newRid()) {
  if (!canWrite()) throw new Error('NO_TOKEN');
  if (!demo && navigator.onLine === false) throw offline('Sei offline');
  const payload = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !k.startsWith('__') && v !== undefined));
  if (!demo) payload.rid = rid;
  const j = demo
    ? await demoServer.call(action, payload)
    : await fetchJSON(apiUrl(), {
      method: 'POST',
      // text/plain keeps this a "simple" request: Apps Script can't answer a CORS preflight.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: cfg.t, ...payload }),
    }, 60000);
  return converted(j);
}
const converted = (j) => ({ ...j, book: j.book ? fromApi(j.book) : null, loan: j.loan ? loanFromApi(j.loan) : null, wish: j.wish ? wishFromApi(j.wish) : null });
const newRid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

/* ---------- changes made offline ---------- */

// A write that gets no answer is kept here, in order, and sent again once
// the sheet answers: the app shows it at once, as localScript() says the
// script would do it, and the sheet's answer (or the next refresh) replaces
// that guess. A book, wish or loan made offline has a temporary id
// ('tmp:…') until the sheet gives it its real one; the writes queued after
// it get the real id before they're sent.
const OUTBOX_KEY = 'hl.outbox';
let outbox = LS.get(OUTBOX_KEY, []) || [];
let flushing = null;
const saveOutbox = () => (outbox.length ? LS.set(OUTBOX_KEY, outbox) : LS.del(OUTBOX_KEY));
/** How many changes are waiting to be sent. */
export const pending = () => outbox.length;

/** A write that, without a connection, is queued and guessed on `state`
 *  (the app's S). Resolves like call(), plus `queued: true` when it waited.
 *  `simulate: false`: queue it without a guess (a scan needs the catalogues).
 *  `background: true`: don't wait for the sheet at all: the guess comes back
 *  at once and the change is sent behind the ones already waiting (see
 *  onAnswer). The script takes seconds to answer; the app doesn't wait. */
export async function write(action, fields, state, { simulate = true, background = false } = {}) {
  const rid = newRid();
  if (!background || demo || !simulate) {
    // Changes still waiting go first, so the order is kept; if they can't, this one waits behind them.
    if (outbox.length && !demo && navigator.onLine !== false) await flush().catch(() => {});
    if (!outbox.length || demo) {
      try { return await call(action, fields, rid); } catch (e) { if (!e.offline) throw e; }
    }
  }
  const payload = Object.fromEntries(Object.entries(fields).filter(([k, v]) => !k.startsWith('__') && v !== undefined));
  let r = { ok: true };
  if (simulate) {
    r = localScript().use(JSON.parse(JSON.stringify(rawOf(state)))).run(action, payload); // throws as the script would
    r = JSON.parse(JSON.stringify(r));
  }
  // What it made gets a temporary id, swapped for the real one when it's sent.
  const tmp = 'tmp:' + rid;
  const made = {};
  if (action === 'addBook' && r.book) { made.book = r.book.id; r.book.id = tmp; }
  if (action === 'saveWish' && !payload.wishId && r.wish && !r.duplicate) { made.wish = r.wish.w; r.wish.w = tmp; }
  if (action === 'lendBook' && r.loan) { r.loan.id = r.loanId = tmp; made.loan = tmp; }
  outbox.push({ rid, action, payload, at: Date.now(), tmp: Object.keys(made).length ? tmp : '' });
  saveOutbox();
  return { ...converted(r), queued: true };
}

// Told about each queued change the sheet has done, with its answer:
// fn(item, answer). The app swaps temporary ids and takes the sheet's word.
let answered = null;
export const onAnswer = (fn) => { answered = fn; };
/** True while a change to this book (by BookID or title) is still waiting. */
// By BookID; by title only for a change that has none (a book added offline
// and not yet on the sheet), so another edition with the same title isn't marked.
export const waitingFor = (b) => !!b && outbox.some((x) => (b.bookId && x.payload.id === b.bookId) || (!x.payload.id && b.title && x.payload.title === b.title));

/** Sends the queued changes, oldest first. Stops at the first one that gets no
 *  answer (still offline); one the script refuses is dropped and reported.
 *  Resolves to { sent, failed: [{ action, title, error }], left }. */
export function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    const failed = [];
    try {
      while (outbox.length) {
        const item = outbox[0];
        let r;
        try {
          r = await call(item.action, item.payload, item.rid);
        } catch (e) {
          if (e.offline) break;
          // No key, or one the sheet no longer takes: everything waits for the new link.
          if (e.message === 'UNAUTHORIZED' || e.message === 'NO_TOKEN') throw e;
          failed.push({ action: item.action, title: item.payload.title || '', error: e.message });
          outbox.shift(); saveOutbox();
          continue;
        }
        outbox.shift();
        sent++;
        // Its real id, in the writes still waiting.
        const real = r.book?.id || r.wish?.id || r.loanId || '';
        if (item.tmp && real) outbox = JSON.parse(JSON.stringify(outbox).split(JSON.stringify(item.tmp)).join(JSON.stringify(real)));
        saveOutbox();
        try { answered?.(item, r); } catch (e) { console.error(e); }
      }
    } finally {
      flushing = null;
    }
    return { sent, failed, left: outbox.length };
  })();
  return flushing;
}

// The state back in the script's format.
function rawOf(state) {
  return {
    books: state.books.filter((b) => !b.stub).map(toApi),
    loans: state.loans.map((l) => ({ id: l.id, bookId: l.bookId, book: l.title, library: l.shelf, lentBy: l.lentBy, borrowedBy: l.borrowedBy, dateLent: l.date, expectedReturn: l.due, notes: l.notes })),
    borrowers: state.borrowers || [],
    review: (state.review || []).map((x) => ({ isbn: x.isbn, library: x.shelf, title: x.title, author: x.author, status: x.status, added: x.added })),
    wish: (state.wish || []).map(wishToApi),
    ...(state.settings ? { settings: state.settings } : {}),
  };
}

/** The state as load() would return it: to compare a fresh load with what's on screen. */
export const snapshot = (state) => normalize(rawOf(state));

/** Keep the offline copy in step after a successful write. */
export function saveCache(state) {
  if (demo || !cfg.t) return; // nothing is kept on a device that isn't connected
  LS.set(CACHE_KEY, { ...rawOf(state), updatedAt: new Date().toISOString() });
}
function toApi(b) {
  const c = { t: b.title, a: b.author };
  if (b.row) c.r = b.row;
  if (b.bookId) c.id = b.bookId;
  if (b.shelves.length) c.l = b.shelves.join(', ');
  if (b.lang && b.lang !== 'Italian') c.lang = b.lang;
  if (b.heldBy) c.h = b.heldBy;
  if (b.series) c.sn = b.series;
  if (b.seriesNo !== '') c.so = b.seriesNo;
  if (b.isbn) c.isbn = b.isbn;
  if (b.publisher) c.pub = b.publisher;
  if (b.year) c.year = b.year;
  if (b.cover) c.cover = b.cover;
  if (b.subjects) c.subjects = b.subjects;
  if (b.notes) c.notes = b.notes;
  if (b.copies > 1) c.copies = b.copies;
  if (b.formats?.length) c.f = b.formats.join(', ');
  if (b.borrowedFrom) c.bf = b.borrowedFrom;
  if (b.gone) c.g = b.gone;
  if (b.readBy.length) c.rb = b.readBy;
  if (Object.keys(b.readOn || {}).length) c.rd = b.readOn;
  if (Object.keys(b.toRead || {}).length) c.tr = b.toRead;
  if (Object.keys(b.toReadOrder || {}).length) c.tp = b.toReadOrder;
  if (Object.keys(b.reading || {}).length) c.rn = b.reading;
  if (b.added) c.added = b.added;
  return c;
}

/* ---------- demo: the bundled data and an in-memory script ---------- */

// The script's write rules (apps-script/*.gs), run on a copy of the library
// in the compact format { books, loans, review, wish }: the demo's whole
// "server", and the guess the app shows for a change made offline until the
// sheet confirms it. `look` stands in for the catalogues ({ isbn: info }).
function localScript(look = {}) {
  let db = null;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const to13 = (ten) => { const c = '978' + ten.slice(0, 9); let s = 0; for (let i = 0; i < 12; i++) s += +c[i] * (i % 2 ? 3 : 1); return c + ((10 - (s % 10)) % 10); };
  const bid = (n) => 'B' + String(n).padStart(4, '0');
  const newId = () => bid(Math.max(0, ...db.books.map((b) => +String(b.id).slice(1) || 0)) + 1);
  const find = (p) => (p.id && db.books.find((b) => b.id === p.id)) || db.books.find((b) => b.r === p.row && b.t === p.title) || db.books.find((b) => b.t === p.title);
  const need = (p) => { const b = find(p); if (!b) throw new Error('book not found: ' + p.title); return b; };
  const nextRow = () => Math.max(1, ...db.books.map((b) => b.r)) + 1;
  const key = (s) => String(s || '').replace(/[^0-9X]/gi, '');
  const ok = (b, extra) => ({ ok: true, row: b.r, book: clone(b), ...extra });
  // The same shelf rules as apps-script/api.gs (_setShelves_, _placeCopy_, _addCopiesAt_).
  const shelvesOf = (b) => splitShelves(b.l);
  // Like _ownedNow_ in api.gs: a book lent to us, or no longer in the house, that gets a shelf or a digital copy is ours.
  const ownedNow = (b) => {
    const f = splitShelves(b.f), own = f.filter((x) => x !== NOT_OURS);
    if (b.g && (shelvesOf(b).length || own.length)) delete b.g;
    if (f.length === own.length || (!shelvesOf(b).length && !own.length)) return;
    if (own.length) b.f = own.join(', '); else delete b.f;
    delete b.bf;
  };
  const setShelves = (b, list) => {
    if (list.length) b.l = list.join(', '); else delete b.l;
    const n = copiesFor(b.copies, list);
    if (n > 1) b.copies = n; else delete b.copies;
    ownedNow(b);
  };
  const placeCopy = (b, to, from) => {
    const list = shelvesOf(b);
    if (!to || list.includes(to)) return;
    const k = list.indexOf(from || '');
    if (!list.length || copiesFor(b.copies, list) > list.length) list.push(to); else list[k >= 0 ? k : 0] = to;
    setShelves(b, list);
  };
  const addCopies = (b, shelf, d) => {
    const list = shelvesOf(b), isNew = !!shelf && !list.includes(shelf);
    const had = !list.length && (b.f || b.g) ? 0 : copiesFor(b.copies, list); // digital, lent to us or gone: no paper copy yet
    if (isNew) list.push(shelf);
    b.copies = Math.max(1, list.length, had + d);
    setShelves(b, list);
    return { status: isNew ? 'shelfAdded' : 'incremented', copies: copiesFor(b.copies, list) };
  };
  const isbnKey = (s) => { const d = key(s).toUpperCase(); return d.length === 10 ? to13(d) : d; };
  const dropWishes = (wishId, isbn) => {
    const k = isbnKey(isbn), gone = db.wish.filter((w) => w.w === wishId || (k && isbnKey(w.isbn) === k)).map((w) => w.w);
    db.wish = db.wish.filter((w) => !gone.includes(w.w));
    return gone.length ? { wishGone: gone } : {};
  };
  return {
    use(d) { db = d; return this; },
    run(a, p) {
      if (a === 'addBook') {
        const b = { r: nextRow(), id: newId(), t: p.title, a: p.author || '', added: todayISO() };
        setShelves(b, splitShelves(p.shelf));
        if (p.language && p.language !== 'Italian') b.lang = p.language;
        for (const [k, v] of [['isbn', p.isbn], ['pub', p.publisher], ['year', p.year], ['cover', p.coverUrl], ['sn', p.seriesName], ['so', p.seriesOrder], ['notes', p.notes], ['subjects', p.subjects], ['f', p.format], ['bf', splitShelves(p.format).includes(NOT_OURS) ? p.borrowedFrom : '']]) if (v) b[k] = v;
        ownedNow(b);
        db.books.push(b);
        if (p.isbn) db.review = db.review.filter((x) => key(x.isbn) !== key(p.isbn));
        return ok(b, dropWishes(p.wishId, p.isbn));
      }
      if (a === 'saveWish') {
        if (!String(p.title || '').trim()) throw new Error('Serve almeno il titolo');
        const w = { t: p.title.trim(), a: p.author || '', isbn: isbnKey(p.isbn), cover: p.cover || '', link: p.link || '', by: p.requestedBy || '', notes: p.notes || '' };
        if (p.wishId) {
          const old = db.wish.find((x) => x.w === p.wishId);
          if (!old) throw new Error('wish not found');
          Object.assign(old, w);
          return { ok: true, wish: clone(old) };
        }
        const same = db.wish.find((x) => (w.isbn || x.isbn ? w.isbn && isbnKey(x.isbn) === w.isbn : fold(x.t) === fold(w.t) && fold(x.a) === fold(w.a)));
        if (same) return { ok: true, duplicate: true, wish: clone(same) };
        w.w = 'W' + String(Math.max(0, ...db.wish.map((x) => +x.w.slice(1) || 0)) + 1).padStart(4, '0');
        w.added = todayISO();
        db.wish.push(w);
        return { ok: true, wish: clone(w) };
      }
      if (a === 'removeWish') { const n = db.wish.length; db.wish = db.wish.filter((x) => x.w !== p.wishId); return { ok: true, removed: n - db.wish.length, wishGone: [p.wishId] }; }
      if (a === 'dismissReview') { const n = db.review.length; db.review = db.review.filter((x) => key(x.isbn) !== key(p.isbn)); return { ok: true, removed: n - db.review.length }; }
      if (a === 'setHeldBy') { const b = need(p); if (p.heldBy) b.h = p.heldBy; else delete b.h; if (p.library !== undefined) placeCopy(b, p.library, p.from); return ok(b); }
      if (a === 'setLibrary') {
        const b = need(p), list = shelvesOf(b);
        let k = list.indexOf(p.from || '');
        if (k < 0) k = 0;
        if (!p.library) list.splice(k, 1); else if (list.length) list[k] = p.library; else list.push(p.library);
        setShelves(b, [...new Set(list)]);
        return ok(b);
      }
      if (a === 'removeShelf') {
        const b = need(p), list = shelvesOf(b), k = list.indexOf(p.library);
        if (k < 0) throw new Error('Il libro non è in questo scaffale');
        if (list.length < 2) throw new Error('È il suo unico scaffale: usa Cambia scaffale');
        const was = copiesFor(b.copies, list);
        list.splice(k, 1);
        b.copies = Math.max(list.length, was - 1);
        setShelves(b, list);
        return ok(b);
      }
      if (a === 'setRead') {
        const b = need(p);
        const rb = (b.rb || []).filter((m) => m !== p.member);
        const rd = { ...(b.rd || {}) };
        delete rd[p.member];
        if (p.read !== false) { rb.push(p.member); rd[p.member] = p.date || todayISO(); }
        b.rb = rb; b.rd = rd;
        if (p.read !== false) for (const k of ['tr', 'tp', 'rn']) if (b[k]) { delete b[k][p.member]; if (!Object.keys(b[k]).length) delete b[k]; }
        return ok(b, { readBy: rb });
      }
      if (a === 'setToRead') {
        const b = need(p), tr = { ...(b.tr || {}) };
        delete tr[p.member];
        if (p.on !== false) tr[p.member] = todayISO();
        if (Object.keys(tr).length) b.tr = tr; else delete b.tr;
        if (b.tp) { delete b.tp[p.member]; if (!Object.keys(b.tp).length) delete b.tp; }
        return ok(b);
      }
      if (a === 'setToReadOrder') {
        const order = {};
        for (const b of db.books) {
          if (!b.tr || !(p.member in b.tr)) continue;
          const k = (p.ids || []).indexOf(b.id);
          const tp = { ...(b.tp || {}) };
          delete tp[p.member];
          if (k >= 0) { tp[p.member] = order[b.id] = k + 1; }
          if (Object.keys(tp).length) b.tp = tp; else delete b.tp;
        }
        return { ok: true, order };
      }
      if (a === 'setReading') {
        const b = need(p), rn = { ...(b.rn || {}) };
        delete rn[p.member];
        if (p.on !== false) {
          rn[p.member] = p.date || todayISO();
          for (const k of ['tr', 'tp']) if (b[k]) { delete b[k][p.member]; if (!Object.keys(b[k]).length) delete b[k]; }
        }
        if (Object.keys(rn).length) b.rn = rn; else delete b.rn;
        return ok(b);
      }
      if (a === 'setCover') { const b = need(p); b.cover = p.cover; return ok(b); }
      // A photo goes to the family's Drive (apps-script/covers.gs): the demo has none.
      if (a === 'uploadCover') { need(p); throw new Error('Nella prova le foto non si salvano: serve il foglio di casa'); }
      if (a === 'updateBook') {
        const b = need(p), q = p.patch || {};
        const map = { title: 't', author: 'a', publisher: 'pub', year: 'year', language: 'lang', isbn: 'isbn', notes: 'notes', seriesName: 'sn', seriesOrder: 'so', cover: 'cover', copies: 'copies', library: 'l', subjects: 'subjects', format: 'f', borrowedFrom: 'bf' };
        for (const k in q) if (map[k]) { if (q[k] === '' || q[k] === null) delete b[map[k]]; else b[map[k]] = q[k]; }
        setShelves(b, shelvesOf(b));
        if (q.title && q.title !== p.title) db.loans.forEach((l) => { if (l.book === p.title) l.book = q.title; });
        return ok(b);
      }
      // Like handleMarkGone in api.gs: the row stays with its reads; a blank reason undoes it.
      if (a === 'markGone') {
        const b = need(p);
        if (!p.reason) { delete b.g; return ok(b); }
        if (db.loans.some((l) => (l.bookId ? l.bookId === b.id : l.book === b.t))) throw new Error('Il libro è in prestito: segna prima la restituzione');
        b.g = p.reason;
        for (const k of ['l', 'h', 'copies']) delete b[k];
        if (splitShelves(b.f).includes(NOT_OURS)) b.f = NOT_OURS; else delete b.f;
        return ok(b);
      }
      if (a === 'deleteBook') { const b = need(p); db.books = db.books.filter((x) => x !== b); return { ok: true }; }
      if (a === 'lendBook') {
        const l = { id: 'L' + String(db.loans.length + 10).padStart(3, '0'), bookId: find(p)?.id || '', book: p.title, library: p.library || '', lentBy: p.lentBy, borrowedBy: p.borrowedBy, dateLent: todayISO(), expectedReturn: p.expectedReturn || '', notes: p.notes || '' };
        db.loans.push(l);
        return { ok: true, loanId: l.id, loan: clone(l) };
      }
      if (a === 'returnBook') {
        const l = db.loans.find((x) => x.id === p.loanId);
        if (!l) throw new Error('loan not found');
        db.loans = db.loans.filter((x) => x !== l);
        if (p.library === undefined) return { ok: true };
        let b = find({ id: p.id || l.bookId, title: p.title });
        if (!b) { b = { r: nextRow(), id: newId(), t: p.title, a: '', l: p.library, added: todayISO() }; db.books.push(b); return ok(b, { addedToBooks: true }); }
        placeCopy(b, p.library, p.from || l.library); delete b.h;
        return ok(b);
      }
      if (a === 'scanIsbn') {
        const ex = db.books.filter((b) => key(b.isbn) === key(p.isbn));
        if (ex.length) return { ok: true, status: 'duplicate', isbn: p.isbn };
        const m = look[p.isbn];
        if (!m) { db.review.push({ isbn: p.isbn, library: p.library || '', status: 'Manca Titolo', added: todayISO() }); return { ok: true, status: 'notFound', isbn: p.isbn }; }
        const b = { r: nextRow(), id: newId(), t: m.title, a: m.author, isbn: p.isbn, pub: m.publisher, year: m.year, l: p.library, added: todayISO() };
        db.books.push(b);
        return ok(b, { status: 'added', ...dropWishes('', p.isbn) });
      }
      if (a === 'setCopies') { const b = db.books.find((x) => key(x.isbn) === key(p.isbn) && shelvesOf(x).includes(p.library)); b.copies = p.copies; setShelves(b, shelvesOf(b)); return ok(b, { copies: b.copies || 1 }); }
      if (a === 'addCopies') { const b = need(p); return ok(b, { copies: addCopies(b, '', Math.trunc(Number(p.delta)) || 0).copies }); }
      if (a === 'addCopyToShelf') {
        const same = p.isbn ? db.books.filter((x) => key(x.isbn) === key(p.isbn)) : [];
        const b = same.find((x) => shelvesOf(x).includes(p.library)) || same[0] || need(p);
        return ok(b, addCopies(b, p.library || '', 1));
      }
      throw new Error('unknown action');
    },
  };
}

const demoServer = (() => {
  let db = null;
  const bid = (n) => 'B' + String(n).padStart(4, '0');
  const LOOK = {
    '9788806219352': { title: 'Se questo è un uomo', author: 'Primo Levi', publisher: 'Einaudi', year: '2014', language: 'Italian', coverUrl: '' },
    '9788845292613': { title: 'Il signore degli anelli', author: 'J. R. R. Tolkien', publisher: 'Bompiani', year: '2020', language: 'Italian', coverUrl: '' },
  };
  async function ready() {
    if (db) return db;
    const get = (u) => fetch(u).then((r) => r.json()).catch(() => []);
    const [books, loans] = await Promise.all([get('data/demo/books.json'), get('data/demo/loans.json')]);
    db = {
      books: books.map((b, i) => ({ ...b, r: b.r || i + 2, id: b.id || bid(i + 1) })), loans,
      review: [{ isbn: '9791255022077', library: 'Libreria - ingresso', status: 'Manca Titolo', added: todayISO() }],
      wish: [
        { w: 'W0001', t: 'Il signore degli anelli', a: 'J. R. R. Tolkien', isbn: '9788845292613', link: 'https://www.amazon.it/dp/8845292614', by: 'Giulia', added: todayISO() },
        { w: 'W0002', t: 'Se questo è un uomo', a: 'Primo Levi', isbn: '9788806219352', link: 'https://www.amazon.it/dp/8806219359', by: 'Mamma', added: todayISO(), notes: 'Edizione tascabile' },
      ],
    };
    return db;
  }
  const sim = localScript(LOOK);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const to13 = (ten) => { const c = '978' + ten.slice(0, 9); let s = 0; for (let i = 0; i < 12; i++) s += +c[i] * (i % 2 ? 3 : 1); return c + ((10 - (s % 10)) % 10); };
  return {
    async amazon(url) {
      await sleep(600);
      const u = String(url).match(/https?:\/\/\S+/)?.[0] || '';
      const host = u.match(/^https?:\/\/([^/?#]+)/)?.[1] || '';
      if (!/(^|\.)amazon\.[a-z.]+$|^amzn\.|^a\.co$/.test(host)) throw new Error('Non è un link di Amazon');
      const asin = u.match(/\/(?:dp|gp\/product|gp\/aw\/d|d)\/([A-Z0-9]{10})(?=[/?#]|$)/i)?.[1]?.toUpperCase();
      if (!asin) throw new Error('Nella prova i link brevi non si aprono: usa quello lungo, con /dp/');
      const isbn = /^\d{9}[\dX]$/.test(asin) ? to13(asin) : '';
      return { ok: true, link: `https://${host}/dp/${asin}`, asin, isbn, info: LOOK[isbn] || null };
    },
    async books() { await ready(); await sleep(250); return clone({ ...db, updatedAt: new Date().toISOString() }); },
    async lookup(isbn) { await sleep(500); return LOOK[isbn] || null; },
    async call(a, p) {
      await ready();
      await sleep(220);
      return sim.use(db).run(a, p);
    },
  };
})();
