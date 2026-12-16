// Home Library — the family's books, on the phone, like Apple Books.
//
// One module per concern: api.js (the sheet), covers.js (artwork),
// scanner.js (barcodes), ui.js (helpers and app chrome), family.js (who and
// where). This file holds the state and every screen.

import * as api from './api.js';
import { MEMBERS, SHELVES, LANGUAGES, SUBJECTS, subjectsOf, shelfShort, langLabel, applySettings } from './family.js';
import {
  coverHTML,
  coverInner,
  clothOf,
  safeCover,
  isPhoto,
  loadPhoto,
  cropPhoto,
  freePhoto,
  findCover,
  coverChoices,
  fillMissing,
  applyFound,
  missingCount,
  onDeadCover,
  searchBooks,
  amazonLink,
} from './covers.js';
import * as scanner from './scanner.js';
import {
  $,
  $$,
  esc,
  fold,
  plural,
  isPhone,
  RM,
  LS,
  ICON,
  face,
  SPRING,
  EXIT,
  lock,
  unlock,
  todayISO,
  fmtDay,
  daysSince,
  segHTML,
  setSeg,
  popMenu,
  closeMenu,
  openModal,
  setModal,
  closeModal,
  modalBody,
  modalOpen,
  toast,
  tick,
} from './ui.js';

/* =====================================================================
   State
   ===================================================================== */

function legacy(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}
const OLD_TAB = { catalogo: 'libreria', io: 'io', prestiti: 'prestiti', famiglia: 'famiglia' };

const S = {
  books: [],
  loans: [],
  review: [],
  wish: [],
  byId: new Map(),
  loanOf: new Map(),
  me: LS.get('hl.me', '') || legacy('hl_selected_member'),
  tab: LS.get('hl.tab', '') || OLD_TAB[legacy('hl_last_tab')] || 'libreria',
  q: '',
  avail: 'all',
  shelfF: '',
  langF: '',
  subjF: '',
  sort: LS.get('hl.sort', 'title'),
  view: LS.get('hl.view', 'grid'),
  loanF: '',
  addShelf: LS.get('hl.addShelf', '') || legacy('hl_scan_shelf'),
  loaded: false,
  offline: false,
  lastLoad: 0,
  updatedAt: null,
  firsts: new Map(),
};

/* ---------- sorting keys ---------- */
const PART = /^(de|di|da|del|della|dei|degli|delle|dal|dalla|lo|la|le|van|von|der|du)$/i;
function surname(n) {
  n = String(n || '')
    .split(/\s*[,;]\s*/)[0]
    .trim();
  const w = n.split(/\s+/);
  if (w.length < 2) return n;
  let i = w.length - 1;
  if (PART.test(w[i - 1])) i--;
  return w.slice(i).join(' ');
}
// Authors: "Nome Cognome, Nome Cognome" (the script tidies them, tidyAuthor_).
// One person = the same letters, whatever the accents, dots and spaces.
const authorsOf = (s) =>
  String(s || '')
    .split(/\s*[,;]\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
const personKey = (n) => fold(n).replace(/[^a-z0-9]/g, '');
const byPerson = (k) => (b) => authorsOf(b.author).some((n) => personKey(n) === k);
// Every person in the library and Da comprare: key → { name (the spelling most books use), n }.
function peopleAll() {
  const seen = new Map();
  for (const x of [...S.books, ...S.wish])
    for (const n of authorsOf(x.author)) {
      const k = personKey(n);
      if (!k) continue;
      const p = seen.get(k) || { spell: new Map(), n: 0 };
      p.spell.set(n, (p.spell.get(n) || 0) + 1);
      p.n++;
      seen.set(k, p);
    }
  return new Map([...seen].map(([k, p]) => [k, { name: [...p.spell].sort((a, b) => b[1] - a[1])[0][0], n: p.n }]));
}
// A name typed in a form that isn't the library's: the library's spelling of
// the same person, or null. The same letters ("Perez" / "Pérez", "J.K." /
// "J. K."), initials of a full name ("T. T. Sutherland" / "Tui T.
// Sutherland"), or a typo or two in a name long enough ("Tolkein").
function knownAuthor(name, people = peopleAll()) {
  const k = personKey(name);
  if (!k) return null;
  const same = people.get(k);
  if (same) return same.name !== name.trim() ? same.name : null;
  const w = fold(name)
    .split(/[\s.]+/)
    .filter(Boolean);
  const last = personKey(w[w.length - 1] || '');
  let best = null,
    bestScore = 0;
  for (const [pk, p] of people) {
    const v = fold(p.name)
      .split(/[\s.]+/)
      .filter(Boolean);
    let score = 0;
    if (
      w.length > 1 &&
      v.length === w.length &&
      personKey(v[v.length - 1]) === last &&
      v.slice(0, -1).every((g, i) => g[0] === w[i][0]) &&
      (v.slice(0, -1).some((g) => g.length === 1) || w.slice(0, -1).some((g) => g.length === 1))
    )
      score = 3;
    else if (k.length >= 7 && Math.abs(pk.length - k.length) <= 2 && editDistance(pk, k) <= (k.length >= 12 ? 2 : 1))
      score = 2;
    if (score && (score > bestScore || (score === bestScore && p.n > best.n))) {
      best = p;
      bestScore = score;
    }
  }
  return best ? best.name : null;
}
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// The author field of a form: suggestions from the library as you type, and
// under it "Nella libreria è scritto …" for a name written another way.
function authorFieldHTML(value, placeholder = 'Nome Cognome') {
  return `<label class="row"><span>Autore</span><input name="author" value="${esc(value || '')}" placeholder="${esc(placeholder)}" autocomplete="off" list="authorsDL"></label>`;
}
function authorHintHTML() {
  return `<p class="foot ahint" data-ahint hidden></p><datalist id="authorsDL">${[...peopleAll().values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 800)
    .map((p) => `<option value="${esc(p.name)}">`)
    .join('')}</datalist>`;
}
function bindAuthorHint(f) {
  const input = f.elements.author,
    hint = $('[data-ahint]', f);
  if (!input || !hint) return;
  const people = peopleAll();
  const check = () => {
    const names = authorsOf(input.value);
    const fix = names.map((n) => knownAuthor(n, people));
    hint.hidden = !fix.some(Boolean);
    if (hint.hidden) return;
    hint.innerHTML = `Nella libreria è scritto ${fix
      .filter(Boolean)
      .map((x) => `<b>${esc(x)}</b>`)
      .join(', ')}. <button type="button" class="linkbtn">Usa questo</button>`;
    hint.querySelector('button').onclick = () => {
      input.value = names.map((n, i) => fix[i] || n).join(', ');
      input.dispatchEvent(new Event('input'));
    };
  };
  let t = 0;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(check, 250);
  });
  check();
}

