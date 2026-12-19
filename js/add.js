// Adding books: the shelf, ISBN search, the form, duplicates.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { LANGUAGES, MEMBERS, SUBJECTS, subjectsOf, shelfShort } from './family.js';
import { coverHTML, safeCover, loadPhoto, cropPhoto, freePhoto, findCover, coverChoices } from './covers.js';
import * as scanner from './scanner.js';
import {
  $,
  $$,
  esc,
  fold,
  plural,
  LS,
  ICON,
  todayISO,
  segHTML,
  setSeg,
  openModal,
  setModal,
  closeModal,
  modalBody,
  toast,
  tick,
} from './ui.js';
import {
  S,
  authorFieldHTML,
  authorHintHTML,
  bindAuthorHint,
  derive,
  mergeBook,
  ref,
  shelvesLabel,
  NOT_OURS,
  OTHERS,
  ownFormats,
  notOurs,
  shelvesAll,
  editionsOf,
  workOf,
  works,
  away,
  sameWorkAs,
  paperless,
} from './state.js';
import { act, humanError, withId, runUndo, undoPatch, undoCover, undoLink, undoUnlink, whenOnSheet } from './sync.js';
import { renderAll } from './chrome.js';
import { openWishAdd } from './wishlist.js';
import { refreshDetail, openDetail, openPlace } from './book.js';
import { spokenDigits, stopDictation, toggleDictation, openScan, openScanOnce } from './add-scan.js';
import { openConnect } from './check.js';

/* =====================================================================
   Adding books
   ===================================================================== */

