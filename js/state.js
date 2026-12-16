// The app's state (S), the sorting keys and the helpers every screen uses to read a book: where it is, who has it, its status.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { SHELVES, shelfShort, applySettings } from './family.js';
import { applyFound } from './covers.js';
import { $, esc, fold, LS, daysSince } from './ui.js';
import { refresh } from './sync.js';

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

export const S = {
  books: [],
  loans: [],
  past: [], // returned loans (F2), the latest first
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
export function surname(n) {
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
export const authorsOf = (s) =>
  String(s || '')
    .split(/\s*[,;]\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
export const personKey = (n) => fold(n).replace(/[^a-z0-9]/g, '');
export const byPerson = (k) => (b) => authorsOf(b.author).some((n) => personKey(n) === k);
// Every person in the library and Da comprare: key → { name (the spelling most books use), n }.
export function peopleAll() {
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
export function knownAuthor(name, people = peopleAll()) {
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
export function authorFieldHTML(value, placeholder = 'Nome Cognome') {
  return `<label class="row"><span>Autore</span><input name="author" value="${esc(value || '')}" placeholder="${esc(placeholder)}" autocomplete="off" list="authorsDL"></label>`;
}
export function authorHintHTML() {
  return `<p class="foot ahint" data-ahint hidden></p><datalist id="authorsDL">${[...peopleAll().values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, 800)
    .map((p) => `<option value="${esc(p.name)}">`)
    .join('')}</datalist>`;
}
export function bindAuthorHint(f) {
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

export const ART = /^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las)\s+|^(l|un|dell|nell|all)['’]\s*/i;
export const titleKey = (t) => fold(String(t || '').replace(ART, '')).replace(/^[^a-z0-9]+/, '');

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
export const sigOf = (d) => JSON.stringify([d.books, d.loans, d.past, d.review, d.wish, d.settings, d.apart]);
export function setData(d) {
  S.settings = d.settings || null;
  applySettings(S.settings); // before prep: subjects and shelves as the sheet lists them
  S.books = d.books.map(prep);
  S.loans = d.loans;
  S.past = d.past || [];
  S.borrowers = d.borrowers || [];
  S.review = d.review || [];
  S.wish = d.wish || [];
  S.apart = d.apart || [];
  S.updatedAt = d.updatedAt || S.updatedAt;
  applyFound(S.books);
  derive();
}
// Loans point at their book's BookID. An older loan without one goes by
// title: the copy on the loan's shelf when there are several.
export function derive() {
  S.byId = new Map(S.books.map((b) => [b.id, b]));
  // Editions linked into a work (F8): main BookID → its editions, the main first, then by BookID.
  S.works = new Map();
  for (const b of S.books) {
    const k = workOf(b);
    (S.works.get(k) || S.works.set(k, []).get(k)).push(b);
  }
  for (const [k, list] of S.works)
    if (list.length < 2) S.works.delete(k);
    else list.sort((a, b) => (b.id === k) - (a.id === k) || bookNum(a.bookId) - bookNum(b.bookId));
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
export function mergeBook(nb, oldId) {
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
export const stubBook = (l) =>
  prep({
    id: 'stub:' + l.id,
    row: 0,
    title: l.title,
    author: '',
    shelf: l.shelf,
    shelves: l.shelf ? [l.shelf] : [],
    lang: 'Italian',
    held: [],
    series: '',
    seriesNo: '',
    isbn: '',
    publisher: '',
    year: '',
    cover: '',
    subjects: '',
    notes: '',
    copies: 1,
    perShelf: l.shelf ? [1] : [],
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
export const bookOfLoan = (l) => S.byId.get(l.key) || stubBook(l);
// Returned loans (F2): a book's, and the book of one (by BookID, else title; a stub if it's gone).
export const pastOf = (b) => (S.past || []).filter((l) => (l.bookId ? l.bookId === b.bookId : l.title === b.title));
export const bookOfPast = (l) =>
  S.books.find((x) => (l.bookId ? x.bookId === l.bookId : x.title === l.title)) || stubBook(l);
// How the script finds a book: its BookID, else the row it was on and its title.
export const ref = (b) => ({ id: b.bookId || undefined, row: b.row, title: b.title });
export const YEAR = String(new Date().getFullYear());
export const readOn = (b, m) => b.readOn?.[m] || '';
export const lateBy = (l) => (l.due ? daysSince(l.due) : 0);

/* ---------- copies off their shelf (Held By, Held From) ---------- */
// b.held: [{ by, from }], one copy each; `from` the shelf it came from, or ''.
export const holders = (b) => (b.held || []).map((x) => x.by);
export const myCopy = (b) => (S.me ? (b.held || []).find((x) => x.by === S.me) : undefined);
export const heldByMe = (b) => !!myCopy(b);
// "Mamma", "Mamma e Luca", "Mamma, Luca e Elena".
export const andList = (l) => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' e ' + l[l.length - 1]);
/** The shelves with a paper copy still on them: [{ shelf, n }]: the copies
 *  on each (Copies Per Shelf), less those taken from it, or lent from it.
 *  One taken from a shelf not known counts on the first with any left. */
export function freeShelves(b) {
  if (paperless(b)) return [];
  const here = b.shelves.map((shelf, i) => ({ shelf, n: b.perShelf?.[i] || 1 }));
  if (!b.shelves.length) here.push({ shelf: '', n: b.copies });
  const l = S.loanOf.get(b.id);
  const out = [...(b.held || []).map((x) => x.from), ...(l ? [l.shelf || ''] : [])];
  let unknown = 0;
  for (const s of out) {
    const at = here.find((x) => x.shelf === s && x.n > 0);
    if (at) at.n--;
    else unknown++;
  }
  for (const x of here)
    while (unknown && x.n > 0) {
      x.n--;
      unknown--;
    }
  return here.filter((x) => x.n > 0);
}

export function statusOf(b) {
  const l = S.loanOf.get(b.id) || (b.stub ? S.loans.find((x) => 'stub:' + x.id === b.id) : null);
  if (l)
    return { k: 'loan', text: `Prestato a ${l.borrowedBy}`, short: `Prestato a ${l.borrowedBy}`, late: lateBy(l), l };
  const who = holders(b);
  if (who.length) {
    const me = !!S.me && who.includes(S.me),
      others = who.filter((n) => n !== S.me);
    // Every copy off its shelf: "Ce l'ha Mamma". Some still on one: "Mamma ha una copia".
    if (!freeShelves(b).length) {
      const t = !others.length
        ? "Ce l'hai tu"
        : me
          ? `Ce l'avete tu e ${andList(others)}`
          : others.length === 1
            ? `Ce l'ha ${others[0]}`
            : `Ce l'hanno ${andList(others)}`;
      return { k: 'held', text: t, short: t };
    }
    const t = !others.length
      ? 'Hai una copia'
      : me
        ? `Tu e ${andList(others)} avete una copia`
        : others.length === 1
          ? `${others[0]} ha una copia`
          : `${andList(others)} hanno una copia`;
    return { k: 'shelf', part: true, text: `In libreria · ${shelvesLabel(b)}. ${t}`, short: t };
  }
  if (gone(b)) return { k: 'gone', text: goneText(b), short: b.gone };
  if (notOurs(b))
    return { k: 'other', text: b.borrowedFrom ? `Prestato da ${b.borrowedFrom}` : 'Non è nostro', short: 'Da altri' };
  if (digitalOnly(b)) return { k: 'digital', text: `Su ${ownFormats(b).join(' e ')}`, short: ownFormats(b).join(', ') };
  return { k: 'shelf', text: b.shelves.length ? `In libreria · ${shelvesLabel(b)}` : 'In libreria', short: '' };
}
// A book is on every shelf its Library lists; Copies counts them all (never fewer than the shelves).
// The shelves, with their copies when more than one: "Ingresso (2), Studio".
export const shelvesLabel = (b) =>
  b.shelves.map((s, i) => shelfShort(s) + ((b.perShelf?.[i] || 1) > 1 ? ` (${b.perShelf[i]})` : '')).join(', ');
// Formats we own; "Da altri" isn't one: it marks a book someone lent us to read.
export const NOT_OURS = api.NOT_OURS,
  OTHERS = 'fmt:' + NOT_OURS;
export const ownFormats = (b) => (b.formats || []).filter((f) => f !== NOT_OURS);
// Digital only: owned on Kindle, Apple Books… with no paper copy in the house.
export const digitalOnly = (b) => !b.shelves.length && ownFormats(b).length > 0;
// Lent to us: read here, not ours. Out of the library's counts and lists.
export const notOurs = (b) => !b.shelves.length && !ownFormats(b).length && !!b.formats?.includes(NOT_OURS);
// No longer in the house (F1): given away, sold, lost, or given back to whoever lent it.
// The row stays with its reads; out of the library like a book lent to us.
export const GONE = 'gone';
export const gone = (b) => !!b.gone;
const goneText = (b) =>
  b.gone === api.GIVEN_BACK
    ? `Restituito${b.borrowedFrom ? ' a ' + b.borrowedFrom : ''}`
    : `Non più in casa · ${b.gone.toLowerCase()}`;
// Not part of our library: lent to us, or gone. Out of its counts and lists.
export const away = (b) => notOurs(b) || gone(b);
// No paper copy of ours in the house: can't be taken, lent or counted.
export const paperless = (b) => digitalOnly(b) || away(b);
export const ours = () => S.books.filter((b) => !away(b));
// A shelf, '—' (no shelf, not digital), 'fmt:Kindle' (a digital format, or fmt:Da altri, given back or not)
// or 'gone' (ours once, no longer in the house).
export const onShelf = (b, s) =>
  s === GONE
    ? gone(b) && !notOurs(b)
    : s === '—'
      ? !b.shelves.length && !b.formats?.length && !gone(b)
      : s.startsWith('fmt:')
        ? !!b.formats?.includes(s.slice(4))
        : b.shelves.includes(s);
export const shelfName = (s) =>
  s === GONE ? 'Non più in casa' : s === '—' ? 'Senza scaffale' : s.startsWith('fmt:') ? s.slice(4) : shelfShort(s);
// Section heading for a place: a shelf, 'Digitale · Kindle', 'Da altri', 'Non più in casa'.
export const placeTitle = (s) =>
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
export const formatsAll = () =>
  api.FORMATS.filter((f) => S.books.some((b) => b.formats?.includes(f))).concat(
    [...new Set(S.books.flatMap(ownFormats))].filter((f) => !api.FORMATS.includes(f)).sort(),
  );
// The copies the − button can't go below: one (it asks which shelf loses one when there are more).
export const minCopies = () => 1;
// Where a copy goes back: the shelf a loan came from, or the book's only shelf. '' = ask.
export const homeOf = (b, l) =>
  l?.shelf && (b.shelves.includes(l.shelf) || !b.shelves.length) ? l.shelf : b.shelves.length === 1 ? b.shelf : '';
export const shelvesAll = () => {
  const known = SHELVES.map((s) => s.key);
  const extra = [...new Set(S.books.flatMap((b) => b.shelves).filter((s) => !known.includes(s)))].sort();
  return [...known, ...extra];
};
export const seriesAll = () => {
  const m = new Map();
  for (const b of works(S.books)) if (b.series) (m.get(b.series) || m.set(b.series, []).get(b.series)).push(b);
  return [...m.entries()]
    .map(([name, list]) => ({ name, list: list.sort((a, b) => a._s.localeCompare(b._s) || a._t.localeCompare(b._t)) }))
    .sort((a, b) => fold(a.name).localeCompare(fold(b.name)));
};

/* ---------- editions of one book (F8) ---------- */
// Each edition is a book of its own (its ISBN, cover, shelves, copies, loans);
// editions in the same language a person linked are one work: Edition Of
// (b.editionOf) holds the BookID of the work's main edition.
const bookNum = (id) => {
  const m = String(id || '').match(/^B(\d+)$/);
  return m ? Number(m[1]) : Infinity;
};
/** The key of b's work: its main edition's id (its own when it has none). */
export const workOf = (b) => (b.editionOf && b.editionOf !== b.id && S.byId?.has(b.editionOf) ? b.editionOf : b.id);
/** Every edition of b's work, the main first, then by BookID; [b] when it has none. */
export const editionsOf = (b) => S.works?.get(workOf(b)) || [b];
/** The edition a work is shown as: its main, or, with the main no longer in the house, the first edition still here. */
export const shownOf = (b) => {
  const eds = editionsOf(b);
  return (away(eds[0]) && eds.find((e) => !away(e))) || eds[0];
};
/** Each work once, in the order given: the first of its editions in `list`. */
export const perWork = (list) => {
  const seen = new Set();
  return list.filter((b) => {
    const k = workOf(b);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
};
/** Each work among `list` once, as the edition it's shown as. */
export const works = (list) => perWork(list).map(shownOf);
// Reading is per work: read, reading or Da leggere in any of its editions.
/** The edition of b's work that `m` has in `key` ('reading', 'toRead'), or undefined. */
export const editionWith = (b, key, m = S.me) => (m ? editionsOf(b).find((e) => e[key] && m in e[key]) : undefined);
/** Whether `m` read any edition of b's work. */
export const workReadBy = (b, m = S.me) => !!m && editionsOf(b).some((e) => e.readBy.includes(m));
/** The latest day `m` finished any edition of b's work ('yyyy-mm-dd' or ''). */
export const workReadOn = (b, m) =>
  editionsOf(b)
    .map((e) => readOn(e, m))
    .sort()
    .pop() || '';
/** Everyone who read any edition, in the order the editions list them. */
export const workReaders = (b) => [...new Set(editionsOf(b).flatMap((e) => e.readBy))];
/** Who has a copy of any edition off its shelf. */
export const workHolders = (b) => [...new Set(editionsOf(b).flatMap(holders))];
/** Pairs of our books that may be editions of one work, not yet linked and not said apart: [[a, b]]. */
export function editionPairs() {
  const apart = new Set((S.apart || []).map((x) => x.slice().sort().join('|')));
  const by = new Map();
  for (const b of S.books) {
    const k = api.workKey(api.toCompact(b));
    if (k) (by.get(k) || by.set(k, []).get(k)).push(b);
  }
  const out = [];
  for (const list of by.values()) {
    if (list.length < 2) continue;
    const sorted = list.slice().sort((a, b) => bookNum(a.bookId) - bookNum(b.bookId));
    for (let i = 0; i < sorted.length; i++)
      for (let j = i + 1; j < sorted.length; j++) {
        const [a, b] = [sorted[i], sorted[j]];
        if (!a.bookId || !b.bookId || workOf(a) === workOf(b)) continue;
        if (apart.has([a.bookId, b.bookId].sort().join('|'))) continue;
        if (api.sameWork(api.toCompact(a), api.toCompact(b))) out.push([a, b]);
      }
  }
  return out;
}
/** Books of ours that may be another edition of `x` (a book about to be added: { title, author, lang, isbn, seriesNo }), as the works they'd join. */
export function sameWorkAs(x) {
  const c = api.toCompact({ shelves: [], held: [], readBy: [], ...x });
  return works(S.books.filter((b) => api.sameWork(c, api.toCompact(b))));
}