const ART = /^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las)\s+|^(l|un|dell|nell|all)['’]\s*/i;
const titleKey = (t) => fold(String(t || '').replace(ART, '')).replace(/^[^a-z0-9]+/, '');

function prep(b) {
  b._t = titleKey(b.title);
  b._a = fold(surname(b.author)) || '\uffff'; // no author: last
  b._s = b.series ? fold(b.series) + '\u0001' + String(b.seriesNo).padStart(4, '0') : '';
  b._hay = fold(
    [
      b.title,
      b.author,
      b.publisher,
      b.isbn,
      b.series,
      b.subjects,
      ...b.shelves,
      ...b.shelves.map(shelfShort),
      ...(b.formats || []),
      b.year,
      b.notes,
    ].join(' '),
  );
  return b;
}
// A refresh that brings nothing the screens don't already show (including
// what this device just saved, like a cover it found) doesn't redraw them.
const sigOf = (d) => JSON.stringify([d.books, d.loans, d.review, d.wish, d.settings]);
function setData(d) {
  S.settings = d.settings || null;
  applySettings(S.settings); // before prep: subjects and shelves as the sheet lists them
  S.books = d.books.map(prep);
  S.loans = d.loans;
  S.borrowers = d.borrowers || [];
  S.review = d.review || [];
  S.wish = d.wish || [];
  S.updatedAt = d.updatedAt || S.updatedAt;
  applyFound(S.books);
  derive();
}
// Loans point at their book's BookID. An older loan without one goes by
// title: the copy on the loan's shelf when there are several.
function derive() {
  S.byId = new Map(S.books.map((b) => [b.id, b]));
  S.loanOf = new Map();
  for (const l of S.loans) {
    const free = (x) => !S.loanOf.has(x.id);
    const same = S.books.filter((b) => b.title === l.title);
    const b =
      (l.bookId && S.books.find((x) => x.bookId === l.bookId)) ||
      same.find((x) => x.shelves.includes(l.shelf) && free(x)) ||
      same.find(free);
    if (b) {
      S.loanOf.set(b.id, l);
      l.key = b.id;
    } else l.key = '';
  }
}
// Rows are matched by the id the action was made on, else by row + title.
// Row numbers shift when the sheet deletes a row, so a clash with a
// different book means the local copy is stale: take a fresh one.
function mergeBook(nb, oldId) {
  if (!nb) return null;
  prep(nb);
  let i = oldId ? S.books.findIndex((x) => x.id === oldId) : -1;
  if (i < 0) i = S.books.findIndex((x) => x.row && x.row === nb.row && x.title === nb.title);
  if (i >= 0) S.books[i] = nb;
  else {
    if (S.byId.has(nb.id)) {
      nb.id += ':' + Date.now();
      setTimeout(() => refresh(true), 1500);
    }
    S.books.push(nb);
  }
  derive();
  return nb;
}
const stubBook = (l) =>
  prep({
    id: 'stub:' + l.id,
    row: 0,
    title: l.title,
    author: '',
    shelf: l.shelf,
    shelves: l.shelf ? [l.shelf] : [],
    lang: 'Italian',
    heldBy: '',
    series: '',
    seriesNo: '',
    isbn: '',
    publisher: '',
    year: '',
    cover: '',
    subjects: '',
    notes: '',
    copies: 1,
    formats: [],
    readBy: [],
    readOn: {},
    toRead: {},
    toReadOrder: {},
    reading: {},
    added: '',
    bookId: '',
    stub: true,
  });
const bookOfLoan = (l) => S.byId.get(l.key) || stubBook(l);
// How the script finds a book: its BookID, else the row it was on and its title.
const ref = (b) => ({ id: b.bookId || undefined, row: b.row, title: b.title });
const YEAR = String(new Date().getFullYear());
const readOn = (b, m) => b.readOn?.[m] || '';
const lateBy = (l) => (l.due ? daysSince(l.due) : 0);

function statusOf(b) {
  const l = S.loanOf.get(b.id) || (b.stub ? S.loans.find((x) => 'stub:' + x.id === b.id) : null);
  if (l)
    return { k: 'loan', text: `Prestato a ${l.borrowedBy}`, short: `Prestato a ${l.borrowedBy}`, late: lateBy(l), l };
  if (b.heldBy) {
    const t = b.heldBy === S.me ? "Ce l'hai tu" : `Ce l'ha ${b.heldBy}`;
    return { k: 'held', text: t, short: t };
  }
  if (gone(b)) return { k: 'gone', text: goneText(b), short: b.gone };
  if (notOurs(b))
    return { k: 'other', text: b.borrowedFrom ? `Prestato da ${b.borrowedFrom}` : 'Non è nostro', short: 'Da altri' };
  if (digitalOnly(b)) return { k: 'digital', text: `Su ${ownFormats(b).join(' e ')}`, short: ownFormats(b).join(', ') };
  return { k: 'shelf', text: b.shelves.length ? `In libreria · ${shelvesLabel(b)}` : 'In libreria', short: '' };
}
// A book is on every shelf its Library lists; Copies counts them all (never fewer than the shelves).
const shelvesLabel = (b) => b.shelves.map(shelfShort).join(', ');
// Formats we own; "Da altri" isn't one: it marks a book someone lent us to read.
const NOT_OURS = api.NOT_OURS,
  OTHERS = 'fmt:' + NOT_OURS;
const ownFormats = (b) => (b.formats || []).filter((f) => f !== NOT_OURS);
// Digital only: owned on Kindle, Apple Books… with no paper copy in the house.
const digitalOnly = (b) => !b.shelves.length && ownFormats(b).length > 0;
// Lent to us: read here, not ours. Out of the library's counts and lists.
const notOurs = (b) => !b.shelves.length && !ownFormats(b).length && !!b.formats?.includes(NOT_OURS);
// No longer in the house (F1): given away, sold, lost, or given back to whoever lent it.
// The row stays with its reads; out of the library like a book lent to us.
const GONE = 'gone';
const gone = (b) => !!b.gone;
const goneText = (b) =>
  b.gone === api.GIVEN_BACK
    ? `Restituito${b.borrowedFrom ? ' a ' + b.borrowedFrom : ''}`
    : `Non più in casa · ${b.gone.toLowerCase()}`;
// Not part of our library: lent to us, or gone. Out of its counts and lists.
const away = (b) => notOurs(b) || gone(b);
// No paper copy of ours in the house: can't be taken, lent or counted.
const paperless = (b) => digitalOnly(b) || away(b);
const ours = () => S.books.filter((b) => !away(b));
// A shelf, '—' (no shelf, not digital), 'fmt:Kindle' (a digital format, or fmt:Da altri, given back or not)
// or 'gone' (ours once, no longer in the house).
const onShelf = (b, s) =>
  s === GONE
    ? gone(b) && !notOurs(b)
    : s === '—'
      ? !b.shelves.length && !b.formats?.length && !gone(b)
      : s.startsWith('fmt:')
        ? !!b.formats?.includes(s.slice(4))
        : b.shelves.includes(s);
const shelfName = (s) =>
  s === GONE ? 'Non più in casa' : s === '—' ? 'Senza scaffale' : s.startsWith('fmt:') ? s.slice(4) : shelfShort(s);
// Section heading for a place: a shelf, 'Digitale · Kindle', 'Da altri', 'Non più in casa'.
const placeTitle = (s) =>
  s === GONE
    ? 'Non più in casa'
    : s === '—'
      ? 'Senza scaffale'
      : s === OTHERS
        ? 'Da altri · letti, non nostri'
        : s.startsWith('fmt:')
          ? 'Digitale · ' + s.slice(4)
          : s;
// Digital formats we own something on (not "Da altri").
const formatsAll = () =>
  api.FORMATS.filter((f) => S.books.some((b) => b.formats?.includes(f))).concat(
    [...new Set(S.books.flatMap(ownFormats))].filter((f) => !api.FORMATS.includes(f)).sort(),
  );
const minCopies = (b) => Math.max(1, b.shelves.length);
// Where a copy goes back: the shelf a loan came from, or the book's only shelf. '' = ask.
const homeOf = (b, l) =>
  l?.shelf && (b.shelves.includes(l.shelf) || !b.shelves.length) ? l.shelf : b.shelves.length === 1 ? b.shelf : '';
const shelvesAll = () => {
  const known = SHELVES.map((s) => s.key);
  const extra = [...new Set(S.books.flatMap((b) => b.shelves).filter((s) => !known.includes(s)))].sort();
  return [...known, ...extra];
};
const seriesAll = () => {
  const m = new Map();
  for (const b of S.books) if (b.series) (m.get(b.series) || m.set(b.series, []).get(b.series)).push(b);
  return [...m.entries()]
    .map(([name, list]) => ({ name, list: list.sort((a, b) => a._s.localeCompare(b._s) || a._t.localeCompare(b._t)) }))
    .sort((a, b) => fold(a.name).localeCompare(fold(b.name)));
};

/* =====================================================================
   Talking to the sheet
   ===================================================================== */

async function refresh(quiet) {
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
async function act(action, payload, okMsg) {
  if (!api.canWrite()) {
    openConnect(true);
    throw new Error('NO_TOKEN');
  }
  try {
    const r = await api.write(action, payload, S, { background: true });
    if (r.queued) queuedNow();
    if (r.book) mergeBook(r.book, payload.__id);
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
function queuedNow() {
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
    b.heldBy,
    b.cover,
    b.subjects,
    b.readBy,
    b.readOn,
    b.reading,
    b.toRead,
    b.formats,
    b.borrowedFrom,
    b.gone,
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
function humanError(m) {
  if (/book not found/.test(m || '')) return 'Nel foglio non trovo più questo libro: aggiorna e riprova';
  if (/loan not found/.test(m || '')) return 'Questo prestito non è più nel foglio: aggiorna e riprova';
  return m || 'Operazione non riuscita';
}
const withId = (b, extra) => ({ ...ref(b), ...extra, __id: b.id });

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
async function backgroundCovers(force) {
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
function paintCover(b) {
  for (const cv of $$(`[data-id="${CSS.escape(b.id)}"] .cv`)) cv.innerHTML = coverInner(b);
  if (D.open?.id === b.id) refreshDetail();
}

/* =====================================================================
   Building blocks
   ===================================================================== */

// Libreria's frame around a cover: dark grey when you have it, light grey when
// you've read it. It replaces the "Ce l'hai tu" caption there.
const frameOf = (b) =>
  !S.me || S.loanOf.get(b.id) ? '' : b.heldBy === S.me ? ' fr-held' : b.readBy.includes(S.me) ? ' fr-read' : '';
const isMine = (b, st) => st.k === 'held' && b.heldBy === S.me;

// `plain`: the caption isn't the book's status, so it isn't coloured like one.
// `framed`: Libreria's frames instead of "Ce l'hai tu".
function cellHTML(b, cap, plain, framed) {
  const st = plain ? { k: '', short: '' } : statusOf(b);
  const caption = cap !== undefined ? cap : framed && isMine(b, st) ? '' : st.short;
  // Its name is the text it shows (title, author, caption), so a screen reader and voice
  // control say what's on screen; the drawn cover repeats the title and stays silent, and
  // the status, when the caption doesn't show it, is read but not seen.
  const unseen = st.short && st.short !== caption ? `<span class="vh">, ${esc(st.short)}</span>` : '';
  return `<button type="button" class="cell${framed ? frameOf(b) : ''}${D.open?.id === b.id ? ' held' : ''}" data-id="${esc(b.id)}"><span class="cbox" aria-hidden="true">${coverHTML(b, digitalOnly(b))}</span><span class="ct">${esc(b.title)}</span><span class="ca">${b.author ? `<span class="vh">di </span>${esc(b.author)}` : ' '}</span>${caption ? `<span class="cs ${st.k}${st.late > 0 ? ' late' : ''}">${esc(caption)}</span>` : ''}${unseen}</button>`;
}
function badgesOf(b, st) {
  return [
    b.series ? `<span class="badge series">${esc(b.series)}${b.seriesNo ? ' · ' + esc(b.seriesNo) : ''}</span>` : '',
    st.k === 'loan'
      ? `<span class="badge ${st.late > 0 ? 'late' : 'loan'}">${esc(st.short)}${st.late > 0 ? ' · in ritardo' : ''}</span>`
      : st.k === 'held'
        ? `<span class="badge held">${esc(st.short)}</span>`
        : '',
    b.copies > 1 ? `<span class="badge">${b.copies} copie</span>` : '',
  ].join('');
}
function rowHTML(b, sub, opts = {}) {
  const st = statusOf(b);
  const badges = opts.noBadges ? '' : badgesOf(b, opts.framed && isMine(b, st) ? { k: '' } : st);
  const shelf =
    !opts.noShelf && b.shelves.length && st.k === 'shelf' ? `<span class="rs">${esc(shelvesLabel(b))}</span>` : '';
  return `<button type="button" class="row brow${opts.framed ? frameOf(b) : ''}${D.open?.id === b.id ? ' held' : ''}" data-id="${esc(b.id)}"${opts.loan ? ` data-loan="${esc(opts.loan)}"` : ''}><span class="cbox">${coverHTML(b, digitalOnly(b))}</span><span class="rt"><b>${esc(b.title)}</b>${sub === '' ? '' : `<span>${esc(sub ?? (b.author || 'Autore non indicato'))}</span>`}${shelf}${badges ? `<span class="badges">${badges}</span>` : ''}${opts.extra || ''}</span>${ICON.chev}</button>`;
}
function stripHTML(id, title, items, cap) {
  if (!items.length) return '';
  return `<section class="shelf-s" id="${id}"><div class="shelf-h"><h2>${esc(title)}</h2></div><div class="strip">${items.map((x) => cellHTML(x.b || x, cap ? cap(x) : undefined)).join('')}</div></section>`;
}
// A newer app is out (api.onNewerVersion): said on every tab until it reloads.
const newerHTML = () =>
  S.newer
    ? '<p class="warn">C\'è una versione nuova dell\'app: si aggiorna quando la riapri. <button type="button" class="tb strong" data-reload>Aggiorna ora</button></p>'
    : '';
const notice = () =>
  newerHTML() +
  (api.demo
    ? '<p class="warn">Modalità prova: stai guardando una copia della libreria e le modifiche non vengono salvate.</p>'
    : api.pending() && S.offline
      ? `<p class="warn">${S.offline ? 'Sei offline o il foglio non risponde. ' : ''}${plural(api.pending(), 'modifica salvata', 'modifiche salvate')} sul telefono: ${api.pending() === 1 ? 'la invio' : 'le invio'} al foglio appena torna la connessione.</p>`
      : S.offline
        ? '<p class="warn">Sei offline o il foglio non risponde: vedi l\'ultima copia salvata.</p>'
        : '');

/* =====================================================================
   Tabs and chrome
   ===================================================================== */

// Page titles (the tab bar keeps its short labels in index.html).
const TABS = { io: 'I miei libri', libreria: 'Libreria', prestiti: 'Prestiti', famiglia: 'Famiglia' };
let largeObs;

function setTab(t, keepScroll) {
  if (!TABS[t]) t = 'libreria';
  S.tab = t;
  LS.set('hl.tab', t);
  $$('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
  const i = Object.keys(TABS).indexOf(t);
  $('.tabbar-in').style.setProperty('--i', i);
  $$('.view').forEach((v) => v.classList.toggle('on', v.id === 'v-' + t));
  $('#barTitle').textContent = TABS[t];
  renderAll();
  if (!keepScroll) scrollTo(0, 0);
}
$$('.tab').forEach(
  (b) =>
    (b.onclick = () =>
      S.tab === b.dataset.tab ? scrollTo({ top: 0, behavior: RM.matches ? 'auto' : 'smooth' }) : setTab(b.dataset.tab)),
);
// Focus in the same tap, or iOS won't bring up the keyboard.
$('#searchTab').onclick = () => {
  if (S.tab !== 'libreria') setTab('libreria');
  $('#q').focus({ preventScroll: true });
  $('#q').scrollIntoView({ block: 'center', behavior: RM.matches ? 'auto' : 'smooth' });
};

// A device without the link sees no library: only how to connect, or the demo.
function renderLocked() {
  const v = $('#v-' + S.tab);
  v.innerHTML = `<h1 class="large">Libreria di casa</h1>
    <div class="empty locked"><b>Collega questo dispositivo</b>La libreria è privata: per vederla serve il link di collegamento. Lo trovi nel foglio (📚 Libreria → Link per collegare l'app), oppure su un telefono di casa già collegato (⋯ → Collegamento).
      ${api.pending() ? `<p class="warn">${plural(api.pending(), 'modifica fatta su questo telefono aspetta', 'modifiche fatte su questo telefono aspettano')}: le invio al foglio appena apri il nuovo link.</p>` : ''}
      <div class="btns"><button type="button" class="bt fill" id="lkGo">Ho il link</button><a class="bt gray" href="?demo">Guarda la demo</a></div></div>`;
  $('#lkGo').onclick = () => openConnect(true);
  v.__h = '';
  delete v.dataset.built; // drawn again in full once connected
}

function renderAll() {
  // Not connected yet: only the lock screen, without tabs, + and ⋯ (they need the library).
  document.body.classList.toggle('is-locked', !!S.locked && !api.demo);
  if (S.locked && !api.demo) return renderLocked();
  // A mistake in drawing one tab leaves that tab with a message, not the
  // whole app stuck: the bar, the other tabs and the book pages still work.
  try {
    ({ io: renderIo, libreria: renderLib, prestiti: renderLoans, famiglia: renderFamily })[S.tab]();
  } catch (err) {
    console.error(err);
    const v = $('#v-' + S.tab);
    v.__h = '';
    delete v.dataset.built;
    v.innerHTML = `<h1 class="large">${esc(TABS[S.tab])}</h1><div class="empty"><b>Questa pagina non si è aperta</b>Riprova tra poco, o aggiorna l'app.<div class="btns"><button type="button" class="bt gray" id="tabRetry">Riprova</button></div></div>`;
    $('#tabRetry').onclick = () => renderAll();
  }
  // Your face lives in the top bar, next to ⋯ +, on every tab and when scrolled.
  const me = $('#barMe');
  me.hidden = !S.me;
  if (S.me) {
    setHTML(me, face(S.me, 40));
    me.setAttribute('aria-label', `Sei ${S.me}: cambia persona`);
    me.onclick = () => openChooser();
  }
  const big = $('.view.on .large');
  largeObs?.disconnect();
  if (big) {
    const top = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--top')) || 0;
    largeObs = new IntersectionObserver(([e]) => $('#bar').classList.toggle('scrolled', !e.isIntersecting), {
      rootMargin: `-${56 + top}px 0px 0px 0px`,
    });
    largeObs.observe(big);
  }
  if (S.tab !== 'libreria') {
    $('#index').hidden = true;
    document.body.classList.remove('has-index');
  }
}

/* =====================================================================
   Libreria
   ===================================================================== */

function libList() {
  let l = S.books;
  // Books lent to us, or no longer in the house, show only when asked for (Scaffale → Da altri,
  // Non più in casa) or searched.
  if (S.shelfF !== OTHERS && S.shelfF !== GONE && !S.q.trim()) l = l.filter((b) => !away(b));
  if (S.avail === 'home') l = l.filter((b) => !S.loanOf.has(b.id) && !paperless(b));
  else if (S.avail === 'out') l = l.filter((b) => S.loanOf.has(b.id) || b.heldBy);
  if (S.shelfF) l = l.filter((b) => onShelf(b, S.shelfF));
  if (S.langF) l = l.filter((b) => b.lang === S.langF);
  if (S.subjF) l = l.filter((b) => (S.subjF === '—' ? !subjectsOf(b).length : subjectsOf(b).includes(S.subjF)));
  const isbn = /\d{9}/.test(S.q.replace(/[\s-]/g, '')) && scanner.normIsbn(S.q);
  if (isbn) l = l.filter((b) => scanner.normIsbn(b.isbn) === isbn);
  else {
    const terms = fold(S.q).trim().split(/\s+/).filter(Boolean);
    if (terms.length) l = l.filter((b) => terms.every((t) => b._hay.includes(t)));
  }
  const by =
    {
      title: (a, b) => a._t.localeCompare(b._t) || a._a.localeCompare(b._a),
      author: (a, b) => a._a.localeCompare(b._a) || a._s.localeCompare(b._s) || a._t.localeCompare(b._t),
      recent: (a, b) => (b.added || '').localeCompare(a.added || '') || a._t.localeCompare(b._t),
      shelf: (a, b) => a._t.localeCompare(b._t), // grouped by shelf in renderLib
    }[S.sort] || ((a, b) => a._t.localeCompare(b._t));
  return l.slice().sort(by);
}
// Redraws a list of books in `box` keeping the element, and so the loaded
// cover, of every book that looks the same as before: only the books that
// changed are rebuilt, and the rest are moved into the new order. Replacing
// the whole list made every cover load and appear again after each change.
// Clicks are handled on the document, so a kept element needs nothing else.
// Writes HTML (or text) only when it's different from last time: rewriting
// even the same content above the grid makes the browser lay out all its
// covers again (a tenth of a second and more on a phone).
// true when it wrote: whoever binds handlers to the new content does it only then.
const setHTML = (el, html) => {
  if (!el || el.__h === html) return false;
  el.innerHTML = html;
  el.__h = html;
  return true;
};
const setText = (el, text) => {
  if (el && el.textContent !== text) el.textContent = text;
};
function patchBooks(box, wrapClass, books, htmlOf) {
  let wrap = box.firstElementChild;
  if (box.children.length !== 1 || !wrap || wrap.className !== wrapClass) {
    const htmls = books.map(htmlOf);
    box.innerHTML = `<div class="${wrapClass}">${htmls.join('')}</div>`;
    [...box.firstElementChild.children].forEach((el, i) => {
      el.__h = htmls[i];
    });
    return;
  }
  // Only books drawn here before are kept: the loading placeholders go.
  const old = new Map();
  for (const el of [...wrap.children])
    if (el.__h && el.dataset.id) old.set(el.dataset.id, el);
    else el.remove();
  const tpl = document.createElement('template');
  let prev = null;
  for (const b of books) {
    const html = htmlOf(b);
    let el = old.get(b.id);
    old.delete(b.id);
    if (!el || el.__h !== html) {
      tpl.innerHTML = html;
      const made = tpl.content.firstElementChild;
      made.__h = html;
      if (el) el.replaceWith(made); // in its place: the books after it don't move
      el = made;
    }
    const at = prev ? prev.nextSibling : wrap.firstChild;
    if (at !== el) wrap.insertBefore(el, at);
    prev = el;
  }
  old.forEach((el) => el.remove()); // books no longer in the list
}
const letterOf = (b) => {
  const c = ((S.sort === 'author' ? b._a : b._t)[0] || '').toUpperCase();
  return /[A-Z]/.test(c) ? c : '#';
};

const SORTS = [
  ['title', 'Titolo'],
  ['author', 'Autore'],
  ['recent', 'Aggiunti di recente'],
  ['shelf', 'Scaffale'],
];
const AVAIL = [
  ['all', 'Ovunque'],
  ['home', 'In casa'],
  ['out', 'Fuori posto'],
];
function renderLib() {
  const v = $('#v-libreria');
  if (!v.dataset.built) {
    v.dataset.built = '1';
    v.innerHTML = `<h1 class="large">Libreria</h1><p class="sub" id="libSub"></p>
      <div class="libbar"><label class="sf">${ICON.search}<input id="q" type="search" enterkeyhint="search" placeholder="Titolo, autore, ISBN…" autocomplete="off" aria-label="Cerca nella libreria per titolo, autore, serie, ISBN o scaffale"><button type="button" class="sclear" id="qClear" aria-label="Cancella" hidden>${ICON.clear}</button></label>
        <div class="vseg" id="viewSeg" role="radiogroup" aria-label="Mostra"><button type="button" role="radio" data-v="grid" aria-label="Copertine">${ICON.grid}</button><button type="button" role="radio" data-v="list" aria-label="Elenco">${ICON.list}</button></div></div>
      <div class="filters" id="libFilters">
        <button type="button" class="pd sortpd" id="sortPd" data-menu></button><span class="fsep" aria-hidden="true"></span>
        <button type="button" class="pd ftoggle" id="fToggle" aria-expanded="false" aria-controls="fGroup"></button>
        <div class="fgroup" id="fGroup"><button type="button" class="pd" id="availPd" data-menu></button><button type="button" class="pd" id="shelfPd" data-menu></button><button type="button" class="pd" id="langPd" data-menu></button><button type="button" class="pd" id="subjPd" data-menu></button></div>
        <button type="button" class="pd clr" id="clearF" hidden>Azzera</button></div>
      <div id="libNotice"></div><div id="libBody"></div>`;
    let qt;
    $('#q').addEventListener('input', (e) => {
      S.q = e.target.value;
      $('#qClear').hidden = !S.q;
      clearTimeout(qt);
      qt = setTimeout(() => S.tab === 'libreria' && renderLib(), 90);
    });
    $('#q').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') e.target.blur();
    });
    $('#qClear').onclick = () => {
      S.q = '';
      $('#q').value = '';
      $('#qClear').hidden = true;
      renderLib();
      $('#q').focus();
    };
    $('#viewSeg').onclick = (e) => {
      const b = e.target.closest('[data-v]');
      if (b && S.view !== b.dataset.v) {
        S.view = b.dataset.v;
        LS.set('hl.view', S.view);
        renderLib();
      }
    };
    $('#availPd').onclick = (e) =>
      popMenu(
        e.currentTarget,
        AVAIL.map(([k, l]) => ({
          label: l,
          on: S.avail === k,
          fn: () => {
            S.avail = k;
            renderLib();
          },
        })),
      );
    // on a phone the four filters fold into one "Filtri" button (wider screens show them all)
    $('#fToggle').onclick = () => {
      S.fOpen = !S.fOpen;
      renderLib();
    };
    $('#clearF').onclick = () => {
      S.avail = 'all';
      S.shelfF = '';
      S.langF = '';
      S.subjF = '';
      renderLib();
    };
    $('#shelfPd').onclick = (e) =>
      popMenu(e.currentTarget, [
        {
          label: 'Tutti gli scaffali',
          on: !S.shelfF,
          fn: () => {
            S.shelfF = '';
            renderLib();
          },
        },
        ...shelvesAll().map((s) => ({
          label: `${shelfShort(s)} · ${S.books.filter((b) => onShelf(b, s)).length}`,
          on: S.shelfF === s,
          fn: () => {
            S.shelfF = s;
            renderLib();
          },
        })),
        ...(S.books.some((b) => onShelf(b, '—'))
          ? [
              {
                label: `Senza scaffale · ${S.books.filter((b) => onShelf(b, '—')).length}`,
                on: S.shelfF === '—',
                fn: () => {
                  S.shelfF = '—';
                  renderLib();
                },
              },
            ]
          : []),
        ...formatsAll().map((f) => ({
          label: `${f} · ${S.books.filter((b) => onShelf(b, 'fmt:' + f)).length}`,
          on: S.shelfF === 'fmt:' + f,
          fn: () => {
            S.shelfF = 'fmt:' + f;
            renderLib();
          },
        })),
        ...(S.books.some(notOurs)
          ? [
              {
                label: `Da altri · ${S.books.filter(notOurs).length}`,
                on: S.shelfF === OTHERS,
                fn: () => {
                  S.shelfF = OTHERS;
                  renderLib();
                },
              },
            ]
          : []),
        ...(S.books.some((b) => onShelf(b, GONE))
          ? [
              {
                label: `Non più in casa · ${S.books.filter((b) => onShelf(b, GONE)).length}`,
                on: S.shelfF === GONE,
                fn: () => {
                  S.shelfF = GONE;
                  renderLib();
                },
              },
            ]
          : []),
      ]);
    $('#langPd').onclick = (e) =>
      popMenu(e.currentTarget, [
        {
          label: 'Tutte le lingue',
          on: !S.langF,
          fn: () => {
            S.langF = '';
            renderLib();
          },
        },
        ...[...new Set(S.books.map((b) => b.lang))]
          .sort((a, b) => (a === 'Italian' ? -1 : b === 'Italian' ? 1 : langLabel(a).localeCompare(langLabel(b))))
          .map((l) => ({
            label: `${langLabel(l)} · ${S.books.filter((b) => b.lang === l).length}`,
            on: S.langF === l,
            fn: () => {
              S.langF = l;
              renderLib();
            },
          })),
      ]);
    $('#subjPd').onclick = (e) =>
      popMenu(e.currentTarget, [
        {
          label: 'Tutti gli argomenti',
          on: !S.subjF,
          fn: () => {
            S.subjF = '';
            renderLib();
          },
        },
        ...SUBJECTS.map((x) => [x, S.books.filter((b) => subjectsOf(b).includes(x)).length])
          .filter(([, n]) => n)
          .map(([x, n]) => ({
            label: `${x} · ${n}`,
            on: S.subjF === x,
            fn: () => {
              S.subjF = x;
              renderLib();
            },
          })),
        {
          label: `Da classificare · ${S.books.filter((b) => !subjectsOf(b).length).length}`,
          on: S.subjF === '—',
          fn: () => {
            S.subjF = '—';
            renderLib();
          },
        },
      ]);
    $('#sortPd').onclick = (e) =>
      popMenu(e.currentTarget, [
        { head: 'Ordina per' },
        ...SORTS.map(([k, l]) => ({
          label: l,
          on: S.sort === k,
          fn: () => {
            S.sort = k;
            LS.set('hl.sort', k);
            renderLib();
          },
        })),
      ]);
  }
  const list = S.loaded ? libList() : [];
  const n = ours().length;
  const digi = S.books.filter(digitalOnly).length;
  setText(
    $('#libSub'),
    !S.loaded
      ? 'Apro la libreria…'
      : `${plural(n, 'libro', 'libri')}${digi ? ` · ${digi} ${digi === 1 ? 'digitale' : 'digitali'}` : ''}${list.length !== n ? ` · ${list.length} mostrati` : ''}`,
  );
  const pd = (el, on, text) => {
    el.classList.toggle('on', !!on);
    setHTML(el, `<span>${esc(text)}</span>${ICON.down}`);
  };
  setHTML(
    $('#sortPd'),
    `${ICON.sort}<span>${esc(SORTS.find(([k]) => k === S.sort)?.[1] || 'Titolo')}</span>${ICON.down}`,
  );
  $$('#viewSeg [data-v]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === S.view)));
  pd($('#availPd'), S.avail !== 'all', S.avail !== 'all' ? AVAIL.find(([k]) => k === S.avail)[1] : 'Dove');
  pd($('#shelfPd'), S.shelfF, S.shelfF ? shelfName(S.shelfF) : 'Scaffale');
  pd($('#langPd'), S.langF, S.langF ? langLabel(S.langF) : 'Lingua');
  pd($('#subjPd'), S.subjF, S.subjF ? (S.subjF === '—' ? 'Da classificare' : S.subjF) : 'Argomento');
  const oneLang = new Set(S.books.map((b) => b.lang)).size < 2 && !S.langF;
  if ($('#langPd').hidden !== oneLang) $('#langPd').hidden = oneLang;
  const filtered = S.avail !== 'all' || S.shelfF || S.langF || S.subjF;
  const nf = [S.avail !== 'all', S.shelfF, S.langF, S.subjF].filter(Boolean).length;
  $('#fToggle').classList.toggle('on', !!nf);
  $('#fToggle').setAttribute('aria-expanded', String(!!S.fOpen));
  setHTML($('#fToggle'), `${ICON.filter}<span>Filtri${nf ? ` · ${nf}` : ''}</span>${ICON.down}`);
  $('#fGroup').classList.toggle('open', !!S.fOpen);
  if ($('#clearF').hidden === !!filtered) $('#clearF').hidden = !filtered;
  setHTML($('#libNotice'), notice() + reviewTip());
  if ($('#revTip')) $('#revTip').onclick = openReviewList;
  const body = $('#libBody'),
    idx = $('#index');
  const noIndex = () => {
    idx.hidden = true;
    document.body.classList.remove('has-index');
  };
  if (!S.loaded) {
    body.innerHTML = `<div class="grid">${'<div class="sk"></div>'.repeat(12)}</div>`;
    return noIndex();
  }
  if (!n) {
    body.innerHTML = '<div class="empty"><b>La libreria è vuota</b>Tocca + per aggiungere il primo libro.</div>';
    return noIndex();
  }
  if (!list.length) {
    body.innerHTML = `<div class="empty"><b>Nessun risultato</b>${S.q ? `Nessun libro corrisponde a «${esc(S.q)}».` : 'Nessun libro con questi filtri.'}</div>`;
    return noIndex();
  }

  const block = (books) =>
    S.view === 'list'
      ? `<div class="group">${books.map((b) => rowHTML(b, undefined, { framed: true })).join('')}</div>`
      : `<div class="grid">${books.map((b) => cellHTML(b, undefined, false, true)).join('')}</div>`;
  if (S.sort === 'shelf') {
    // A book on two shelves shows under both.
    const groups = [...shelvesAll(), ...formatsAll().map((f) => 'fmt:' + f), '—', OTHERS, GONE]
      .filter((s) => !S.shelfF || s === S.shelfF)
      .map((s) => [s, list.filter((b) => onShelf(b, s))])
      .filter(([, bs]) => bs.length);
    body.innerHTML = groups
      .map(
        ([s, bs]) =>
          `<h2 class="sect">${esc(placeTitle(s))}<small>${plural(bs.length, 'libro', 'libri')}</small></h2>${block(bs)}`,
      )
      .join('');
    return noIndex();
  }
  if (S.view === 'list') patchBooks(body, 'group', list, (b) => rowHTML(b, undefined, { framed: true }));
  else patchBooks(body, 'grid', list, (b) => cellHTML(b, undefined, false, true));
  S.firsts = new Map();
  if (S.sort !== 'recent')
    for (const b of list) {
      const L = letterOf(b);
      if (!S.firsts.has(L)) S.firsts.set(L, b.id);
    }
  setHTML(idx, [...S.firsts.keys()].map((L) => `<span data-l="${L}">${L}</span>`).join(''));
  // a search that lands after a switch to another tab doesn't bring the index there
  const noIdx = S.firsts.size < 5 || S.tab !== 'libreria';
  if (idx.hidden !== noIdx) idx.hidden = noIdx;
  document.body.classList.toggle('has-index', !idx.hidden);
  placeIndex();
}

/* ---------- scanned ISBNs no catalogue knew (the ToReview sheet) ---------- */
// Books of ours with no author: they're on the list too, until someone writes
// one, or says it has none ("AA.VV.": songbooks, Bibles, dictionaries).
const NO_AUTHOR = 'AA.VV.';
const authorless = () =>
  ours()
    .filter((b) => !b.stub && !authorsOf(b.author).length)
    .sort((a, b) => a._t.localeCompare(b._t));
function reviewTip() {
  const n = S.review.length,
    m = authorless().length;
  if (!n && !m) return '';
  const why = [n ? 'scansionati ma non trovati nei cataloghi' : '', m ? 'senza autore' : '']
    .filter(Boolean)
    .join(' o ');
  return `<div class="group"><button type="button" class="row brow tip sysf" id="revTip">${ICON.barcode}<span class="rt"><b>${plural(n + m, 'libro da completare', 'libri da completare')}</b><span>${why[0].toUpperCase() + why.slice(1)}: scrivi tu quello che manca</span></span>${ICON.chev}</button></div>`;
}
function openReviewList() {
  if (!api.canWrite()) return openConnect(true);
  const none = authorless();
  if (!S.review.length && !none.length) return closeModal();
  openModal({
    title: 'Da completare',
    left: { label: 'Fine', strong: true, fn: closeModal },
    body: `${
      S.review.length
        ? `<p class="lead">Questi codici sono stati scansionati, ma nessun catalogo li conosce. Prendi il libro in mano e scrivi titolo e autore: lo aggiungo alla libreria con la copertina, se la trovo.</p>
      <div class="group">${S.review.map((x, i) => `<button type="button" class="row brow sysf" data-rv="${i}">${ICON.barcode}<span class="rt"><b>${esc(x.title || 'ISBN ' + x.isbn)}</b><span>${esc([x.title ? x.isbn : '', x.shelf ? shelfShort(x.shelf) : 'Senza scaffale', x.added ? 'scansionato il ' + fmtDay(x.added) : ''].filter(Boolean).join(' · '))}</span></span>${ICON.chev}</button>`).join('')}</div>`
        : ''
    }
      ${
        none.length
          ? `<p class="gh">Senza autore · ${none.length}</p>
      <div class="group">${none.map((b) => rowHTML(b, [b.publisher, shelvesLabel(b) || ownFormats(b).join(', ')].filter(Boolean).join(' · '), { noBadges: true, noShelf: true, extra: `<span class="linkbtn sysf" role="button" tabindex="0" data-noauthor="${esc(b.id)}">Nessun autore</span>` })).join('')}</div>
      <p class="foot">Tocca un libro per scrivere l'autore. Se non ne ha uno (canzonieri, Bibbie, dizionari), "Nessun autore" lo segna come ${NO_AUTHOR} e lo toglie da qui.</p>`
          : ''
      }`,
  });
  modalBody().onclick = async (e) => {
    const na = e.target.closest('[data-noauthor]');
    const nb = na && S.byId.get(na.dataset.noauthor);
    if (nb) {
      e.stopPropagation();
      try {
        await act('updateBook', withId(nb, { patch: { author: NO_AUTHOR } }), `${nb.title}: ${NO_AUTHOR}`);
      } catch {
        return;
      }
      return openReviewList();
    }
    const book = e.target.closest('[data-id]');
    const b = book && S.byId.get(book.dataset.id);
    if (b) return openEdit(b, { back: openReviewList, focus: 'author' });
    const row = e.target.closest('[data-rv]');
    const x = row && S.review[+row.dataset.rv];
    if (x)
      openReview({ isbn: x.isbn, shelf: x.shelf, title: x.title, author: x.author }, 'review', [], {
        back: openReviewList,
        done: openReviewList,
      });
  };
}

// A–Z index on the right edge: tap or slide a finger along it.
// It stays in one place, centred between the top bar and the tab bar, in the
// page's right-hand gutter (nothing else reaches there); on a short screen its
// letters shrink to fit instead of running under either bar.
function placeIndex() {
  const ix = $('#index');
  if (ix.hidden || !ix.children.length) return;
  const barB = $('#bar').getBoundingClientRect().bottom + 6;
  const dockT = $('.dock .tabbar').getBoundingClientRect().top - 8;
  const lh = Math.max(9, Math.min(15.6, (dockT - barB - 12) / ix.children.length));
  ix.style.setProperty('--lh', lh + 'px');
  ix.style.top = Math.round(barB + Math.max(0, (dockT - barB - lh * ix.children.length - 12) / 2)) + 'px';
}
let placing = 0;
addEventListener('resize', () => {
  if (!placing)
    placing = requestAnimationFrame(() => {
      placing = 0;
      placeIndex();
    });
});
let lastL = '';
function scrub(e) {
  const ix = $('#index'),
    r = ix.getBoundingClientRect();
  const el = document
    .elementFromPoint(r.left + r.width / 2, Math.min(r.bottom - 2, Math.max(r.top + 2, e.clientY)))
    ?.closest('[data-l]');
  if (!el || el.dataset.l === lastL) return;
  lastL = el.dataset.l;
  tick();
  const id = S.firsts.get(lastL);
  if (id) $(`#libBody [data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' });
}
$('#index').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  $('#index').setPointerCapture(e.pointerId);
  lastL = '';
  scrub(e);
  $('#index').onpointermove = scrub;
});
['pointerup', 'pointercancel'].forEach((t) =>
  $('#index').addEventListener(t, () => {
    $('#index').onpointermove = null;
  }),
);

/* =====================================================================
   Io
   ===================================================================== */

function chooserHTML() {
  return `<div class="faces">${MEMBERS.map((m) => `<button type="button" class="facebtn${m.name === S.me ? ' on' : ''}" data-pick="${esc(m.name)}">${face(m.name, 72)}<span>${esc(m.name)}</span></button>`).join('')}</div>`;
}
function bindChooser(root, done) {
  $$('[data-pick]', root).forEach(
    (b) =>
      (b.onclick = () => {
        S.me = b.dataset.pick;
        LS.set('hl.me', S.me);
        tick();
        done(S.me);
      }),
  );
}
function openChooser(then) {
  openModal({
    title: 'Chi sei?',
    left: { label: 'Chiudi', fn: closeModal },
    body: `<p class="lead">Serve per sapere chi prende, presta o legge un libro. Resta ricordato su questo dispositivo.</p>${chooserHTML()}`,
  });
  bindChooser(modalBody(), (n) => {
    closeModal();
    renderAll();
    refreshDetail();
    toast(`Ciao, ${n}`);
    then?.(n);
  });
}

const MONTHS = ['G', 'F', 'M', 'A', 'M', 'G', 'L', 'A', 'S', 'O', 'N', 'D'];
const startedOn = (b, m) => b.reading?.[m] || '';
const sinceLabel = (iso) => {
  if (!iso) return '';
  const d = daysSince(iso);
  return d <= 0 ? 'da oggi' : d === 1 ? 'da ieri' : d < 60 ? `da ${d} giorni` : `dal ${fmtDay(iso)}`;
};

// The book you're reading now: big cover, how long, where it is, and the two
// things you do with it.
function nowCardHTML(b) {
  const since = startedOn(b, S.me) ? sinceLabel(startedOn(b, S.me)) : '';
  // where it is only when that's news: not "ce l'hai tu" on the book you're reading
  const where = b.heldBy === S.me ? '' : whereIs(b);
  const meta = [since && since[0].toUpperCase() + since.slice(1), where].filter(Boolean).join(' · ');
  return `<article class="now">
    <button type="button" class="now-cover" data-open="${esc(b.id)}" aria-label="Apri ${esc(b.title)}${b.author ? ' ' + esc(b.author) : ''}"><span class="cbox" aria-hidden="true">${coverHTML(b)}</span></button>
    <div class="now-b">
      <p class="now-k">Stai leggendo</p>
      <button type="button" class="now-t" data-open="${esc(b.id)}"><b>${esc(b.title)}</b><span>${esc(b.author || '')}</span></button>
      ${meta ? `<p class="now-w">${esc(meta)}</p>` : ''}
      <div class="now-a"><button type="button" class="bt fill sm" data-done="${esc(b.id)}">Finito</button><button type="button" class="bt gray sm" data-stop="${esc(b.id)}">Smetto</button></div>
    </div>
  </article>`;
}

// When nothing is open: the head of the Da leggere queue, one tap to start.
function nextUpHTML(b) {
  return `<article class="now next">
    <button type="button" class="now-cover" data-open="${esc(b.id)}" aria-label="Apri ${esc(b.title)}${b.author ? ' ' + esc(b.author) : ''}"><span class="cbox" aria-hidden="true">${coverHTML(b)}</span></button>
    <div class="now-b">
      <p class="now-k">Il prossimo della tua lista</p>
      <button type="button" class="now-t" data-open="${esc(b.id)}"><b>${esc(b.title)}</b><span>${esc(b.author || '')}</span></button>
      ${whereIs(b) ? `<p class="now-w">${esc(whereIs(b))}</p>` : ''}
      <div class="now-a"><button type="button" class="bt fill sm" data-start="${esc(b.id)}">Inizio a leggerlo</button></div>
    </div>
  </article>`;
}

// Books finished this year, month by month, next to the all-time count.
function yearCardHTML(readYear, readAll) {
  const per = new Array(12).fill(0);
  readYear.forEach((b) => {
    const m = Number(readOn(b, S.me).slice(5, 7));
    if (m) per[m - 1]++;
  });
  const top = Math.max(1, ...per),
    now = new Date().getMonth();
  return `<section class="year" aria-label="Il tuo ${YEAR}: ${plural(readYear.length, 'libro letto', 'libri letti')}">
    <button type="button" class="year-n" data-go="s-read"><b>${readYear.length}</b><span>${readYear.length === 1 ? 'libro letto' : 'libri letti'} nel ${YEAR}</span></button>
    <div class="bars" aria-hidden="true">${per.map((n, i) => `<span class="mbar${i === now ? ' cur' : ''}${i > now ? ' fut' : ''}${n ? '' : ' zero'}"><em>${n || ''}</em><i style="--h:${n ? Math.max(10, Math.round((n / top) * 100)) : 0}%"></i><small>${MONTHS[i]}</small></span>`).join('')}</div>
    <button type="button" class="year-all" data-go="s-read" data-all="1">${plural(readAll, 'libro', 'libri')} in tutto ${ICON.chev}</button>
  </section>`;
}

// Letti: the last 12 months as a row of covers, or every year, newest first.
function readHTML(read) {
  const since = new Date();
  since.setFullYear(since.getFullYear() - 1);
  const from = since.toISOString().slice(0, 10);
  const recent = read.filter((b) => readOn(b, S.me) >= from);
  const all = S.ioReadAll || !recent.length;
  const cap = (b) => (readOn(b, S.me) ? fmtDay(readOn(b, S.me)) : '');
  const seg =
    recent.length && recent.length < read.length
      ? `<div class="seg mini" role="radiogroup" aria-label="Letti" style="--n:2;--i:${all ? 1 : 0}"><span class="thumb"></span><button type="button" role="radio" aria-checked="${!all}" data-readall="0">Ultimi 12 mesi</button><button type="button" role="radio" aria-checked="${all}" data-readall="1">Sempre</button></div>`
      : '';
  let body;
  if (!all)
    body = `<div class="strip">${recent.map((b) => cellHTML(b, `finito il ${fmtDay(readOn(b, S.me))}`, true)).join('')}</div>`;
  else {
    const years = new Map();
    read.forEach((b) => {
      const y = readOn(b, S.me).slice(0, 4) || '';
      if (!years.has(y)) years.set(y, []);
      years.get(y).push(b);
    });
    const keys = [...years.keys()].sort((a, b) => (a ? (b ? b.localeCompare(a) : -1) : 1));
    // One row for every year: each year's heading stays put while its books
    // scroll under it, until the next year's books push it away.
    body = `<div class="ystrip">${keys
      .map(
        (y) =>
          `<div class="ygrp"><h3 class="yr">${y || 'Senza data'}<small>${plural(years.get(y).length, 'libro', 'libri')}</small></h3><div class="yrow">${years
            .get(y)
            .map((b) => cellHTML(b, y ? cap(b) : '', true))
            .join('')}</div></div>`,
      )
      .join('')}</div>`;
  }
  return `<section class="shelf-s" id="s-read"><div class="shelf-h"><h2>Letti</h2>${seg}</div>${body}</section>`;
}

function renderIo() {
  const v = $('#v-io');
  if (!S.me) {
    v.innerHTML = `<h1 class="large">I miei libri</h1><p class="sub">Chi sei? Scegli la tua faccia per vedere i tuoi libri.</p>${notice()}${chooserHTML()}`;
    v.__h = '';
    return bindChooser(v, () => renderAll());
  }
  const held = S.books.filter((b) => b.heldBy === S.me);
  const lent = S.loans.filter((l) => l.lentBy === S.me);
  const read = S.books.filter((b) => b.readBy.includes(S.me));
  const byFinish = (a, b) => readOn(b, S.me).localeCompare(readOn(a, S.me)) || a._t.localeCompare(b._t);
  const readYear = read.filter((b) => readOn(b, S.me).startsWith(YEAR)).sort(byFinish);
  // Leggendo ora: the one started last first.
  const reading = S.books
    .filter((b) => S.me in b.reading)
    .sort((a, b) => startedOn(b, S.me).localeCompare(startedOn(a, S.me)) || a._t.localeCompare(b._t));
  // Da leggere: the order you dragged them into, then the rest oldest wish first, like a queue.
  const place = (b) => b.toReadOrder?.[S.me] || Infinity;
  const next = S.books
    .filter((b) => S.me in b.toRead && !(S.me in b.reading))
    .sort(
      (a, b) =>
        place(a) - place(b) || (a.toRead[S.me] || '').localeCompare(b.toRead[S.me] || '') || a._t.localeCompare(b._t),
    );
  const recent = ours()
    .filter((b) => b.added)
    .sort((a, b) => b.added.localeCompare(a.added))
    .slice(0, 18);
  // Lent: the late ones first, then the longest out.
  const lentSorted = lent.slice().sort((a, b) => lateBy(b) - lateBy(a) || (a.date || '').localeCompare(b.date || ''));
  // One strip of equal columns, number over label: four always fit on a phone.
  const pill = (n, label, go) =>
    `<button type="button" class="ipill" data-go="${go}"><b>${n}</b><span>${label}</span></button>`;
  const pills = [
    reading.length ? pill(reading.length, 'in lettura', 's-now') : '',
    next.length ? pill(next.length, 'da leggere', 's-next') : '',
    held.length ? pill(held.length, 'con te', 's-held') : '',
    lent.length ? pill(lent.length, lent.length === 1 ? 'prestato' : 'prestati', 's-lent') : '',
  ].join('');
  const nothing = !held.length && !lent.length && !read.length && !next.length && !reading.length;
  // Da comprare: the whole family's list, what you asked for first.
  const wishes = wishesSorted();
  const html = `<h1 class="large">I miei libri</h1>${notice()}
    ${pills ? `<div class="pills">${pills}</div>` : ''}
    ${
      reading.length || next.length || read.length
        ? `<div class="io-top">${reading.length || next.length ? `<section class="shelf-s" id="s-now">${reading.length ? `<div class="nows${reading.length > 1 ? ' many' : ''}">${reading.map(nowCardHTML).join('')}</div>${reading.length > 1 ? `<div class="ndots" role="tablist" aria-label="Libri che stai leggendo">${reading.map((b, i) => `<button type="button" role="tab" class="ndot${i ? '' : ' on'}" data-dot="${i}" aria-label="${esc(b.title)}"${i ? '' : ' aria-selected="true"'}></button>`).join('')}</div>` : ''}` : nextUpHTML(next[0])}</section>` : ''}
    ${read.length ? yearCardHTML(readYear, read.length) : ''}</div>`
        : ''
    }
    ${next.length ? `<section class="shelf-s" id="s-next"><div class="shelf-h"><h2>Da leggere</h2><span class="cnt">${next.length}</span></div><div class="strip sortable" id="nextStrip" title="Tieni premuto e trascina per cambiare l'ordine">${next.map((b) => cellHTML(b, whereIs(b), true)).join('')}</div></section>` : ''}
    ${held.length ? `<section class="shelf-s" id="s-held"><div class="shelf-h"><h2>Con te</h2><span class="cnt">${held.length}</span></div><div class="strip">${held.map((b) => cellHTML(b, whereFrom(b), true)).join('')}</div></section>` : ''}
    ${wishes.length ? `<section class="shelf-s" id="s-wish"><div class="shelf-h"><h2>Da comprare</h2><span class="shelf-r"><span class="cnt">${wishes.length}</span><button type="button" class="tb" data-wishall>Vedi tutti</button></span></div><div class="strip">${wishes.map((w) => wishCellHTML(w, wishFor(w))).join('')}</div></section>` : ''}
    ${lent.length ? `<section class="shelf-s" id="s-lent"><div class="shelf-h"><h2>Hai prestato</h2><span class="cnt">${lent.length}</span></div><div class="strip">${lentSorted.map((l) => cellHTML(bookOfLoan(l), `a ${l.borrowedBy}${lateBy(l) > 0 ? ' · in ritardo' : l.date ? ' · ' + sinceLabel(l.date) : ''}`)).join('')}</div></section>` : ''}
    ${read.length ? readHTML(read.slice().sort(byFinish)) : ''}
    ${nothing ? '<p class="hint">Qui compariranno il libro che stai leggendo, quelli che vuoi leggere, quelli che hai in mano o hai prestato e quelli che hai letto: apri un libro dalla Libreria e scegli Da leggere, Sto leggendo o Letto.</p>' : ''}
    ${stripHTML('s-recent', 'Aggiunti di recente', recent, (b) => (b.added ? fmtDay(b.added) : ''))}`;
  if (!setHTML(v, html)) return; // the same as on screen: its covers stay as they are
  const go = (id) => $('#' + id)?.scrollIntoView({ behavior: RM.matches ? 'auto' : 'smooth', block: 'start' });
  $$('[data-go]', v).forEach(
    (s) =>
      (s.onclick = () => {
        if (s.dataset.all && !S.ioReadAll) {
          S.ioReadAll = true;
          renderIo();
        }
        go(s.dataset.go);
      }),
  );
  $$('[data-readall]', v).forEach(
    (s) =>
      (s.onclick = () => {
        S.ioReadAll = s.dataset.readall === '1';
        renderIo();
      }),
  );
  $$('[data-open]', v).forEach(
    (s) =>
      (s.onclick = () => {
        const b = S.byId.get(s.dataset.open);
        if (b) openDetail(b, s.closest('.now')?.querySelector('.now-cover'));
      }),
  );
  const book = (el, k) => S.byId.get(el.dataset[k]);
  // Several books at once: one card at a time, snapping, with dots to follow and jump.
  const nows = $('.nows.many', v);
  if (nows) {
    const dots = $$('.ndot', v);
    const at = () => Math.round(nows.scrollLeft / Math.max(1, nows.clientWidth));
    const mark = () => {
      const i = at();
      dots.forEach((d, j) => {
        d.classList.toggle('on', i === j);
        d.setAttribute('aria-selected', String(i === j));
      });
    };
    nows.addEventListener('scroll', () => requestAnimationFrame(mark), { passive: true });
    dots.forEach(
      (d) => (d.onclick = () => nows.scrollTo({ left: Number(d.dataset.dot) * nows.clientWidth, behavior: 'smooth' })),
    );
  }
  $$('[data-done]', v).forEach(
    (s) =>
      (s.onclick = () => {
        const b = book(s, 'done');
        if (b)
          act('setRead', withId(b, { member: S.me, read: true, date: todayISO() }), `Finito: ${b.title}`).catch(
            () => {},
          );
      }),
  );
  $$('[data-stop]', v).forEach(
    (s) =>
      (s.onclick = () => {
        const b = book(s, 'stop');
        if (b) act('setReading', withId(b, { member: S.me, on: false }), 'Tolto da Sto leggendo').catch(() => {});
      }),
  );
  $$('[data-start]', v).forEach(
    (s) =>
      (s.onclick = () => {
        const b = book(s, 'start');
        if (b) act('setReading', withId(b, { member: S.me, on: true }), 'Buona lettura!').catch(() => {});
      }),
  );
  bindWishes(v);
  $('[data-wishall]', v)?.addEventListener('click', () => openWishList());
  const ns = $('#nextStrip', v);
  if (ns && api.canWrite()) sortable(ns, saveNextOrder);
}

// Da leggere in a new order: shown at once, then saved as ToRead's Priority.
function saveNextOrder(ids) {
  const books = ids.map((id) => S.byId.get(id)).filter(Boolean);
  const before = books.map((b) => ({ ...b.toReadOrder }));
  books.forEach((b, i) => {
    b.toReadOrder = { ...b.toReadOrder, [S.me]: i + 1 };
  });
  api.saveCache(S);
  renderIo();
  api
    .write('setToReadOrder', { member: S.me, ids: books.map((b) => b.bookId || b.id) }, S)
    .then((r) => {
      if (r.queued) {
        queuedNow();
        renderIo();
      }
      tick(true);
    })
    .catch((e) => {
      console.error(e);
      tick(false);
      books.forEach((b, i) => {
        b.toReadOrder = before[i];
      });
      api.saveCache(S);
      renderIo();
      toast(navigator.onLine === false ? "Sei offline: l'ordine non è stato salvato" : humanError(e.message), 4200);
    });
}

// Hold a cover (touch) or drag it (mouse) sideways along the strip; `done(ids)`
// gets the new order if it changed. A drag swallows the click that opens the book.
function sortable(strip, done) {
  let cell = null,
    timer = 0,
    x0 = 0,
    y0 = 0,
    lastX = 0,
    shift = 0,
    scroll0 = 0,
    raf = 0,
    auto = 0,
    swallow = false,
    start = '';
  const cells = () => $$('[data-id]', strip);
  const order = () =>
    cells()
      .map((c) => c.dataset.id)
      .join('\n');
  const lifted = () => cell?.classList.contains('lifted');
  const follow = () => {
    cell.style.transform = `translateX(${lastX - x0 + strip.scrollLeft - scroll0 - shift}px) scale(1.06)`;
  };
  const place = () => {
    // it goes before the first other cover whose middle is right of the finger
    const after = cells().find(
      (c) => c !== cell && lastX < c.getBoundingClientRect().left + c.getBoundingClientRect().width / 2,
    );
    if (after ? after.previousElementSibling !== cell : strip.lastElementChild !== cell) {
      cell.style.transform = '';
      const was = cell.getBoundingClientRect().left;
      strip.insertBefore(cell, after || null);
      shift += cell.getBoundingClientRect().left - was; // stays under the finger after the move
    }
    follow();
    const r = strip.getBoundingClientRect();
    auto = lastX < r.left + 40 ? -8 : lastX > r.right - 40 ? 8 : 0; // near an edge: scroll
  };
  const loop = () => {
    if (auto) {
      strip.scrollLeft += auto;
      place();
    }
    raf = requestAnimationFrame(loop);
  };
  const lift = () => {
    start = order();
    scroll0 = strip.scrollLeft;
    shift = 0;
    cell.classList.add('lifted');
    strip.classList.add('sorting');
    navigator.vibrate?.(10);
    raf = requestAnimationFrame(loop);
  };
  const end = () => {
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    auto = 0;
    if (lifted()) {
      swallow = true;
      setTimeout(() => (swallow = false), 0);
      cell.classList.remove('lifted');
      cell.style.transform = '';
      strip.classList.remove('sorting');
      if (order() !== start) done(cells().map((c) => c.dataset.id));
    }
    cell = null;
  };
  strip.addEventListener('pointerdown', (e) => {
    const c = e.target.closest('[data-id]');
    if (!c || e.button > 0) return;
    cell = c;
    x0 = lastX = e.clientX;
    y0 = e.clientY;
    if (e.pointerType !== 'mouse')
      timer = setTimeout(() => {
        if (cell) lift();
      }, 350);
  });
  strip.addEventListener('pointermove', (e) => {
    if (!cell) return;
    lastX = e.clientX;
    if (!lifted()) {
      if (Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 8) return;
      if (e.pointerType !== 'mouse') {
        clearTimeout(timer);
        cell = null;
        return;
      } // a swipe: let it scroll
      lift();
      strip.setPointerCapture(e.pointerId);
    }
    place();
  });
  strip.addEventListener('pointerup', end);
  strip.addEventListener('pointercancel', end);
  // a lifted cover: the page and the strip don't scroll under the finger
  strip.addEventListener(
    'touchmove',
    (e) => {
      if (lifted()) e.preventDefault();
    },
    { passive: false },
  );
  // With a mouse, the browser's own image drag would start and cancel ours (pointercancel).
  strip.addEventListener('dragstart', (e) => e.preventDefault());
  strip.addEventListener('contextmenu', (e) => {
    if (cell) e.preventDefault();
  });
  strip.addEventListener(
    'click',
    (e) => {
      if (swallow) {
        e.stopPropagation();
        e.preventDefault();
      }
    },
    true,
  );
}

// A book in your hands: the shelf it goes back to.
const whereFrom = (b) => (b.shelf ? 'da ' + shelfShort(b.shelf) : '');

// Where to find a book on the Da leggere list.
function whereIs(b) {
  const l = S.loanOf.get(b.id);
  if (l) return `in prestito a ${l.borrowedBy}`;
  if (b.heldBy) return b.heldBy === S.me ? "ce l'hai tu" : `ce l'ha ${b.heldBy}`;
  return b.shelf ? shelfShort(b.shelf) : '';
}

function openSeries(name, back) {
  const s = seriesAll().find((x) => x.name === name);
  if (!s) return;
  openModal({
    title: name,
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<p class="lead">${plural(s.list.length, 'volume', 'volumi')} in casa</p><div class="group">${s.list.map((b) => rowHTML(b, `${b.seriesNo ? 'Volume ' + b.seriesNo + ' · ' : ''}${b.author || ''}`, { noBadges: false })).join('')}</div>`,
  });
  bindModalBooks();
}
// An author's page: every book of theirs we have (co-written ones too), who
// has read them, and the ones we'd like to buy.
function openAuthor(name, back) {
  const k = personKey(name);
  const p = peopleAll().get(k);
  const shown = p ? p.name : name;
  const list = S.books.filter(byPerson(k)).sort((x, y) => x._s.localeCompare(y._s) || x._t.localeCompare(y._t));
  const mine = list.filter((b) => !away(b)),
    lent = list.filter(notOurs),
    left = list.filter((b) => gone(b) && !notOurs(b));
  const wishes = S.wish.filter(byPerson(k));
  const readers = MEMBERS.map((m) => m.name)
    .map((m) => [m, list.filter((b) => b.readBy.includes(m)).length])
    .filter(([, n]) => n);
  const others = [...new Set(list.flatMap((b) => authorsOf(b.author)).filter((n) => personKey(n) !== k))];
  const sub = (b) =>
    [
      authorsOf(b.author).length > 1
        ? 'con ' +
          authorsOf(b.author)
            .filter((n) => personKey(n) !== k)
            .join(', ')
        : '',
      b.year,
    ]
      .filter(Boolean)
      .join(' · ');
  const sec = (t, rows) => (rows.length ? `<p class="gh">${t}</p><div class="group">${rows.join('')}</div>` : '');
  openModal({
    title: '',
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<div class="hello wish"><b>${esc(shown)}</b><p>${[plural(mine.length, 'libro', 'libri') + ' in casa', S.me ? plural(list.filter((b) => b.readBy.includes(S.me)).length, 'letto', 'letti') + ' da te' : ''].filter(Boolean).join(' · ')}</p></div>
      ${readers.length ? `<p class="gh">Chi l'ha letto</p><div class="group pad"><span class="faces-inl">${readers.map(([m, n]) => `${face(m, 22)}<span>${esc(m)} · ${n}</span>`).join('')}</span></div>` : ''}
      ${sec(
        'In casa',
        mine.map((b) => rowHTML(b, sub(b))),
      )}
      ${sec(
        'Letti, prestati da altri',
        lent.map((b) => rowHTML(b, sub(b))),
      )}
      ${sec(
        'Non più in casa',
        left.map((b) => rowHTML(b, sub(b))),
      )}
      ${sec(
        'Da comprare',
        wishes.map((w) => wishRowHTML(w)),
      )}
      ${
        others.length
          ? `<p class="gh">Ha scritto anche con</p><div class="chips wrap">${others
              .slice(0, 12)
              .map((n) => `<button type="button" class="chip t" data-author="${esc(n)}">${esc(n)}</button>`)
              .join('')}</div>`
          : ''
      }
      <div class="group"><button type="button" class="row" data-asearch>Cerca "${esc(surname(shown))}" in Libreria</button></div>`,
  });
  bindModalBooks(() => openAuthor(name, back));
  const books = modalBody().onclick;
  modalBody().onclick = (e) => {
    const au = e.target.closest('[data-author]');
    if (au) return openAuthor(au.dataset.author, () => openAuthor(name, back));
    if (e.target.closest('[data-asearch]')) return closeModal().then(() => searchFor(surname(shown)));
    return books(e);
  };
}
// Every author of a book of ours (AA.VV. aside), the library's spelling of
// each: [{ name, k, n: books, read: read by you }], by surname.
function authorsAll() {
  const people = peopleAll(),
    count = new Map();
  for (const b of ours())
    for (const n of new Set(authorsOf(b.author).map(personKey))) {
      if (!n || n === personKey(NO_AUTHOR)) continue;
      const c = count.get(n) || { n: 0, read: 0 };
      c.n++;
      if (S.me && b.readBy.includes(S.me)) c.read++;
      count.set(n, c);
    }
  return [...count]
    .map(([k, c]) => ({ k, name: people.get(k)?.name || k, ...c }))
    .sort(
      (a, b) => fold(surname(a.name)).localeCompare(fold(surname(b.name))) || fold(a.name).localeCompare(fold(b.name)),
    );
}
const initialOf = (t) => {
  const c = fold(t)
    .replace(/[^a-z0-9]/g, '')
    .charAt(0)
    .toUpperCase();
  return /[A-Z]/.test(c) ? c : '#';
};
// A list page with a search field and A–Z sections: sections(filter text) → [[letter, rows]].
function openIndex(title, placeholder, sections, bind) {
  openModal({
    title,
    left: { label: 'Chiudi', fn: closeModal },
    body: `<div class="group isbn"><input id="ixQ" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"></div><div id="ixList"></div>`,
  });
  const draw = () => {
    const q = $('#ixQ')?.value || '';
    const secs = sections(q);
    $('#ixList').innerHTML = secs.length
      ? secs.map(([L, rows]) => `<p class="gh">${L}</p><div class="group">${rows.join('')}</div>`).join('')
      : '<p class="foot">Nessun risultato.</p>';
  };
  draw();
  $('#ixQ').addEventListener('input', draw);
  modalBody().onclick = bind;
}
const groupBy = (list, letter, row) => {
  const m = new Map();
  for (const x of list) {
    const L = letter(x);
    (m.get(L) || m.set(L, []).get(L)).push(row(x));
  }
  return [...m];
};
function openAuthors() {
  const all = authorsAll();
  const me = () => openAuthors();
  openIndex(
    'Autori',
    'Cerca un autore',
    (q) => {
      const t = fold(q).trim();
      const list = t ? all.filter((a) => fold(a.name).includes(t)) : all;
      return groupBy(
        list,
        (a) => initialOf(surname(a.name)),
        (a) =>
          `<button type="button" class="row plain go" data-author="${esc(a.name)}"><span>${esc(a.name)}</span><span class="rv">${plural(a.n, 'libro', 'libri')}${a.read ? ` · ${a.read} ${a.read === 1 ? 'letto' : 'letti'}` : ''}</span>${ICON.chev}</button>`,
      );
    },
    (e) => {
      const a = e.target.closest('[data-author]');
      if (a) openAuthor(a.dataset.author, me);
    },
  );
}
function openSeriesList() {
  // By name, articles aside: "I nostri antenati" under N.
  const all = seriesAll().sort((a, b) => fold(a.name.replace(ART, '')).localeCompare(fold(b.name.replace(ART, ''))));
  const me = () => openSeriesList();
  openIndex(
    'Serie',
    'Cerca una serie',
    (q) => {
      const t = fold(q).trim();
      const list = t
        ? all.filter((s) => fold(s.name).includes(t) || s.list.some((b) => fold(b.author).includes(t)))
        : all;
      return groupBy(
        list,
        (s) => initialOf(s.name.replace(ART, '')),
        (s) =>
          `<button type="button" class="row brow" data-series="${esc(s.name)}"><span class="cbox">${coverHTML(s.list[0])}</span><span class="rt"><b>${esc(s.name)}</b><span>${esc([plural(s.list.length, 'volume', 'volumi'), authorsOf(s.list[0].author)[0]].filter(Boolean).join(' · '))}</span></span>${ICON.chev}</button>`,
      );
    },
    (e) => {
      const x = e.target.closest('[data-series]');
      if (x) openSeries(x.dataset.series, me);
    },
  );
}
function bindModalBooks(back) {
  modalBody().onclick = (e) => {
    const wr = e.target.closest('[data-wish]');
    const w = wr && S.wish.find((x) => x.id === wr.dataset.wish);
    if (w) return openWish(w, back);
    const r = e.target.closest('[data-id]');
    if (!r) return;
    const b = S.byId.get(r.dataset.id) || (r.dataset.loan && stubBook(S.loans.find((l) => l.id === r.dataset.loan)));
    if (b) closeModal().then(() => openDetail(b, null));
  };
}

/* =====================================================================
   Prestiti
   ===================================================================== */

function renderLoans() {
  const v = $('#v-prestiti');
  const late = S.loans.filter((l) => lateBy(l) > 0);
  const lenders = MEMBERS.map((m) => m.name).filter((n) => S.loans.some((l) => l.lentBy === n));
  if (S.loanF && !lenders.includes(S.loanF)) S.loanF = '';
  const shown = S.loans
    .filter((l) => !S.loanF || l.lentBy === S.loanF)
    .sort(
      (a, b) =>
        (lateBy(b) > 0) - (lateBy(a) > 0) || lateBy(b) - lateBy(a) || (a.date || '').localeCompare(b.date || ''),
    );
  const lrow = (l) => {
    const b = bookOfLoan(l),
      d = lateBy(l);
    const when = `dal ${fmtDay(l.date) || '—'}${l.due ? ` · rientro ${fmtDay(l.due)}` : ''}`;
    return rowHTML(b, '', {
      loan: l.id,
      noBadges: true,
      noShelf: true,
      extra: `<span class="who">${face(l.lentBy, 20)}<span>${esc(l.lentBy || '—')}</span><span class="arrow">→</span><span>${esc(l.borrowedBy)}</span></span><span>${when}</span>${d > 0 ? `<span class="badges"><span class="badge late">In ritardo di ${plural(d, 'giorno', 'giorni')}</span></span>` : ''}${l.notes ? `<span class="note">${esc(l.notes)}</span>` : ''}`,
    });
  };
  const html = `<h1 class="large">Prestiti</h1><p class="sub">${S.loans.length ? `${plural(S.loans.length, 'libro fuori casa', 'libri fuori casa')}${late.length ? ` · ${late.length} in ritardo` : ''}` : 'Nessun libro in prestito'}</p>${notice()}
    <div class="btns left"><button type="button" class="bt tinted sm" id="newLoan">${ICON.plus}Nuovo prestito</button></div>
    ${lenders.length > 1 ? `<div class="chips"><button type="button" class="chip${!S.loanF ? ' on' : ''}" data-f="">Tutti</button>${lenders.map((n) => `<button type="button" class="chip${S.loanF === n ? ' on' : ''}" data-f="${esc(n)}">${face(n, 22)}${esc(n)}</button>`).join('')}</div>` : ''}
    ${shown.length ? `<div class="group">${shown.map(lrow).join('')}</div>` : S.loans.length ? '' : '<div class="empty"><b>Tutto in casa</b>Quando presti un libro a qualcuno fuori casa lo trovi qui, con la data di rientro.</div>'}`;
  if (!setHTML(v, html)) return; // the same as on screen: its covers stay as they are
  $$('.chip', v).forEach(
    (b) =>
      (b.onclick = () => {
        S.loanF = b.dataset.f;
        renderLoans();
      }),
  );
  $('#newLoan').onclick = openLoanPicker;
}
function openLoanPicker() {
  const draw = (q) => {
    const t = fold(q).trim();
    const l = S.books
      .filter((b) => !S.loanOf.has(b.id) && !paperless(b) && (!t || t.split(/\s+/).every((w) => b._hay.includes(w))))
      .sort((a, b) => a._t.localeCompare(b._t))
      .slice(0, 60);
    $('#pickList').innerHTML = l.length
      ? `<div class="group">${l.map((b) => rowHTML(b)).join('')}</div>`
      : '<p class="empty">Nessun libro disponibile.</p>';
  };
  openModal({
    title: 'Nuovo prestito',
    left: { label: 'Annulla', fn: closeModal },
    body: `<label class="sf">${ICON.search}<input id="pickQ" type="search" placeholder="Cerca il libro da prestare" autocomplete="off"></label><div id="pickList" style="margin-top:16px"></div>`,
  });
  draw('');
  $('#pickQ').oninput = (e) => draw(e.target.value);
  $('#pickList').onclick = (e) => {
    const r = e.target.closest('[data-id]');
    const b = r && S.byId.get(r.dataset.id);
    if (b) closeModal().then(() => openDetail(b, null, 'lend'));
  };
  if (!isPhone()) setTimeout(() => $('#pickQ')?.focus(), 60);
}

/* =====================================================================
   Famiglia
   ===================================================================== */

const memberStats = (m) => ({
  held: S.books.filter((b) => b.heldBy === m).length,
  lent: S.loans.filter((l) => l.lentBy === m).length,
  read: S.books.filter((b) => b.readBy.includes(m)).length,
  year: S.books.filter((b) => readOn(b, m).startsWith(YEAR)).length,
});
function renderFamily() {
  const v = $('#v-famiglia');
  // Copies on paper: a digital-only book has none.
  const mine = ours();
  const copies = mine.reduce((n, b) => n + (digitalOnly(b) ? 0 : b.copies || 1), 0);
  const digital = S.books.filter((b) => ownFormats(b).length).length;
  const others = S.books.filter(notOurs).length;
  const left = S.books.filter((b) => onShelf(b, GONE)).length;
  const authors = authorsAll().length;
  const series = seriesAll().length;
  const shelves = shelvesAll()
    .map((s) => ({ s, n: S.books.filter((b) => onShelf(b, s)).length }))
    .filter((x) => x.n);
  const noShelf = S.books.filter((b) => onShelf(b, '—')).length;
  const html = `<h1 class="large">Famiglia</h1><p class="sub">${plural(MEMBERS.length, 'persona', 'persone')} · ${plural(mine.length, 'libro', 'libri')}</p>${notice()}
    <div class="group">${MEMBERS.map((m) => {
      const s = memberStats(m.name);
      const parts = [
        s.held && `${s.held} con sé`,
        s.lent && plural(s.lent, 'prestato', 'prestati'),
        s.read && `${plural(s.read, 'letto', 'letti')}${s.year ? `, ${s.year} nel ${YEAR}` : ''}`,
      ].filter(Boolean);
      return `<button type="button" class="row brow person" data-m="${esc(m.name)}">${face(m.name, 44)}<span class="rt"><b>${esc(m.name)}${m.name === S.me ? ' <span class="badge held">Tu</span>' : ''}</b><span>${parts.join(' · ') || 'Ancora nessun libro letto'}</span></span>${ICON.chev}</button>`;
    }).join('')}</div>
    <h2 class="sect">Da comprare</h2>
    <div class="group"><button type="button" class="row plain go" id="wishList"><span>${S.wish.length ? 'La lista dei desideri' : 'Aggiungi un libro che vorremmo'}</span><span class="rv">${S.wish.length || ''}</span>${ICON.chev}</button></div>
    <h2 class="sect">La biblioteca</h2>
    <div class="stats four">
      <div class="stat"><b>${mine.length}</b><span>Titoli</span></div><div class="stat"><b>${copies}</b><span>Copie</span></div>
      <button type="button" class="stat" data-list="authors"><b>${authors}</b><span>Autori ›</span></button><button type="button" class="stat" data-list="series"><b>${series}</b><span>Serie ›</span></button>
    </div>
    <h2 class="sect">Scaffali</h2>
    <div class="group">${shelves.map(({ s, n }) => `<button type="button" class="row plain go" data-shelf="${esc(s)}"><span>${esc(s)}</span><span class="rv">${n}</span>${ICON.chev}</button>`).join('')}${formatsAll()
      .map(
        (f) =>
          `<button type="button" class="row plain go" data-shelf="fmt:${esc(f)}"><span>Digitale · ${esc(f)}</span><span class="rv">${S.books.filter((b) => onShelf(b, 'fmt:' + f)).length}</span>${ICON.chev}</button>`,
      )
      .join(
        '',
      )}${noShelf ? `<button type="button" class="row plain go" data-shelf="—"><span>Senza scaffale</span><span class="rv">${noShelf}</span>${ICON.chev}</button>` : ''}${others ? `<button type="button" class="row plain go" data-shelf="${OTHERS}"><span>Da altri · letti, non nostri</span><span class="rv">${others}</span>${ICON.chev}</button>` : ''}${left ? `<button type="button" class="row plain go" data-shelf="${GONE}"><span>Non più in casa</span><span class="rv">${left}</span>${ICON.chev}</button>` : ''}</div>
    ${digital ? `<p class="foot">${plural(digital, 'libro', 'libri')} anche o solo in digitale; le copie contano solo la carta.</p>` : ''}
    ${others ? `<p class="foot">I libri prestati da altri non contano tra i titoli, ma contano tra le letture.</p>` : ''}
    <p class="foot">${S.updatedAt ? `Dati del foglio aggiornati ${fmtDay(S.updatedAt.slice(0, 10), true)}` : ''}</p>`;
  if (!setHTML(v, html)) return; // the same as on screen: its covers stay as they are
  $$('[data-m]', v).forEach((b) => (b.onclick = () => openMember(b.dataset.m)));
  $('#wishList', v).onclick = () => (S.wish.length ? openWishList() : openWishAdd());
  $('[data-list="authors"]', v).onclick = () => openAuthors();
  $('[data-list="series"]', v).onclick = () => openSeriesList();
  $$('[data-shelf]', v).forEach(
    (b) =>
      (b.onclick = () => {
        S.shelfF = b.dataset.shelf;
        S.q = '';
        const q = $('#q');
        if (q) q.value = '';
        setTab('libreria');
      }),
  );
}
function openMember(m) {
  const held = S.books.filter((b) => b.heldBy === m);
  const lent = S.loans.filter((l) => l.lentBy === m);
  const read = S.books
    .filter((b) => b.readBy.includes(m))
    .sort((a, b) => readOn(b, m).localeCompare(readOn(a, m)) || a._t.localeCompare(b._t));
  const sec = (t, rows) => (rows.length ? `<p class="gh">${t}</p><div class="group">${rows.join('')}</div>` : '');
  openModal({
    title: m,
    left: { label: 'Chiudi', fn: closeModal },
    body: `<div class="hello">${face(m, 84)}<b>${esc(m)}</b><p>${held.length} con sé · ${plural(lent.length, 'prestato', 'prestati')} · ${plural(read.length, 'letto', 'letti')}</p></div>
      ${sec(
        'Ha con sé',
        held.map((b) => rowHTML(b)),
      )}
      ${sec(
        'Ha prestato',
        lent.map((l) => rowHTML(bookOfLoan(l), `a ${l.borrowedBy} · dal ${fmtDay(l.date)}`, { loan: l.id })),
      )}
      ${sec(
        'Ha letto',
        read.map((b) =>
          rowHTML(
            b,
            readOn(b, m) ? `${b.author ? b.author + ' · ' : ''}finito il ${fmtDay(readOn(b, m), true)}` : undefined,
          ),
        ),
      )}
      ${sec(
        'Vorrebbe',
        wishesSorted()
          .filter((w) => w.by === m)
          .map((w) => wishRowHTML(w)),
      )}
      ${m !== S.me ? `<div class="group"><button type="button" class="row" id="beMe">Sono ${esc(m)}</button></div>` : ''}`,
  });
  bindModalBooks(() => openMember(m));
  $('#beMe')?.addEventListener('click', () => {
    S.me = m;
    LS.set('hl.me', m);
    renderAll();
    closeModal();
    toast(`Ciao, ${m}`);
  });
}

/* =====================================================================
   Da comprare: the family's wishlist (Wishlist sheet)
   ===================================================================== */

function mergeWish(w) {
  const i = S.wish.findIndex((x) => x.id === w.id);
  if (i >= 0) S.wish[i] = w;
  else S.wish.push(w);
}
// Yours first, then everyone else's; the newest first in each.
const wishesSorted = () =>
  S.wish
    .slice()
    .sort(
      (a, b) =>
        (b.by === S.me && !!S.me) - (a.by === S.me && !!S.me) ||
        (b.added || '').localeCompare(a.added || '') ||
        fold(a.title).localeCompare(fold(b.title)),
    );
const wishFor = (w) => (!w.by ? '' : w.by === S.me ? 'Per te' : 'Per ' + w.by);
const wishLink = (w) => w.link || amazonLink(w);
// The library's books that are this wish already (same ISBN, or same title and author).
const wishInLibrary = (w) => {
  const k = scanner.normIsbn(w.isbn);
  return ours().filter((b) =>
    k ? scanner.normIsbn(b.isbn) === k : b._t === titleKey(w.title) && fold(b.author) === fold(w.author),
  );
};
function wishCellHTML(w, cap) {
  return `<button type="button" class="cell" data-wish="${esc(w.id)}"><span class="cbox" aria-hidden="true">${coverHTML(w)}</span><span class="ct">${esc(w.title)}</span><span class="ca">${w.author ? `<span class="vh">di </span>${esc(w.author)}` : ' '}</span>${cap ? `<span class="cs">${esc(cap)}</span>` : ''}</button>`;
}
function wishRowHTML(w, sub) {
  return `<button type="button" class="row brow" data-wish="${esc(w.id)}"><span class="cbox">${coverHTML(w)}</span><span class="rt"><b>${esc(w.title)}</b><span>${esc(sub ?? (w.author || 'Autore non indicato'))}</span>${w.notes ? `<span class="note">${esc(w.notes)}</span>` : ''}</span>${ICON.chev}</button>`;
}
function bindWishes(root, back) {
  $$('[data-wish]', root).forEach(
    (el) =>
      (el.onclick = () => {
        const w = S.wish.find((x) => x.id === el.dataset.wish);
        if (w) openWish(w, back);
      }),
  );
}

// Everyone's wishes, one group per person in family order, then the ones nobody claimed.
function openWishList() {
  const who = [...MEMBERS.map((m) => m.name), ''];
  const groups = who
    .map((n) => ({ n, list: wishesSorted().filter((w) => (n ? w.by === n : !MEMBERS.some((m) => m.name === w.by))) }))
    .filter((g) => g.list.length);
  openModal({
    title: 'Da comprare',
    left: { label: 'Chiudi', fn: closeModal },
    right: api.canWrite() ? { label: 'Aggiungi', strong: true, fn: () => openWishAdd('', openWishList) } : null,
    body: groups.length
      ? `<p class="lead">I libri che vorremmo: tocca un libro per aprirlo su Amazon o, quando arriva, metterlo in libreria.</p>
      ${groups.map((g) => `<p class="gh wgh">${g.n ? `${face(g.n, 22)}Per ${esc(g.n === S.me ? 'te' : g.n)}` : 'Per tutti'}</p><div class="group">${g.list.map((w) => wishRowHTML(w, [w.author, w.added && 'dal ' + fmtDay(w.added)].filter(Boolean).join(' · '))).join('')}</div>`).join('')}`
      : '<div class="empty"><b>Nessun desiderio</b>Aggiungi un libro che vorremmo comprare: incolla il link di Amazon o cercalo per titolo.</div>',
  });
  bindModalBooks(openWishList);
}

function openWish(w, back) {
  const have = wishInLibrary(w);
  openModal({
    title: 'Da comprare',
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<div class="rvcov"><span class="cbox">${coverHTML(w)}</span></div>
      <div class="hello wish"><b>${esc(w.title)}</b><p>${esc(w.author || 'Autore non indicato')}</p>
        ${w.by ? `<p class="who">${face(w.by, 20)}<span>Lo vorrebbe ${esc(w.by === S.me ? 'tu' : w.by)}${w.added ? ` · dal ${fmtDay(w.added, true)}` : ''}</span></p>` : w.added ? `<p>Nella lista dal ${fmtDay(w.added, true)}</p>` : ''}
        ${w.notes ? `<p class="note">${esc(w.notes)}</p>` : ''}</div>
      ${have.length ? `<p class="warn">Ce l'abbiamo già: ${have.map((b) => esc(shelvesLabel(b) || ownFormats(b).join(', ') || 'senza scaffale')).join('; ')}.</p>` : ''}
      <div class="btns"><a class="bt fill" href="${esc(wishLink(w))}" target="_blank" rel="noopener noreferrer">${ICON.link}${w.link ? 'Apri su Amazon' : 'Cerca su Amazon'}</a></div>
      ${
        api.canWrite()
          ? `<div class="group">
        <button type="button" class="row strong" id="wBought">L'abbiamo comprato: mettilo in libreria</button>
        <button type="button" class="row" id="wEdit">Modifica</button>
        <button type="button" class="row red" id="wDel">Non lo vogliamo più: togli dalla lista</button>
      </div>`
          : ''
      }`,
  });
  const again = () => {
    const now = S.wish.find((x) => x.id === w.id);
    return now ? openWish(now, back) : (back || closeModal)();
  };
  $('#wBought')?.addEventListener('click', () =>
    openReview(
      {
        title: w.title,
        author: w.author,
        isbn: w.isbn,
        cover: w.cover,
        ...placeOf(S.addShelf.startsWith('fmt:') ? '' : S.addShelf),
      },
      'wish',
      have,
      { wishId: w.id, back: again, done: () => (back ? back() : closeModal()) },
    ),
  );
  $('#wEdit')?.addEventListener('click', () => openWishForm(w, null, { back: again, done: again }));
  $('#wDel')?.addEventListener('click', async (e) => {
    const t = e.currentTarget;
    if (!t.dataset.armed) {
      t.dataset.armed = '1';
      t.textContent = 'Tocca di nuovo per toglierlo';
      return;
    }
    try {
      await act('removeWish', { wishId: w.id, title: w.title }, 'Tolto dalla lista');
      (back || closeModal)();
    } catch {
      /* reported */
    }
  });
}

// Adding a wish: an Amazon link, an ISBN, or words to search the catalogues for.
function openWishAdd(text = '', back, run = !!text) {
  if (!api.canWrite()) return openConnect(true);
  const paste = !!navigator.clipboard?.readText;
  openModal({
    title: 'Da comprare',
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<p class="lead">Incolla il link del libro su Amazon (nell'app di Amazon: Condividi → Copia), oppure scrivi titolo e autore o l'ISBN.</p>
      <form class="group isbn" id="wishF"><input id="wishIn" value="${esc(text)}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Link, titolo o ISBN" aria-label="Link di Amazon, titolo o ISBN"><button class="tb strong">Cerca</button></form>
      ${paste ? `<div class="btns left"><button type="button" class="bt tinted sm" id="wishPaste">${ICON.copy}Incolla il link</button></div>` : ''}
      <p class="ferr" id="wishErr" hidden></p>
      <div id="wishRes"></div>
      <div class="group"><button type="button" class="row" id="wishManual">Inserisci a mano</button></div>`,
  });
  const err = (m) => {
    const e = $('#wishErr');
    if (e) {
      e.textContent = m;
      e.hidden = !m;
    }
  };
  const res = $('#wishRes');
  // Back here from the form: a search runs again, a link (slow to read) doesn't.
  const me = () => {
    const q = $('#wishIn')?.value || text;
    openWishAdd(q, back, !/https?:\/\/|amzn\.|amazon\./i.test(q));
  };
  const busy = (m) => {
    err('');
    res.innerHTML = `<div class="work sm">${ICON.spin}<p>${esc(m)}</p></div>`;
  };
  let found = [];
  async function go(q) {
    q = q.trim();
    if (!q) return;
    const isbn = scanner.normIsbn(q);
    // A link: the script reads the ASIN (for paper books, the ISBN) and asks the catalogues.
    if (/https?:\/\/|amzn\.|amazon\./i.test(q)) {
      busy('Leggo il link di Amazon…');
      try {
        // Shared text often has words around the link ("Guarda questo: https://amzn.eu/d/…").
        const url =
          q.match(/https?:\/\/\S+/i)?.[0] ||
          'https://' + (q.match(/\S*(?:amzn|amazon)\.\S+/i)?.[0] || q).replace(/^\/+/, '');
        // The whole text goes: when Amazon won't show the page, its title is in the words before the link.
        const r = await api.amazon(/https?:\/\//i.test(q) ? q : url);
        const i = r.info || {};
        // A Kindle edition has no ISBN: its cover is looked for by title and author.
        const cover =
          safeCover(i.coverUrl) ||
          (r.isbn || i.title
            ? await findCover({ isbn: r.isbn || '', title: i.title || '', author: i.author || '' }).catch(() => '')
            : '');
        return openWishForm(
          { title: i.title || '', author: i.author || '', isbn: r.isbn || '', cover, link: r.link },
          r.info ? 'found' : r.isbn ? 'notfound' : 'kindle',
          { back: me },
        );
      } catch (e) {
        res.innerHTML = '';
        return err(
          e.message === 'UNAUTHORIZED'
            ? 'Il collegamento di questo dispositivo non è più valido'
            : /HTTP|fetch|rispond/i.test(e.message)
              ? 'Il foglio non risponde: riprova tra poco.'
              : e.message,
        );
      }
    }
    if (isbn) {
      busy(`Cerco ${isbn} nei cataloghi…`);
      const coverP = findCover({ isbn, title: '' }).catch(() => '');
      let info = null;
      try {
        info = await api.lookup(isbn);
      } catch (e) {
        console.warn(e);
      }
      const cover = (info && safeCover(info.coverUrl)) || (await coverP);
      return openWishForm(
        { title: info?.title || '', author: info?.author || '', isbn, cover, link: amazonLink({ isbn }) },
        info ? 'found' : 'notfound',
        { back: me },
      );
    }
    busy(`Cerco «${q}»…`);
    found = await searchBooks(q).catch(() => []);
    res.innerHTML = found.length
      ? `<p class="gh">Scegli il libro</p><div class="group">${found.map((b, i) => `<button type="button" class="row brow" data-k="${i}"><span class="cbox">${coverHTML(b)}</span><span class="rt"><b>${esc(b.title)}</b><span>${esc([b.author, b.publisher, b.year].filter(Boolean).join(' · ') || 'Autore non indicato')}</span></span>${ICON.chev}</button>`).join('')}</div>`
      : '<p class="foot">Non trovo niente: prova con meno parole, o inseriscilo a mano.</p>';
  }
  res.onclick = async (e) => {
    const r = e.target.closest('[data-k]');
    const b = r && found[Number(r.dataset.k)];
    if (!b) return;
    const cover = safeCover(b.cover) || (b.isbn ? await findCover(b).catch(() => '') : '');
    openWishForm({ ...b, cover, link: amazonLink(b) }, 'search', { back: me });
  };
  $('#wishF').onsubmit = (e) => {
    e.preventDefault();
    go($('#wishIn').value);
  };
  $('#wishPaste')?.addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      $('#wishIn').value = t;
      go(t);
    } catch {
      err('Non posso leggere gli appunti: incolla il link nel campo.');
    }
  });
  $('#wishManual').onclick = () =>
    openWishForm({ title: /https?:/i.test($('#wishIn').value) ? '' : $('#wishIn').value.trim() }, null, { back: me });
  if (text && run) go(text);
  else if (!isPhone()) setTimeout(() => $('#wishIn')?.focus(), 60);
}

const WISH_FIELDS = [
  ['title', 'Titolo', 'Obbligatorio'],
  ['author', 'Autore', 'Nome Cognome'],
  ['isbn', 'ISBN', ''],
  ['link', 'Link', 'https://www.amazon.it/…'],
  ['notes', 'Note', 'Edizione, regalo per…'],
];
// A new wish (base without id) or a change to one.
function openWishForm(base, how, opts = {}) {
  const editing = !!base.id;
  const by = editing ? base.by : S.me;
  const note = {
    found: 'Ho trovato questi dati: controllali prima di aggiungerlo.',
    notfound: 'Ho il codice del libro ma nessun catalogo lo conosce: scrivi titolo e autore.',
    kindle:
      "È un libro solo digitale e il link non dice il titolo: scrivilo con l'autore (il link resta). Condividendolo dall'app di Amazon il titolo arriva da solo.",
    search: 'Controlla i dati prima di aggiungerlo.',
  }[how];
  const have = wishInLibrary({ title: '', author: '', ...base });
  const val = (k) => esc(base[k] ?? '');
  openModal({
    title: editing ? 'Modifica' : 'Nuovo desiderio',
    left: { label: 'Indietro', fn: opts.back || closeModal },
    right: { label: editing ? 'Salva' : 'Aggiungi', strong: true, fn: () => $('#wishForm').requestSubmit() },
    body: `${note ? `<p class="lead">${note}</p>` : ''}${have.length && base.isbn ? `<p class="warn">Questo ISBN ce l'abbiamo già in libreria (${esc(have.map((b) => shelvesLabel(b) || ownFormats(b).join(', ') || 'senza scaffale').join('; '))}).</p>` : ''}
      <form id="wishForm"><div class="rvcov"><button type="button" class="cbox" id="fCov" aria-label="Scegli la copertina">${coverHTML(base)}</button><button type="button" class="tb" id="fCovBtn">Scegli la copertina</button><input type="hidden" name="cover" value="${val('cover')}"></div>
      <div id="covPick"></div>
      <div class="group form">${WISH_FIELDS.map(([k, l, ph]) => (k === 'author' ? authorFieldHTML(base.author) : `<label class="row"><span>${l}</span><input name="${k}" value="${val(k)}" placeholder="${esc(ph)}" autocomplete="off"${k === 'isbn' ? ' inputmode="numeric"' : k === 'link' ? ' inputmode="url"' : ''}></label>`)).join('')}</div>${authorHintHTML()}
      <p class="gh">Chi lo vorrebbe</p><div class="chips wrap" data-by>${[...MEMBERS.map((m) => m.name), ''].map((n) => `<button type="button" class="chip t" data-n="${esc(n)}" aria-pressed="${n === (by || '')}">${n ? face(n, 20) + esc(n) : 'Per tutti'}</button>`).join('')}</div>
      <input type="hidden" name="by" value="${esc(by || '')}">
      <p class="ferr" id="wishFErr" hidden></p><button class="bt fill wide">${editing ? 'Salva' : 'Aggiungi alla lista'}</button></form>`,
  });
  const f = $('#wishForm');
  const preview = () => {
    $('#fCov', f).innerHTML = coverHTML({ ...base, ...readForm(f) });
  };
  ['title', 'author'].forEach((k) => f.elements[k].addEventListener('input', preview));
  bindAuthorHint(f);
  const pick = () =>
    coverPickerInto(
      $('#covPick', f),
      () => ({ ...base, ...readForm(f) }),
      (url) => {
        f.elements.cover.value = url;
        preview();
      },
    );
  $('#fCovBtn', f).onclick = pick;
  $('#fCov', f).onclick = pick;
  $('[data-by]', f).onclick = (e) => {
    const c = e.target.closest('[data-n]');
    if (!c) return;
    $$('[data-n]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === c)));
    f.elements.by.value = c.dataset.n;
    tick();
  };
  if (!base.title) setTimeout(() => f.elements.title.focus(), 60);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.title) {
      const er = $('#wishFErr');
      er.textContent = 'Serve almeno il titolo.';
      er.hidden = false;
      return;
    }
    $$('#mRight, #wishForm .bt').forEach((x) => (x.disabled = true));
    const isbn = scanner.normIsbn(v.isbn) || v.isbn;
    let cover = v.cover;
    if (!cover && !editing)
      cover = await Promise.race([
        findCover({ ...v, isbn }).catch(() => ''),
        new Promise((r) => setTimeout(() => r(''), 6000)),
      ]);
    try {
      const r = await act(
        'saveWish',
        {
          wishId: base.id,
          oldTitle: base.title,
          title: v.title,
          author: v.author,
          isbn,
          cover,
          link: v.link || (isbn ? amazonLink({ isbn }) : ''),
          requestedBy: v.by,
          notes: v.notes,
        },
        (r) =>
          r.duplicate
            ? `«${r.wish?.title || v.title}» è già nella lista`
            : editing
              ? 'Salvato'
              : `«${v.title}» tra i libri da comprare`,
      );
      if (opts.done) opts.done(r.wish);
      else if (r.wish) openWish(r.wish);
      else closeModal();
    } catch {
      $$('#mRight, #wishForm .bt').forEach((x) => (x.disabled = false));
    }
  };
}

/* ---------- clicks on books anywhere in the views ---------- */
document.addEventListener('click', (e) => {
  const c = e.target.closest('.view [data-id]');
  if (!c) return;
  const b = S.byId.get(c.dataset.id) || (c.dataset.loan && stubBook(S.loans.find((x) => x.id === c.dataset.loan)));
  if (b) openDetail(b, c);
});

/* =====================================================================
   The book page
   ===================================================================== */

const D = { open: null, anims: [], closing: false, mode: 'view', pending: null, after: null };
const det = $('#detail'),
  dsheet = $('#dsheet'),
  scrim = $('#scrim'),
  fly = $('#fly'),
  dInfo = $('#dInfo'),
  dSlot = $('#dSlot'),
  dbody = $('#dbody');
const inView = (r) => r && r.bottom > 0 && r.top < innerHeight && r.width > 0;
const placeFly = (r, b) => {
  const [c, t] = clothOf(b);
  fly.innerHTML = coverInner(b);
  fly.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;--c:${c};--t:${t}`;
  fly.hidden = false;
};
// The page's backdrop: the cover itself, blurred, or the cloth colour.
function paintHead(b) {
  const src = safeCover(b.cover);
  const h = $('#dHead');
  h.style.setProperty('--hc', clothOf(b)[0]);
  h.style.setProperty('--hbg', src ? `url("${src.replace(/["\\]/g, '')}")` : 'none');
}
const toward = (a, b) =>
  `translate(${a.left - b.left}px,${a.top - b.top}px) scale(${a.width / b.width},${a.height / b.height})`;

async function openDetail(b, cell, mode) {
  if (!b) return;
  if (D.open) {
    // another book from inside the page (same author, same series)
    D.open = { id: b.id, b };
    D.mode = mode || 'view';
    dSlot.innerHTML = coverHTML(b);
    paintHead(b);
    renderInfo(false);
    if (!RM.matches) dbody.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 220 });
    return;
  }
  closeMenu();
  D.open = { id: b.id, b };
  D.closing = false;
  D.mode = mode || 'view';
  D.pending = null;
  dSlot.innerHTML = coverHTML(b);
  paintHead(b);
  dInfo.innerHTML = infoHTML(b);
  det.hidden = false;
  dbody.scrollTop = 0;
  lock();
  const src = cell?.querySelector('.cv');
  const r0 = src?.getBoundingClientRect();
  const slot = dSlot.querySelector('.cv');
  const r1 = slot.getBoundingClientRect();
  const rm = RM.matches;
  const opt = { duration: rm ? 200 : SPRING.duration, easing: rm ? 'ease' : SPRING.easing, fill: 'both' };
  const anims = [
    dsheet.animate(
      rm
        ? [{ opacity: 0 }, { opacity: 1 }]
        : isPhone()
          ? [{ transform: 'translateY(100%)' }, { transform: 'none' }]
          : [
              { transform: 'translateY(24px) scale(.96)', opacity: 0 },
              { transform: 'none', opacity: 1 },
            ],
      opt,
    ),
    scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'ease-out', fill: 'both' }),
  ];
  cell?.classList.add('held');
  if (!rm && inView(r0) && r1.width) {
    placeFly(r1, b);
    slot.style.visibility = 'hidden';
    anims.push(fly.animate([{ transform: toward(r0, r1) }, { transform: 'none' }], opt));
  }
  D.anims = anims;
  await Promise.all(anims.map((a) => a.finished)).catch(() => {});
  if (D.closing || !D.open) return;
  anims.forEach((a) => a.cancel());
  D.anims = [];
  slot.style.visibility = '';
  fly.hidden = true;
  bindInfo();
  if (D.mode === 'lend') $('#lendWho')?.focus();
  else $('#dClose').focus({ preventScroll: true });
}

async function closeDetail(fade) {
  if (!D.open || D.closing) return;
  D.closing = true;
  if (D.anims.length) {
    D.anims.forEach((a) => a.reverse());
    await Promise.all(D.anims.map((a) => a.finished)).catch(() => {});
    return finishClose();
  }
  const b = D.open.b;
  const slot = dSlot.querySelector('.cv');
  const r1 = slot.getBoundingClientRect();
  const src = $(`.view.on [data-id="${CSS.escape(D.open.id)}"] .cv`);
  const r0 = src?.getBoundingClientRect();
  const rm = RM.matches || fade;
  const cur = getComputedStyle(dsheet).transform,
    op = getComputedStyle(scrim).opacity;
  const opt = { duration: rm ? 200 : 440, easing: EXIT, fill: 'both' };
  const anims = [
    dsheet.animate(
      rm
        ? [{ opacity: 1 }, { opacity: 0 }]
        : isPhone()
          ? [{ transform: cur === 'none' ? 'none' : cur }, { transform: 'translateY(100%)' }]
          : [
              { transform: 'none', opacity: 1 },
              { transform: 'translateY(24px) scale(.96)', opacity: 0 },
            ],
      opt,
    ),
    scrim.animate([{ opacity: op }, { opacity: 0 }], { ...opt, easing: 'ease-out' }),
  ];
  dsheet.style.transform = '';
  scrim.style.opacity = '';
  if (!rm && inView(r0) && inView(r1)) {
    placeFly(r1, b);
    slot.style.visibility = 'hidden';
    anims.push(fly.animate([{ transform: 'none' }, { transform: toward(r0, r1) }], opt));
  }
  await Promise.all(anims.map((a) => a.finished)).catch(() => {});
  finishClose();
}
function finishClose() {
  [dsheet, scrim, fly].forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
  dsheet.style.transform = '';
  scrim.style.opacity = '';
  fly.hidden = true;
  det.hidden = true;
  const id = D.open?.id;
  D.open = null;
  D.anims = [];
  D.closing = false;
  D.mode = 'view';
  unlock();
  $$('.held').forEach((c) => c.classList.remove('held'));
  if (id) $(`.view.on [data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}
function renderInfo(keep = true) {
  const st = keep ? dbody.scrollTop : 0;
  dInfo.innerHTML = infoHTML(D.open.b);
  dbody.scrollTop = st;
  bindInfo();
}
function refreshDetail() {
  if (!D.open || D.closing) return;
  const b = S.byId.get(D.open.id) || S.books.find((x) => x.row && x.row === D.open.b.row && x.title === D.open.b.title);
  if (!b) {
    if (!D.open.b.stub) closeDetail(true);
    else renderInfo();
    return;
  }
  if (safeCover(b.cover) !== safeCover(D.open.b.cover) && !D.anims.length) {
    dSlot.innerHTML = coverHTML(b);
    paintHead(b);
  }
  D.open = { id: b.id, b };
  renderInfo();
}
const setMode = (m) => {
  D.mode = m;
  if (D.open && !D.closing) renderInfo();
};
$('#dClose').onclick = () => closeDetail();
scrim.onclick = () => closeDetail();

// Drag the sheet down by its cover to close it (phones), with rubber-banding upwards.
const project = (v) => ((v / 1000) * 0.998) / (1 - 0.998);
const rubber = (o, dim) => (o * dim * 0.55) / (dim + 0.55 * Math.abs(o));
let drag = null;
$('#dHead').addEventListener('pointerdown', (e) => {
  if (!isPhone() || !D.open || D.closing || D.anims.length || dbody.scrollTop > 4) return;
  drag = { y0: e.clientY, dy: 0, on: false, h: [], H: dsheet.offsetHeight };
  $('#dHead').setPointerCapture(e.pointerId);
});
$('#dHead').addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = e.clientY - drag.y0;
  if (!drag.on && Math.abs(dy) < 8) return;
  drag.on = true;
  drag.dy = dy;
  const y = dy >= 0 ? dy : -rubber(-dy, drag.H);
  dsheet.style.transform = `translateY(${y}px)`;
  scrim.style.opacity = String(1 - (Math.max(0, y) / drag.H) * 0.9);
  drag.h.push([performance.now(), e.clientY]);
  if (drag.h.length > 6) drag.h.shift();
});
function endDrag() {
  const d = drag;
  drag = null;
  if (!d || !d.on) return;
  const a = d.h[0],
    z = d.h[d.h.length - 1];
  const vel = a && z && z[0] > a[0] ? ((z[1] - a[1]) / (z[0] - a[0])) * 1000 : 0;
  if (d.dy + project(vel) > d.H * 0.3) return closeDetail();
  const cur = dsheet.style.transform,
    op = scrim.style.opacity;
  dsheet.style.transform = '';
  scrim.style.opacity = '';
  dsheet.animate([{ transform: cur }, { transform: 'none' }], { duration: SPRING.duration, easing: SPRING.easing });
  scrim.animate([{ opacity: op }, { opacity: 1 }], { duration: 240 });
}
$('#dHead').addEventListener('pointerup', endDrag);
$('#dHead').addEventListener('pointercancel', endDrag);

const inforow = (k, v, raw) =>
  v ? `<div class="row plain"><span>${k}</span><span class="rv">${raw ? v : esc(v)}</span></div>` : '';

// kind: copy (a new copy), move (one copy, from D.pending.from), from (which
// copy moves), remove (which shelf loses its copy), putback / return.
function shelfPickerHTML(b, kind) {
  const p = D.pending || {};
  const title =
    {
      copy: paperless(b) ? 'In quale scaffale lo mettiamo?' : 'In quale scaffale va la nuova copia?',
      from: 'Quale copia sposti?',
      remove: 'Da quale scaffale la togli?',
      move: b.shelves.length > 1 && p.from ? `Sposta la copia di ${esc(shelfShort(p.from))} in` : 'Sposta in',
    }[kind] || 'Dove lo rimetti?';
  const own = kind === 'from' || kind === 'remove';
  const list = own
    ? b.shelves
    : kind === 'copy'
      ? shelvesAll().filter((s) => !b.shelves.includes(s))
      : [...b.shelves, ...shelvesAll().filter((s) => !b.shelves.includes(s))];
  const mark = (s) => (!own && kind !== 'copy' && b.shelves.includes(s) ? ICON.check : '');
  return `<p class="gh">${title}</p><div class="group">${list.map((s) => `<button type="button" class="row plain" data-shelf="${esc(s)}"><span>${esc(s)}</span>${mark(s)}</button>`).join('')}
    ${own ? '' : '<form class="row" data-newshelf><input name="n" placeholder="Un altro scaffale…" autocomplete="off" class="inl"><button class="tb strong">Usa</button></form>'}</div>
    ${kind === 'remove' ? '<p class="foot">Quello scaffale non ha più una copia: ne conto una in meno.</p>' : ''}
    <div class="group"><button type="button" class="row" data-act="back">Annulla</button></div>`;
}

function infoHTML(b) {
  const st = statusOf(b),
    l = st.l;
  const mineRead = S.me && b.readBy.includes(S.me);
  const head = `${b.stub ? '<span class="badge">Non è nel catalogo</span>' : ''}<h2 id="dTitle">${esc(b.title)}</h2>
    ${
      b.author
        ? `<p class="dau">${authorsOf(b.author)
            .map((n) => `<button type="button" data-author="${esc(n)}">${esc(n)}</button>`)
            .join(', ')}</p>`
        : '<p class="dau none">Autore non indicato</p>'
    }
    <div class="dbadges">${b.series ? `<button type="button" class="badge series" data-act="series">${esc(b.series)}${b.seriesNo ? ' · ' + esc(b.seriesNo) : ''}</button>` : ''}${b.lang !== 'Italian' ? `<span class="badge">${esc(langLabel(b.lang))}</span>` : ''}${b.year ? `<span class="badge">${esc(b.year)}</span>` : ''}</div>`;
  const status = `<div class="status ${st.k}${st.late > 0 ? ' late' : ''}"><span class="dotc"></span><span><b>${esc(st.text)}</b>${
    l
      ? `<small>${esc(l.lentBy ? `da ${l.lentBy} · ` : '')}dal ${fmtDay(l.date, true)}${l.due ? ` · rientro ${fmtDay(l.due, true)}` : ''}${st.late > 0 ? ` · in ritardo di ${plural(st.late, 'giorno', 'giorni')}` : ''}${l.notes ? ` · ${esc(l.notes)}` : ''}</small>`
      : st.k === 'held' && b.shelves.length
        ? `<small>Il suo posto è ${b.shelves.map((s) => esc(shelfShort(s))).join(' o ')}</small>`
        : ''
  }</span>${st.k === 'held' ? face(b.heldBy, 30) : ''}</div>`;

  if (D.mode === 'who')
    return (
      head +
      `<p class="gh">Chi sei?</p>${chooserHTML()}<div class="group"><button type="button" class="row" data-act="back">Annulla</button></div>`
    );
  if (D.mode === 'lend') {
    // Who has a book now, then everyone who ever had one (the sheet keeps returned loans).
    const known = [...new Set([...S.loans.map((x) => x.borrowedBy), ...(S.borrowers || [])].filter(Boolean))];
    return (
      head +
      status +
      `<p class="gh">Presta a qualcuno fuori casa</p><form id="lendF"><div class="group form">
      <label class="row"><span>A chi</span><input id="lendWho" name="who" autocomplete="off" placeholder="Nome" required list="borrowers"></label>
      <label class="row"><span>Rientro</span><input name="due" type="date" min="${todayISO()}"></label>
      <label class="row"><span>Note</span><input name="notes" autocomplete="off" placeholder="Facoltative"></label></div>
      <datalist id="borrowers">${known.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      <p class="foot">Lo presta ${esc(S.me)}.</p><div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button><button class="bt fill">Presta</button></div></form>`
    );
  }
  if (D.mode === 'confirm') {
    const home = homeOf(b, l);
    return (
      head +
      status +
      `<div class="group pad"><b>Rimetterlo in ${esc(home)}?</b></div><div class="btns"><button type="button" class="bt gray" data-act="otherShelf">Altro scaffale</button><button type="button" class="bt fill" data-act="confirmShelf">Sì, lì</button></div><div class="group"><button type="button" class="row" data-act="back">Annulla</button></div>`
    );
  }
  if (D.mode === 'shelf') return head + status + shelfPickerHTML(b, D.pending?.kind);
  if (D.mode === 'read') {
    const started = startedOn(b, S.me);
    return (
      head +
      `<p class="gh">Quando l'hai finito?</p><form id="readF"><div class="group form"><label class="row"><span>Finito il</span><input name="date" type="date" value="${todayISO()}"${started ? ` min="${started}"` : ''} max="${todayISO()}" required></label></div>${started ? `<p class="foot up">Iniziato il ${esc(fmtDay(started, true))}.</p>` : ''}
      <p class="foot">Lo segno come letto da ${esc(S.me)}.</p><div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button><button class="bt fill">Segna letto</button></div></form>`
    );
  }
  if (D.mode === 'start') {
    const was = startedOn(b, S.me);
    return (
      head +
      `<p class="gh">${was ? "Quando l'hai iniziato?" : 'Da quando lo stai leggendo?'}</p><form id="startF"><div class="group form"><label class="row"><span>Iniziato il</span><input name="date" type="date" value="${was || todayISO()}" max="${todayISO()}" required></label></div>
      <p class="foot">Lo segno tra i libri che ${esc(S.me)} sta leggendo.</p><div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button><button class="bt fill">${was ? 'Salva' : 'Inizio a leggerlo'}</button></div></form>`
    );
  }
  if (D.mode === 'gone') {
    return (
      head +
      `<p class="gh">Perché non è più in casa?</p><div class="group">${api.GONE_REASONS.map((r) => `<button type="button" class="row" data-act="goneAs" data-reason="${esc(r)}">${esc(r)}</button>`).join('')}</div>
      <p class="foot">Resta tra le letture di chi l'ha letto e nei Da leggere; esce dalla libreria e dai conti. Se torna, «È tornato» lo rimette su uno scaffale.</p>
      <div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button></div>`
    );
  }
  if (D.mode === 'subj') {
    const on = subjectsOf(b);
    return (
      head +
      `<p class="gh">Argomenti · fino a 3</p><div class="chips wrap" id="subjPick">${SUBJECTS.map((x) => `<button type="button" class="chip t" data-ps="${esc(x)}" aria-pressed="${on.includes(x)}">${esc(x)}</button>`).join('')}</div>
      <div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button><button type="button" class="bt fill" data-act="saveSubj">Salva</button></div>`
    );
  }

  const acts = [];
  if (!b.stub) {
    if (st.k === 'loan')
      acts.push('<button type="button" class="row strong" data-act="return">Segna restituito</button>');
    else {
      if (st.k === 'held')
        acts.push('<button type="button" class="row strong" data-act="putback">Rimetti a posto</button>');
      // A digital-only book, or one lent to us, isn't ours to take or lend.
      if (!paperless(b)) {
        if (!S.me || b.heldBy !== S.me)
          acts.push('<button type="button" class="row" data-act="take">Lo prendo io</button>');
        acts.push('<button type="button" class="row" data-act="lend">Presta a qualcuno</button>');
      }
    }
  } else if (l) acts.push('<button type="button" class="row strong" data-act="return">Segna restituito</button>');

  // Other books by each of its authors (the first two), co-written ones too.
  const shownOther = new Set([b.id]);
  const sameAuthor = b.stub
    ? []
    : authorsOf(b.author)
        .filter((n) => personKey(n) !== personKey(NO_AUTHOR))
        .slice(0, 2)
        .map((n) => {
          const list = S.books
            .filter((x) => !shownOther.has(x.id) && byPerson(personKey(n))(x) && (!b.series || x.series !== b.series))
            .sort((x, y) => x._s.localeCompare(y._s) || x._t.localeCompare(y._t));
          list.forEach((x) => shownOther.add(x.id));
          return { n, list };
        })
        .filter((x) => x.list.length);
  const sameSeries = b.series
    ? S.books.filter((x) => x.id !== b.id && x.series === b.series).sort((x, y) => x._s.localeCompare(y._s))
    : [];
  const readers = b.readBy.length
    ? `<span class="faces-inl">${b.readBy.map((n) => `${face(n, 22)}<span>${esc(n)}${readOn(b, n) ? ' · ' + esc(fmtDay(readOn(b, n))) : ''}</span>`).join('')}</span>`
    : '';
  const subs = subjectsOf(b);
  const subjects = b.stub
    ? ''
    : `<p class="gh">Argomenti</p><div class="chips wrap">${subs.map((x) => `<button type="button" class="chip t" data-subj="${esc(x)}">${esc(x)}</button>`).join('')}${api.canWrite() ? `<button type="button" class="chip t add" data-act="subj">${subs.length ? 'Modifica' : 'Aggiungi argomenti'}</button>` : subs.length ? '' : '<span class="foot">Nessuno</span>'}</div>`;
  const info = b.stub
    ? ''
    : `<div class="group">
      ${paperless(b) ? '' : inforow(b.shelves.length > 1 ? 'Scaffali' : 'Scaffale', shelvesLabel(b) || 'Nessuno')}
      ${paperless(b) ? '' : `<div class="row plain"><span>Copie</span><span class="stepper"><button type="button" data-act="minus" aria-label="Una copia in meno"${b.copies <= minCopies(b) ? ' disabled' : ''}>−</button><output>${b.copies}</output><button type="button" data-act="plus" aria-label="Una copia in più">+</button></span></div>`}
      ${inforow('Digitale', ownFormats(b).join(', '))}${notOurs(b) ? inforow('Prestato da', b.borrowedFrom || 'Non si sa') : ''}
      ${inforow(
        'Sta leggendo',
        Object.keys(b.reading || {}).length
          ? `<span class="faces-inl">${Object.keys(b.reading)
              .map((n) => `${face(n, 22)}<span>${esc(n)}</span>`)
              .join('')}</span>`
          : '',
        true,
      )}${inforow('Letto da', readers, true)}${inforow('Editore', b.publisher)}${inforow('Anno', b.year)}${inforow('Lingua', langLabel(b.lang))}${inforow('ISBN', b.isbn)}${inforow('Soggetti', subs.length ? '' : b.subjects)}${inforow('Note', b.notes)}${inforow('Aggiunto', fmtDay(b.added, true))}
    </div>
    ${subjects}
    ${sameSeries.length ? `<div class="shelf-h"><h2>${esc(b.series)}</h2></div><div class="strip in">${sameSeries.map((x) => cellHTML(x, x.seriesNo ? 'Volume ' + x.seriesNo : '')).join('')}</div>` : ''}
    ${sameAuthor
      .map(
        (x) =>
          `<div class="shelf-h"><h2>Altri di ${esc(surname(x.n))}</h2><button type="button" class="tb" data-author="${esc(x.n)}">Vedi tutti</button></div><div class="strip in">${x.list
            .slice(0, 24)
            .map((y) => cellHTML(y, ''))
            .join('')}</div>`,
      )
      .join('')}
    <div class="group">
      ${
        notOurs(b)
          ? `<button type="button" class="row" data-act="copy">L'abbiamo comprato: scegli lo scaffale</button>
      ${gone(b) ? '<button type="button" class="row" data-act="notGone">Ce l\'abbiamo ancora</button>' : '<button type="button" class="row" data-act="giveBack">L\'abbiamo restituito</button>'}`
          : gone(b)
            ? '<button type="button" class="row" data-act="copy">È tornato: scegli lo scaffale</button>'
            : digitalOnly(b)
              ? '<button type="button" class="row" data-act="copy">Ce l\'abbiamo anche di carta: scegli lo scaffale</button>'
              : `<button type="button" class="row" data-act="move">Cambia scaffale</button>
      <button type="button" class="row" data-act="copy">Aggiungi una copia in un altro scaffale</button>`
      }
      ${b.shelves.length > 1 ? '<button type="button" class="row" data-act="remove">Togli la copia da uno scaffale</button>' : ''}
      <button type="button" class="row" data-act="cover">${safeCover(b.cover) ? 'Cambia copertina' : 'Cerca la copertina'}</button>
      <button type="button" class="row" data-act="edit">Modifica i dati</button>
      ${away(b) || S.loanOf.has(b.id) ? '' : '<button type="button" class="row" data-act="gone">Non è più nostro…</button>'}
      <button type="button" class="row red" data-act="del">Rimuovi: aggiunto per sbaglio</button>
    </div>`;
  // Your reading of it: on your list, open on your nightstand, finished. Tap again to undo.
  const mineNow = S.me && S.me in b.reading,
    mineNext = S.me && S.me in b.toRead;
  const rnote = !S.me
    ? 'Scegli chi sei per segnare le tue letture.'
    : mineNow
      ? `Lo stai leggendo${startedOn(b, S.me) ? ' ' + sinceLabel(startedOn(b, S.me)) : ''}${mineRead ? ` · l'hai già letto${readOn(b, S.me) ? ' il ' + fmtDay(readOn(b, S.me), true) : ''}` : ''}.`
      : mineRead
        ? `Letto da te${readOn(b, S.me) ? ' il ' + fmtDay(readOn(b, S.me), true) : ''}.`
        : mineNext
          ? `Nella tua lista Da leggere${b.toRead[S.me] ? ' dal ' + fmtDay(b.toRead[S.me]) : ''}.`
          : '';
  const rstate = b.stub
    ? ''
    : `<div class="rstate" role="group" aria-label="La tua lettura">
      <button type="button" data-act="toread" aria-pressed="${!!mineNext}">${ICON.plus}<span>Da leggere</span></button>
      <button type="button" data-act="reading" aria-pressed="${!!mineNow}">${ICON.book}<span>Sto leggendo</span></button>
      <button type="button" data-act="read" aria-pressed="${!!mineRead}">${ICON.check}<span>Letto</span></button>
    </div>${rnote ? `<p class="foot rnote">${esc(rnote)}${mineNow ? ' <button type="button" class="linkbtn" data-act="startDate">Cambia data</button>' : ''}</p>` : ''}`;
  const writeBox = api.canWrite()
    ? `${rstate}<div class="group">${acts.join('')}</div>`
    : S.offline
      ? '<p class="warn">Sei offline: le modifiche tornano disponibili quando il foglio risponde.</p>'
      : '<div class="group"><button type="button" class="row" data-act="connect">Collega questo dispositivo per modificare</button></div>';
  return head + status + writeBox + info;
}

function needMe(then) {
  if (S.me) return then();
  D.after = then;
  setMode('who');
}

function bindInfo() {
  if (!D.open) return;
  const b = D.open.b;
  if (D.mode === 'who')
    bindChooser(dInfo, () => {
      renderAll();
      const t = D.after;
      D.after = null;
      D.mode = 'view';
      refreshDetail();
      t?.();
    });
  const lf = $('#lendF', dInfo);
  if (lf)
    lf.onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target,
        btn = f.querySelector('.fill');
      btn.disabled = true;
      try {
        const v = readForm(f);
        await act(
          'lendBook',
          {
            id: b.bookId || undefined,
            title: b.title,
            library: b.shelf,
            lentBy: S.me,
            borrowedBy: v.who,
            expectedReturn: v.due,
            notes: v.notes,
          },
          `Prestato a ${v.who}`,
        );
        D.mode = 'view';
        refreshDetail();
      } catch {
        btn.disabled = false;
      }
    };
  const sf = $('#startF', dInfo);
  if (sf)
    sf.onsubmit = async (e) => {
      e.preventDefault();
      const btn = sf.querySelector('.fill');
      btn.disabled = true;
      const again = S.me in b.reading;
      try {
        await act(
          'setReading',
          withId(b, { member: S.me, on: true, date: sf.date.value || todayISO() }),
          again ? 'Data di inizio cambiata' : 'Buona lettura!',
        );
        D.mode = 'view';
        refreshDetail();
      } catch {
        btn.disabled = false;
      }
    };
  const rf = $('#readF', dInfo);
  if (rf)
    rf.onsubmit = async (e) => {
      e.preventDefault();
      const btn = rf.querySelector('.fill');
      btn.disabled = true;
      try {
        await act(
          'setRead',
          withId(b, { member: S.me, read: true, date: rf.date.value || todayISO() }),
          'Segnato come letto',
        );
        D.mode = 'view';
        refreshDetail();
      } catch {
        btn.disabled = false;
      }
    };
  const ns = $('[data-newshelf]', dInfo);
  if (ns)
    ns.onsubmit = (e) => {
      e.preventDefault();
      const n = ns.n.value.trim();
      if (n) chooseShelf(n);
    };
  $$('[data-shelf]', dInfo).forEach((x) => (x.onclick = () => chooseShelf(x.dataset.shelf)));
}

async function chooseShelf(shelf) {
  const b = D.open.b,
    p = D.pending || {},
    l = statusOf(b).l;
  if (p.kind === 'from') {
    D.pending = { kind: 'move', from: shelf };
    return renderInfo();
  }
  D.mode = 'view';
  D.pending = null;
  try {
    if (p.kind === 'return') {
      await act(
        'returnBook',
        { loanId: l.id, id: b.bookId || undefined, title: b.title, library: shelf, from: l.shelf || undefined },
        `Restituito · in ${shelfShort(shelf)}`,
      );
      S.loans = S.loans.filter((x) => x.id !== l.id);
      derive();
      api.saveCache(S);
      renderAll();
      if (b.stub) {
        const nb = S.books.find((x) => x.title === b.title);
        if (nb) D.open = { id: nb.id, b: nb };
      }
    } else if (p.kind === 'putback')
      await act(
        'setHeldBy',
        withId(b, { heldBy: '', ...(!b.shelves.includes(shelf) ? { library: shelf } : {}) }),
        `Rimesso in ${shelfShort(shelf)}`,
      );
    else if (p.kind === 'copy')
      await act(
        'addCopyToShelf',
        { ...withId(b), isbn: b.isbn, library: shelf, __id: undefined },
        notOurs(b)
          ? `Ora è nostro · in ${shelfShort(shelf)}`
          : gone(b)
            ? `È tornato · in ${shelfShort(shelf)}`
            : `Una copia in più in ${shelfShort(shelf)}`,
      );
    else if (p.kind === 'remove')
      await act('removeShelf', withId(b, { library: shelf }), `Una copia in meno: non più in ${shelfShort(shelf)}`);
    else
      await act(
        'setLibrary',
        withId(b, { library: shelf, from: p.from || b.shelf || undefined }),
        `Spostato in ${shelfShort(shelf)}`,
      );
  } catch {
    /* already reported */
  }
  refreshDetail();
}

dInfo.addEventListener('click', async (e) => {
  const strip = e.target.closest('.strip [data-id]');
  if (strip) {
    const nb = S.byId.get(strip.dataset.id);
    if (nb) openDetail(nb);
    return;
  }
  const subj = e.target.closest('[data-subj]');
  if (subj) {
    await closeDetail(true);
    S.q = '';
    S.shelfF = '';
    S.langF = '';
    S.avail = 'all';
    S.subjF = subj.dataset.subj;
    if ($('#q')) $('#q').value = '';
    return setTab('libreria');
  }
  const ps = e.target.closest('[data-ps]');
  if (ps) {
    const on = ps.getAttribute('aria-pressed') !== 'true';
    if (on && $$('#subjPick [aria-pressed="true"]').length >= 3) return toast('Al massimo tre argomenti');
    ps.setAttribute('aria-pressed', String(on));
    return tick();
  }
  const au = e.target.closest('[data-author]');
  if (au) {
    await closeDetail(true);
    return openAuthor(au.dataset.author);
  }
  const t = e.target.closest('[data-act]');
  if (!t || !D.open) return;
  const b = D.open.b,
    a = t.dataset.act,
    l = statusOf(b).l;
  if (a === 'back') {
    D.mode = 'view';
    D.pending = null;
    return refreshDetail();
  }
  if (a === 'connect') return openConnect(true);
  if (a === 'series') {
    await closeDetail(true);
    return openSeries(b.series);
  }
  if (!api.canWrite()) return openConnect(true);
  if (a === 'take') return needMe(() => act('setHeldBy', withId(b, { heldBy: S.me }), "Ce l'hai tu").catch(() => {}));
  if (a === 'lend')
    return needMe(() => {
      setMode('lend');
      setTimeout(() => $('#lendWho')?.focus(), 40);
    });
  if (a === 'putback') {
    D.pending = { kind: 'putback' };
    return setMode(homeOf(b, null) ? 'confirm' : 'shelf');
  }
  if (a === 'return') {
    D.pending = { kind: 'return' };
    return setMode(homeOf(b, l) ? 'confirm' : 'shelf');
  }
  if (a === 'confirmShelf') return chooseShelf(homeOf(b, l));
  if (a === 'otherShelf') return setMode('shelf');
  if (a === 'move') {
    D.pending = b.shelves.length > 1 ? { kind: 'from' } : { kind: 'move', from: b.shelf };
    return setMode('shelf');
  }
  if (a === 'copy') {
    D.pending = { kind: 'copy' };
    return setMode('shelf');
  }
  if (a === 'remove') {
    D.pending = { kind: 'remove' };
    return setMode('shelf');
  }
  if (a === 'read') {
    if (S.me && b.readBy.includes(S.me))
      return act('setRead', withId(b, { member: S.me, read: false }), 'Tolto dai letti').catch(() => {});
    return needMe(() => setMode('read'));
  }
  if (a === 'toread')
    return needMe(async () => {
      const on = !(S.me in b.toRead);
      // On the list again means not reading it now.
      if (on && S.me in b.reading) await act('setReading', withId(b, { member: S.me, on: false })).catch(() => {});
      return act(
        'setToRead',
        withId(b, { member: S.me, on }),
        on ? 'Aggiunto a Da leggere' : 'Tolto da Da leggere',
      ).catch(() => {});
    });
  if (a === 'reading')
    return needMe(() => {
      if (S.me in b.reading)
        return act('setReading', withId(b, { member: S.me, on: false }), 'Tolto da Sto leggendo').catch(() => {});
      return setMode('start');
    });
  if (a === 'startDate') return needMe(() => setMode('start'));
  if (a === 'subj') return setMode('subj');
  if (a === 'saveSubj') {
    const picked = $$('#subjPick [aria-pressed="true"]').map((x) => x.dataset.ps);
    D.mode = 'view';
    if (picked.join(', ') === subjectsOf(b).join(', ')) return refreshDetail();
    return act('updateBook', withId(b, { patch: { subjects: picked.join(', ') } }), 'Argomenti salvati').catch(() =>
      refreshDetail(),
    );
  }
  // A difference, not a number: two people pressing + at once add up.
  if (a === 'minus' || a === 'plus') {
    if (a === 'minus' && b.copies <= minCopies(b)) return;
    return act('addCopies', withId(b, { delta: a === 'plus' ? 1 : -1 })).catch(() => {});
  }
  if (a === 'edit') {
    await closeDetail(true);
    return openEdit(b);
  }
  if (a === 'cover') return openCoverPicker(b);
  if (a === 'gone') {
    if (l) return toast('Il libro è in prestito: segna prima la restituzione', 3600);
    return setMode('gone');
  }
  if (a === 'goneAs' || a === 'giveBack') {
    const reason = a === 'giveBack' ? api.GIVEN_BACK : t.dataset.reason;
    D.mode = 'view';
    return act(
      'markGone',
      withId(b, { reason }),
      a === 'giveBack' ? 'Restituito: resta tra le letture' : `${reason}: resta tra le letture`,
    )
      .catch(() => {})
      .finally(refreshDetail);
  }
  if (a === 'notGone')
    return act('markGone', withId(b, { reason: '' }), 'Di nuovo tra i prestati da altri').catch(() => {});
  if (a === 'del') {
    if (l) return toast('Il libro è in prestito: segna prima la restituzione', 3600);
    if (!t.dataset.armed) {
      // Removing also erases its reads, Sto leggendo and Da leggere (they point at its BookID): say whose.
      const who = [...new Set([...b.readBy, ...Object.keys(b.reading), ...Object.keys(b.toRead)])];
      const list = who.length > 1 ? who.slice(0, -1).join(', ') + ' e ' + who[who.length - 1] : who[0];
      t.dataset.armed = '1';
      t.textContent = who.length
        ? `Tocca di nuovo: si perdono anche le letture e i Da leggere di ${list}. Regalato, venduto o perso? Usa «Non è più nostro»`
        : 'Tocca di nuovo per rimuoverlo';
      t.classList.add('strong');
      return;
    }
    await closeDetail(true);
    act('deleteBook', withId(b), `«${b.title}» rimosso`)
      .then(() => {
        S.books = S.books.filter((x) => x.id !== b.id);
        derive();
        api.saveCache(S);
        renderAll();
        refresh(true); // the rows below it moved up one
      })
      .catch(() => {});
  }
});

function searchFor(text) {
  S.q = text;
  S.shelfF = '';
  S.langF = '';
  S.subjF = '';
  S.avail = 'all';
  setTab('libreria');
  $('#q').value = text;
  $('#qClear').hidden = false;
  renderLib();
}

/* =====================================================================
   Adding books
   ===================================================================== */

const LANG_OPTIONS = (cur) =>
  Object.entries(LANGUAGES)
    .map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`)
    .join('');
const shelfOptions = (cur) =>
  `<option value="">Nessuno</option>${shelvesAll()
    .map((s) => `<option value="${esc(s)}"${s === cur ? ' selected' : ''}>${esc(s)}</option>`)
    .join(
      '',
    )}<optgroup label="Digitale">${api.FORMATS.map((f) => `<option value="fmt:${esc(f)}"${'fmt:' + f === cur ? ' selected' : ''}>${esc(f)}</option>`).join('')}</optgroup><optgroup label="Non nostro"><option value="${OTHERS}"${cur === OTHERS ? ' selected' : ''}>Da altri · prestato a noi</option></optgroup>`;
// The add sheet's "Scaffale" can be a digital format instead ('fmt:Kindle').
const placeOf = (v) =>
  String(v || '').startsWith('fmt:') ? { shelf: '', format: v.slice(4) } : { shelf: v || '', format: '' };
const rememberShelf = (s) => {
  S.addShelf = s;
  LS.set('hl.addShelf', s);
};
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

function openAdd() {
  if (!api.canWrite()) return openConnect(true);
  const ok = !S.addShelf || shelvesAll().includes(S.addShelf) || S.addShelf.startsWith('fmt:');
  openModal({
    title: 'Aggiungi libri',
    left: { label: 'Chiudi', fn: closeModal },
    onClose: stopDictation,
    body: `<div class="group form"><label class="row"><span>Scaffale</span><select id="addShelfSel">${shelfOptions(ok ? S.addShelf : '')}</select></label></div>
      <p class="foot up" id="addWhere"></p>
      <div class="hero">${ICON.barcode}<b>Scansiona il codice a barre</b><span id="scanHow"></span></div>
      <div class="btns"><button type="button" class="bt fill" id="goScan">${ICON.cam}Scansiona</button><button type="button" class="bt gray" id="goPhoto">${ICON.photo}Da una foto</button></div>
      <p class="gh">Oppure scrivi${SR ? ' o detta' : ''} l'ISBN</p>
      <form class="group isbn" id="isbnF"><input id="isbnIn" inputmode="numeric" autocomplete="off" placeholder="978 88 …" aria-label="ISBN"><button type="button" class="mic" id="micBtn" aria-label="Detta l'ISBN" aria-pressed="false"${SR ? '' : ' hidden'}>${ICON.mic}</button><button class="tb strong">Cerca</button></form>
      <p class="heard" id="heard" hidden></p><p class="ferr" id="isbnErr" hidden></p>
      <div class="group"><button type="button" class="row" id="goManual">Senza ISBN: inserisci a mano</button></div>
      <p class="gh">Da comprare</p>
      <div class="group"><button type="button" class="row" id="goWish">Un libro che vorremmo: link Amazon o titolo</button></div>`,
  });
  // On a shelf the scanner adds paper copies one after the other; for a digital
  // book or one lent to us it reads one code and opens the form to check.
  const digitalPick = () => {
    const v = $('#addShelfSel').value;
    $('#scanHow').textContent = v.startsWith('fmt:')
      ? 'Inquadra il codice a barre del libro: lo cerco nei cataloghi e ti mostro i dati da controllare prima di aggiungerlo.'
      : "Passa un libro dopo l'altro davanti alla fotocamera: ogni codice letto viene cercato nei cataloghi e aggiunto subito, con la copertina.";
    $('#addWhere').textContent =
      v === OTHERS
        ? 'Un libro che qualcuno ci ha prestato: lo segni tra le tue letture, ma non entra nella libreria. Se poi lo compriamo, mettilo su uno scaffale.'
        : 'I libri che aggiungi adesso vanno in questo scaffale (o, per Kindle, Apple Books…, nella libreria digitale).';
  };
  digitalPick();
  $('#addShelfSel').onchange = (e) => {
    rememberShelf(e.target.value);
    digitalPick();
  };
  $('#goScan').onclick = () => {
    const v = $('#addShelfSel').value;
    rememberShelf(v);
    closeModal().then(v.startsWith('fmt:') ? openScanOnce : openScan);
  };
  $('#goPhoto').onclick = () => $('#photoIn').click();
  $('#goManual').onclick = () => openReview(placeOf($('#addShelfSel').value), null);
  $('#goWish').onclick = () => openWishAdd('', openAdd);
  $('#isbnF').onsubmit = (e) => {
    e.preventDefault();
    // An Amazon link pasted here: it's a book to buy.
    if (/https?:\/\/|amzn\.|amazon\./i.test($('#isbnIn').value)) return openWishAdd($('#isbnIn').value, openAdd);
    const n = scanner.normIsbn($('#isbnIn').value) || scanner.normIsbn(spokenDigits($('#isbnIn').value));
    if (!n) return isbnErr('Non sembra un ISBN valido: controlla le 13 (o 10) cifre.');
    findIsbn(n);
  };
  $('#micBtn').onclick = toggleDictation;
}
$('#addBtn').onclick = () => openAdd();
const isbnErr = (m) => {
  const e = $('#isbnErr');
  if (e) {
    e.textContent = m;
    e.hidden = !m;
  }
};

$('#photoIn').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  setModal({ body: `<div class="work">${ICON.spin}<p>Leggo il codice a barre…</p></div>` });
  const n = await scanner.isbnFromPhoto(f).catch(() => null);
  if (!n) {
    openAdd();
    return isbnErr('In questa foto non trovo un ISBN leggibile: prova più da vicino o scrivilo.');
  }
  findIsbn(n);
});

async function findIsbn(isbn, opts) {
  const shelf = $('#addShelfSel')?.value ?? S.addShelf;
  rememberShelf(shelf);
  stopDictation();
  const dup = S.books.filter((b) => scanner.normIsbn(b.isbn) === isbn);
  setModal({
    title: 'Aggiungi libri',
    right: null,
    body: `<div class="work">${ICON.spin}<p>Cerco ${isbn} nei cataloghi…</p></div>`,
  });
  const coverP = findCover({ isbn, title: '' }).catch(() => '');
  let info = null,
    failed = false;
  try {
    info = await api.lookup(isbn);
  } catch (e) {
    console.warn(e);
    failed = true;
  }
  const cover = (info && safeCover(info.coverUrl)) || (await coverP);
  const base = info
    ? {
        title: info.title || '',
        author: info.author || '',
        publisher: info.publisher || '',
        year: info.year ? String(info.year).match(/\d{4}/)?.[0] || '' : '',
        lang: info.language || 'Italian',
        subjects: info.subjects || '',
      }
    : {};
  openReview({ ...base, isbn, ...placeOf(shelf), cover }, info ? 'found' : failed ? 'failed' : 'notfound', dup, opts);
}

const FIELDS = [
  ['title', 'Titolo', 'Obbligatorio'],
  ['author', 'Autore', 'Nome Cognome'],
  ['series', 'Serie', ''],
  ['seriesNo', 'N. nella serie', ''],
  ['publisher', 'Editore', ''],
  ['year', 'Anno', ''],
  ['isbn', 'ISBN', ''],
  ['notes', 'Note', ''],
];
function formHTML(b, opts = {}) {
  const val = (k) => esc(b[k] ?? '');
  const fmts = b.formats || api.splitShelves(b.format);
  const lenders = [...new Set(S.books.map((x) => x.borrowedFrom).filter(Boolean))].sort();
  const row = ([k, l, ph]) =>
    `<label class="row"><span>${l}</span><input name="${k}" value="${val(k)}" placeholder="${esc(ph)}" autocomplete="off"${['year', 'isbn', 'seriesNo'].includes(k) ? ' inputmode="numeric"' : ''}></label>`;
  return `<div class="rvcov"><button type="button" class="cbox" id="fCov" aria-label="Scegli la copertina">${coverHTML(b)}</button><button type="button" class="tb" id="fCovBtn">Scegli la copertina</button><input type="hidden" name="cover" value="${val('cover')}"></div>
    <div id="covPick"></div>
    <div class="group form">${row(FIELDS[0])}${authorFieldHTML(b.author)}</div>${authorHintHTML()}
    ${shelfChipsHTML(b.shelves || api.splitShelves(b.shelf))}
    ${formatChipsHTML(fmts)}
    <div data-others${fmts.includes(NOT_OURS) ? '' : ' hidden'}>
      <div class="group form"><label class="row"><span>Prestato da</span><input name="borrowedFrom" value="${val('borrowedFrom')}" placeholder="Chi ce l'ha prestato" autocomplete="off" list="lenders"></label></div>
      <datalist id="lenders">${lenders.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
      ${
        opts.reading && S.me
          ? `<p class="gh">Per ${esc(S.me)}</p>${segHTML(
              'fRead',
              [
                ['read', 'Letto'],
                ['reading', 'Sto leggendo'],
                ['toread', 'Da leggere'],
              ],
              'read',
              'La tua lettura',
            )}
        <input type="hidden" name="rstate" value="read">
        <div class="group form" data-rdate><label class="row"><span data-rdlabel>Finito il</span><input name="rdate" type="date" value="${todayISO()}" max="${todayISO()}"></label></div>`
          : ''
      }
    </div>
    <div class="group form"><label class="row"><span>Lingua</span><select name="lang">${LANG_OPTIONS(b.lang || 'Italian')}</select></label></div>
    <p class="gh">Argomenti · fino a 3</p><div class="chips wrap" data-subjs>${SUBJECTS.map((x) => `<button type="button" class="chip t" data-fs="${esc(x)}" aria-pressed="${subjectsOf(b).includes(x)}">${esc(x)}</button>`).join('')}</div>
    <input type="hidden" name="subjects" value="${esc(subjectsOf(b).join(', '))}">
    <div class="group form">${FIELDS.slice(2).map(row).join('')}</div>`;
}
// Shelves as chips: a book can be on several, with a copy on each.
function shelfChipsHTML(cur) {
  const all = [...shelvesAll(), ...cur.filter((s) => !shelvesAll().includes(s))];
  return `<p class="gh">Scaffali · uno per ogni copia</p><div class="chips wrap" data-shelves>${all.map((s) => `<button type="button" class="chip t" data-fsh="${esc(s)}" aria-pressed="${cur.includes(s)}">${esc(shelfShort(s))}</button>`).join('')}</div>
    <input type="hidden" name="shelf" value="${esc(cur.join(', '))}">`;
}
// Digital copies we own: none, or any of Kindle, Apple Books, eBook, Audiolibro;
// or "Da altri": not ours, someone lent it to us.
function formatChipsHTML(cur) {
  const all = [...api.FORMATS, ...cur.filter((f) => !api.FORMATS.includes(f) && f !== NOT_OURS), NOT_OURS];
  return `<p class="gh">Digitale · se lo abbiamo anche (o solo) in digitale; Da altri se non è nostro</p><div class="chips wrap" data-formats>${all.map((f) => `<button type="button" class="chip t" data-ffm="${esc(f)}" aria-pressed="${cur.includes(f)}">${esc(f)}</button>`).join('')}</div>
    <input type="hidden" name="format" value="${esc(cur.join(', '))}">`;
}
const readForm = (root) =>
  Object.fromEntries($$('input[name],select[name]', root).map((i) => [i.name, i.value.trim()]));
function bindForm(f, base) {
  const preview = () => {
    const v = readForm(f);
    $('#fCov', f).innerHTML = coverHTML({ ...base, ...v });
  };
  ['title', 'author'].forEach((k) => f.elements[k].addEventListener('input', preview));
  bindAuthorHint(f);
  const pick = () =>
    coverPickerInto(
      $('#covPick', f),
      () => ({ ...base, ...readForm(f) }),
      (url) => {
        f.elements.cover.value = url;
        preview();
      },
    );
  $('#fCovBtn', f).onclick = pick;
  $('[data-subjs]', f).onclick = (e) => {
    const c = e.target.closest('[data-fs]');
    if (!c) return;
    const on = c.getAttribute('aria-pressed') !== 'true';
    if (on && $$('[data-fs][aria-pressed="true"]', f).length >= 3) return toast('Al massimo tre argomenti');
    c.setAttribute('aria-pressed', String(on));
    f.elements.subjects.value = $$('[data-fs][aria-pressed="true"]', f)
      .map((x) => x.dataset.fs)
      .join(', ');
  };
  $('#fCov', f).onclick = pick;
  $('[data-formats]', f).onclick = (e) => {
    const c = e.target.closest('[data-ffm]');
    if (!c) return;
    c.setAttribute('aria-pressed', String(c.getAttribute('aria-pressed') !== 'true'));
    f.elements.format.value = $$('[data-ffm][aria-pressed="true"]', f)
      .map((x) => x.dataset.ffm)
      .join(', ');
    $('[data-others]', f).hidden = !api.splitShelves(f.elements.format.value).includes(NOT_OURS);
    tick();
  };
  const rs = $('#fRead', f);
  if (rs)
    rs.onclick = (e) => {
      const x = e.target.closest('[data-v]');
      if (!x) return;
      setSeg(rs, x.dataset.v);
      f.elements.rstate.value = x.dataset.v;
      $('[data-rdate]', f).hidden = x.dataset.v === 'toread';
      $('[data-rdlabel]', f).textContent = x.dataset.v === 'reading' ? 'Iniziato il' : 'Finito il';
      tick();
    };
  $('[data-shelves]', f).onclick = (e) => {
    const c = e.target.closest('[data-fsh]');
    if (!c) return;
    c.setAttribute('aria-pressed', String(c.getAttribute('aria-pressed') !== 'true'));
    f.elements.shelf.value = $$('[data-fsh][aria-pressed="true"]', f)
      .map((x) => x.dataset.fsh)
      .join(', ');
    tick();
  };
}

function openReview(base, how, dup = [], opts = {}) {
  base = { title: '', author: '', ...placeOf(S.addShelf), lang: 'Italian', ...base };
  const lending = api.splitShelves(base.format).join() === NOT_OURS && !base.shelf;
  const dupHtml =
    dup.length && lending
      ? `<p class="lead">${dup.some((b) => !notOurs(b)) ? "Questo libro ce l'abbiamo già" : 'Questo libro è già tra quelli prestati da altri'}: non lo aggiungo di nuovo, segno solo la tua lettura.</p>`
      : dup.length
        ? `<p class="gh">Già in libreria</p><div class="group">${dup.map((b) => `<div class="row plain"><span>${esc(shelvesLabel(b) || 'Senza scaffale')}</span><span class="rv">${plural(b.copies, 'copia', 'copie')}</span></div>`).join('')}</div><p class="foot">Se lo aggiungi conto una copia in più, nello scaffale che scegli.</p>`
        : '';
  const note = {
    found: 'Dati trovati nei cataloghi (SBN, Open Library, Google Books): controllali prima di aggiungere.',
    notfound: 'Questo ISBN non è nei cataloghi: completa i dati a mano.',
    failed: 'I cataloghi non rispondono adesso: completa i dati a mano o riprova più tardi.',
    review: `ISBN ${esc(base.isbn)}: nessun catalogo lo conosce. Scrivi titolo e autore guardando il libro.`,
    wish: 'Scegli lo scaffale e controlla i dati: una volta in libreria, lo tolgo dalla lista dei desideri.',
  }[how];
  const back = opts.back || (() => openAdd());
  openModal({
    title: how === 'review' ? 'Da completare' : how ? 'Nuovo libro' : 'Inserisci a mano',
    left: { label: 'Indietro', fn: back },
    right: { label: 'Aggiungi', strong: true, fn: () => $('#revF').requestSubmit() },
    body: `${dupHtml}${note ? `<p class="lead">${note}</p>` : ''}<form id="revF">${formHTML(base, { reading: true })}<p class="ferr" id="revErr" hidden></p><button class="bt fill wide">Aggiungi alla libreria</button></form>
      ${how === 'review' ? '<div class="group"><button type="button" class="row red" id="revDrop">Non è un libro da tenere: togli dalla lista</button></div>' : ''}`,
  });
  const forget = (isbn) => {
    const k = scanner.normIsbn(isbn) || isbn;
    S.review = S.review.filter((x) => (scanner.normIsbn(x.isbn) || x.isbn) !== k);
    api.saveCache(S);
    renderAll();
  };
  $('#revDrop')?.addEventListener('click', async (e) => {
    const t = e.currentTarget;
    if (!t.dataset.armed) {
      t.dataset.armed = '1';
      t.textContent = 'Tocca di nuovo per toglierlo';
      return;
    }
    try {
      await act('dismissReview', { isbn: base.isbn }, 'Tolto dalla lista');
      forget(base.isbn);
      (opts.done || back)();
    } catch {
      /* reported */
    }
  });
  const f = $('#revF');
  bindForm(f, base);
  if (!base.title) setTimeout(() => f.elements.title.focus(), 60);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.title) {
      const er = $('#revErr');
      er.textContent = 'Serve almeno il titolo.';
      er.hidden = false;
      return;
    }
    const shelves = api.splitShelves(v.shelf);
    rememberShelf(shelves[0] || (api.splitShelves(v.format)[0] ? 'fmt:' + api.splitShelves(v.format)[0] : ''));
    $$('#mRight, #revF .bt').forEach((x) => (x.disabled = true));
    const isbn = scanner.normIsbn(v.isbn) || v.isbn;
    // Same ISBN = same book: one copy more on each shelf picked, on its own row.
    const twins = isbn ? S.books.filter((b) => scanner.normIsbn(b.isbn) === isbn) : [];
    const same = twins.find((b) => b.shelves.includes(shelves[0])) || twins[0];
    const formats = api.splitShelves(v.format);
    // Lent to us: no shelf and no format of ours. Then it's read (or being read) by you.
    const lentToUs = formats.includes(NOT_OURS) && !shelves.length && formats.length === 1;
    const own = formats.filter((x) => x !== NOT_OURS);
    try {
      let added = null;
      if (same && lentToUs)
        added = same; // we have it already (or it was lent to us before): only the reading changes
      // Same book, now also digital: add the format instead of a paper copy.
      else if (same && own.length)
        await act(
          'updateBook',
          withId(same, { patch: { format: [...new Set([...ownFormats(same), ...own])].join(', ') } }),
          `«${same.title}» anche in ${own.join(', ')}`,
        );
      if (same && (lentToUs || (own.length && !shelves.length))) {
        /* nothing more */
      } else if (same)
        for (const sh of shelves.length ? shelves : [''])
          await act(
            'addCopyToShelf',
            { ...ref(same), isbn: same.isbn, library: sh },
            `Una copia in più di «${same.title}»`,
          );
      else if (!same) {
        let cover = v.cover;
        if (!cover)
          cover = await Promise.race([
            findCover({ ...v, isbn }).catch(() => ''),
            new Promise((r) => setTimeout(() => r(''), 6000)),
          ]);
        const r = await act(
          'addBook',
          {
            wishId: opts.wishId,
            title: v.title,
            author: v.author,
            shelf: v.shelf,
            format: v.format,
            borrowedFrom: lentToUs ? v.borrowedFrom : '',
            language: v.lang,
            isbn,
            publisher: v.publisher,
            year: v.year,
            coverUrl: cover,
            seriesName: v.series,
            seriesOrder: v.seriesNo,
            notes: v.notes,
            subjects: v.subjects,
          },
          lentToUs ? `«${v.title}» aggiunto alle letture` : `«${v.title}» aggiunto`,
        );
        added = r.book && (S.byId.get(r.book.id) || r.book);
      }
      if (added && lentToUs && S.me && v.rstate) await markReading(added, v.rstate, v.rdate, same);
      else if (same && lentToUs) toast(`Ce l'abbiamo già: «${same.title}»`);
      if (isbn) forget(isbn); // the script took it out of ToReview too
      // From the wishlist onto a book we already had (a copy more, a format): the wish goes too.
      const wish = opts.wishId && S.wish.find((w) => w.id === opts.wishId);
      if (wish && !lentToUs) await act('removeWish', { wishId: wish.id, title: wish.title }).catch(() => {});
      (opts.done || (() => openAdd()))();
    } catch {
      $$('#mRight, #revF .bt').forEach((x) => (x.disabled = false));
    }
  };
}

