// 🔍: one field that finds anything, books first, then authors, series, the
// family, people outside the house, Da comprare and subjects, each in its own
// section. Libreria keeps its own field: that one filters the grid.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import { MEMBERS, SUBJECTS, subjectsOf } from './family.js';
import { $, esc, fold, plural, LS, ICON, face, openModal, closeModal, modalBody, isPhone } from './ui.js';
import { S, authorsOf, seriesAll, perWork } from './state.js';
import * as scanner from './scanner.js';
import { rowHTML } from './chrome.js';
import { renderLib } from './libreria.js';
import { openDetail, searchFor } from './book.js';
import { authorsAll, openAuthor, openSeries } from './io.js';
import { borrowersAll, openBorrower } from './prestiti.js';
import { openMember } from './famiglia.js';
import { wishRowHTML, openWish, openWishAdd } from './wishlist.js';
import { openAdd, findIsbn } from './add.js';
import { scanToSearch } from './add-scan.js';

/* =====================================================================
   What matches
   ===================================================================== */

// How well `names` answer the typed terms: 0 a name starts with what was
// typed, 1 every term starts a word of one, 2 neither.
function level(terms, q, names) {
  let best = 2;
  for (const n of names) {
    const f = fold(n);
    if (f.startsWith(q)) return 0;
    const words = f.split(/[^a-z0-9]+/).filter(Boolean);
    if (terms.every((t) => words.some((w) => w.startsWith(t)))) best = 1;
  }
  return best;
}
// An item's rank, lower is better, or null if it doesn't match: `hay` (all its
// words, folded) must hold every term. Its own names (a title, a name) count
// first, then `others` (a book's authors and series).
function score(terms, q, names, others, hay) {
  if (!terms.every((t) => hay.includes(t))) return null;
  const own = level(terms, q, names);
  return own < 2 ? own : 2 + level(terms, q, others);
}
// The matches among `items`, best first, then in the order given.
// namesOf(x) → [its names, other words of its own].
function ranked(items, terms, q, namesOf, hayOf) {
  return items
    .map((x, i) => {
      const [names, others = []] = namesOf(x);
      return { x, i, s: score(terms, q, names, others, hayOf ? hayOf(x) : fold([...names, ...others].join(' '))) };
    })
    .filter((r) => r.s !== null)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((r) => r.x);
}

/** Everything that matches `text`, by kind, best first: { isbn, books, authors,
 *  series, family, people, wishes, subjects }. An ISBN finds its book only. */
export function searchAll(text) {
  const q = fold(text).trim().replace(/\s+/g, ' ');
  const none = { isbn: '', books: [], authors: [], series: [], family: [], people: [], wishes: [], subjects: [] };
  if (!q) return none;
  const isbn = /\d{9}/.test(text.replace(/[\s-]/g, '')) ? scanner.normIsbn(text) : null;
  if (isbn)
    return {
      ...none,
      isbn,
      books: S.books.filter((b) => scanner.normIsbn(b.isbn) === isbn),
      wishes: S.wish.filter((w) => scanner.normIsbn(w.isbn) === isbn),
    };
  const terms = q.split(' ');
  // Books: in the library's own order (by title), the best matches first.
  // Each work once (F8): the edition that matched best.
  const books = perWork(
    ranked(
      S.books.slice().sort((a, b) => a._t.localeCompare(b._t)),
      terms,
      q,
      (b) => [[b.title], [...authorsOf(b.author), b.series].filter(Boolean)],
      (b) => b._hay,
    ),
  );
  const count = (s) => S.books.filter((b) => subjectsOf(b).includes(s)).length;
  return {
    isbn: '',
    books,
    authors: ranked(authorsAll(), terms, q, (a) => [[a.name]]),
    series: ranked(seriesAll(), terms, q, (s) => [[s.name]]),
    family: ranked(
      MEMBERS.map((m) => m.name),
      terms,
      q,
      (n) => [[n]],
    ),
    people: ranked(borrowersAll(), terms, q, (p) => [[p.name]]),
    wishes: ranked(S.wish, terms, q, (w) => [[w.title], authorsOf(w.author)]),
    subjects: ranked(
      SUBJECTS.map((s) => ({ s, n: count(s) })).filter((x) => x.n),
      terms,
      q,
      (x) => [[x.s]],
    ),
  };
}

/* =====================================================================
   The sheet
   ===================================================================== */

const RECENT = 'hl.recentSearches';
const recent = () => LS.get(RECENT, []);
const remember = (text) => {
  const t = text.trim();
  if (t) LS.set(RECENT, [t, ...recent().filter((x) => fold(x) !== fold(t))].slice(0, 6));
};
const CAP = 5; // rows per section before "Vedi tutti"

