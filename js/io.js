// The Io tab (I miei libri): reading now, the year, Da leggere, In giro, Letti; an author's and a series' page; the Autori and Serie lists.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { MEMBERS, shelfShort } from './family.js';
import { coverHTML } from './covers.js';
import {
  $,
  $$,
  esc,
  fold,
  plural,
  RM,
  LS,
  ICON,
  face,
  todayISO,
  fmtDay,
  daysSince,
  openModal,
  closeModal,
  modalBody,
  toast,
  tick,
  segHTML,
  setSeg,
} from './ui.js';
import {
  S,
  surname,
  authorsOf,
  personKey,
  byPerson,
  peopleAll,
  ART,
  stubBook,
  bookOfLoan,
  YEAR,
  readOn,
  lateBy,
  notOurs,
  gone,
  away,
  ours,
  seriesAll,
  heldByMe,
  myCopy,
  holders,
  freeShelves,
  andList,
  perWork,
  works,
  editionWith,
  workReadBy,
} from './state.js';
import { act, queuedNow, humanError, withId, undoRead, undoStop } from './sync.js';
import { cellHTML, rowHTML, stripHTML, notice, renderAll, setTab } from './chrome.js';
import { setHTML, NO_AUTHOR } from './libreria.js';
import { wishesSorted, wishFor, wishCellHTML, wishRowHTML, bindWishes, openWishList, openWish } from './wishlist.js';
import { openDetail, refreshDetail, searchFor, startReading, asksWhichCopy } from './book.js';
import { openMember } from './famiglia.js';

/* =====================================================================
   Io
   ===================================================================== */