// Right after adding a book lent to us: Letto, Sto leggendo or Da leggere, for you.
async function markReading(b, how, date, already) {
  const day = date && date <= todayISO() ? date : todayISO();
  const pre = already ? `Ce l'abbiamo già: «${b.title}» ` : '';
  if (how === 'read')
    await act('setRead', withId(b, { member: S.me, read: true, date: day }), pre + 'segnato come letto');
  else if (how === 'reading')
    await act('setReading', withId(b, { member: S.me, on: true, date: day }), pre + 'tra quelli che stai leggendo');
  else if (how === 'toread') await act('setToRead', withId(b, { member: S.me, on: true }), pre + 'in Da leggere');
}

function openEdit(b, opts = {}) {
  const done = opts.back || closeModal;
  openModal({
    title: 'Modifica',
    left: { label: opts.back ? 'Indietro' : 'Annulla', fn: done },
    right: { label: 'Salva', strong: true, fn: () => $('#edF').requestSubmit() },
    body: `<form id="edF">${formHTML(b)}<button class="bt fill wide">Salva le modifiche</button></form>`,
  });
  const f = $('#edF');
  bindForm(f, b);
  if (opts.focus) setTimeout(() => f.elements[opts.focus]?.focus(), 350);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.title) return f.elements.title.focus();
    const map = {
      title: 'title',
      author: 'author',
      publisher: 'publisher',
      year: 'year',
      lang: 'language',
      isbn: 'isbn',
      notes: 'notes',
      series: 'seriesName',
      seriesNo: 'seriesOrder',
      cover: 'cover',
    };
    const patch = {};
    for (const [k, sk] of Object.entries(map)) if (String(v[k] ?? '') !== String(b[k] ?? '')) patch[sk] = v[k];
    if (v.shelf !== b.shelves.join(', ')) patch.library = v.shelf; // the script raises Copies to match
    if (v.format !== (b.formats || []).join(', ')) patch.format = v.format;
    // Who lent it only means something while it's lent to us.
    const from = api.splitShelves(v.format).includes(NOT_OURS) ? v.borrowedFrom || '' : '';
    if (from !== (b.borrowedFrom || '')) patch.borrowedFrom = from;
    // Compared with the subjects on the list, so old free-text headings survive an unrelated edit.
    if (v.subjects !== subjectsOf(b).join(', ')) patch.subjects = v.subjects;
    if (!Object.keys(patch).length) return done();
    try {
      await act('updateBook', withId(b, { patch }), 'Modifiche salvate');
      if (patch.title) {
        for (const l of S.loans) if (l.title === b.title) l.title = patch.title;
        derive();
      }
      done();
    } catch {
      /* reported */
    }
  };
}