const LANG_OPTIONS = (cur) =>
  Object.entries(LANGUAGES)
    .map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`)
    .join('');
const shelfOptions = (cur) =>
  `<option value="">Scegli…</option>${shelvesAll()
    .map((s) => `<option value="${esc(s)}"${s === cur ? ' selected' : ''}>${esc(s)}</option>`)
    .join(
      '',
    )}<optgroup label="Digitale">${api.FORMATS.map((f) => `<option value="fmt:${esc(f)}"${'fmt:' + f === cur ? ' selected' : ''}>${esc(f)}</option>`).join('')}</optgroup><optgroup label="Non nostro"><option value="${OTHERS}"${cur === OTHERS ? ' selected' : ''}>Da altri · prestato a noi</option></optgroup>`;
// The add sheet's "Scaffale" can be a digital format instead ('fmt:Kindle').
export const placeOf = (v) =>
  String(v || '').startsWith('fmt:') ? { shelf: '', format: v.slice(4) } : { shelf: v || '', format: '' };
export const rememberShelf = (s) => {
  S.addShelf = s;
  LS.set('hl.addShelf', s);
};
export const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

export function openAdd() {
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
      <div class="group"><button type="button" class="row ic" id="goManual">${ICON.pencil}<span class="lbl">Senza ISBN: inserisci a mano</span></button></div>
      <p class="gh">Da comprare</p>
      <div class="group"><button type="button" class="row ic" id="goWish">${ICON.gift}<span class="lbl">Un libro che vorremmo: link Amazon o titolo</span></button></div>`,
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
        : v
          ? 'I libri che aggiungi adesso vanno in questo scaffale (o, per Kindle, Apple Books…, nella libreria digitale).'
          : "Ogni libro va su uno scaffale o in mano a qualcuno di casa: per scansionare scegli lo scaffale; con l'ISBN lo scegli nella scheda.";
  };
  digitalPick();
  $('#addShelfSel').onchange = (e) => {
    rememberShelf(e.target.value);
    digitalPick();
  };
  $('#goScan').onclick = () => {
    const v = $('#addShelfSel').value;
    // The scanner adds each book at once: it needs a shelf to put them on.
    if (!v) {
      $('#addShelfSel').focus();
      tick(false);
      return toast('Scegli prima lo scaffale dove vanno i libri', 3600);
    }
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
export const isbnErr = (m) => {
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

export async function findIsbn(isbn, opts) {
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
  return `<div class="rvcov"><button type="button" class="cbox" id="fCov" aria-label="Scegli la copertina">${coverHTML(b)}</button><span class="covbtns"><button type="button" class="tb" id="fCovBtn">Scegli la copertina</button>${opts.reading ? `<label class="tb" id="fPhoto">${ICON.cam}Fotografala<input type="file" accept="image/*" hidden></label>` : ''}</span><input type="hidden" name="cover" value="${val('cover')}"></div>
    <div id="covPick"></div>
    <div class="group form">${row(FIELDS[0])}${authorFieldHTML(b.author)}</div>${authorHintHTML()}
    ${shelfChipsHTML(b.shelves || api.splitShelves(b.shelf))}
    ${opts.reading ? holderChipsHTML() : ''}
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
// Adding a book: someone in the family may have it in hand (as "Lo prendo io"), instead of
// or as well as a shelf. One person, or nobody.
function holderChipsHTML() {
  return `<p class="gh">Ce l'ha qualcuno di casa?</p><div class="chips wrap" data-holders>${MEMBERS.map((m) => `<button type="button" class="chip t" data-fho="${esc(m.name)}" aria-pressed="false">${esc(m.name)}</button>`).join('')}</div>
    <input type="hidden" name="holder" value="">`;
}
// Digital copies we own: none, or any of Kindle, Apple Books, eBook, Audiolibro;
// or "Da altri": not ours, someone lent it to us.
function formatChipsHTML(cur) {
  const all = [...api.FORMATS, ...cur.filter((f) => !api.FORMATS.includes(f) && f !== NOT_OURS), NOT_OURS];
  return `<p class="gh">Digitale · se lo abbiamo anche (o solo) in digitale; Da altri se non è nostro</p><div class="chips wrap" data-formats>${all.map((f) => `<button type="button" class="chip t" data-ffm="${esc(f)}" aria-pressed="${cur.includes(f)}">${esc(f)}</button>`).join('')}</div>
    <input type="hidden" name="format" value="${esc(cur.join(', '))}">`;
}
export const readForm = (root) =>
  Object.fromEntries($$('input[name],select[name]', root).map((i) => [i.name, i.value.trim()]));
// `cover`: { photo() the photo taken, or null; picked() a web cover was picked instead }.
function bindForm(f, base, cover = {}) {
  const preview = () => {
    const v = readForm(f);
    const p = cover.photo?.();
    if (p) showPhoto($('#fCov', f), { ...base, ...v }, p);
    else $('#fCov', f).innerHTML = coverHTML({ ...base, ...v });
  };
  ['title', 'author'].forEach((k) => f.elements[k].addEventListener('input', preview));
  bindAuthorHint(f);
  const pick = () =>
    coverPickerInto(
      $('#covPick', f),
      () => ({ ...base, ...readForm(f) }),
      (url) => {
        f.elements.cover.value = url;
        cover.picked?.();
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
  const ho = $('[data-holders]', f);
  if (ho)
    ho.onclick = (e) => {
      const c = e.target.closest('[data-fho]');
      if (!c) return;
      const on = c.getAttribute('aria-pressed') !== 'true';
      $$('[data-fho]', ho).forEach((x) => x.setAttribute('aria-pressed', String(x === c && on)));
      f.elements.holder.value = on ? c.dataset.fho : '';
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

export function openReview(base, how, dup = [], opts = {}) {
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
  // Another edition of a book we have (F8)? Asked above the form; null until a person says.
  let edition = opts.editionOf !== undefined ? opts.editionOf : null;
  const header = {
    title: how === 'review' ? 'Da completare' : how ? 'Nuovo libro' : 'Inserisci a mano',
    left: { label: 'Indietro', fn: back },
    right: { label: 'Aggiungi', strong: true, fn: () => $('#revF').requestSubmit() },
  };
  // A photo of the cover (any book: one no catalogue has a cover for, a different edition…),
  // sent once the book is on the sheet.
  let photo = null,
    shot = null,
    cut = null;
  openModal({
    ...header,
    onClose: () => freePhoto(shot),
    body: `<div id="revMain">${dupHtml}<div id="edAsk"></div>${note ? `<p class="lead">${note}</p>` : ''}<form id="revF">${formHTML(base, { reading: true })}<p class="ferr" id="revErr" hidden></p><button class="bt fill wide">${ICON.plus}Aggiungi alla libreria</button></form>
      ${how === 'review' ? `<div class="group"><button type="button" class="row ic red" id="revDrop">${ICON.trash}<span class="lbl">Non è un libro da tenere: togli dalla lista</span></button></div>` : ''}</div><div id="revCrop" hidden></div>`,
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
  bindForm(f, base, {
    photo: () => photo,
    picked: () => (photo = null),
  });
  const crop = () =>
    cropInto(
      $('#revMain'),
      $('#revCrop'),
      shot,
      cut,
      () => setModal(header),
      (q, url) => {
        cut = q;
        photo = url;
        f.elements.cover.value = '';
        $$('#covPick .pick', f).forEach((x) => x.classList.remove('on'));
        showPhoto($('#fCov', f), { ...base, ...readForm(f) }, photo);
      },
    );
  $('#fPhoto input', f).onchange = async (e) => {
    const im = await readPhoto(e);
    if (!im) return;
    freePhoto(shot);
    shot = im;
    cut = null;
    crop();
  };
  if (!base.title) setTimeout(() => f.elements.title.focus(), 60);
  // The works this book may be another edition of: same title, author and language, another ISBN.
  const candidates = (v) => {
    const isbn = scanner.normIsbn(v.isbn) || v.isbn;
    const fmts = api.splitShelves(v.format);
    if (!v.title || !isbn || (fmts.includes(NOT_OURS) && !api.splitShelves(v.shelf).length)) return [];
    if (S.books.some((b) => scanner.normIsbn(b.isbn) === isbn)) return []; // the same book: a copy more
    return sameWorkAs({ title: v.title, author: v.author, lang: v.lang, isbn, seriesNo: v.seriesNo });
  };
  const askEdition = (list) => {
    const box = $('#edAsk');
    if (!list.length) return (box.innerHTML = '');
    const w = list[0],
      picked = edition && list.find((x) => editionsOf(x).some((e) => e.bookId === edition));
    box.innerHTML =
      edition === null
        ? `<div class="group pad edask"><b>Un'altra edizione di «${esc(w.title)}»?</b><p class="foot">${esc([w.publisher, w.year, shelvesLabel(w)].filter(Boolean).join(' · '))}. Stesso titolo e autore, ISBN diverso: se è la stessa opera, in Libreria resta un libro solo e chi ne ha letto uno l'ha letto.</p></div>
      <div class="btns long"><button type="button" class="bt gray" data-ed="no">No, è un altro libro</button><button type="button" class="bt fill" data-ed="${esc(w.bookId)}">${ICON.link}Sì, aggiungila come edizione</button></div>`
        : `<p class="foot">${picked ? `La aggiungo come un'altra edizione di «${esc(picked.title)}».` : 'La aggiungo come un libro a sé.'} <button type="button" class="linkbtn" data-ed="ask">Cambia</button></p>`;
    box.onclick = (e) => {
      const x = e.target.closest('[data-ed]');
      if (!x) return;
      edition = x.dataset.ed === 'ask' ? null : x.dataset.ed === 'no' ? '' : x.dataset.ed;
      askEdition(candidates(readForm(f)));
      tick();
    };
  };
  askEdition(candidates({ ...base, ...readForm(f) }));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.title) {
      const er = $('#revErr');
      er.textContent = 'Serve almeno il titolo.';
      er.hidden = false;
      return;
    }
    // Typed by hand: asked now, before it's added.
    const maybe = candidates(v);
    if (maybe.length && edition === null) {
      askEdition(maybe);
      $('#edAsk').scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const editionOf =
      edition && maybe.some((x) => editionsOf(x).some((e) => e.bookId === edition)) ? edition : undefined;
    const shelves = api.splitShelves(v.shelf);
    const fmts = api.splitShelves(v.format);
    // Every book has a place: a shelf, someone of the family who has it, a digital copy, or it's lent to us.
    if (!shelves.length && !fmts.length && !v.holder) {
      const er = $('#revErr');
      er.textContent = "Scegli uno scaffale, chi di casa ce l'ha, o un formato digitale.";
      er.hidden = false;
      $('[data-shelves]', f).scrollIntoView({ block: 'center', behavior: 'smooth' });
      tick(false);
      return;
    }
    $('#revErr').hidden = true;
    rememberShelf(shelves[0] || (api.splitShelves(v.format)[0] ? 'fmt:' + api.splitShelves(v.format)[0] : ''));
    $$('#mRight, #revF .bt').forEach((x) => (x.disabled = true));
    const isbn = scanner.normIsbn(v.isbn) || v.isbn;
    // Same ISBN = same book: one copy more on each shelf picked, on its own row.
    const twins = isbn ? S.books.filter((b) => scanner.normIsbn(b.isbn) === isbn) : [];
    const same = twins.find((b) => b.shelves.includes(shelves[0])) || twins[0];
    const formats = fmts;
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
            undefined,
            addedToast,
          );
      else if (!same) {
        let cover = v.cover;
        if (!cover && !photo)
          cover = await Promise.race([
            findCover({ ...v, isbn }).catch(() => ''),
            new Promise((r) => setTimeout(() => r(''), 6000)),
          ]);
        const r = await act(
          'addBook',
          {
            wishId: opts.wishId,
            editionOf,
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
          lentToUs
            ? `«${v.title}» aggiunto alle letture`
            : editionOf
              ? `«${v.title}» aggiunto: un'altra edizione`
              : `«${v.title}» aggiunto`,
          undefined,
          lentToUs ? undefined : addedToast,
        );
        added = r.book && (S.byId.get(r.book.id) || r.book);
      }
      // In someone's hands: taken from the first shelf picked, or with no shelf yet.
      const held = added || same;
      if (v.holder && held && !lentToUs && !(own.length && !shelves.length)) {
        const hb = S.byId.get(held.id) || held;
        await act(
          'setHeldBy',
          withId(hb, { member: v.holder, on: true, from: shelves[0] || '' }),
          `«${hb.title}»: ${v.holder === S.me ? "ce l'hai tu" : `ce l'ha ${v.holder}`}`,
          undefined,
          addedToast({ book: hb }),
        );
      }
      // The photo, on the book added (or the one it's a copy more of).
      const covered = added || same;
      if (photo && covered) coverOnceOnSheet(S.byId.get(covered.id) || covered, photo);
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

// The toast after adding a book: tap it to open the book; one with no shelf (in someone's
// hands) has a button to put it on one. Found again when tapped: the sheet's answer may
// have replaced it since (a new id).
export function addedToast(r) {
  const b0 = r?.book;
  if (!b0) return undefined;
  const isbn = scanner.normIsbn(b0.isbn);
  const now = () =>
    S.byId.get(b0.id) ||
    S.books.find(
      (x) => (isbn && scanner.normIsbn(x.isbn) === isbn) || (x.row && x.row === b0.row && x.title === b0.title),
    );
  const go = async (place) => {
    const b = now();
    if (!b) return;
    await closeModal();
    if (place) openPlace(b);
    else openDetail(b);
  };
  const b = now() || b0;
  const loose = !(b.shelves || []).length && !paperless(b) && !notOurs(b);
  return {
    open: () => go(false),
    action: loose ? { icon: ICON.shelf, label: 'Mettilo su uno scaffale', fn: () => go(true) } : undefined,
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

export function openEdit(b, opts = {}) {
  const done = opts.back || closeModal;
  openModal({
    title: 'Modifica',
    left: { label: opts.back ? 'Indietro' : 'Annulla', fn: done },
    right: { label: 'Salva', strong: true, fn: () => $('#edF').requestSubmit() },
    body: `<form id="edF">${formHTML(b)}<button class="bt fill wide">Salva le modifiche</button></form>
      ${
        // Editions of one work (F8): never a book lent to us; only once it has its BookID.
        b.bookId && !notOurs(b)
          ? `<div class="group after"><button type="button" class="row ic" id="edLink">${ICON.link}<span class="lbl">Altra edizione di…</span></button>${editionsOf(b).length > 1 ? `<button type="button" class="row ic red" id="edUnlink">${ICON.close}<span class="lbl">Scollega da questa opera</span></button>` : ''}</div>
      <p class="foot">Un'altra edizione dello stesso libro, nella stessa lingua: in Libreria diventano un libro solo, ognuna con i suoi scaffali, le copie e i prestiti. Le traduzioni restano libri a sé.</p>`
          : ''
      }`,
  });
  const f = $('#edF');
  bindForm(f, b);
  $('#edLink')?.addEventListener('click', () => openEditionPicker(b, () => openEdit(b, opts)));
  $('#edUnlink')?.addEventListener('click', async () => {
    try {
      await act('unlinkEdition', { id: b.bookId, title: b.title }, `«${b.title}» scollegato`, undoUnlink(b));
      done();
    } catch {
      /* reported */
    }
  });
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
      await act('updateBook', withId(b, { patch }), 'Modifiche salvate', undoPatch(b, patch));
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

// "Altra edizione di…": pick the book this one is another edition of. Only
// ours, in the same language, and not already in its work (F8).
function openEditionPicker(b, back) {
  const list = works(
    S.books.filter(
      (x) => x.bookId && workOf(x) !== workOf(b) && !notOurs(x) && !away(x) && x.lang === b.lang && !x.stub,
    ),
  ).sort((x, y) => x._t.localeCompare(y._t));
  const draw = (q) => {
    const t = fold(q).trim();
    const rows = list
      .filter((x) => !t || t.split(/\s+/).every((w) => x._hay.includes(w)))
      .slice(0, 60)
      .map(
        (x) =>
          `<button type="button" class="row brow" data-pick="${esc(x.id)}"><span class="cbox">${coverHTML(x)}</span><span class="rt"><b>${esc(x.title)}</b><span>${esc([x.author, x.publisher, x.year].filter(Boolean).join(' · '))}</span></span>${ICON.chev}</button>`,
      );
    $('#epList').innerHTML = rows.length
      ? `<div class="group">${rows.join('')}</div>`
      : '<p class="foot">Nessun libro nella stessa lingua.</p>';
  };
  openModal({
    title: 'Altra edizione di…',
    left: { label: 'Indietro', fn: back },
    body: `<p class="lead">«${esc(b.title)}» è un'altra edizione di quale libro? Solo libri nella stessa lingua.</p><label class="sf">${ICON.search}<input id="epQ" type="search" placeholder="Cerca il libro" autocomplete="off" value="${esc(b.title)}"></label><div id="epList" style="margin-top:16px"></div>`,
  });
  draw(b.title);
  $('#epQ').oninput = (e) => draw(e.target.value);
  $('#epList').onclick = async (e) => {
    const r = e.target.closest('[data-pick]');
    const x = r && S.byId.get(r.dataset.pick);
    if (!x) return;
    try {
      await act(
        'linkEditions',
        { main: editionsOf(x)[0].bookId, other: b.bookId, title: x.title },
        `«${b.title}»: un'altra edizione di «${x.title}»`,
        undoLink(b),
      );
      await closeModal();
      openDetail(S.byId.get(b.id) || b);
    } catch {
      /* reported */
    }
  };
}

// Cover choices from the web, shown under the cover in a form.
export async function coverPickerInto(box, getBook, onPick) {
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
// sheet gives its link. `opts.over`: above the scanner; `opts.onClose`: run when it closes.
export function openCoverPicker(b, opts = {}) {
  $('#modal').classList.toggle('over', !!opts.over);
  openModal({
    title: 'Copertina',
    left: { label: 'Annulla', fn: close },
    right: { label: 'Usa', strong: true, disabled: true, fn: save },
    onClose: () => {
      freePhoto(shot);
      $('#modal').classList.remove('over');
      opts.onClose?.();
    },
    body: `<div id="cpMain"><div class="rvcov"><span class="cbox" id="cpPrev">${coverHTML(b)}</span><p class="cap">${esc(b.title)}</p></div>
    <div class="group"><label class="row ic" id="cpPhoto">${ICON.cam}<span class="lbl">Fotografa la copertina</span><input type="file" accept="image/*" hidden></label></div>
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
    const im = await readPhoto(e);
    if (!im) return;
    freePhoto(shot);
    shot = im;
    cut = null;
    crop();
  };
  const crop = () =>
    cropInto($('#cpMain'), $('#cpCrop'), shot, cut, ready, (q, url) => {
      cut = q;
      photo = url;
      chosen = null;
      $$('#cpBox .pick').forEach((x) => x.classList.remove('on'));
      showPhoto($('#cpPrev'), b, photo);
      // Tap the preview to crop again.
      $('#cpPrev').onclick = () => photo && crop();
    });
  async function save() {
    if (photo) return savePhoto();
    if (chosen === null) return;
    try {
      await act('setCover', withId(b, { cover: chosen }), 'Copertina aggiornata', undoCover(b));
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
      await uploadCover(b, photo);
      close();
    } catch {
      ready();
    }
  }
}

// A photo from a file input, or null (and the person told why).
async function readPhoto(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return null;
  try {
    return await loadPhoto(file);
  } catch {
    toast('Non riesco a leggere la foto', 3600);
    return null;
  }
}

// A photo as a book's cover, in `box` (its .cbox): the drawn cover with the picture on it.
function showPhoto(box, b, url) {
  box.innerHTML = coverHTML({ ...b, cover: '' });
  const cv = $('.cv', box),
    im = new Image();
  im.alt = '';
  im.onload = () => cv.style.setProperty('--r', (im.naturalWidth / im.naturalHeight).toFixed(3));
  im.src = url;
  cv.append(im);
}

// Sends a cropped photo as the book's cover (uploadCover) and says so.
async function uploadCover(b, photo) {
  try {
    const back = undoCover(b);
    const r = await api.call('uploadCover', { ...ref(b), image: photo });
    if (r.book) mergeBook(r.book, b.id);
    api.saveCache(S);
    renderAll();
    refreshDetail();
    toast('Copertina aggiornata', undefined, () => runUndo(back));
  } catch (e) {
    console.error(e);
    toast(e.offline ? 'Serve la connessione per inviare la foto' : humanError(e.message), 4200);
    throw e;
  }
}
// The photo taken in the add form, for the book just added: sent now if the sheet has the
// book, or as soon as it does (it was added a moment ago and is on its way).
function coverOnceOnSheet(b, photo) {
  const send = (nb) => uploadCover(nb, photo).catch(() => {});
  if (b.row && !String(b.id).startsWith('tmp:')) return send(b);
  toast('La foto della copertina parte appena il libro è sul foglio', 3600);
  whenOnSheet(b.id, send);
}

// The crop step, in the modal in place of `main`: the photo with its four corners
// to drag onto the cover's own corners (the inside moves them all); Fatto
// straightens what's inside: done(corners, the photo as a data URL). Indietro
// (and Fatto after it) show `main` again and call back(), which puts its header back.
function cropInto(main, box, shot, cut, back, done) {
  main.hidden = true;
  box.hidden = false;
  modalBody().scrollTop = 0;
  const leave = () => {
    box.hidden = true;
    main.hidden = false;
    back();
  };
  setModal({
    title: 'Ritaglia',
    left: { label: 'Indietro', fn: leave },
    right: {
      label: 'Fatto',
      strong: true,
      fn: () => {
        done(q, cropPhoto(shot, q));
        leave();
      },
    },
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
}
