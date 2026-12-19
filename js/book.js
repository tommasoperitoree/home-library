// A book's page, and taps on books anywhere in the views that open it.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { MEMBERS, SUBJECTS, subjectsOf, shelfShort, langLabel } from './family.js';
import { coverHTML, coverInner, clothOf, safeCover } from './covers.js';
import {
  $,
  $$,
  esc,
  plural,
  isPhone,
  RM,
  ICON,
  face,
  SPRING,
  EXIT,
  lock,
  unlock,
  todayISO,
  fmtDay,
  closeMenu,
  toast,
  tick,
} from './ui.js';
import {
  S,
  surname,
  authorsOf,
  personKey,
  byPerson,
  derive,
  stubBook,
  readOn,
  statusOf,
  shelvesLabel,
  ownFormats,
  digitalOnly,
  notOurs,
  gone,
  away,
  paperless,
  minCopies,
  homeOf,
  shelvesAll,
  pastOf,
  holders,
  heldByMe,
  freeShelves,
  editionsOf,
  workOf,
  works,
  shownOf,
  editionWith,
  workReadBy,
  workReadOn,
  OTHERS,
} from './state.js';
import {
  refresh,
  act,
  withId,
  undoPatch,
  undoRead,
  undoUnread,
  undoStart,
  undoStop,
  undoToRead,
  undoTake,
  undoPutBack,
  undoMove,
  undoAddCopy,
  undoRemoveCopy,
  undoGone,
  undoNotGone,
} from './sync.js';
import { cellHTML, setTab, renderAll } from './chrome.js';
import { openMember } from './famiglia.js';
import { renderLib, NO_AUTHOR } from './libreria.js';
import { chooserHTML, bindChooser, startedOn, sinceLabel, openSeries, openAuthor } from './io.js';
import { openBorrower } from './prestiti.js';
import { readForm, openEdit, openCoverPicker } from './add.js';
import { openConnect } from './check.js';

/* ---------- clicks on books anywhere in the views ---------- */
document.addEventListener('click', (e) => {
  const c = e.target.closest('.view [data-id]');
  if (!c) return;
  let b = S.byId.get(c.dataset.id) || (c.dataset.loan && stubBook(S.loans.find((x) => x.id === c.dataset.loan)));
  // A work's tile in Libreria (keyed by its main edition): the edition it's shown as (F8).
  if (b && c.closest('#libBody')) b = shownOf(b);
  if (b) openDetail(b, c);
});

/* =====================================================================
   The book page
   ===================================================================== */

// back: the page the book was opened from (an author, a series, a person), shown again when it's closed.
export const D = { open: null, anims: [], closing: false, mode: 'view', pending: null, after: null, back: null };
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