// Cover choices from the web, shown under the cover in a form.
async function coverPickerInto(box, getBook, onPick) {
  const b = getBook();
  if (!b.title && !b.isbn) {
    box.innerHTML = '<p class="foot">Scrivi almeno il titolo per cercare la copertina.</p>';
    return;
  }
  box.innerHTML = `<div class="work sm">${ICON.spin}<p>Cerco copertine per «${esc(b.title || b.isbn)}»…</p></div>`;
  const urls = await coverChoices(b).catch(() => []);
  box.innerHTML = `<p class="gh">${urls.length ? 'Tocca la copertina giusta' : 'Non ho trovato copertine'}</p><div class="picks">${urls.map((u) => `<button type="button" class="pick" data-u="${esc(u)}"><img src="${esc(u)}" alt="" referrerpolicy="no-referrer" loading="lazy"></button>`).join('')}<button type="button" class="pick none" data-u="">Disegnata</button></div>
    <div class="group form"><label class="row"><span>Link</span><input class="inl" id="covUrl" placeholder="https://… (un'immagine dal web)" autocomplete="off" inputmode="url"></label></div>`;
  $$('.pick', box).forEach(
    (p) =>
      (p.onclick = () => {
        $$('.pick', box).forEach((x) => x.classList.toggle('on', x === p));
        onPick(p.dataset.u);
      }),
  );
  $('#covUrl', box).onchange = (e) => {
    const u = safeCover(e.target.value);
    if (u) onPick(u);
  };
}
// Cambia copertina: one found on the web, a link, or a photo taken with the
// phone (for the books no catalogue has), cut along the cover's corners and straightened. A photo is
// sent at once, not queued: it's too big to wait on the phone, and the
// sheet gives its link.
function openCoverPicker(b) {
  openModal({
    title: 'Copertina',
    left: { label: 'Annulla', fn: close },
    right: { label: 'Usa', strong: true, disabled: true, fn: save },
    onClose: () => freePhoto(shot),
    body: `<div id="cpMain"><div class="rvcov"><span class="cbox" id="cpPrev">${coverHTML(b)}</span><p class="cap">${esc(b.title)}</p></div>
    <div class="group"><label class="row" id="cpPhoto">Fotografa la copertina<input type="file" accept="image/*" hidden></label></div>
    <p class="foot">Inquadra la copertina senza riflessi: poi ne segni gli angoli e viene raddrizzata.</p><div id="cpBox"></div></div><div id="cpCrop" hidden></div>`,
  });
  let chosen = null,
    photo = null,
    shot = null,
    cut = null;
  const ready = () =>
    setModal({
      title: 'Copertina',
      left: { label: 'Annulla', fn: close },
      right: { label: 'Usa', strong: true, disabled: chosen === null && !photo, fn: save },
    });
  function close() {
    freePhoto(shot);
    shot = null;
    closeModal();
  }
  coverPickerInto(
    $('#cpBox'),
    () => b,
    (url) => {
      chosen = url;
      photo = null;
      $('#cpPrev').innerHTML = coverHTML({ ...b, cover: url });
      ready();
    },
  );
  $('#cpPhoto input').onchange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const im = await loadPhoto(file);
      freePhoto(shot);
      shot = im;
    } catch {
      toast('Non riesco a leggere la foto', 3600);
      return;
    }
    cut = null;
    crop();
  };
  // The photo with its four corners to drag onto the cover's own corners
  // (the inside moves them all); Fatto straightens what's inside.
  function crop() {
    const main = $('#cpMain'),
      box = $('#cpCrop');
    main.hidden = true;
    box.hidden = false;
    modalBody().scrollTop = 0;
    setModal({
      title: 'Ritaglia',
      left: { label: 'Indietro', fn: back },
      right: { label: 'Fatto', strong: true, fn: done },
    });
    box.innerHTML = `<div class="cropw"><div class="crop"><svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><path class="shade"/><polygon class="quad"/></svg>${[0, 1, 2, 3].map((i) => `<i class="knob" data-k="${i}"></i>`).join('')}<div class="loupe" hidden></div></div></div><p class="foot">Trascina i quattro angoli sugli angoli della copertina: la foto viene raddrizzata.</p>`;
    const stage = $('.crop', box),
      shade = $('.shade', box),
      quad = $('.quad', box),
      knobs = $$('.knob', box),
      loupe = $('.loupe', box);
    stage.prepend(shot);
    shot.alt = '';
    // Corners in 0–1 of the photo: top-left, top-right, bottom-right, bottom-left; a little inside its edges to start.
    let q = cut
      ? cut.map((p) => [...p])
      : [
          [0.08, 0.06],
          [0.92, 0.06],
          [0.92, 0.94],
          [0.08, 0.94],
        ];
    const draw = () => {
      const pts = q.map(([x, y]) => `${x} ${y}`);
      quad.setAttribute('points', pts.join(' '));
      shade.setAttribute('d', `M0 0H1V1H0Z M${pts.join(' L')}Z`);
      knobs.forEach((k, i) => Object.assign(k.style, { left: q[i][0] * 100 + '%', top: q[i][1] * 100 + '%' }));
    };
    draw();
    // A corner can't cross over: the outline stays convex, and not too small.
    const convex = (p) => {
      let sign = 0,
        area = 0;
      for (let i = 0; i < 4; i++) {
        const [ax, ay] = p[i],
          [bx, by] = p[(i + 1) % 4],
          [cx, cy] = p[(i + 2) % 4];
        const cr = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
        if (Math.abs(cr) < 1e-4 || (sign && Math.sign(cr) !== sign)) return false;
        sign = Math.sign(cr);
        area += ax * by - bx * ay;
      }
      return Math.abs(area) / 2 > 0.01;
    };
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    // The magnifier, above the finger (below it near the top), shows what's under the corner.
    const Z = 3,
      LR = 48;
    const lens = (i, size) => {
      const [x, y] = q[i],
        px = x * size.width,
        py = y * size.height;
      Object.assign(loupe.style, {
        left: clamp(px, LR - 10, size.width - LR + 10) + 'px',
        top: (py > LR * 2 + 30 ? py - LR - 40 : py + LR + 40) + 'px',
        backgroundImage: `url("${shot.src}")`,
        backgroundSize: `${size.width * Z}px ${size.height * Z}px`,
        backgroundPosition: `${LR - px * Z}px ${LR - py * Z}px`,
      });
      loupe.hidden = false;
    };
    let drag = null;
    stage.onpointerdown = (e) => {
      const k = e.target.closest('.knob');
      if (!k && !e.target.closest('.quad')) return;
      e.preventDefault();
      stage.setPointerCapture(e.pointerId);
      drag = {
        k: k ? +k.dataset.k : -1,
        x: e.clientX,
        y: e.clientY,
        q: q.map((p) => [...p]),
        size: stage.getBoundingClientRect(),
      };
      if (k) lens(drag.k, drag.size);
    };
    stage.onpointermove = (e) => {
      if (!drag) return;
      const dx = (e.clientX - drag.x) / drag.size.width,
        dy = (e.clientY - drag.y) / drag.size.height,
        o = drag.q;
      if (drag.k < 0) {
        const xs = o.map((p) => p[0]),
          ys = o.map((p) => p[1]);
        const mx = clamp(dx, -Math.min(...xs), 1 - Math.max(...xs)),
          my = clamp(dy, -Math.min(...ys), 1 - Math.max(...ys));
        q = o.map(([x, y]) => [x + mx, y + my]);
        return draw();
      }
      const next = q.map((p) => [...p]);
      next[drag.k] = [clamp(o[drag.k][0] + dx, 0, 1), clamp(o[drag.k][1] + dy, 0, 1)];
      if (convex(next)) {
        q = next;
        draw();
      }
      lens(drag.k, drag.size);
    };
    stage.onpointerup = stage.onpointercancel = () => {
      drag = null;
      loupe.hidden = true;
    };
    function back() {
      box.hidden = true;
      main.hidden = false;
      ready();
    }
    function done() {
      cut = q;
      photo = cropPhoto(shot, q);
      chosen = null;
      $$('#cpBox .pick').forEach((x) => x.classList.remove('on'));
      $('#cpPrev').innerHTML = coverHTML({ ...b, cover: '' });
      const cv = $('#cpPrev .cv'),
        im = new Image();
      im.alt = '';
      im.onload = () => cv.style.setProperty('--r', (im.naturalWidth / im.naturalHeight).toFixed(3));
      im.src = photo;
      cv.append(im);
      // Tap the preview to crop again.
      $('#cpPrev').onclick = () => photo && crop();
      back();
    }
  }
  async function save() {
    if (photo) return savePhoto();
    if (chosen === null) return;
    try {
      await act('setCover', withId(b, { cover: chosen }), 'Copertina aggiornata');
      close();
    } catch {
      /* reported */
    }
  }
  async function savePhoto() {
    if (!api.canWrite()) return openConnect(true);
    if (!b.row || String(b.id).startsWith('tmp:'))
      return toast('Il libro non è ancora sul foglio: riprova tra poco', 3600);
    setModal({ right: { label: 'Invio…', strong: true, disabled: true } });
    try {
      const r = await api.call('uploadCover', { ...ref(b), image: photo });
      if (r.book) mergeBook(r.book, b.id);
      api.saveCache(S);
      renderAll();
      refreshDetail();
      toast('Copertina aggiornata');
      close();
    } catch (e) {
      console.error(e);
      toast(e.offline ? 'Serve la connessione per inviare la foto' : humanError(e.message), 4200);
      ready();
    }
  }
}

