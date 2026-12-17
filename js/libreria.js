// The Libreria tab: the catalogue, its search, filters, sorting and A–Z index, and the scanned ISBNs waiting to be completed.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { SUBJECTS, subjectsOf, shelfShort, langLabel } from './family.js';
import * as scanner from './scanner.js';
import { $, $$, esc, fold, plural, LS, ICON, fmtDay, popMenu, openModal, closeModal, modalBody, tick } from './ui.js';
import {
  S,
  authorsOf,
  shelvesLabel,
  OTHERS,
  ownFormats,
  digitalOnly,
  notOurs,
  GONE,
  away,
  paperless,
  ours,
  onShelf,
  shelfName,
  placeTitle,
  formatsAll,
  shelvesAll,
  perWork,
  editionsOf,
  shownOf,
  workReaders,
  editionPairs,
} from './state.js';
import { act, withId, undoLink, undoPatch } from './sync.js';
import { cellHTML, rowHTML, notice } from './chrome.js';
import { openReview, openEdit, openAdd } from './add.js';
import { openSearch } from './search.js';
import { openConnect } from './check.js';

/* =====================================================================
   Libreria
   ===================================================================== */

// One tile per work (F8): the edition it's shown as, keyed by the main edition's id, with the main's
// cover (else the first edition's that has one) and "2 edizioni" (" · 1 in prestito") under it.
export function tileOf(b) {
  const eds = editionsOf(b);
  if (eds.length < 2) return b;
  const here = eds.filter((e) => !away(e));
  const n = here.length || eds.length,
    lent = eds.filter((e) => S.loanOf.has(e.id)).length;
  return {
    ...shownOf(b),
    id: eds[0].id,
    cover: eds.find((e) => e.cover)?.cover || '',
    readBy: workReaders(b),
    held: eds.flatMap((e) => e.held || []),
    _eds: eds,
    _cap: `${n} edizioni${lent ? ` · ${lent} in prestito` : ''}`,
  };
}
// How many works (each edition counted once with its work) are `f`.
const count = (f) => perWork(S.books.filter(f)).length;
export function libList() {
  let l = S.books;
  // Books lent to us, or no longer in the house, show only when asked for (Scaffale → Da altri,
  // Non più in casa) or searched.
  if (S.shelfF !== OTHERS && S.shelfF !== GONE && !S.q.trim()) l = l.filter((b) => !away(b));
  if (S.avail === 'home') l = l.filter((b) => !S.loanOf.has(b.id) && !paperless(b));
  else if (S.avail === 'out') l = l.filter((b) => S.loanOf.has(b.id) || b.held.length);
  if (S.shelfF) l = l.filter((b) => onShelf(b, S.shelfF));
  if (S.langF) l = l.filter((b) => b.lang === S.langF);
  if (S.subjF) l = l.filter((b) => (S.subjF === '—' ? !subjectsOf(b).length : subjectsOf(b).includes(S.subjF)));
  const isbn = /\d{9}/.test(S.q.replace(/[\s-]/g, '')) && scanner.normIsbn(S.q);
  if (isbn) l = l.filter((b) => scanner.normIsbn(b.isbn) === isbn);
  else {
    const terms = fold(S.q).trim().split(/\s+/).filter(Boolean);
    if (terms.length) l = l.filter((b) => terms.every((t) => b._hay.includes(t)));
  }
  // A work shows when any of its editions does (shelf, Dove, Lingua, Argomento, ISBN, publisher…).
  l = perWork(l).map(tileOf);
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
export const setHTML = (el, html) => {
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
export function renderLib() {
  const v = $('#v-libreria');
  if (!v.dataset.built) {
    v.dataset.built = '1';
    v.innerHTML = `<h1 class="large">Libreria</h1><p class="sub" id="libSub"></p>
      <div class="libbar"><label class="sf">${ICON.search}<input id="q" type="search" enterkeyhint="search" placeholder="Filtra la libreria" autocomplete="off" aria-label="Filtra la libreria per titolo, autore, serie, ISBN o scaffale"><button type="button" class="sclear" id="qClear" aria-label="Cancella" hidden>${ICON.clear}</button></label>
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
          label: `${shelfShort(s)} · ${count((b) => onShelf(b, s))}`,
          on: S.shelfF === s,
          fn: () => {
            S.shelfF = s;
            renderLib();
          },
        })),
        ...(S.books.some((b) => onShelf(b, '—'))
          ? [
              {
                label: `Senza scaffale · ${count((b) => onShelf(b, '—'))}`,
                on: S.shelfF === '—',
                fn: () => {
                  S.shelfF = '—';
                  renderLib();
                },
              },
            ]
          : []),
        ...formatsAll().map((f) => ({
          label: `${f} · ${count((b) => onShelf(b, 'fmt:' + f))}`,
          on: S.shelfF === 'fmt:' + f,
          fn: () => {
            S.shelfF = 'fmt:' + f;
            renderLib();
          },
        })),
        ...(S.books.some(notOurs)
          ? [
              {
                label: `Da altri · ${count(notOurs)}`,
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
                label: `Non più in casa · ${count((b) => onShelf(b, GONE))}`,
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
            label: `${langLabel(l)} · ${count((b) => b.lang === l)}`,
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
        ...SUBJECTS.map((x) => [x, count((b) => subjectsOf(b).includes(x))])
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
          label: `Da classificare · ${count((b) => !subjectsOf(b).length)}`,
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
  const n = perWork(ours()).length; // titles: a work once, whatever its editions
  const digi = count(digitalOnly);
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
  setHTML($('#libNotice'), notice() + reviewTip() + editionsTip());
  if ($('#revTip')) $('#revTip').onclick = openReviewList;
  if ($('#edTip')) $('#edTip').onclick = openEditionPairs;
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
    body.innerHTML = `<div class="empty"><b>La libreria è vuota</b>Comincia dal primo libro: scansionalo o scrivilo.${api.canWrite() ? `<div class="btns c"><button type="button" class="bt fill" id="libAdd">${ICON.plus}Aggiungi un libro</button></div>` : ''}</div>`;
    if ($('#libAdd')) $('#libAdd').onclick = () => openAdd();
    return noIndex();
  }
  if (!list.length) {
    // Ways out: drop the filters, or look for the words beyond the books (authors, series, Da comprare…).
    body.innerHTML = `<div class="empty"><b>Nessun risultato</b>${S.q ? `Nessun libro corrisponde a «${esc(S.q)}»${filtered ? ' con questi filtri' : ''}.` : 'Nessun libro con questi filtri.'}<div class="btns c">${filtered ? `<button type="button" class="bt gray" id="libClear">${ICON.close}Azzera i filtri</button>` : ''}${S.q ? `<button type="button" class="bt gray" id="libEvery">${ICON.search}Cerca ovunque</button>` : ''}</div></div>`;
    if ($('#libClear')) $('#libClear').onclick = () => $('#clearF').click();
    if ($('#libEvery')) $('#libEvery').onclick = () => openSearch(S.q);
    return noIndex();
  }

  // A work's tile: "2 edizioni" instead of its status, which is each edition's own.
  const cell = (b) => (b._eds ? cellHTML(b, b._cap, true, true) : cellHTML(b, undefined, false, true));
  const row = (b) =>
    b._eds
      ? rowHTML(b, undefined, { framed: true, noBadges: true, tag: `<span class="badge">${esc(b._cap)}</span>` })
      : rowHTML(b, undefined, { framed: true });
  const block = (books) =>
    S.view === 'list'
      ? `<div class="group">${books.map(row).join('')}</div>`
      : `<div class="grid">${books.map(cell).join('')}</div>`;
  if (S.sort === 'shelf') {
    // A book on two shelves shows under both.
    const groups = [...shelvesAll(), ...formatsAll().map((f) => 'fmt:' + f), '—', OTHERS, GONE]
      .filter((s) => !S.shelfF || s === S.shelfF)
      .map((s) => [s, list.filter((b) => (b._eds || [b]).some((e) => onShelf(e, s)))])
      .filter(([, bs]) => bs.length);
    body.innerHTML = groups
      .map(
        ([s, bs]) =>
          `<h2 class="sect">${esc(placeTitle(s))}<small>${plural(bs.length, 'libro', 'libri')}</small></h2>${block(bs)}`,
      )
      .join('');
    return noIndex();
  }
  if (S.view === 'list') patchBooks(body, 'group', list, row);
  else patchBooks(body, 'grid', list, cell);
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
export const NO_AUTHOR = 'AA.VV.';
const authorless = () =>
  ours()
    .filter((b) => !b.stub && !authorsOf(b.author).length)
    .sort((a, b) => a._t.localeCompare(b._t));
function reviewTip() {
  const n = S.review.length,
    m = authorless().length;
  if (!n && !m) return '';
  const why = [
    n ? (n + m === 1 ? 'scansionato ma non trovato nei cataloghi' : 'scansionati ma non trovati nei cataloghi') : '',
    m ? 'senza autore' : '',
  ]
    .filter(Boolean)
    .join(' o ');
  return `<div class="group"><button type="button" class="row brow tip sysf" id="revTip">${ICON.barcode}<span class="rt"><b>${plural(n + m, 'libro da completare', 'libri da completare')}</b><span>${why[0].toUpperCase() + why.slice(1)}: scrivi tu quello che manca</span></span>${ICON.chev}</button></div>`;
}
// Books that may be one work in two editions (F8): same title, author and language, two ISBNs.
// A person says which: "Stessa opera: collegale" (the lower BookID is the main) or "Sono libri diversi".
function editionsTip() {
  const n = editionPairs().length;
  if (!n) return '';
  return `<div class="group"><button type="button" class="row brow tip sysf" id="edTip">${ICON.book}<span class="rt"><b>${plural(n, 'libro forse in più edizioni', 'libri forse in più edizioni')}</b><span>Stesso titolo e autore, ISBN diversi: dimmi se sono la stessa opera</span></span>${ICON.chev}</button></div>`;
}
const editionLine = (b) =>
  [b.publisher, b.year, shelvesLabel(b) || ownFormats(b).join(', ') || 'Senza scaffale'].filter(Boolean).join(' · ');
export function openEditionPairs() {
  if (!api.canWrite()) return openConnect(true);
  const pairs = editionPairs();
  if (!pairs.length) return closeModal();
  openModal({
    title: 'Più edizioni?',
    left: { label: 'Fine', strong: true, fn: closeModal },
    body: `<p class="lead">Questi libri hanno lo stesso titolo e lo stesso autore, ma ISBN diversi. Se sono edizioni della stessa opera li collego: in Libreria sono un libro solo, e chi ne ha letto uno l'ha letto. Ognuno resta con i suoi scaffali, le copie e i prestiti.</p>
      ${pairs
        .map(
          ([a, b], i) =>
            `<div class="group edpair">${[a, b].map((x) => rowHTML(x, editionLine(x), { noBadges: true, noShelf: true })).join('')}</div>
        <div class="btns long"><button type="button" class="bt gray" data-apart="${i}">Sono libri diversi</button><button type="button" class="bt fill" data-link="${i}">${ICON.link}Stessa opera: collegale</button></div>`,
        )
        .join('')}`,
  });
  modalBody().onclick = async (e) => {
    const go = e.target.closest('[data-link],[data-apart]');
    if (!go) return;
    e.stopPropagation();
    const [a, b] = pairs[+(go.dataset.link ?? go.dataset.apart)];
    go.disabled = true;
    try {
      if (go.dataset.link !== undefined)
        await act(
          'linkEditions',
          { main: a.bookId, other: b.bookId, title: a.title },
          `«${a.title}»: 2 edizioni`,
          undoLink(b),
        );
      else await act('keepApart', { a: a.bookId, b: b.bookId, title: a.title }, 'Restano due libri diversi');
    } catch {
      go.disabled = false;
      return;
    }
    openEditionPairs();
  };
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
        await act(
          'updateBook',
          withId(nb, { patch: { author: NO_AUTHOR } }),
          `${nb.title}: ${NO_AUTHOR}`,
          undoPatch(nb, { author: NO_AUTHOR }),
        );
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