export function chooserHTML() {
  return `<div class="faces">${MEMBERS.map((m) => `<button type="button" class="facebtn${m.name === S.me ? ' on' : ''}" data-pick="${esc(m.name)}">${face(m.name, 72)}<span>${esc(m.name)}</span></button>`).join('')}</div>`;
}
export function bindChooser(root, done) {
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
export function openChooser(then) {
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
export const startedOn = (b, m) => b.reading?.[m] || '';
export const sinceLabel = (iso) => {
  if (!iso) return '';
  const d = daysSince(iso);
  return d <= 0 ? 'da oggi' : d === 1 ? 'da ieri' : d < 60 ? `da ${d} giorni` : `dal ${fmtDay(iso)}`;
};

// The book you're reading now: big cover, how long, where it is, and the two
// things you do with it.
function nowCardHTML(b) {
  const since = startedOn(b, S.me) ? sinceLabel(startedOn(b, S.me)) : '';
  // where it is only when that's news: not "ce l'hai tu" on the book you're reading
  const where = heldByMe(b) ? '' : whereIs(b);
  const meta = [since && since[0].toUpperCase() + since.slice(1), where].filter(Boolean).join(' · ');
  return `<article class="now">
    <button type="button" class="now-cover" data-open="${esc(b.id)}" aria-label="Apri ${esc(b.title)}${b.author ? ' ' + esc(b.author) : ''}"><span class="cbox" aria-hidden="true">${coverHTML(b)}</span></button>
    <div class="now-b">
      <p class="now-k">Stai leggendo</p>
      <button type="button" class="now-t" data-open="${esc(b.id)}"><b>${esc(b.title)}</b><span>${esc(b.author || '')}</span></button>
      ${meta ? `<p class="now-w">${esc(meta)}</p>` : ''}
      <div class="now-a"><button type="button" class="bt fill sm" data-done="${esc(b.id)}">${ICON.check}Finito</button><button type="button" class="bt gray sm" data-stop="${esc(b.id)}">Smetto</button></div>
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
      <div class="now-a"><button type="button" class="bt fill sm" data-start="${esc(b.id)}">${ICON.book}Inizio a leggerlo</button></div>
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

export function renderIo() {
  const v = $('#v-io');
  if (!S.me) {
    v.innerHTML = `<h1 class="large">I miei libri</h1><p class="sub">Chi sei? Scegli la tua faccia per vedere i tuoi libri.</p>${notice()}${chooserHTML()}`;
    v.__h = '';
    return bindChooser(v, () => renderAll());
  }
  // Con te: every book off its shelf with you, the one you're reading too: all go back.
  const held = S.books.filter(heldByMe);
  const lent = S.loans.filter((l) => l.lentBy === S.me);
  // Each work once (F8), as the edition read last.
  const byFinish = (a, b) => readOn(b, S.me).localeCompare(readOn(a, S.me)) || a._t.localeCompare(b._t);
  const read = perWork(S.books.filter((b) => b.readBy.includes(S.me)).sort(byFinish));
  const readYear = read.filter((b) => readOn(b, S.me).startsWith(YEAR)).sort(byFinish);
  // Leggendo ora: the one started last first.
  const reading = perWork(S.books.filter((b) => S.me in b.reading)).sort(
    (a, b) => startedOn(b, S.me).localeCompare(startedOn(a, S.me)) || a._t.localeCompare(b._t),
  );
  // Da leggere: the order you dragged them into, then the rest oldest wish first, like a queue.
  const place = (b) => b.toReadOrder?.[S.me] || Infinity;
  const next = perWork(S.books.filter((b) => S.me in b.toRead && !editionWith(b, 'reading'))).sort(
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
    ${nothing ? `<div class="empty"><b>Ancora niente qui</b>Il libro che stai leggendo, quelli che vuoi leggere, che hai in mano o hai prestato, e quelli che hai letto: apri un libro e scegli Da leggere, Sto leggendo o Letto.<div class="btns c"><button type="button" class="bt fill" data-tolib>${ICON.books}Apri la Libreria</button></div></div>` : ''}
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
  $$('[data-tolib]', v).forEach((s) => (s.onclick = () => setTab('libreria')));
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
          act(
            'setRead',
            withId(b, { member: S.me, read: true, date: todayISO() }),
            `Finito: ${b.title}`,
            undoRead(b),
          ).catch(() => {});
      }),
  );
  $$('[data-stop]', v).forEach(
    (s) =>
      (s.onclick = () => {
        const b = book(s, 'stop');
        if (b)
          act('setReading', withId(b, { member: S.me, on: false }), 'Tolto da Sto leggendo', undoStop(b)).catch(
            () => {},
          );
      }),
  );
  $$('[data-start]', v).forEach(
    (s) =>
      (s.onclick = () => {
        const b = book(s, 'start');
        if (!b) return;
        // A choice of copies (paper or digital, which shelf): asked on its page.
        if (asksWhichCopy(b)) return openDetail(b, null, 'start');
        startReading(b).catch(() => {});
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
// Where your copy came from, for Con te.
const whereFrom = (b) => {
  const s = myCopy(b)?.from || b.shelf;
  return s ? 'da ' + shelfShort(s) : '';
};

// Where to find a book on the Da leggere list.
export function whereIs(b) {
  const l = S.loanOf.get(b.id);
  if (l) return `in prestito a ${l.borrowedBy}`;
  if (heldByMe(b)) return "ce l'hai tu";
  // A copy on a shelf, or else who has one.
  const free = freeShelves(b)[0];
  if (free) return free.shelf ? shelfShort(free.shelf) : '';
  return holders(b).length ? `ce l'ha ${andList(holders(b))}` : b.shelf ? shelfShort(b.shelf) : '';
}

export function openSeries(name, back) {
  const s = seriesAll().find((x) => x.name === name);
  if (!s) return;
  openModal({
    title: name,
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<p class="lead">${plural(s.list.length, 'volume', 'volumi')} in casa</p><div class="group">${s.list.map((b) => rowHTML(b, `${b.seriesNo ? 'Volume ' + b.seriesNo + ' · ' : ''}${b.author || ''}`, meOpts(b))).join('')}</div>`,
  });
  bindModalBooks(() => openSeries(name, back));
}
// rowHTML's options on the author's and series' lists: where the book stands
// for you; "Stai leggendo" says you have it, so "Ce l'hai tu" goes.
const meOpts = (b) => ({ tag: meTag(b), notHeld: !!editionWith(b, 'reading') });
// Where a book stands for you, as a tag on the author's and series' lists.
export function meTag(b) {
  if (!S.me) return '';
  // Any edition of its work (F8).
  if (editionWith(b, 'reading')) return '<span class="badge held">Stai leggendo</span>';
  if (workReadBy(b)) return '<span class="badge read">Letto</span>';
  if (editionWith(b, 'toRead')) return '<span class="badge">Da leggere</span>';
  return '';
}
// An author's page: every book of theirs we have (co-written ones too), who
// has read them, and the ones we'd like to buy.
export function openAuthor(name, back) {
  const k = personKey(name);
  const p = peopleAll().get(k);
  const shown = p ? p.name : name;
  // Each work once, as the edition it's shown as (F8).
  const list = works(S.books.filter(byPerson(k))).sort((x, y) => x._s.localeCompare(y._s) || x._t.localeCompare(y._t));
  const mine = list.filter((b) => !away(b)),
    lent = list.filter(notOurs),
    left = list.filter((b) => gone(b) && !notOurs(b));
  const wishes = S.wish.filter(byPerson(k));
  const readers = MEMBERS.map((m) => m.name)
    .map((m) => [m, list.filter((b) => workReadBy(b, m)).length])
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
    body: `<div class="hello wish"><b>${esc(shown)}</b><p>${[plural(mine.length, 'libro', 'libri') + ' in casa', S.me ? plural(list.filter((b) => workReadBy(b)).length, 'letto', 'letti') + ' da te' : ''].filter(Boolean).join(' · ')}</p></div>
      ${readers.length ? `<p class="gh">Chi l'ha letto</p><div class="group">${readers.map(([m, n]) => `<button type="button" class="row plain go" data-member="${esc(m)}">${face(m, 28)}<span class="lbl">${esc(m)}</span><span class="rv">${plural(n, 'libro', 'libri')}</span>${ICON.chev}</button>`).join('')}</div>` : ''}
      ${sec(
        'In casa',
        mine.map((b) => rowHTML(b, sub(b), meOpts(b))),
      )}
      ${sec(
        'Letti, prestati da altri',
        lent.map((b) => rowHTML(b, sub(b), meOpts(b))),
      )}
      ${sec(
        'Non più in casa',
        left.map((b) => rowHTML(b, sub(b), meOpts(b))),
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
      <div class="group"><button type="button" class="row ic" data-asearch>${ICON.search}<span class="lbl">Cerca "${esc(surname(shown))}" in Libreria</span></button></div>`,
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
export function authorsAll() {
  const people = peopleAll(),
    count = new Map();
  for (const b of perWork(ours()))
    for (const n of new Set(authorsOf(b.author).map(personKey))) {
      if (!n || n === personKey(NO_AUTHOR)) continue;
      const c = count.get(n) || { n: 0, read: 0 };
      c.n++;
      if (workReadBy(b)) c.read++;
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
// A searchable list in sections; `extra` is shown under the search field (a
// sort switch). Returns the function that draws the list again.
function openIndex(title, placeholder, sections, bind, extra = '') {
  openModal({
    title,
    left: { label: 'Chiudi', fn: closeModal },
    body: `<div class="group isbn"><input id="ixQ" type="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"></div>${extra}<div id="ixList"></div>`,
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
  return draw;
}
const groupBy = (list, letter, row) => {
  const m = new Map();
  for (const x of list) {
    const L = letter(x);
    (m.get(L) || m.set(L, []).get(L)).push(row(x));
  }
  return [...m];
};
export function openAuthors() {
  const all = authorsAll();
  const me = () => openAuthors();
  // A–Z by surname, or the most books first (grouped "5 libri", "4 libri"…). Remembered.
  let by = LS.get('hl.authorsBy', 'az');
  const most = all.slice().sort((a, b) => b.n - a.n || 0); // authorsAll is A–Z already: a stable sort keeps it within a count
  const redraw = openIndex(
    'Autori',
    'Cerca un autore',
    (q) => {
      const t = fold(q).trim();
      const list = (by === 'n' ? most : all).filter((a) => !t || fold(a.name).includes(t));
      return groupBy(
        list,
        (a) => (by === 'n' ? plural(a.n, 'libro', 'libri') : initialOf(surname(a.name))),
        (a) =>
          `<button type="button" class="row plain go" data-author="${esc(a.name)}"><span>${esc(a.name)}</span><span class="rv">${plural(a.n, 'libro', 'libri')}${a.read ? ` · ${a.read} ${a.read === 1 ? 'letto' : 'letti'}` : ''}</span>${ICON.chev}</button>`,
      );
    },
    (e) => {
      const v = e.target.closest('#ixBy [data-v]')?.dataset.v;
      if (v && v !== by) {
        by = v;
        LS.set('hl.authorsBy', by);
        setSeg($('#ixBy'), by);
        return redraw();
      }
      const a = e.target.closest('[data-author]');
      if (a) openAuthor(a.dataset.author, me);
    },
    `<div class="ixby">${segHTML(
      'ixBy',
      [
        ['az', 'A–Z'],
        ['n', 'Più libri'],
      ],
      by,
      'Ordina gli autori',
    )}</div>`,
  );
}
export function openSeriesList() {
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
export function bindModalBooks(back) {
  modalBody().onclick = (e) => {
    const mr = e.target.closest('[data-member]');
    if (mr) return openMember(mr.dataset.member, back);
    const wr = e.target.closest('[data-wish]');
    const w = wr && S.wish.find((x) => x.id === wr.dataset.wish);
    if (w) return openWish(w, back);
    const r = e.target.closest('[data-id]');
    if (!r) return;
    const b = S.byId.get(r.dataset.id) || (r.dataset.loan && stubBook(S.loans.find((l) => l.id === r.dataset.loan)));
    if (b) closeModal().then(() => openDetail(b, null, undefined, back));
  };
}