/* ---------- dictation of ISBNs ---------- */
const IT = [
  ['quattordici', 14],
  ['diciassette', 17],
  ['diciannove', 19],
  ['cinquanta', 50],
  ['quaranta', 40],
  ['sessanta', 60],
  ['settanta', 70],
  ['novanta', 90],
  ['ottanta', 80],
  ['diciotto', 18],
  ['quindici', 15],
  ['tredici', 13],
  ['trenta', 30],
  ['dodici', 12],
  ['undici', 11],
  ['sedici', 16],
  ['venti', 20],
  ['dieci', 10],
  ['cinquant', 50],
  ['quarant', 40],
  ['sessant', 60],
  ['settant', 70],
  ['novant', 90],
  ['ottant', 80],
  ['trent', 30],
  ['vent', 20],
  ['quattro', 4],
  ['cinque', 5],
  ['cento', 100],
  ['mille', 1000],
  ['sette', 7],
  ['nove', 9],
  ['otto', 8],
  ['zero', 0],
  ['cent', 100],
  ['uno', 1],
  ['una', 1],
  ['due', 2],
  ['tre', 3],
  ['sei', 6],
  ['un', 1],
];
function itWord(w) {
  const parts = [];
  const go = (i) => {
    if (i === w.length) return true;
    for (const [m, v] of IT)
      if (w.startsWith(m, i)) {
        parts.push(v);
        if (go(i + m.length)) return true;
        parts.pop();
      }
    return false;
  };
  if (!w || !go(0)) return null;
  let total = 0,
    cur = 0;
  for (const v of parts) {
    if (v === 100) cur = (cur || 1) * 100;
    else if (v === 1000) {
      total += (cur || 1) * 1000;
      cur = 0;
    } else cur += v;
  }
  return total + cur;
}
function spokenDigits(text) {
  let out = '';
  for (const t of fold(text)
    .split(/[^a-z0-9]+|(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)/)
    .filter(Boolean)) {
    if (/^\d+$/.test(t)) out += t;
    else if (t === 'x' || t === 'ics') out += 'X';
    else if (t !== 'un' && t !== 'una') {
      const n = itWord(t);
      if (n != null) out += n;
    }
  }
  return out;
}
let rec = null;
function stopDictation() {
  if (rec) {
    try {
      rec.stop();
    } catch {
      /* already stopped */
    }
    rec = null;
  }
  $('#micBtn')?.setAttribute('aria-pressed', 'false');
}
function toggleDictation() {
  if (rec) return stopDictation();
  rec = new SR();
  rec.lang = 'it-IT';
  rec.interimResults = true;
  rec.continuous = true;
  let said = '';
  const mic = $('#micBtn'),
    inp = $('#isbnIn');
  const heard = (t) => {
    const h = $('#heard');
    if (h) {
      h.textContent = t;
      h.hidden = !t;
    }
  };
  rec.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) said += ' ' + r[0].transcript;
      else interim += ' ' + r[0].transcript;
    }
    if (/\b(cancella|ricomincia)\b/.test(fold(said + interim))) {
      said = '';
      inp.value = '';
      heard('Ricomincio: dimmi le cifre.');
      return;
    }
    const all = (said + ' ' + interim).trim(),
      d = spokenDigits(all).slice(0, 14);
    inp.value = d;
    heard(all ? `Sento: «${all}»` : '');
    const n = (d.length === 13 || d.length === 10) && scanner.normIsbn(d);
    if (n) {
      stopDictation();
      heard('');
      findIsbn(n);
    } else if (spokenDigits(said).length >= 13) {
      stopDictation();
      isbnErr('Queste cifre non formano un ISBN valido: correggile o ripeti.');
    }
  };
  rec.onerror = (e) => {
    if (/not-allowed/.test(e.error)) {
      isbnErr("Microfono non consentito: scrivi l'ISBN.");
      mic.hidden = true;
    }
  };
  rec.onend = () => {
    if (rec) {
      rec = null;
      mic?.setAttribute('aria-pressed', 'false');
    }
  };
  try {
    rec.start();
    mic.setAttribute('aria-pressed', 'true');
    isbnErr('');
    inp.value = '';
    heard("Ti ascolto: dimmi le cifre dell'ISBN.");
  } catch {
    rec = null;
  }
}

