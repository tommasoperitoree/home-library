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
import {
  S,
  setData,
  shelvesLabel,
  digitalOnly,
  notOurs,
  gone,
  shelvesAll,
  freeShelves,
  holders,
  mergeBook,
  derive,
} from './state.js';
import { refresh, act, withId, backgroundCovers, undoMove, queuedNow, humanError } from './sync.js';
import { coverLater } from './add-scan.js';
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
    shelfLabel: checkLabel(),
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
// The scanner's pill during a check: the shelf, and how many of its books were seen.
function checkLabel() {
  const r = checkReport(CK);
  return `Controllo · ${shelfShort(CK.shelf)} · ${r.ok.length}/${r.books.length}`;
}

// One copy of b onto the shelf being checked, without leaving the scanner or the report:
// moved from its shelf, or (none of paper: given away, digital) a copy here. Seen, then.
async function moveHere(b) {
  const shelf = CK.shelf,
    short = shelfShort(shelf);
  if (b.shelves.length)
    await act(
      'setLibrary',
      withId(b, { library: shelf, from: b.shelf }),
      `Spostato in ${short}`,
      undoMove(b, b.shelf, shelf),
    );
  else
    await act('addCopyToShelf', { ...withId(b), isbn: b.isbn, library: shelf, __id: undefined }, `Ora è in ${short}`);
  const nb = S.books.find((x) => x.bookId && x.bookId === b.bookId) || S.byId.get(b.id) || b;
  CK.seen[nb.id] = (CK.seen[nb.id] || 0) + 1;
  saveCheck();
  return nb;
}
const movable = (b) => !notOurs(b);
// A copy the sheet says is out (lent, or in someone of the family's hands) scanned
// here: the scanned one must be it when no copy is left on this shelf (or, from another
// shelf, on any). 'loan', 'held' or ''.
function outHere(b, k) {
  const loan = S.loanOf.get(b.id);
  if (!loan && !holders(b).length) return '';
  const free = freeShelves(b);
  if (k === 'ok' ? free.some((f) => f.shelf === CK.shelf) : free.length) return '';
  return loan ? 'loan' : 'held';
}
const outSaid = (b) => {
  const l = S.loanOf.get(b.id);
  if (l) return `Segnato in prestito a ${l.borrowedBy}`;
  const who = holders(b);
  return who.length === 1
    ? `Segnato in mano a ${who[0] === S.me ? 'te' : who[0]}`
    : `Segnato in mano a ${who.join(', ')}`;
};
// That copy back, on the shelf being checked: the loan closed (as Segna restituito),
// or the family member's copy put back (as Rimesso). Seen, then.
async function backHere(b) {
  const shelf = CK.shelf,
    short = shelfShort(shelf),
    l = S.loanOf.get(b.id);
  if (l) {
    await act(
      'returnBook',
      { loanId: l.id, id: b.bookId || undefined, title: b.title, library: shelf, from: l.shelf || undefined },
      `Restituito · in ${short}`,
    );
    S.loans = S.loans.filter((x) => x.id !== l.id);
    S.past = [{ ...l, returned: todayISO() }, ...(S.past || [])];
    derive();
    api.saveCache(S);
    renderAll();
  } else {
    const who = holders(b),
      w = who.includes(S.me) ? S.me : who[0],
      mine = (b.held || []).find((x) => x.by === w);
    await act(
      'setHeldBy',
      withId(b, { member: w, on: false, library: shelf, from: mine?.from || undefined }),
      `Rimesso in ${short}`,
    );
  }
  const nb = S.books.find((x) => x.bookId && x.bookId === b.bookId) || S.byId.get(b.id) || b;
  CK.seen[nb.id] = Math.max(CK.seen[nb.id] || 0, 1);
  saveCheck();
  return nb;
}
// A scanner row whose button does fix(b), then shows the book as done (`done` its line).
function fixRow(o, b, fix, done) {
  if (!o.btn) return scanner.log(o);
  const row = scanner.log({
    ...o,
    fn: async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const nb = await fix(b);
        row.replaceWith(scanner.log({ k: 'ok', book: nb, cover: coverHTML(nb), title: nb.title, sub: done }));
        scanner.setShelfLabel(checkLabel());
      } catch {
        btn.disabled = false;
      }
    },
  });
  return row;
}

const moveLabel = (b) => (b.shelves.length ? 'Spostalo qui' : gone(b) ? 'È tornato: qui' : 'Mettilo qui');

