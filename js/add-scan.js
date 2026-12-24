// Adding books by voice (dictation of ISBNs) and with the camera (the scanner).
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { shelfShort } from './family.js';
import { coverHTML, safeCover, findCover } from './covers.js';
import * as scanner from './scanner.js';
import { $, $$, esc, fold, todayISO, popMenu, ICON } from './ui.js';
import { S, mergeBook, ref, shelvesLabel, notOurs, away, shelfName, minCopies, shelvesAll } from './state.js';
import { refresh, act, queuedNow, humanError, withId, paintCover } from './sync.js';
import { renderAll } from './chrome.js';
import { rememberShelf, SR, openAdd, isbnErr, findIsbn, openCoverPicker } from './add.js';
import { openDetail } from './book.js';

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
export function spokenDigits(text) {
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
export function stopDictation() {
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
export function toggleDictation() {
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
// A tap on a line about one of our books, while adding or checking a shelf: its page,
// above the scanner, to fix what came out wrong; scanning goes on once it's closed.
const current = (b) => S.books.find((x) => x.bookId && x.bookId === b.bookId) || S.byId.get(b.id) || null;
scanner.setBookPage({
  open: (b) => openDetail(current(b) || b),
  fresh: current,
  cover: (b) => coverHTML(b),
});
// A book a scan just added, with no cover from the catalogues: one looked for on the web, in the background.
export function coverLater(b) {
  if (safeCover(b.cover)) return;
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
}
// On each book the scanner added: a photo for its cover, without leaving the
// scanner (the picker opens above it, and scanning waits).
const coverBtn = (b) => ({
  btn: 'Copertina',
  fn: () => {
    const now = S.byId.get(b.id) || S.books.find((x) => x.bookId && x.bookId === b.bookId) || b;
    scanner.pause();
    openCoverPicker(now, { over: true, onClose: () => scanner.resume() });
  },
});
// One code, for 🔍: the scanner closes on the first ISBN it reads and gives it to `then`.
export function scanToSearch(then) {
  let got = false;
  scanner.openScanner({
    shelfLabel: 'Cerca per ISBN',
    accept: scanner.knownCode(S.books), // a book of ours with another code finds it too
    onCode: (isbn) => {
      if (got) return;
      got = true;
      scanner.beep(true);
      scanner.closeScanner();
      then(isbn);
    },
    onShelf: (anchor) => popMenu(anchor, [{ head: 'Inquadra il codice a barre: ti porto al libro' }]),
  });
}
// Never empty: Aggiungi libri asks for a shelf before the scanner opens.
const shelfLabelOf = () => (S.addShelf ? shelfShort(S.addShelf) : 'Scegli lo scaffale');
export function openScan() {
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
      ]),
  });
}
// One code, then the add form (Da altri, Kindle…): who lent it and your reading need a look.
export function openScanOnce() {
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
    // editions: the script says when it may be another edition of a book we have (F8), and waits for us.
    const r = await api.write('scanIsbn', { isbn, library: S.addShelf, editions: true }, S, { simulate: false });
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
      row.replaceWith(
        scanner.log({ k: 'ok', book: b, cover: coverHTML(b), title: b.title, sub: `Aggiunto${where}`, ...coverBtn(b) }),
      );
      coverLater(b);
    } else if (r.status === 'queued')
      row.replaceWith(
        scanner.log({
          k: 'ok',
          title: `ISBN ${isbn} aggiunto`,
          sub: 'I cataloghi non rispondono: titolo e autore arrivano tra qualche minuto',
        }),
      );
    else if (r.status === 'otherEdition' && r.work) {
      row.remove();
      showEdition(r);
    } else if (r.status === 'duplicate') {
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
// "Un'altra edizione di «…»?" (F8): the scan found a book with the same title and
// author as one of ours and another ISBN. Nothing is written until a person says.
function showEdition(r) {
  scanner.pause();
  const c = $('#dupCard'),
    w = S.byId.get(r.work.id) || api.fromApi(r.work),
    f = r.found || {};
  const where = S.addShelf ? ` in ${shelfShort(S.addShelf)}` : '';
  c.innerHTML = `<div class="duph"><span class="cbox">${coverHTML(w)}</span><div><h3>Un'altra edizione di «${esc(w.title)}»?</h3><p>${esc([f.publisher, f.year && String(f.year).match(/\d{4}/)?.[0], 'ISBN ' + r.isbn].filter(Boolean).join(' · '))}</p><p>In libreria: ${esc([w.publisher, w.year, shelvesLabel(w)].filter(Boolean).join(' · ') || 'senza scaffale')}</p></div></div>
    <div class="btns"><button type="button" class="bt gray" id="edNo">No, è un altro libro</button><button type="button" class="bt fill" id="edYes">${ICON.link}Sì, aggiungila come edizione</button></div>`;
  const close = () => {
    c.hidden = true;
    scanner.resume();
  };
  const add = async (editionOf) => {
    $$('#dupCard .bt').forEach((x) => (x.disabled = true));
    try {
      const a = await act(
        'addBook',
        {
          title: f.title,
          author: f.author,
          publisher: f.publisher,
          year: f.year ? String(f.year).match(/\d{4}/)?.[0] || '' : '',
          language: f.language || 'Italian',
          coverUrl: safeCover(f.coverUrl) || '',
          subjects: f.subjects || '',
          isbn: r.isbn,
          shelf: S.addShelf,
          ...(editionOf ? { editionOf } : {}),
        },
        editionOf ? `«${f.title}»: un'altra edizione${where}` : `«${f.title}» aggiunto${where}`,
      );
      const b = a.book && (S.byId.get(a.book.id) || a.book);
      if (b)
        scanner.log({
          k: 'ok',
          book: b,
          cover: coverHTML(b),
          title: b.title,
          sub: editionOf ? `Un'altra edizione${where}` : `Aggiunto${where}`,
          ...coverBtn(b),
        });
    } catch {
      /* reported */
    }
    close();
  };
  $('#edYes', c).onclick = () => add(w.bookId || r.work.id);
  $('#edNo', c).onclick = () => add('');
  c.hidden = false;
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
  if (b0) scanner.log({ k: 'dup', book: b0, cover: coverHTML(b0), title: b0.title, sub: 'Già in libreria' });
}