/* ---------- the scanner ---------- */
const shelfLabelOf = () => (S.addShelf ? shelfShort(S.addShelf) : 'Nessuno scaffale');
function openScan() {
  scanner.openScanner({
    shelfLabel: shelfLabelOf(),
    onCode: onScan,
    onClose: () => renderAll(),
    onShelf: (anchor) =>
      popMenu(anchor, [
        ...shelvesAll().map((s) => ({
          label: s,
          on: S.addShelf === s,
          fn: () => {
            rememberShelf(s);
            scanner.setShelfLabel(shelfLabelOf());
          },
        })),
        {
          label: 'Nessuno scaffale',
          on: !S.addShelf,
          fn: () => {
            rememberShelf('');
            scanner.setShelfLabel(shelfLabelOf());
          },
        },
      ]),
  });
}
// One code, then the add form (Da altri, Kindle…): who lent it and your reading need a look.
function openScanOnce() {
  let got = false;
  scanner.openScanner({
    shelfLabel: shelfName(S.addShelf),
    onCode: (isbn) => {
      if (got) return;
      got = true;
      scanner.beep(true);
      scanner.closeScanner();
      openAdd();
      findIsbn(isbn);
    },
    onClose: () => {
      renderAll();
      openAdd();
    },
    onShelf: (anchor) =>
      popMenu(anchor, [{ head: 'Un libro alla volta: per cambiare, chiudi e scegli in Aggiungi libri' }]),
  });
}
async function onScan(isbn) {
  const local = S.books.filter((b) => scanner.normIsbn(b.isbn) === isbn);
  scanner.beep(true);
  if (local.length) return showDup(isbn);
  const where = S.addShelf ? ` in ${shelfShort(S.addShelf)}` : '';
  const row = scanner.log({ title: `Cerco ${isbn}…`, sub: where.trim() });
  try {
    // Offline the catalogues can't be asked: the ISBN waits with the other changes.
    const r = await api.write('scanIsbn', { isbn, library: S.addShelf }, S, { simulate: false });
    if (r.queued) {
      queuedNow();
      row.replaceWith(
        scanner.log({
          k: 'ok',
          title: `ISBN ${isbn} salvato`,
          sub: `Offline: lo cerco e lo aggiungo${where} quando torna la connessione`,
        }),
      );
    } else if (r.status === 'added' && r.book) {
      const b = mergeBook(r.book);
      api.saveCache(S);
      row.replaceWith(scanner.log({ k: 'ok', cover: coverHTML(b), title: b.title, sub: `Aggiunto${where}` }));
      if (!safeCover(b.cover))
        findCover(b)
          .then(
            (url) =>
              url &&
              api.call('setCover', { ...ref(b), cover: url }).then((x) => {
                if (x.book) mergeBook(x.book);
                paintCover(S.byId.get(b.id) || b);
              }),
          )
          .catch(() => {});
    } else if (r.status === 'queued')
      row.replaceWith(
        scanner.log({
          k: 'ok',
          title: `ISBN ${isbn} aggiunto`,
          sub: 'I cataloghi non rispondono: titolo e autore arrivano tra qualche minuto',
        }),
      );
    else if (r.status === 'duplicate') {
      row.remove();
      await refresh(true);
      showDup(isbn);
    } else if (r.status === 'pendingReview')
      row.replaceWith(
        scanner.log({ k: 'dup', title: `ISBN ${isbn} già in attesa`, sub: 'È tra i libri da completare, in Libreria' }),
      );
    else {
      if (!S.review.some((x) => x.isbn === isbn))
        S.review.push({ isbn, shelf: S.addShelf, title: '', author: '', status: 'Manca Titolo', added: todayISO() });
      row.replaceWith(
        scanner.log({
          k: 'nf',
          title: `ISBN ${isbn} non trovato`,
          sub: 'Non è nei cataloghi: lo trovi in Libreria, tra i libri da completare',
        }),
      );
      scanner.beep(false);
    }
  } catch (e) {
    if (e.message === 'NO_TOKEN') return;
    row.replaceWith(
      scanner.log({
        k: 'nf',
        title: `Errore con ${isbn}`,
        sub: humanError(e.message),
        btn: 'Riprova',
        fn: () => scanner.rescan(isbn),
      }),
    );
  }
}
function showDup(isbn) {
  scanner.pause();
  const c = $('#dupCard');
  const draw = () => {
    const list = S.books.filter((b) => scanner.normIsbn(b.isbn) === isbn);
    const b0 = list[0];
    if (!b0) return close();
    const here = !S.addShelf || list.some((b) => b.shelves.includes(S.addShelf));
    const lentToUs = list.every(notOurs);
    if (!lentToUs && list.every(away)) {
      // Marked as given away, sold or lost, and here again: back on this shelf.
      c.innerHTML = `<div class="duph"><span class="cbox">${coverHTML(b0)}</span><div><h3>Non più in casa</h3><p>${esc(b0.title)} · ${esc(b0.gone.toLowerCase())}</p></div></div>
        <div class="btns">${S.addShelf ? `<button type="button" class="bt gray" id="dupAdd">È tornato: in ${esc(shelfShort(S.addShelf))}</button>` : ''}<button type="button" class="bt fill" id="dupOk">Continua</button></div>`;
      $('#dupAdd', c)?.addEventListener('click', async () => {
        await act(
          'addCopyToShelf',
          { ...ref(b0), isbn: b0.isbn, library: S.addShelf },
          `È tornato · in ${shelfShort(S.addShelf)}`,
        ).catch(() => {});
        close();
      });
      $('#dupOk', c).onclick = close;
      return b0;
    }
    if (lentToUs) {
      // Read here on a loan: buying it makes it ours, with one copy on this shelf.
      c.innerHTML = `<div class="duph"><span class="cbox">${coverHTML(b0)}</span><div><h3>Letto, ma non è nostro</h3><p>${esc(b0.title)}${b0.borrowedFrom ? ' · prestato da ' + esc(b0.borrowedFrom) : ''}</p></div></div>
        <div class="btns">${S.addShelf ? `<button type="button" class="bt gray" id="dupAdd">Ora è nostro: in ${esc(shelfShort(S.addShelf))}</button>` : ''}<button type="button" class="bt fill" id="dupOk">Continua</button></div>`;
      $('#dupAdd', c)?.addEventListener('click', async () => {
        await act(
          'addCopyToShelf',
          { ...ref(b0), isbn: b0.isbn, library: S.addShelf },
          `Ora è nostro · in ${shelfShort(S.addShelf)}`,
        ).catch(() => {});
        close();
      });
      $('#dupOk', c).onclick = close;
      return b0;
    }
    c.innerHTML = `<div class="duph"><span class="cbox">${coverHTML(b0)}</span><div><h3>Già in libreria</h3><p>${esc(b0.title)}${b0.author ? ' · ' + esc(b0.author) : ''}</p></div></div>
      <div class="group">${list.map((b) => `<div class="row plain"><span>${esc(shelvesLabel(b) || 'Senza scaffale')}</span><span class="stepper"><button type="button" data-d="-1" data-id="${esc(b.id)}"${b.copies <= minCopies(b) ? ' disabled' : ''} aria-label="Una copia in meno">−</button><output>${b.copies}</output><button type="button" data-d="1" data-id="${esc(b.id)}" aria-label="Una copia in più">+</button></span></div>`).join('')}</div>
      <div class="btns">${here ? '' : `<button type="button" class="bt gray" id="dupAdd">Aggiungi una copia in ${esc(shelfShort(S.addShelf))}</button>`}<button type="button" class="bt fill" id="dupOk">Continua</button></div>`;
    $$('[data-d]', c).forEach(
      (x) =>
        (x.onclick = async () => {
          const b = S.byId.get(x.dataset.id);
          await act(
            'updateBook',
            withId(b, { patch: { copies: Math.max(minCopies(b), b.copies + +x.dataset.d) } }),
          ).catch(() => {});
          draw();
        }),
    );
    $('#dupAdd', c)?.addEventListener('click', async () => {
      await act('addCopyToShelf', { ...ref(b0), isbn: b0.isbn, library: S.addShelf }, 'Copia aggiunta').catch(() => {});
      close();
    });
    $('#dupOk', c).onclick = close;
    return b0;
  };
  const close = () => {
    c.hidden = true;
    scanner.resume();
  };
  const b0 = draw();
  c.hidden = false;
  if (b0) scanner.log({ k: 'dup', cover: coverHTML(b0), title: b0.title, sub: 'Già in libreria' });
}