export function openSearch(text = '') {
  openModal({
    title: 'Cerca',
    left: { label: 'Chiudi', fn: closeModal },
    body: `<label class="sf gsf">${ICON.search}<input id="gq" type="search" enterkeyhint="search" placeholder="Libri, autori, persone, argomenti…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Cerca libri, autori, serie, persone, Da comprare e argomenti" value="${esc(text)}"><button type="button" class="sclear" id="gScan" aria-label="Scansiona l'ISBN">${ICON.barcode}</button></label><div id="gRes" aria-live="polite"></div>`,
  });
  const input = $('#gq');
  // In the same tap as 🔍, or iOS won't bring up the keyboard.
  input.focus({ preventScroll: true });
  if (!isPhone()) input.select();
  const shown = { more: new Set() }; // sections opened past CAP
  const draw = () => {
    $('#gRes').innerHTML = resultsHTML(input.value, shown);
  };
  input.oninput = () => {
    shown.more.clear();
    draw();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      remember(input.value);
      input.blur(); // the keyboard goes, the results stay
    }
  };
  draw();
  // Back here, with the same text, from whatever a result opens.
  const back = () => openSearch(input.value);
  // The quickest way to a book in hand: its barcode. One of ours opens; one we
  // don't have shows Aggiungilo / Mettilo in Da comprare.
  $('#gScan').onclick = (e) => {
    e.preventDefault();
    scanToSearch((isbn) => {
      input.value = isbn;
      shown.more.clear();
      draw();
      remember(isbn);
      const k = scanner.codeKey(isbn);
      const found = S.books.filter((b) => scanner.codeKey(b.isbn) === k);
      if (found.length === 1) closeModal().then(() => openDetail(found[0], null, undefined, back));
    });
  };
  modalBody().onclick = (e) => {
    // Books and wishes are drawn as everywhere else (data-id, data-wish).
    const bk = e.target.closest('[data-id]'),
      wr = e.target.closest('[data-wish]');
    if (bk || wr) remember(input.value);
    if (bk) {
      const b = S.byId.get(bk.dataset.id);
      if (b) closeModal().then(() => openDetail(b, null, undefined, back));
      return;
    }
    if (wr) {
      const w = S.wish.find((x) => x.id === wr.dataset.wish);
      if (w) openWish(w, back);
      return;
    }
    const t = e.target.closest('[data-r]');
    if (!t) return;
    const k = t.dataset.r,
      v = t.dataset.v;
    if (k === 'forget') {
      LS.set(RECENT, []);
      return draw();
    }
    if (k === 'recent') {
      input.value = v;
      return draw();
    }
    if (k === 'more') {
      shown.more.add(v);
      return draw();
    }
    remember(input.value);
    const r = searchAll(input.value);
    if (k === 'allBooks') closeModal().then(() => searchFor(input.value));
    else if (k === 'author') openAuthor(v, back);
    else if (k === 'series') openSeries(v, back);
    else if (k === 'member') openMember(v, back);
    else if (k === 'person') openBorrower(v, back);
    else if (k === 'subject')
      // Libreria on that subject, every other filter off.
      closeModal().then(() => {
        searchFor('');
        S.subjF = v;
        $('#qClear').hidden = true;
        renderLib();
      });
    else if (k === 'addIsbn') {
      openAdd();
      findIsbn(r.isbn);
    } else if (k === 'wishIsbn') openWishAdd(r.isbn, back, true);
  };
}

function resultsHTML(text, shown) {
  if (!text.trim()) {
    const rs = recent();
    return rs.length
      ? `<p class="gh gh-act">Cercati di recente<button type="button" class="tb" data-r="forget">Cancella</button></p><div class="group">${rs.map((x) => `<button type="button" class="row plain go ic" data-r="recent" data-v="${esc(x)}">${ICON.clock}<span class="lbl">${esc(x)}</span>${ICON.chev}</button>`).join('')}</div>`
      : '<p class="foot">Cerca tra i libri, gli autori, le serie, la famiglia, chi ha avuto i nostri libri, Da comprare e gli argomenti. Un ISBN porta dritto al libro.</p>';
  }
  const r = searchAll(text);
  const go = (k, v, label, right = '', lead = '') =>
    `<button type="button" class="row plain go" data-r="${k}" data-v="${esc(v)}">${lead}<span class="lbl">${esc(label)}</span>${right !== '' ? `<span class="rv">${esc(right)}</span>` : ''}${ICON.chev}</button>`;
  const sec = (key, title, list, row, more) => {
    if (!list.length) return '';
    const all = shown.more.has(key);
    const rows = (all ? list : list.slice(0, CAP)).map(row).join('');
    const tail =
      more ||
      (!all && list.length > CAP
        ? `<button type="button" class="row plain go more" data-r="more" data-v="${key}"><span>Vedi tutti (${list.length})</span>${ICON.chev}</button>`
        : '');
    return `<p class="gh">${title}</p><div class="group">${rows}${tail}</div>`;
  };
  const books = sec(
    'books',
    'Libri',
    r.books,
    (b) => rowHTML(b),
    r.books.length > CAP && !r.isbn
      ? `<button type="button" class="row plain go more" data-r="allBooks"><span>Vedi tutti i ${r.books.length} in Libreria</span>${ICON.chev}</button>`
      : '',
  );
  // An ISBN we don't have: add it, or put it in Da comprare.
  const missing =
    r.isbn && !r.books.length
      ? `<p class="gh">ISBN ${esc(r.isbn)}</p><div class="group">${go('addIsbn', r.isbn, 'Non è in libreria: aggiungilo')}${r.wishes.length ? '' : go('wishIsbn', r.isbn, 'Mettilo in Da comprare')}</div>`
      : '';
  const html =
    books +
    missing +
    sec('authors', 'Autori', r.authors, (a) => go('author', a.name, a.name, plural(a.n, 'libro', 'libri'))) +
    sec('series', 'Serie', r.series, (s) => go('series', s.name, s.name, plural(s.list.length, 'volume', 'volumi'))) +
    sec('family', 'Famiglia', r.family, (n) => go('member', n, n, '', face(n, 28))) +
    sec('people', 'Prestiti', r.people, (p) =>
      go(
        'person',
        p.name,
        p.name,
        p.now.length ? plural(p.now.length, 'libro', 'libri') + ' ora' : '',
        face(p.name, 28),
      ),
    ) +
    sec('wishes', 'Da comprare', r.wishes, (w) => wishRowHTML(w)) +
    sec('subjects', 'Argomenti', r.subjects, (x) => go('subject', x.s, x.s, plural(x.n, 'libro', 'libri')));
  return html || `<div class="empty"><b>Nessun risultato</b>Niente corrisponde a «${esc(text.trim())}».</div>`;
}