// A code not in the library, added on the shelf being checked at once, from the catalogues
// (as the add scanner does). { k: 'added', book } | 'queued' (offline, or the catalogues
// don't answer: it comes later) | 'review' (no catalogue knows it: in Libri da completare,
// with this shelf) | 'edition' (maybe another edition of ours: Aggiungilo qui asks) | 'error'.
async function addHere(isbn) {
  const shelf = CK.shelf;
  const drop = () => {
    CK.unknown = CK.unknown.filter((x) => x !== isbn);
    saveCheck();
  };
  let r;
  try {
    r = await api.write('scanIsbn', { isbn, library: shelf, editions: true }, S, { simulate: false });
  } catch (e) {
    return { k: 'error', msg: humanError(e.message) };
  }
  if (r.queued) {
    queuedNow();
    drop();
    return { k: 'queued' };
  }
  if (r.status === 'added' && r.book) {
    const b = mergeBook(r.book);
    api.saveCache(S);
    renderAll();
    coverLater(b);
    CK.seen[b.id] = (CK.seen[b.id] || 0) + 1;
    drop();
    return { k: 'added', book: b };
  }
  if (r.status === 'queued') {
    drop();
    return { k: 'queued' };
  }
  if (r.status === 'otherEdition') return { k: 'edition' };
  if (r.status === 'duplicate') {
    await refresh(true);
    const b = S.books.find((x) => scanner.normIsbn(x.isbn) === isbn);
    drop();
    return b ? { k: 'dup', book: b } : { k: 'error', msg: 'Già in libreria' };
  }
  if (!S.review.some((x) => x.isbn === isbn))
    S.review.push({ isbn, shelf, title: '', author: '', status: 'Manca Titolo', added: todayISO() });
  api.saveCache(S);
  drop();
  return { k: 'review' };
}
const addSaid = (r) =>
  ({
    queued: 'Lo aggiungo appena possibile: titolo e autore arrivano dopo',
    review: 'Nessun catalogo lo conosce: è tra i libri da completare, con questo scaffale',
    edition: "Forse è un'altra edizione di un nostro libro: aggiungilo dal resoconto",
  })[r.k] ||
  r.msg ||
  '';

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
  const out = r.book ? outHere(r.book, r.k) : '';
  // Its place: one tone. Needs a tap (another shelf, or out and back): two. Not ours: low.
  scanner.beep(r.k === 'ok' && !out ? true : r.k === 'unknown' ? false : 'look');
  scanner.setShelfLabel(checkLabel());
  const short = shelfShort(CK.shelf);
  if (out) {
    // Lent, or in someone's hands, and here: one tap closes it, without stopping.
    const b = r.book;
    return fixRow(
      {
        k: 'dup',
        book: b,
        cover: coverHTML(b),
        title: b.title,
        sub: `${outSaid(b)}: è tornato?`,
        btn: out === 'loan' ? 'Restituito' : 'Rimesso qui',
      },
      b,
      backHere,
      out === 'loan' ? `Restituito · in ${short}` : `Rimesso in ${short}`,
    );
  }
  if (r.k === 'ok') {
    const here = r.book,
      n = r.n;
    return scanner.log({
      k: 'ok',
      book: here,
      cover: coverHTML(here),
      title: here.title,
      sub: n > 1 ? `Al suo posto · ${n} copie` : 'Al suo posto',
    });
  }
  if (r.k === 'away') {
    const b = r.book;
    // One tap puts it here, without stopping.
    return fixRow(
      {
        ...(movable(b) ? { btn: moveLabel(b) } : {}),
        k: 'dup',
        book: b,
        cover: coverHTML(b),
        title: b.title,
        sub: b.shelves.length
          ? `Non è di qui: il suo posto è ${shelvesLabel(b)}`
          : notOurs(b)
            ? `Non è nostro${b.borrowedFrom ? ': prestato da ' + b.borrowedFrom : ''}`
            : gone(b)
              ? `Segnato come non più in casa (${b.gone.toLowerCase()})`
              : 'In libreria senza scaffale di carta',
      },
      b,
      moveHere,
      `Ora è in ${short}`,
    );
  }
  const row = scanner.log({
    k: 'nf',
    title: `ISBN ${isbn}`,
    sub: 'Non è in libreria',
    btn: 'Aggiungilo qui',
    fn: async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      const a = await addHere(isbn);
      if (a.k === 'error' || a.k === 'edition') {
        btn.disabled = a.k === 'edition';
        return toast(addSaid(a), 4200);
      }
      row.replaceWith(
        a.book
          ? scanner.log({
              k: 'ok',
              book: a.book,
              cover: coverHTML(a.book),
              title: a.book.title,
              sub: `Aggiunto in ${shelfShort(CK.shelf)}`,
            })
          : scanner.log({ k: 'ok', title: `ISBN ${isbn}`, sub: addSaid(a) }),
      );
      scanner.setShelfLabel(checkLabel());
    },
  });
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
  // `all`: a button in the heading that does the whole section at once.
  const sec = (t, note, rows, all = '') =>
    rows.length
      ? `<p class="gh${all ? ' gh-act' : ''}">${t} · ${rows.length}${all}</p><div class="group">${rows.join('')}</div>${note ? `<p class="foot">${note}</p>` : ''}`
      : '';
  const toMove = misplaced.filter(movable);
  openModal({
    title: 'Controllo',
    left: { label: 'Chiudi', fn: closeModal },
    body: `<div class="hello wish"><b>${esc(short)}</b><p>${ok.length} di ${books.length} visti${CK.started ? ' · dal ' + esc(fmtDay(CK.started)) : ''}</p></div>
      <div class="btns"><button type="button" class="bt fill" data-ckscan>${ICON.cam}${Object.keys(CK.seen).length || CK.unknown.length || CK.away.length ? 'Continua' : 'Scansiona'}</button><button type="button" class="bt gray" data-ckend>Finito</button></div><p class="ferr" id="ckLeft" hidden></p>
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
        toMove.length > 1 ? '<button type="button" class="tb" data-ckmoveall>Sposta tutti qui</button>' : '',
      )}
      ${sec(
        'Non in libreria',
        'Codici scansionati qui che il foglio non ha. «Aggiungi tutti qui» li prende dai cataloghi senza chiedere; «Controlla» apre la scheda per guardare i dati.',
        unknown.map(
          (i) =>
            `<div class="row plain"><span>ISBN ${esc(i)}</span><button type="button" class="tb" data-ckadd="${esc(i)}">Controlla</button><button type="button" class="tb strong" data-ckquick="${esc(i)}">Aggiungi</button></div>`,
        ),
        unknown.length > 1 ? '<button type="button" class="tb" data-ckaddall>Aggiungi tutti qui</button>' : '',
      )}
      ${sec(
        'Mancano',
        withCode.length === 1
          ? "Non l'ho visto: forse è in un altro scaffale, o qualcuno l'ha preso senza segnarlo."
          : 'Non li ho visti: forse sono in un altro scaffale, o qualcuno li ha presi senza segnarlo.',
        withCode.map((b) =>
          rowHTML(b, [b.author, elsewhere(b)].filter(Boolean).join(' · '), {
            noBadges: true,
            noShelf: true,
            extra: mark('data-ckhere', b.id, "C'è"), // the barcode won't read: seen by eye
          }),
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
    const end = e.target.closest('[data-ckend]');
    if (end) {
      // Some still to sort out: say what, and finish on a second tap.
      const left = [
        misplaced.length && plural(misplaced.length, 'libro di un altro scaffale', 'libri di altri scaffali'),
        unknown.length && plural(unknown.length, 'codice non in libreria', 'codici non in libreria'),
      ].filter(Boolean);
      if (left.length && !end.dataset.armed) {
        end.dataset.armed = '1';
        end.textContent = 'Tocca di nuovo per finire';
        const w = $('#ckLeft');
        w.textContent = `Restano da sistemare: ${left.join(' e ')}. Se finisci ora, il controllo li dimentica.`;
        w.hidden = false;
        return;
      }
      CK = null;
      saveCheck();
      toast(`Controllo di ${short} finito`);
      return closeModal();
    }
    // A whole section at once, in order, then the report again.
    const all = e.target.closest('[data-ckmoveall], [data-ckaddall]');
    if (all) {
      all.disabled = true;
      let n = 0;
      if (all.matches('[data-ckmoveall]'))
        for (const b of toMove) {
          all.textContent = `Sposto… ${++n}/${toMove.length}`;
          await moveHere(S.byId.get(b.id) || b).catch(() => {});
        }
      else {
        const said = [];
        for (const i of unknown) {
          all.textContent = `Aggiungo… ${++n}/${unknown.length}`;
          const a = await addHere(i);
          if (!a.book) said.push(a.k);
        }
        const left = said.filter((k) => k === 'edition' || k === 'error').length;
        toast(
          left
            ? `${plural(unknown.length - left, 'aggiunto', 'aggiunti')}; ${plural(left, 'resta da guardare', 'restano da guardare')}`
            : said.includes('review')
              ? 'Aggiunti; alcuni sono tra i libri da completare'
              : `${plural(unknown.length, 'libro aggiunto', 'libri aggiunti')} in ${short}`,
          4200,
        );
      }
      return openCheckReport();
    }
    const quick = e.target.closest('[data-ckquick]');
    if (quick) {
      quick.disabled = true;
      const a = await addHere(quick.dataset.ckquick);
      if (a.book) toast(`«${a.book.title}» aggiunto in ${short}`);
      else if (addSaid(a)) toast(addSaid(a), 4200);
      return openCheckReport();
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
        await moveHere(b);
      } catch {
        return;
      }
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