/* =====================================================================
   ⋯ menu: refresh, shelves, covers, CSV, connection
   ===================================================================== */

$('#moreBtn').onclick = (e) =>
  popMenu(e.currentTarget, [
    {
      label: 'Aggiorna',
      icon: ICON.refresh,
      fn: () => refresh().then(() => !S.offline && toast('Libreria aggiornata')),
    },
    { label: 'Scaffali', icon: ICON.shelf, fn: openShelves },
    { label: 'Copertine', icon: ICON.image, fn: openCovers },
    { label: "Copia l'elenco (CSV)", icon: ICON.copy, fn: copyCsv },
    { label: 'Collegamento', icon: ICON.link, fn: () => openConnect(false) },
  ]);

function openShelves() {
  openModal({
    title: 'Scaffali',
    left: { label: 'Fine', strong: true, fn: closeModal },
    body: `<p class="lead">Dove stanno i libri di casa. Tocca uno scaffale per vedere i suoi libri.</p><div class="group">${shelvesAll()
      .map((s) => {
        const n = S.books.filter((b) => onShelf(b, s)).length;
        return `<button type="button" class="row plain go" data-s="${esc(s)}"><span>${esc(s)}</span><span class="rv">${plural(n, 'libro', 'libri')}</span>${ICON.chev}</button>`;
      })
      .join('')}</div><p class="foot">Per rinominare uno scaffale cambialo nella scheda Settings del foglio.</p>
    <p class="gh">Controllo</p><div class="group">${CK ? `<button type="button" class="row strong" data-ckgo>Controllo di ${esc(shelfShort(CK.shelf))}: ${plural(Object.keys(CK.seen).length, 'libro visto', 'libri visti')}</button>` : ''}<button type="button" class="row" data-ckpick>${CK ? 'Controlla un altro scaffale' : 'Controlla uno scaffale'}</button></div>
    <p class="foot">Scansioni i libri di uno scaffale e ti dico cosa manca, cosa è di un altro scaffale e cosa non è in libreria.</p>`,
  });
  modalBody().onclick = (e) => {
    if (e.target.closest('[data-ckgo]')) return openCheckReport();
    if (e.target.closest('[data-ckpick]')) return openCheckPicker();
    const r = e.target.closest('[data-s]');
    if (r) {
      S.shelfF = r.dataset.s;
      closeModal().then(() => setTab('libreria'));
    }
  };
}

