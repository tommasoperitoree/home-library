// Building blocks shared by the screens (cells, rows, notices), the tabs and the chrome around them.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { coverHTML } from './covers.js';
import { $, $$, esc, plural, RM, LS, ICON, face } from './ui.js';
import { S, statusOf, shelvesLabel, digitalOnly, heldByMe, holders, workReadBy } from './state.js';
import { setHTML, renderLib } from './libreria.js';
import { openChooser, renderIo } from './io.js';
import { renderLoans } from './prestiti.js';
import { renderFamily } from './famiglia.js';
import { D } from './book.js';
import { openConnect } from './check.js';
import { openSearch } from './search.js';

/* =====================================================================
   Building blocks
   ===================================================================== */

// Libreria's frame around a cover: dark grey when you have it, light grey when
// you've read it. It replaces the "Ce l'hai tu" caption there.
// Read: any edition of its work (F8).
const frameOf = (b) =>
  !S.me || S.loanOf.get(b.id)
    ? ''
    : heldByMe(b)
      ? ' fr-held'
      : b.readBy.includes(S.me) || workReadBy(b)
        ? ' fr-read'
        : '';
// Only you have it: the frame (or Stai leggendo) says so. Not "Tu e Mamma avete una copia".
const isMine = (b, st) => heldByMe(b) && holders(b).length === 1 && (st.k === 'held' || st.part);

// `plain`: the caption isn't the book's status, so it isn't coloured like one.
// `framed`: Libreria's frames instead of "Ce l'hai tu".
export function cellHTML(b, cap, plain, framed) {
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
        : st.part
          ? `<span class="badge">${esc(st.short)}</span>`
          : '',
    b.copies > 1 ? `<span class="badge">${b.copies} copie</span>` : '',
  ].join('');
}
export function rowHTML(b, sub, opts = {}) {
  const st = statusOf(b);
  // `notHeld`: "Ce l'hai tu" goes without saying (the book you're reading).
  const hideHeld = (opts.framed || opts.notHeld) && isMine(b, st);
  const badges = (opts.tag || '') + (opts.noBadges ? '' : badgesOf(b, hideHeld ? { k: '' } : st));
  const shelf =
    !opts.noShelf && b.shelves.length && st.k === 'shelf' ? `<span class="rs">${esc(shelvesLabel(b))}</span>` : '';
  return `<button type="button" class="row brow${opts.framed ? frameOf(b) : ''}${D.open?.id === b.id ? ' held' : ''}" data-id="${esc(b.id)}"${opts.loan ? ` data-loan="${esc(opts.loan)}"` : ''}><span class="cbox">${coverHTML(b, digitalOnly(b))}</span><span class="rt"><b>${esc(b.title)}</b>${sub === '' ? '' : `<span>${esc(sub ?? (b.author || 'Autore non indicato'))}</span>`}${shelf}${badges ? `<span class="badges">${badges}</span>` : ''}${opts.extra || ''}</span>${ICON.chev}</button>`;
}
export function stripHTML(id, title, items, cap) {
  if (!items.length) return '';
  return `<section class="shelf-s" id="${id}"><div class="shelf-h"><h2>${esc(title)}</h2></div><div class="strip">${items.map((x) => cellHTML(x.b || x, cap ? cap(x) : undefined)).join('')}</div></section>`;
}
// A newer app is out (api.onNewerVersion): said on every tab until it reloads.
const newerHTML = () =>
  S.newer
    ? '<p class="warn">C\'è una versione nuova dell\'app: si aggiorna quando la riapri. <button type="button" class="tb strong" data-reload>Aggiorna ora</button></p>'
    : '';
// Offline: try the sheet now rather than wait for the next attempt (js/app.js answers it).
const RETRY = '<button type="button" class="tb strong" data-retry>Riprova ora</button>';
export const notice = () =>
  newerHTML() +
  (api.demo
    ? '<p class="warn">Modalità prova: stai guardando una copia della libreria e le modifiche non vengono salvate.</p>'
    : api.pending() && S.offline
      ? `<p class="warn">${S.offline ? 'Sei offline o il foglio non risponde. ' : ''}${plural(api.pending(), 'modifica salvata', 'modifiche salvate')} sul telefono: ${api.pending() === 1 ? 'la invio' : 'le invio'} al foglio appena torna la connessione. ${RETRY}</p>`
      : S.offline
        ? `<p class="warn">Sei offline o il foglio non risponde: vedi l'ultima copia salvata. ${RETRY}</p>`
        : '');

/* =====================================================================
   Tabs and chrome
   ===================================================================== */

// Page titles (the tab bar keeps its short labels in index.html).
const TABS = { io: 'I miei libri', libreria: 'Libreria', prestiti: 'Prestiti', famiglia: 'Famiglia' };
let largeObs;

export function setTab(t, keepScroll) {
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
// 🔍 finds anything (search.js); Libreria's own field filters its grid.
$('#searchTab').onclick = () => openSearch();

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

export function renderAll() {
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
