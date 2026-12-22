// The shelf check: scan what's on a shelf, see what's missing or out of place.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { subjectsOf, shelfShort, langLabel } from './family.js';
import { coverHTML, missingCount } from './covers.js';
import * as scanner from './scanner.js';
import {
  $,
  esc,
  plural,
  LS,
  ICON,
  todayISO,
  fmtDay,
  popMenu,
  openModal,
  setModal,
  closeModal,
  modalBody,
  toast,
} from './ui.js';
import { S, setData, shelvesLabel, digitalOnly, notOurs, gone, shelvesAll, freeShelves, holders } from './state.js';
import { refresh, act, withId, backgroundCovers, undoMove } from './sync.js';
import { rowHTML, renderAll } from './chrome.js';
import { libList } from './libreria.js';
import { whereIs, bindModalBooks } from './io.js';
import { D, closeDetail } from './book.js';
import { rememberShelf, openAdd, findIsbn } from './add.js';
import { openShelves } from './menu.js';

/* ---------- Shelf check: scan what's on a shelf, see what's missing or out of place ---------- */
// Kept on the device until "Finito", so a check can stop and go on later:
// { shelf, seen: { BookID: copies scanned }, away: [BookID…] (ours, found
// here, from another shelf), unknown: [ISBN…] (not in the library), here:
// [BookID…] (no barcode, ticked by hand), started }.
export let CK = LS.get('hl.check', null);
const saveCheck = () => LS.set('hl.check', CK);
// A book's barcode: its ISBN, or another code written in that field (scanner.codeKey).
const isbnOf = (b) => scanner.codeKey(b.isbn);
export function openCheckPicker() {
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
    // A book with a code that isn't an ISBN is found too, here or on another shelf.
    accept: scanner.knownCode(S.books),
    onClose: () => {
      renderAll();
      openCheckReport();
    },
    onShelf: (anchor) =>
      popMenu(anchor, [{ head: 'Per controllare un altro scaffale: chiudi, poi Controlla un altro scaffale' }]),
  });
}
// One scanned code during a check of ck.shelf, recorded in ck: { k: 'ok', book,
// n (copies of it seen) } on its shelf; { k: 'away', book } one of ours from
// elsewhere; { k: 'unknown' } not in the library.
export function checkScan(ck, isbn, books = S.books) {
  isbn = scanner.codeKey(isbn) || isbn;
  const list = books.filter((b) => isbnOf(b) === isbn);
  const here = list.find((b) => b.shelves.includes(ck.shelf));
  if (here) {
    ck.seen[here.id] = (ck.seen[here.id] || 0) + 1;
    return { k: 'ok', book: here, n: ck.seen[here.id] };
  }
  if (list.length) {
    if (!ck.away.includes(list[0].id)) ck.away.push(list[0].id);
    return { k: 'away', book: list[0] };
  }
  if (!ck.unknown.includes(isbn)) ck.unknown.push(isbn);
  return { k: 'unknown' };
}
// What a check found, from ck and the library: the shelf's books (by author,
// then title), those seen (scanned, or ticked by hand), those missing (with or
// without a barcode), those not seen but out (lent, or in someone's hands),
// those found here that belong elsewhere, the codes not in the library, and
// whether all is well (nothing missing, misplaced or unknown).
export function checkReport(ck, books = S.books) {
  const shelf = ck.shelf;
  const all = books
    .filter((b) => b.shelves.includes(shelf))
    .sort((a, b) => a._a.localeCompare(b._a) || a._t.localeCompare(b._t));
  const byId = new Map(books.map((b) => [b.id, b]));
  const found = (b) => ck.seen[b.id] || ck.here.includes(b.id);
  // Not expected here when no copy is left on this shelf (taken, or lent, from it).
  const outside = (b) => !freeShelves(b).some((x) => x.shelf === shelf);
  const missing = all.filter((b) => !found(b) && !outside(b));
  const r = {
    books: all,
    ok: all.filter(found),
    withCode: missing.filter(isbnOf),
    noCode: missing.filter((b) => !isbnOf(b)),
    out: all.filter((b) => !found(b) && outside(b)),
    misplaced: ck.away.map((id) => byId.get(id)).filter((b) => b && !b.shelves.includes(shelf)),
    unknown: ck.unknown.filter((i) => !books.some((b) => isbnOf(b) === i)),
  };
  r.allWell = !!all.length && !r.withCode.length && !r.noCode.length && !r.misplaced.length && !r.unknown.length;
  return r;
}
function onCheckScan(isbn) {
  if (!CK) return;
  const r = checkScan(CK, isbn);
  saveCheck();
  scanner.beep(r.k === 'ok');
  if (r.k === 'ok') {
    const here = r.book,
      n = r.n;
    return scanner.log({
      k: 'ok',
      cover: coverHTML(here),
      title: here.title,
      sub: n > 1 ? `Al suo posto · ${n} copie` : 'Al suo posto',
    });
  }
  if (r.k === 'away') {
    const b = r.book;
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
  scanner.log({ k: 'nf', title: `ISBN ${isbn}`, sub: 'Non è in libreria: alla fine puoi aggiungerlo qui' });
}
export function openCheckReport() {
  if (!CK) return openShelves();
  const shelf = CK.shelf,
    short = shelfShort(shelf);
  const { books, ok, withCode, noCode, out, misplaced, unknown, allWell } = checkReport(CK);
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
        misplaced.length === 1
          ? 'Era qui, ma il foglio lo mette altrove.'
          : 'Erano qui, ma il foglio li mette altrove.',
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
        withCode.length === 1
          ? "Non l'ho visto: forse è in un altro scaffale, o qualcuno l'ha preso senza segnarlo."
          : 'Non li ho visti: forse sono in un altro scaffale, o qualcuno li ha presi senza segnarlo.',
        withCode.map((b) =>
          rowHTML(b, [b.author, elsewhere(b)].filter(Boolean).join(' · '), { noBadges: true, noShelf: true }),
        ),
      )}
      ${sec(
        'Senza codice a barre',
        noCode.length === 1 ? "Non ha ISBN: guarda tu se c'è." : 'Non hanno ISBN: guarda tu se ci sono.',
        noCode.map((b) =>
          rowHTML(b, b.author || '', { noBadges: true, noShelf: true, extra: mark('data-ckhere', b.id, "C'è") }),
        ),
      )}
      ${sec(
        'Fuori casa o in mano a qualcuno',
        '',
        out.map((b) => rowHTML(b, whereIs(b), { noBadges: true, noShelf: true })),
      )}
      ${allWell ? `<p class="lead">Tutto a posto in ${esc(short)}.</p>` : ''}`,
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
          await act(
            'setLibrary',
            withId(b, { library: shelf, from: b.shelf }),
            `Spostato in ${short}`,
            undoMove(b, b.shelf, shelf),
          );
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

export let coverProgress = null;
export function openCovers() {
  const draw = (msg) => {
    const missing = missingCount(S.books);
    setModal({
      body: `<div class="hero">${ICON.image}<b>${S.books.length - missing} su ${plural(S.books.length, 'copertina', 'copertine')}</b><span>${missing ? `${missing === 1 ? 'Manca' : 'Mancano'} ${plural(missing, 'copertina', 'copertine')}. Le cerco su IBS, Open Library, Google Books, Amazon e Libraccio per ISBN, oppure per titolo e autore.` : 'Tutti i libri hanno la copertina.'}</span></div>
      ${missing ? `<div class="btns"><button type="button" class="bt fill" id="covGo"${msg ? ' disabled' : ''}>${msg ? ICON.spin : ''}${msg || 'Cerca le copertine mancanti'}</button></div>` : ''}
      <p class="foot">${api.canWrite() ? 'Quelle trovate vengono salvate nel foglio, così le vedono tutti.' : 'Collega questo dispositivo per salvarle nel foglio: per ora le vedi solo tu.'} Anche il foglio le cerca da solo, un po' ogni dieci minuti.</p>`,
    });
    $('#covGo')?.addEventListener('click', async () => {
      draw('Cerco…');
      coverProgress = (done, total, hits) =>
        draw(
          total
            ? `${Math.min(done, total)} di ${total} · ${hits === 1 ? '1 trovata' : hits + ' trovate'}`
            : 'Fermo la ricerca automatica…',
        );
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

export async function copyCsv() {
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
      holders(b).join(', '),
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

export function openConnect(needed) {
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
          ? `<div class="group"><button type="button" class="row ic" id="cCopy">${ICON.link}<span class="lbl">Copia il link per un altro dispositivo</span></button></div><p class="foot">Il link apre la libreria e permette di modificarla: mandalo solo a chi vive in casa.</p>
        <div class="group"><button type="button" class="row ic red" id="cDisc">${ICON.close}<span class="lbl">Scollega questo dispositivo</span></button></div>`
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