/* ---------- Shelf check: scan what's on a shelf, see what's missing or out of place ---------- */
// Kept on the device until "Finito", so a check can stop and go on later:
// { shelf, seen: { BookID: copies scanned }, away: [BookID…] (ours, found
// here, from another shelf), unknown: [ISBN…] (not in the library), here:
// [BookID…] (no barcode, ticked by hand), started }.
let CK = LS.get('hl.check', null);
const saveCheck = () => LS.set('hl.check', CK);
const isbnOf = (b) => scanner.normIsbn(b.isbn);
function openCheckPicker() {
  if (!api.canWrite()) return openConnect(true);
  openModal({
    title: 'Controlla uno scaffale',
    left: { label: 'Indietro', fn: openShelves },
    body: `<p class="lead">Scegli lo scaffale, poi passa davanti alla fotocamera un libro dopo l'altro (una copia doppia: aspetta un attimo prima della seconda). Puoi fermarti e riprendere quando vuoi.</p>
      <div class="group">${shelvesAll()
        .map(
          (s) =>
            `<button type="button" class="row plain go" data-s="${esc(s)}"><span>${esc(s)}</span><span class="rv">${plural(S.books.filter((b) => b.shelves.includes(s)).length, 'libro', 'libri')}</span>${ICON.chev}</button>`,
        )
        .join('')}</div>`,
  });
  modalBody().onclick = (e) => {
    const r = e.target.closest('[data-s]');
    if (r) startCheck(r.dataset.s, !CK || CK.shelf !== r.dataset.s);
  };
}
async function startCheck(shelf, fresh) {
  if (fresh) {
    CK = { shelf, seen: {}, away: [], unknown: [], here: [], started: todayISO() };
    saveCheck();
  }
  await closeModal();
  scanner.openScanner({
    shelfLabel: 'Controllo · ' + shelfShort(shelf),
    onCode: onCheckScan,
    onClose: () => {
      renderAll();
      openCheckReport();
    },
    onShelf: (anchor) =>
      popMenu(anchor, [{ head: 'Per controllare un altro scaffale: chiudi, poi Controlla un altro scaffale' }]),
  });
}
function onCheckScan(isbn) {
  if (!CK) return;
  const list = S.books.filter((b) => isbnOf(b) === isbn);
  const here = list.find((b) => b.shelves.includes(CK.shelf));
  if (here) {
    CK.seen[here.id] = (CK.seen[here.id] || 0) + 1;
    saveCheck();
    scanner.beep(true);
    const n = CK.seen[here.id];
    return scanner.log({
      k: 'ok',
      cover: coverHTML(here),
      title: here.title,
      sub: n > 1 ? `Al suo posto · ${n} copie` : 'Al suo posto',
    });
  }
  scanner.beep(false);
  if (list.length) {
    const b = list[0];
    if (!CK.away.includes(b.id)) CK.away.push(b.id);
    saveCheck();
    return scanner.log({
      k: 'dup',
      cover: coverHTML(b),
      title: b.title,
      sub: b.shelves.length
        ? `Non è di qui: il suo posto è ${shelvesLabel(b)}`
        : notOurs(b)
          ? `Non è nostro${b.borrowedFrom ? ': prestato da ' + b.borrowedFrom : ''}`
          : gone(b)
            ? `Segnato come non più in casa (${b.gone.toLowerCase()})`
            : 'In libreria senza scaffale di carta',
    });
  }
  if (!CK.unknown.includes(isbn)) CK.unknown.push(isbn);
  saveCheck();
  scanner.log({ k: 'nf', title: `ISBN ${isbn}`, sub: 'Non è in libreria: alla fine puoi aggiungerlo qui' });
}
function openCheckReport() {
  if (!CK) return openShelves();
  const shelf = CK.shelf,
    short = shelfShort(shelf);
  const books = S.books
    .filter((b) => b.shelves.includes(shelf))
    .sort((a, b) => a._a.localeCompare(b._a) || a._t.localeCompare(b._t));
  const found = (b) => CK.seen[b.id] || CK.here.includes(b.id);
  const outside = (b) => !!(S.loanOf.get(b.id) || b.heldBy);
  const ok = books.filter(found);
  const missing = books.filter((b) => !found(b) && !outside(b));
  const withCode = missing.filter(isbnOf),
    noCode = missing.filter((b) => !isbnOf(b));
  const out = books.filter((b) => !found(b) && outside(b));
  const misplaced = CK.away.map((id) => S.byId.get(id)).filter((b) => b && !b.shelves.includes(shelf));
  const unknown = CK.unknown.filter((i) => !S.books.some((b) => isbnOf(b) === i));
  const elsewhere = (b) =>
    b.shelves.length > 1
      ? 'anche in ' +
        b.shelves
          .filter((x) => x !== shelf)
          .map(shelfShort)
          .join(', ')
      : '';
  const mark = (attr, id, label) =>
    `<span class="linkbtn sysf" role="button" tabindex="0" ${attr}="${esc(id)}">${label}</span>`;
  const sec = (t, note, rows) =>
    rows.length
      ? `<p class="gh">${t} · ${rows.length}</p><div class="group">${rows.join('')}</div>${note ? `<p class="foot">${note}</p>` : ''}`
      : '';
  openModal({
    title: 'Controllo',
    left: { label: 'Chiudi', fn: closeModal },
    body: `<div class="hello wish"><b>${esc(short)}</b><p>${ok.length} di ${books.length} visti${CK.started ? ' · dal ' + esc(fmtDay(CK.started)) : ''}</p></div>
      <div class="btns"><button type="button" class="bt fill" data-ckscan>${ICON.cam}${Object.keys(CK.seen).length || CK.unknown.length || CK.away.length ? 'Continua' : 'Scansiona'}</button><button type="button" class="bt gray" data-ckend>Finito</button></div>
      ${sec(
        'Di un altro scaffale',
        `Erano qui, ma il foglio li mette altrove.`,
        misplaced.map((b) =>
          rowHTML(
            b,
            b.shelves.length
              ? 'Il suo posto è ' + shelvesLabel(b)
              : notOurs(b)
                ? 'Non è nostro'
                : gone(b)
                  ? `Segnato come non più in casa (${b.gone.toLowerCase()})`
                  : 'Senza scaffale',
            {
              noBadges: true,
              noShelf: true,
              extra: notOurs(b)
                ? ''
                : mark(
                    'data-ckmove',
                    b.id,
                    b.shelves.length
                      ? `Spostalo in ${esc(short)}`
                      : gone(b)
                        ? `È tornato: in ${esc(short)}`
                        : `Mettilo in ${esc(short)}`,
                  ),
            },
          ),
        ),
      )}
      ${sec(
        'Non in libreria',
        'Codici scansionati qui che il foglio non ha.',
        unknown.map(
          (i) =>
            `<div class="row plain"><span>ISBN ${esc(i)}</span><button type="button" class="tb" data-ckadd="${esc(i)}">Aggiungilo qui</button></div>`,
        ),
      )}
      ${sec(
        'Mancano',
        'Non li ho visti: forse sono in un altro scaffale, o qualcuno li ha presi senza segnarlo.',
        withCode.map((b) =>
          rowHTML(b, [b.author, elsewhere(b)].filter(Boolean).join(' · '), { noBadges: true, noShelf: true }),
        ),
      )}
      ${sec(
        'Senza codice a barre',
        'Non hanno ISBN: guarda tu se ci sono.',
        noCode.map((b) =>
          rowHTML(b, b.author || '', { noBadges: true, noShelf: true, extra: mark('data-ckhere', b.id, "C'è") }),
        ),
      )}
      ${sec(
        'Fuori casa o in mano a qualcuno',
        '',
        out.map((b) => rowHTML(b, whereIs(b), { noBadges: true, noShelf: true })),
      )}
      ${!withCode.length && !noCode.length && !away.length && !unknown.length && books.length ? `<p class="lead">Tutto a posto in ${esc(short)}.</p>` : ''}`,
  });
  bindModalBooks(openCheckReport);
  const books_ = modalBody().onclick;
  modalBody().onclick = async (e) => {
    if (e.target.closest('[data-ckscan]')) return startCheck(shelf, false);
    if (e.target.closest('[data-ckend]')) {
      CK = null;
      saveCheck();
      toast(`Controllo di ${short} finito`);
      return closeModal();
    }
    const add = e.target.closest('[data-ckadd]');
    if (add) {
      rememberShelf(shelf);
      openAdd();
      return findIsbn(add.dataset.ckadd, { back: openCheckReport, done: openCheckReport });
    }
    const here = e.target.closest('[data-ckhere]');
    if (here) {
      e.stopPropagation();
      CK.here.push(here.dataset.ckhere);
      saveCheck();
      return openCheckReport();
    }
    const mv = e.target.closest('[data-ckmove]');
    const b = mv && S.byId.get(mv.dataset.ckmove);
    if (b) {
      e.stopPropagation();
      try {
        if (b.shelves.length)
          await act('setLibrary', withId(b, { library: shelf, from: b.shelf }), `Spostato in ${short}`);
        else
          await act(
            'addCopyToShelf',
            { ...withId(b), isbn: b.isbn, library: shelf, __id: undefined },
            `Ora è in ${short}`,
          );
      } catch {
        return;
      }
      const nb = S.books.find((x) => x.bookId === b.bookId && x.bookId) || b;
      CK.seen[nb.id] = (CK.seen[nb.id] || 0) + 1;
      saveCheck();
      return openCheckReport();
    }
    return books_(e);
  };
}

let coverProgress = null;
function openCovers() {
  const draw = (msg) => {
    const missing = missingCount(S.books);
    setModal({
      body: `<div class="hero">${ICON.image}<b>${S.books.length - missing} copertine su ${S.books.length}</b><span>${missing ? `Mancano ${plural(missing, 'copertina', 'copertine')}. Le cerco su IBS, Open Library, Google Books, Amazon e Libraccio per ISBN, oppure per titolo e autore.` : 'Tutti i libri hanno la copertina.'}</span></div>
      ${missing ? `<div class="btns"><button type="button" class="bt fill" id="covGo"${msg ? ' disabled' : ''}>${msg ? ICON.spin : ''}${msg || 'Cerca le copertine mancanti'}</button></div>` : ''}
      <p class="foot">${api.canWrite() ? 'Quelle trovate vengono salvate nel foglio, così le vedono tutti.' : 'Collega questo dispositivo per salvarle nel foglio: per ora le vedi solo tu.'} Anche il foglio le cerca da solo, un po' ogni dieci minuti.</p>`,
    });
    $('#covGo')?.addEventListener('click', async () => {
      draw('Cerco…');
      coverProgress = (done, total, hits) =>
        draw(total ? `${Math.min(done, total)} di ${total} · ${hits} trovate` : 'Fermo la ricerca automatica…');
      if (S.offline) await refresh(true); // try the sheet once more before giving up
      const hits = await backgroundCovers(true);
      coverProgress = null;
      renderAll();
      draw();
      if (hits === null) toast('Il foglio non risponde: riprova tra poco', 4200);
      else
        toast(hits ? `${plural(hits, 'copertina trovata', 'copertine trovate')}` : 'Nessuna nuova copertina trovata');
    });
  };
  openModal({ title: 'Copertine', left: { label: 'Fine', strong: true, fn: closeModal } });
  draw();
}

async function copyCsv() {
  const rows = [
    [
      'Titolo',
      'Autore',
      'Serie',
      'N.',
      'Editore',
      'Anno',
      'Lingua',
      'ISBN',
      'Scaffale',
      'Copie',
      'Digitale',
      "Ce l'ha",
      'Prestato a',
      'Letto da',
      'Argomenti',
    ],
  ].concat(
    libList().map((b) => [
      b.title,
      b.author,
      b.series,
      b.seriesNo,
      b.publisher,
      b.year,
      langLabel(b.lang),
      b.isbn,
      b.shelves.join(', '),
      digitalOnly(b) ? 0 : b.copies,
      (b.formats || []).join(', '),
      b.heldBy,
      S.loanOf.get(b.id)?.borrowedBy || '',
      b.readBy.join(', '),
      subjectsOf(b).join(', '),
    ]),
  );
  const csv = rows
    .map((r) =>
      r
        .map((v) => (/[",\n;]/.test(String(v ?? '')) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v ?? '')))
        .join(','),
    )
    .join('\n');
  try {
    await navigator.clipboard.writeText(csv);
    toast(`${plural(rows.length - 1, 'libro copiato', 'libri copiati')}: incollali in un foglio di calcolo`);
  } catch {
    toast('Copia non riuscita');
  }
}

function openConnect(needed) {
  const can = api.canWrite();
  openModal({
    title: 'Collegamento',
    left: { label: 'Fine', strong: true, fn: closeModal },
    body: api.demo
      ? '<p class="lead">Questa è la modalità prova: niente viene salvato. Apri l\'app senza <code>?demo</code> per usare la libreria vera.</p>'
      : `
      ${needed && !can ? '<p class="lead">Per vedere la libreria, aggiungere libri, prestarli o segnarli come letti questo dispositivo deve essere collegato al foglio. Basta farlo una volta.</p>' : ''}
      <div class="group"><div class="row plain"><span>Foglio</span><span class="rv ${S.offline ? '' : 'ok'}">${!can ? 'Non collegato' : S.offline ? 'Non raggiungibile' : 'Collegato'}</span></div><div class="row plain"><span>Persona</span><span class="rv">${esc(S.me || '—')}</span></div></div>
      ${
        can
          ? `<div class="group"><button type="button" class="row" id="cCopy">Copia il link per un altro dispositivo</button></div><p class="foot">Il link apre la libreria e permette di modificarla: mandalo solo a chi vive in casa.</p>
        <div class="group"><button type="button" class="row red" id="cDisc">Scollega questo dispositivo</button></div>`
          : `<p class="gh">Il link di collegamento</p><p class="lead">Lo trovi nel foglio, menu 📚 Libreria → Link per collegare l'app, oppure fattelo mandare da qualcuno di casa (⋯ → Collegamento su un dispositivo già collegato). Aprilo su questo dispositivo, o incollalo qui:</p>
        <form class="group isbn" id="cForm"><input id="cIn" autocomplete="off" placeholder="https://…#connect=…" aria-label="Link di collegamento"><button class="tb strong">Collega</button></form><p class="ferr" id="cErr" hidden></p>`
      }`,
  });
  $('#cCopy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(api.connectLink());
      toast('Link copiato');
    } catch {
      toast('Copia non riuscita');
    }
  });
  $('#cDisc')?.addEventListener('click', (e) => {
    const t = e.currentTarget;
    if (!t.dataset.armed) {
      t.dataset.armed = '1';
      t.textContent = 'Tocca di nuovo per scollegare';
      return;
    }
    api.disconnect();
    closeModal();
    if (D.open) closeDetail();
    S.locked = true;
    S.loaded = false;
    setData({ books: [], loans: [], review: [] });
    renderAll();
    toast('Dispositivo scollegato');
  });
  $('#cForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!api.connectFromText($('#cIn').value)) {
      const er = $('#cErr');
      er.textContent = 'Non riconosco il link: copialo dal menu del foglio.';
      er.hidden = false;
      return;
    }
    closeModal();
    S.locked = false;
    refresh();
    toast('Dispositivo collegato');
  });
}

/* =====================================================================
   Keyboard, lifecycle, start
   ===================================================================== */

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#menu').hidden) return closeMenu();
    if (!$('#scan').hidden) {
      scanner.closeScanner();
      return renderAll();
    }
    if (modalOpen()) return closeModal();
    if (D.open) return closeDetail();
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