export async function openDetail(b, cell, mode, back) {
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
  D.back = back || null;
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

// Closed by the person (✕, the backdrop, a swipe down, Esc): back to the page
// it was opened from, if any. closeDetail alone (going somewhere else from
// the book) doesn't go back.
export async function dismissDetail() {
  if (!D.open || D.closing) return;
  const back = D.back;
  await closeDetail();
  if (back && !D.open) back();
}

export async function closeDetail(fade) {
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
  D.back = null;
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
export function refreshDetail() {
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
$('#dClose').onclick = () => dismissDetail();
scrim.onclick = () => dismissDetail();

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
  if (d.dy + project(vel) > d.H * 0.3) return dismissDetail();
  const cur = dsheet.style.transform,
    op = scrim.style.opacity;
  dsheet.style.transform = '';
  scrim.style.opacity = '';
  dsheet.animate([{ transform: cur }, { transform: 'none' }], { duration: SPRING.duration, easing: SPRING.easing });
  scrim.animate([{ opacity: op }, { opacity: 1 }], { duration: 240 });
}
$('#dHead').addEventListener('pointerup', endDrag);
$('#dHead').addEventListener('pointercancel', endDrag);

// A family member's face and words, opening their page; each shelf, opening Libreria on it.
const personLink = (n, label) =>
  `<button type="button" class="lk fl" data-member="${esc(n)}">${face(n, 22)}<span>${label}</span></button>`;
const shelfLinks = (b) =>
  b.shelves
    .map(
      (s, i) =>
        `<button type="button" class="lk" data-shelfgo="${esc(s)}">${esc(shelfShort(s) + ((b.perShelf?.[i] || 1) > 1 ? ` (${b.perShelf[i]})` : ''))}</button>`,
    )
    .join(', ');
const GONE_ICON = { Regalato: ICON.gift, Venduto: ICON.coin, Perso: ICON.ask };
const inforow = (k, v, raw) =>
  v ? `<div class="row plain"><span>${k}</span><span class="rv">${raw ? v : esc(v)}</span></div>` : '';

// kind: copy (a new copy, on another shelf), plus (a new copy, on any shelf),
// move (one copy, from D.pending.from), from (which copy moves), remove (which
// shelf loses one), putback / return.
function shelfPickerHTML(b, kind) {
  const p = D.pending || {};
  const title =
    {
      copy: paperless(b) ? 'In quale scaffale lo mettiamo?' : 'In quale scaffale va la nuova copia?',
      plus: 'In quale scaffale va la nuova copia?',
      place: 'In quale scaffale lo mettiamo?',
      from: 'Quale copia sposti?',
      remove: 'Da quale scaffale la togli?',
      move: b.shelves.length > 1 && p.from ? `Sposta la copia di ${esc(shelfShort(p.from))} in` : 'Sposta in',
    }[kind] || 'Dove lo rimetti?';
  const own = kind === 'from' || kind === 'remove';
  const list = own
    ? b.shelves
    : kind === 'copy' || kind === 'place'
      ? shelvesAll().filter((s) => !b.shelves.includes(s))
      : [...b.shelves, ...shelvesAll().filter((s) => !b.shelves.includes(s))];
  // The book's own shelves say how many copies they have.
  const n = (s) => (b.shelves.includes(s) ? b.perShelf[b.shelves.indexOf(s)] || 1 : 0);
  const mark = (s) =>
    (n(s) > 1 || (kind === 'remove' && n(s)) ? `<span class="rv">${plural(n(s), 'copia', 'copie')}</span>` : '') +
    (!own && kind !== 'copy' && n(s) ? ICON.check : '');
  return `<p class="gh">${title}</p><div class="group">${list.map((s) => `<button type="button" class="row plain go" data-shelf="${esc(s)}"><span class="lbl">${esc(s)}</span>${mark(s)}</button>`).join('')}
    ${own ? '' : '<form class="row" data-newshelf><input name="n" placeholder="Un altro scaffale…" autocomplete="off" class="inl"><button class="tb strong">Usa</button></form>'}</div>
    ${kind === 'remove' ? '<p class="foot">Ne conto una in meno lì; uno scaffale senza più copie esce dalla lista.</p>' : ''}
    ${kind === 'return' ? returnToHTML(b) : ''}
    <div class="group"><button type="button" class="row" data-act="back">Annulla</button></div>`;
}
// A book back from a loan goes on a shelf, or to someone in the family who keeps it.
const returnToHTML = (b) =>
  b.stub
    ? ''
    : `<div class="group"><button type="button" class="row ic" data-act="returnWho">${ICON.person}<span class="lbl">Non sullo scaffale: ce l'ha qualcuno di casa</span>${ICON.chev}</button></div>`;
// After adding a book with no shelf (the toast's button): its page, asking where it goes.
export function openPlace(b) {
  openDetail(b, null, 'shelf');
  D.pending = { kind: 'place' };
  renderInfo();
}

function infoHTML(b) {
  const st = statusOf(b),
    l = st.l;
  // Reading is per work (F8): read, reading or Da leggere in any of its editions.
  const mineRead = workReadBy(b);
  const myRead = (S.me && editionsOf(b).find((e) => readOn(e, S.me) === workReadOn(b, S.me))) || b;
  const rEd = editionWith(b, 'reading'),
    tEd = editionWith(b, 'toRead');
  const head = `${b.stub ? '<span class="badge">Non è nel catalogo</span>' : ''}<h2 id="dTitle">${esc(b.title)}</h2>
    ${
      b.author
        ? `<p class="dau">${authorsOf(b.author)
            .map((n) => `<button type="button" data-author="${esc(n)}">${esc(n)}</button>`)
            .join(', ')}</p>`
        : '<p class="dau none">Autore non indicato</p>'
    }
    <div class="dbadges">${b.series ? `<button type="button" class="badge series" data-act="series">${esc(b.series)}${b.seriesNo ? ' · ' + esc(b.seriesNo) : ''}</button>` : ''}${b.lang !== 'Italian' ? `<span class="badge">${esc(langLabel(b.lang))}</span>` : ''}${b.year ? `<span class="badge">${esc(b.year)}</span>` : ''}</div>`;
  // Who has it, as buttons: the borrower's loans, a family member's page, the books lent to us.
  const to =
    st.k === 'loan'
      ? ` data-borrower="${esc(l.borrowedBy)}"`
      : st.k === 'other'
        ? ` data-shelfgo="${esc(OTHERS)}"`
        : '';
  const status = `<${to ? 'button type="button"' : 'div'} class="status ${st.k}${st.late > 0 ? ' late' : ''}"${to}><span class="dotc"></span><span><b>${esc(st.text)}</b>${
    l
      ? `<small>${esc(l.lentBy ? `da ${l.lentBy} · ` : '')}dal ${fmtDay(l.date, true)}${l.due ? ` · rientro ${fmtDay(l.due, true)}` : ''}${st.late > 0 ? ` · in ritardo di ${plural(st.late, 'giorno', 'giorni')}` : ''}${l.notes ? ` · ${esc(l.notes)}` : ''}</small>`
      : st.k === 'held' && b.shelves.length
        ? `<small>Il suo posto è ${b.shelves.map((s) => esc(shelfShort(s))).join(' o ')}</small>`
        : ''
  }</span>${holders(b)
    .map(
      (n) =>
        `<span class="fbtn" role="button" tabindex="0" data-member="${esc(n)}" aria-label="${esc(n)}">${face(n, 30)}</span>`,
    )
    .join('')}${to ? ICON.chev + '</button>' : '</div>'}`;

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
      <p class="foot">Lo presta ${esc(S.me)}.</p><div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button><button class="bt fill">${ICON.loans}Presta</button></div></form>`
    );
  }
  if (D.mode === 'confirm') {
    const home = homeOf(b, backFrom(l));
    return (
      head +
      status +
      `<div class="group pad"><b>Rimetterlo in ${esc(home)}?</b></div><div class="btns"><button type="button" class="bt gray" data-act="otherShelf">Altro scaffale</button><button type="button" class="bt fill" data-act="confirmShelf">${ICON.shelf}Sì, lì</button></div>${D.pending?.kind === 'return' ? returnToHTML(b) : ''}<div class="group"><button type="button" class="row" data-act="back">Annulla</button></div>`
    );
  }
  if (D.mode === 'returnWho') {
    const home = homeOf(b, l);
    return (
      head +
      status +
      `<p class="gh">Chi lo tiene?</p><div class="faces">${MEMBERS.map((m) => `<button type="button" class="facebtn" data-act="returnTo" data-who="${esc(m.name)}">${face(m.name, 72)}<span>${esc(m.name)}</span></button>`).join('')}</div>
      <p class="foot">${home ? `Il suo posto resta ${esc(shelfShort(home))}: quando lo rimette a posto, torna lì.` : 'Quando lo rimette a posto sceglie lo scaffale.'}</p>
      <div class="group"><button type="button" class="row" data-act="back">Annulla</button></div>`
    );
  }
  if (D.mode === 'shelf') return head + status + shelfPickerHTML(b, D.pending?.kind);
  if (D.mode === 'take')
    return (
      head +
      status +
      `<p class="gh">Da dove lo prendi?</p><div class="group">${takeSources(b)
        .map(
          (s, i) =>
            `<button type="button" class="row plain" data-act="takeFrom" data-i="${i}"><span>${esc(s.label)}</span>${ICON.chev}</button>`,
        )
        .join('')}</div><div class="group"><button type="button" class="row" data-act="back">Annulla</button></div>`
    );
  if (D.mode === 'read') {
    const started = startedOn(rEd || b, S.me);
    return (
      head +
      `<p class="gh">Quando l'hai finito?</p><form id="readF"><div class="group form"><label class="row"><span>Finito il</span><input name="date" type="date" value="${todayISO()}"${started ? ` min="${started}"` : ''} max="${todayISO()}" required></label></div>${started ? `<p class="foot up">Iniziato il ${esc(fmtDay(started, true))}.</p>` : ''}
      <p class="foot">Lo segno come letto da ${esc(S.me)}.</p><div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button><button class="bt fill">${ICON.check}Segna letto</button></div></form>`
    );
  }
  if (D.mode === 'start') {
    const was = startedOn(rEd || b, S.me);
    return (
      head +
      `<p class="gh">${was ? "Quando l'hai iniziato?" : 'Da quando lo stai leggendo?'}</p><form id="startF"><div class="group form"><label class="row"><span>Iniziato il</span><input name="date" type="date" value="${was || todayISO()}" max="${todayISO()}" required></label></div>${
        // Paper or digital, and which shelf: asked when there's a choice.
        !was && readChoices(b).length > 1
          ? `<p class="gh">Quale copia leggi?</p><div class="group form">${readChoices(b)
              .map(
                (c) =>
                  `<label class="row choice"><span>${esc(c.label)}</span><input type="radio" name="copy" value="${esc(c.v)}" required></label>`,
              )
              .join('')}</div>`
          : ''
      }
      <p class="foot">Lo segno tra i libri che ${esc(S.me)} sta leggendo.</p><div class="btns"><button type="button" class="bt gray" data-act="back">Annulla</button><button class="bt fill">${was ? 'Salva' : ICON.book + 'Inizio a leggerlo'}</button></div></form>`
    );
  }
  if (D.mode === 'gone') {
    return (
      head +
      `<p class="gh">Perché non è più in casa?</p><div class="group">${api.GONE_REASONS.map((r) => `<button type="button" class="row ic" data-act="goneAs" data-reason="${esc(r)}">${GONE_ICON[r] || ICON.box}<span class="lbl">${esc(r)}</span></button>`).join('')}</div>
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

  // What happens to the copy, as tiles beside your reading: who has it, lending it.
  const tile = (a, icon, label, extra = '', sub = '') =>
    `<button type="button" data-act="${a}"${extra}>${icon}<span>${label}</span>${sub ? `<small>${sub}</small>` : ''}</button>`;
  const acts = [];
  if (!b.stub) {
    if (st.k === 'loan') acts.push(tile('return', ICON.back, 'Segna restituito'));
    else {
      // Your copy, then anyone else's, back on its shelf.
      const who = holders(b);
      if (heldByMe(b)) acts.push(tile('putback', ICON.shelf, 'Rimetti a posto'));
      for (const n of who.filter((x) => x !== S.me))
        acts.push(
          tile(
            'putback',
            ICON.shelf,
            'Rimetti a posto',
            ` data-who="${esc(n)}"`,
            who.length === 1 ? '' : `di ${esc(n)}`,
          ),
        );
      // A digital-only book, or one lent to us, isn't ours to take or lend.
      if (!paperless(b)) {
        if (!heldByMe(b) && takeSources(b).length) acts.push(tile('take', ICON.take, 'Lo prendo io'));
        acts.push(tile('lend', ICON.loans, 'Presta'));
      }
    }
  } else if (l) acts.push(tile('return', ICON.back, 'Segna restituito'));

  // Other books by each of its authors (the first two), co-written ones too.
  const shownOther = new Set(editionsOf(b).map((x) => x.id));
  const sameAuthor = b.stub
    ? []
    : authorsOf(b.author)
        .filter((n) => personKey(n) !== personKey(NO_AUTHOR))
        .slice(0, 2)
        .map((n) => {
          const list = works(
            S.books.filter(
              (x) => !shownOther.has(x.id) && byPerson(personKey(n))(x) && (!b.series || x.series !== b.series),
            ),
          ).sort((x, y) => x._s.localeCompare(y._s) || x._t.localeCompare(y._t));
          list.forEach((x) => editionsOf(x).forEach((e) => shownOther.add(e.id)));
          return { n, list };
        })
        .filter((x) => x.list.length);
  const sameSeries = b.series
    ? works(S.books.filter((x) => workOf(x) !== workOf(b) && x.series === b.series)).sort((x, y) =>
        x._s.localeCompare(y._s),
      )
    : [];
  const readers = b.readBy.length
    ? `<span class="faces-inl">${b.readBy.map((n) => personLink(n, `${esc(n)}${readOn(b, n) ? ' · ' + esc(fmtDay(readOn(b, n))) : ''}`)).join('')}</span>`
    : '';
  const subs = subjectsOf(b);
  const subjects = b.stub
    ? ''
    : `<p class="gh">Argomenti</p><div class="chips wrap">${subs.map((x) => `<button type="button" class="chip t" data-subj="${esc(x)}">${esc(x)}</button>`).join('')}${api.canWrite() ? `<button type="button" class="chip t add" data-act="subj">${subs.length ? 'Modifica' : 'Aggiungi argomenti'}</button>` : subs.length ? '' : '<span class="foot">Nessuno</span>'}</div>`;
  // Who had it before (F2): each name opens what that person has had.
  const past = b.stub ? [] : pastOf(b);
  const pastHTML = past.length
    ? `<p class="gh">Prestiti passati</p><div class="group">${past.map((l) => `<button type="button" class="row" data-borrower="${esc(l.borrowedBy)}"><span>${esc(l.borrowedBy)}</span><span class="rv">${esc(`${fmtDay(l.date) || '—'} → ${fmtDay(l.returned)}`)}</span></button>`).join('')}</div>`
    : '';
  // The book itself, then where it stands, then taking it out of the library.
  const row = (a, icon, label, cls = '') =>
    `<button type="button" class="row ic${cls}" data-act="${a}">${icon}<span class="lbl">${label}</span></button>`;
  const tools = b.stub
    ? ''
    : `<div class="tools"><div class="group">${row('edit', ICON.pencil, 'Modifica i dati')}${row('cover', ICON.photo, safeCover(b.cover) ? 'Cambia copertina' : 'Cerca la copertina')}</div>
    <div class="group">${
      notOurs(b)
        ? row('copy', ICON.shelf, "L'abbiamo comprato: scegli lo scaffale") +
          (gone(b)
            ? row('notGone', ICON.book, "Ce l'abbiamo ancora")
            : row('giveBack', ICON.back, "L'abbiamo restituito"))
        : gone(b)
          ? row('copy', ICON.shelf, 'È tornato: scegli lo scaffale')
          : digitalOnly(b)
            ? row('copy', ICON.copy, "Ce l'abbiamo anche di carta: scegli lo scaffale")
            : row('move', ICON.shelf, 'Cambia scaffale') + row('copy', ICON.copy, 'Nuova copia altrove')
    }</div>
    <div class="group">${away(b) || S.loanOf.has(b.id) ? '' : row('gone', ICON.box, 'Non è più nostro…')}${row('del', ICON.trash, 'Rimuovi', ' red')}</div></div>`;
  const info = b.stub
    ? ''
    : `<div class="group">
      ${paperless(b) ? '' : inforow(b.shelves.length > 1 ? 'Scaffali' : 'Scaffale', shelfLinks(b) || 'Nessuno', !!b.shelves.length)}
      ${paperless(b) ? '' : `<div class="row plain"><span>Copie</span><span class="stepper"><button type="button" data-act="minus" aria-label="Una copia in meno"${b.copies <= minCopies(b) ? ' disabled' : ''}>−</button><output>${b.copies}</output><button type="button" data-act="plus" aria-label="Una copia in più">+</button></span></div>`}
      ${inforow('Digitale', ownFormats(b).join(', '))}${notOurs(b) ? inforow('Prestato da', `<button type="button" class="lk" data-shelfgo="${esc(OTHERS)}">${esc(b.borrowedFrom || 'Non si sa')}</button>`, true) : ''}
      ${inforow(
        'Sta leggendo',
        Object.keys(b.reading || {}).length
          ? `<span class="faces-inl">${Object.keys(b.reading)
              .map((n) => personLink(n, esc(n)))
              .join('')}</span>`
          : '',
        true,
      )}${inforow('Letto da', readers, true)}${inforow('Editore', b.publisher)}${inforow('Anno', b.year)}${inforow('Lingua', langLabel(b.lang))}${inforow('ISBN', b.isbn)}${inforow('Soggetti', subs.length ? '' : b.subjects)}${inforow('Note', b.notes)}${inforow('Aggiunto', fmtDay(b.added, true))}
    </div>
    ${subjects}
    ${pastHTML}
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
    ${tools}`;
  // Your reading of it: on your list, open on your nightstand, finished. Tap again to undo.
  const mineNow = !!rEd,
    mineNext = !!tEd;
  const other = (x) => (x && x !== b ? ` (${editionName(x)})` : '');
  const rnote = !S.me
    ? 'Scegli chi sei per segnare le tue letture.'
    : mineNow
      ? `Lo stai leggendo${other(rEd)}${startedOn(rEd, S.me) ? ' ' + sinceLabel(startedOn(rEd, S.me)) : ''}${mineRead ? ` · l'hai già letto${workReadOn(b, S.me) ? ' il ' + fmtDay(workReadOn(b, S.me), true) : ''}` : ''}.`
      : mineRead
        ? `Letto da te${other(myRead)}${workReadOn(b, S.me) ? ' il ' + fmtDay(workReadOn(b, S.me), true) : ''}.`
        : mineNext
          ? `Nella tua lista Da leggere${other(tEd)}${tEd.toRead[S.me] ? ' dal ' + fmtDay(tEd.toRead[S.me]) : ''}.`
          : '';
  // One group of tiles: your reading (pressed when it's so), then what to do with the copy.
  // On a six-column grid: reading three across; copy tiles two, one or three across.
  const reading = b.stub
    ? ''
    : `<button type="button" data-act="toread" aria-pressed="${!!mineNext}">${ICON.plus}<span>Da leggere</span></button>
      <button type="button" data-act="reading" aria-pressed="${!!mineNow}">${ICON.book}<span>Sto leggendo</span></button>
      <button type="button" data-act="read" aria-pressed="${!!mineRead}">${ICON.check}<span>Letto</span></button>`;
  const span = acts.length === 1 ? ' w6' : acts.length === 2 ? ' w3' : '';
  const tiles =
    reading || acts.length
      ? `<div class="rstate${span}" role="group" aria-label="Il libro e te">${reading}${acts.join('')}</div>${
          rnote && !b.stub
            ? `<p class="foot rnote">${esc(rnote)}${mineNow ? ' <button type="button" class="linkbtn" data-act="startDate">Cambia data</button>' : ''}</p>`
            : ''
        }`
      : '';
  const writeBox = api.canWrite()
    ? tiles
    : S.offline
      ? '<p class="warn">Sei offline: le modifiche tornano disponibili quando il foglio risponde.</p>'
      : `<div class="group"><button type="button" class="row ic" data-act="connect">${ICON.link}<span class="lbl">Collega questo dispositivo per modificare</span></button></div>`;
  return head + status + editionsHTML(b) + writeBox + info;
}

// The editions of its work in the house (F8), when it has two or more: each
// with its cover, publisher, year, ISBN, shelves and copies, who has it or its
// loan; tapping one shows that edition, and every action acts on it alone.
const editionName = (x) => [x.publisher, x.year].filter(Boolean).join(' ') || x.isbn || 'altra edizione';
function editionsHTML(b) {
  const eds = editionsOf(b);
  if (eds.length < 2 || D.mode !== 'view') return '';
  const where = (x) => {
    const l = S.loanOf.get(x.id);
    if (l) return `in prestito a ${l.borrowedBy}`;
    if (gone(x)) return 'non più in casa';
    const who = holders(x);
    return [shelvesLabel(x) || ownFormats(x).join(', '), who.length ? `con ${who.join(', ')}` : '']
      .filter(Boolean)
      .join(' · ');
  };
  return `<p class="gh">Edizioni in casa · ${eds.length}</p><div class="group editions">${eds
    .map(
      (x) =>
        `<button type="button" class="row brow ed${x.id === b.id ? ' this' : ''}" data-edition="${esc(x.id)}"${x.id === b.id ? ' aria-current="true"' : ''}><span class="cbox">${coverHTML(x, digitalOnly(x))}</span><span class="rt"><b>${esc([x.publisher, x.year].filter(Boolean).join(' · ') || x.title)}</b><span>${esc(where(x))}</span>${x.isbn ? `<span class="rs">ISBN ${esc(x.isbn)}</span>` : ''}</span>${x.id === b.id ? '<span class="badge held">Questa</span>' : ICON.chev}</button>`,
    )
    .join('')}</div>`;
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
      // Already reading the work (maybe another edition of it): only the day changes, on that edition.
      const again = editionWith(b, 'reading');
      try {
        if (again)
          await act(
            'setReading',
            withId(again, { member: S.me, on: true, date: sf.date.value }),
            'Data di inizio cambiata',
            undoStart(again),
          );
        else await startReading(b, sf.date.value || todayISO(), sf.copy?.value);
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
        // Finishing the work: the edition being read, if it's another one.
        const e = editionWith(b, 'reading') || b;
        await act(
          'setRead',
          withId(e, { member: S.me, read: true, date: rf.date.value || todayISO() }),
          'Segnato come letto',
          undoRead(e),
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

// Back from a loan, straight into a family member's hands: the loan closes, the copy is
// counted home (on its shelf, if it has one) and that person has it, as "Lo prendo io".
async function returnTo(b, l, who) {
  if (!l || !who) return refreshDetail();
  const home = homeOf(b, l);
  D.mode = 'view';
  D.pending = null;
  try {
    await act('returnBook', {
      loanId: l.id,
      id: b.bookId || undefined,
      title: b.title,
      ...(home ? { library: home, from: l.shelf || undefined } : {}),
    });
    S.loans = S.loans.filter((x) => x.id !== l.id);
    S.past = [{ ...l, returned: todayISO() }, ...(S.past || [])];
    derive();
    api.saveCache(S);
    const nb = S.byId.get(b.id) || b;
    await act(
      'setHeldBy',
      withId(nb, { member: who, on: true, from: home }),
      who === S.me ? "Restituito · ce l'hai tu" : `Restituito · ce l'ha ${who}`,
    );
  } catch {
    /* already reported */
  }
  refreshDetail();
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
      S.past = [{ ...l, returned: todayISO() }, ...(S.past || [])];
      derive();
      api.saveCache(S);
      renderAll();
      if (b.stub) {
        const nb = S.books.find((x) => x.title === b.title);
        if (nb) D.open = { id: nb.id, b: nb };
      }
    } else if (p.kind === 'putback') {
      // Back elsewhere than where it came from: the copy moves (a shelf not known: only to a new one).
      const moved = p.from ? shelf !== p.from : !b.shelves.includes(shelf);
      await act(
        'setHeldBy',
        withId(b, {
          member: p.who || S.me,
          on: false,
          ...(moved ? { library: shelf, from: p.from || undefined } : {}),
        }),
        `Rimesso in ${shelfShort(shelf)}`,
        moved ? undefined : undoPutBack(b, p.who || S.me, shelf),
      );
    } else if (p.kind === 'copy' || p.kind === 'plus')
      await act(
        'addCopyToShelf',
        { ...withId(b), isbn: b.isbn, library: shelf, __id: undefined },
        notOurs(b)
          ? `Ora è nostro · in ${shelfShort(shelf)}`
          : gone(b)
            ? `È tornato · in ${shelfShort(shelf)}`
            : `Una copia in più in ${shelfShort(shelf)}`,
        notOurs(b) || gone(b) || !b.shelves.length ? undefined : undoAddCopy(b, shelf),
      );
    else if (p.kind === 'remove')
      await act(
        'removeShelf',
        withId(b, { library: shelf }),
        (b.perShelf[b.shelves.indexOf(shelf)] || 1) > 1
          ? `Una copia in meno in ${shelfShort(shelf)}`
          : `Una copia in meno: non più in ${shelfShort(shelf)}`,
        undoRemoveCopy(b, shelf),
      );
    else if (p.kind === 'place')
      await act('setLibrary', withId(b, { library: shelf }), `Messo in ${shelfShort(shelf)}`);
    else
      await act(
        'setLibrary',
        withId(b, { library: shelf, from: p.from || b.shelf || undefined }),
        `Spostato in ${shelfShort(shelf)}`,
        undoMove(b, p.from || b.shelf, shelf),
      );
  } catch {
    /* already reported */
  }
  refreshDetail();
}

// A face inside the status card is a span (no button in a button): keys press it too.
dInfo.addEventListener('keydown', (e) => {
  const f = (e.key === 'Enter' || e.key === ' ') && e.target.closest('.fbtn');
  if (f) {
    e.preventDefault();
    f.click();
  }
});
dInfo.addEventListener('click', async (e) => {
  const ed = e.target.closest('[data-edition]');
  if (ed) {
    const nb = S.byId.get(ed.dataset.edition);
    if (nb && nb.id !== D.open?.id) openDetail(nb);
    return;
  }
  const strip = e.target.closest('.strip [data-id]');
  if (strip) {
    const nb = S.byId.get(strip.dataset.id);
    if (nb) openDetail(nb);
    return;
  }
  const mem = e.target.closest('[data-member]');
  if (mem) {
    await closeDetail(true);
    return openMember(mem.dataset.member);
  }
  const sg = e.target.closest('[data-shelfgo]');
  if (sg) {
    await closeDetail(true);
    S.q = '';
    S.langF = '';
    S.avail = 'all';
    S.subjF = '';
    S.shelfF = sg.dataset.shelfgo;
    if ($('#q')) $('#q').value = '';
    return setTab('libreria');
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
  const bw = e.target.closest('[data-borrower]');
  if (bw) {
    await closeDetail(true);
    return openBorrower(bw.dataset.borrower);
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
  if (a === 'take')
    return needMe(() => {
      const src = takeSources(b);
      if (src.length === 1) return takeCopy(b, src[0]);
      setMode('take');
    });
  if (a === 'takeFrom') {
    const s = takeSources(b)[+t.dataset.i];
    D.mode = 'view';
    return s ? takeCopy(b, s) : refreshDetail();
  }
  if (a === 'lend')
    return needMe(() => {
      setMode('lend');
      setTimeout(() => $('#lendWho')?.focus(), 40);
    });
  if (a === 'putback') {
    const who = t.dataset.who || S.me;
    if (!who) return needMe(() => {});
    D.pending = { kind: 'putback', who, from: b.held.find((x) => x.by === who)?.from || '' };
    return setMode(homeOf(b, backFrom(null)) ? 'confirm' : 'shelf');
  }
  if (a === 'return') {
    D.pending = { kind: 'return' };
    return setMode(homeOf(b, l) ? 'confirm' : 'shelf');
  }
  if (a === 'confirmShelf') return chooseShelf(homeOf(b, backFrom(l)));
  if (a === 'returnWho') return setMode('returnWho');
  if (a === 'returnTo') return returnTo(b, l, t.dataset.who);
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
    // Undone on any edition: the script takes away the reads of every edition of the work.
    if (workReadBy(b))
      return act('setRead', withId(b, { member: S.me, read: false }), 'Tolto dai letti', undoUnread(b)).catch(() => {});
    return needMe(() => setMode('read'));
  }
  if (a === 'toread')
    return needMe(async () => {
      // On the list as any edition of the work: off it, on that edition.
      const listed = editionWith(b, 'toRead'),
        on = !listed;
      // On the list again means not reading it now.
      const now = editionWith(b, 'reading');
      const back = undoToRead(listed || b, on); // before the first write changes the book
      if (on && now) await act('setReading', withId(now, { member: S.me, on: false })).catch(() => {});
      return act(
        'setToRead',
        withId(listed || b, { member: S.me, on }),
        on ? 'Aggiunto a Da leggere' : 'Tolto dalla lista Da leggere',
        back,
      ).catch(() => {});
    });
  if (a === 'reading')
    return needMe(() => {
      const now = editionWith(b, 'reading');
      if (now)
        return act(
          'setReading',
          withId(now, { member: S.me, on: false }),
          'Tolto da Sto leggendo',
          undoStop(now),
        ).catch(() => {});
      return setMode('start');
    });
  if (a === 'startDate') return needMe(() => setMode('start'));
  if (a === 'subj') return setMode('subj');
  if (a === 'saveSubj') {
    const picked = $$('#subjPick [aria-pressed="true"]').map((x) => x.dataset.ps);
    D.mode = 'view';
    if (picked.join(', ') === subjectsOf(b).join(', ')) return refreshDetail();
    const patch = { subjects: picked.join(', ') };
    return act('updateBook', withId(b, { patch }), 'Argomenti salvati', undoPatch(b, patch)).catch(() =>
      refreshDetail(),
    );
  }
  // A difference, not a number: two people pressing + at once add up.
  if (a === 'minus' || a === 'plus') {
    if (a === 'minus' && b.copies <= minCopies(b)) return;
    // On more than one shelf: which one gets the copy, or loses it.
    if (b.shelves.length > 1) {
      D.pending = { kind: a === 'plus' ? 'plus' : 'remove' };
      return setMode('shelf');
    }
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
      undoGone(b),
    )
      .catch(() => {})
      .finally(refreshDetail);
  }
  if (a === 'notGone')
    return act('markGone', withId(b, { reason: '' }), 'Di nuovo tra i prestati da altri', undoNotGone(b)).catch(
      () => {},
    );
  if (a === 'del') {
    if (l) return toast('Il libro è in prestito: segna prima la restituzione', 3600);
    if (!t.dataset.armed) {
      // Removing also erases its reads, Sto leggendo and Da leggere (they point at its BookID): say whose.
      const who = [...new Set([...b.readBy, ...Object.keys(b.reading), ...Object.keys(b.toRead)])];
      const list = who.length > 1 ? who.slice(0, -1).join(', ') + ' e ' + who[who.length - 1] : who[0];
      t.dataset.armed = '1';
      t.querySelector('.lbl').textContent = who.length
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

/* ---------- copies: taking one, reading one ---------- */
// Where a copy for you can come from: a shelf with one still on it, or else
// someone who has one (it passes to you). [{ from | takeFrom, label }]
function takeSources(b) {
  const free = freeShelves(b).map((f) => ({ from: f.shelf, label: f.shelf || 'Dallo scaffale' }));
  if (free.length) return free;
  return holders(b)
    .filter((n) => n !== S.me)
    .map((n) => ({ takeFrom: n, label: `Da ${n}` }));
}
const takeCopy = (b, s) =>
  act(
    'setHeldBy',
    withId(S.byId.get(b.id) || b, {
      member: S.me,
      on: true,
      ...(s.takeFrom ? { takeFrom: s.takeFrom } : { from: s.from }),
    }),
    "Ce l'hai tu",
    undoTake(b, s),
  ).catch(() => {});
// Where "Rimetti a posto" offers first: the shelf the copy came from.
const backFrom = (l) => (D.pending?.kind === 'putback' ? { shelf: D.pending.from } : l);

// How you can read it: your paper copy, one from a shelf, or a digital one.
// [{ v: 'mine' | 'shelf:<shelf>' | 'fmt:<format>', label }]
function readChoices(b) {
  const out = heldByMe(b)
    ? [{ v: 'mine', label: 'La copia di carta che hai' }]
    : freeShelves(b).map((f) => ({ v: 'shelf:' + f.shelf, label: f.shelf ? `Di carta, da ${f.shelf}` : 'Di carta' }));
  for (const f of ownFormats(b)) out.push({ v: 'fmt:' + f, label: `Su ${f}` });
  return out;
}
/** Starting it asks which copy (paper or digital, which shelf). */
export const asksWhichCopy = (b) => readChoices(b).length > 1;

// Sto leggendo, from the book's page or Io's next-up card. A paper copy from a
// shelf comes off it with you, as "Lo prendo io" would: Con te, and Rimetti a
// posto when you're done. `choice` is readChoices' v; without it, the only
// way there is (a copy on a single shelf is taken, nothing else).
export async function startReading(b, date, choice) {
  const only = readChoices(b);
  const c = choice ?? (only.length === 1 ? only[0].v : '');
  const take = c.startsWith('shelf:') ? c.slice(6) : null;
  // Annulla takes back both: the copy goes back on its shelf.
  const back = [...(take !== null ? undoTake(b, { from: take }) : []), ...undoStart(b)];
  await act(
    'setReading',
    withId(b, { member: S.me, on: true, ...(date ? { date } : {}) }),
    take !== null ? undefined : 'Buona lettura!',
    take !== null ? undefined : back,
  );
  // The book as it is now: the first write may have replaced it.
  if (take !== null)
    await act(
      'setHeldBy',
      withId(S.byId.get(b.id) || b, { member: S.me, on: true, from: take }),
      "Buona lettura! Ce l'hai tu",
      back,
    );
}

export function searchFor(text) {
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
