// The script's write rules (apps-script/*.gs) in the browser, and the few
// constants both sides share. Nothing here touches the page, so the parity
// test (tests/parity.test.js) runs it in Node next to the real script, on the
// same library, and compares what each one answers.

export const FORMATS = ['Kindle', 'Apple Books', 'eBook', 'Audiolibro'];
export const NOT_OURS = 'Da altri';
export const GONE_REASONS = ['Regalato', 'Venduto', 'Perso'];
export const GIVEN_BACK = 'Restituito';
export const splitShelves = (v) => [
  ...new Set(
    String(v || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];
export const copiesFor = (raw, shelves) => Math.max(1, shelves.length, Math.floor(Number(raw)) || 1);
// Who has a copy off its shelf: Held By "Mamma, Marco" (one copy each), and
// Held From the shelf each took it from, in the same order ("" if not known).
// Like _heldOf_ / _heldCells_ in apps-script/books.gs.
export function heldOf(h, hf) {
  const by = [];
  String(h || '')
    .split(',')
    .map((x) => x.trim())
    .forEach((x) => x && !by.includes(x) && by.push(x));
  const from = String(hf || '')
    .split(',')
    .map((x) => x.trim());
  return by.map((x, i) => ({ by: x, from: from[i] || '' }));
}
// Held From without the unknown shelves at its end (a missing one is unknown too).
export const heldCells = (list) => {
  const from = list.map((x) => x.from);
  while (from.length && !from[from.length - 1]) from.pop();
  return { h: list.map((x) => x.by).join(', '), hf: from.join(', ') };
};
// The same as fold and todayISO in ui.js, which can't be imported here (it touches the page).
const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const todayISO = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

import { tidyTitle_, tidyAuthor_, isAuthorless_, NO_AUTHOR } from './tidy.js';
export const tidyTitle = tidyTitle_;
export const tidyAuthor = tidyAuthor_;

// The script's write rules (apps-script/*.gs), run on a copy of the library
// in the compact format { books, loans, review, wish }: the demo's whole
// "server", and the guess the app shows for a change made offline until the
// sheet confirms it. `look` stands in for the catalogues ({ isbn: info }).
export function localScript(look = {}) {
  let db = null;
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const to13 = (ten) => {
    const c = '978' + ten.slice(0, 9);
    let s = 0;
    for (let i = 0; i < 12; i++) s += +c[i] * (i % 2 ? 3 : 1);
    return c + ((10 - (s % 10)) % 10);
  };
  const bid = (n) => 'B' + String(n).padStart(4, '0');
  const newId = () => bid(Math.max(0, ...db.books.map((b) => +String(b.id).slice(1) || 0)) + 1);
  const find = (p) =>
    (p.id && db.books.find((b) => b.id === p.id)) ||
    db.books.find((b) => b.r === p.row && b.t === p.title) ||
    db.books.find((b) => b.t === p.title);
  const need = (p) => {
    const b = find(p);
    if (!b) throw new Error('book not found: ' + p.title);
    return b;
  };
  const nextRow = () => Math.max(1, ...db.books.map((b) => b.r)) + 1;
  const key = (s) => String(s || '').replace(/[^0-9X]/gi, '');
  const ok = (b, extra) => ({ ok: true, row: b.r, book: clone(b), ...extra });
  // The same shelf rules as apps-script/api.gs (_setShelves_, _placeCopy_, _addCopiesAt_).
  const shelvesOf = (b) => splitShelves(b.l);
  // Like _ownedNow_ in api.gs: a book lent to us, or no longer in the house, that gets a shelf or a digital copy is ours.
  const ownedNow = (b) => {
    const f = splitShelves(b.f),
      own = f.filter((x) => x !== NOT_OURS);
    if (b.g && (shelvesOf(b).length || own.length)) delete b.g;
    if (f.length === own.length || (!shelvesOf(b).length && !own.length)) return;
    if (own.length) b.f = own.join(', ');
    else delete b.f;
    delete b.bf;
  };
  const setShelves = (b, list) => {
    if (list.length) b.l = list.join(', ');
    else delete b.l;
    const n = copiesFor(b.copies, list);
    if (n > 1) b.copies = n;
    else delete b.copies;
    ownedNow(b);
  };
  const setHeld = (b, list) => {
    const c = heldCells(list);
    for (const k of ['h', 'hf'])
      if (c[k]) b[k] = c[k];
      else delete b[k];
  };
  const placeCopy = (b, to, from) => {
    const list = shelvesOf(b);
    if (!to || list.includes(to)) return;
    const k = list.indexOf(from || '');
    if (!list.length || copiesFor(b.copies, list) > list.length) list.push(to);
    else list[k >= 0 ? k : 0] = to;
    setShelves(b, list);
  };
  const addCopies = (b, shelf, d) => {
    const list = shelvesOf(b),
      isNew = !!shelf && !list.includes(shelf);
    const had = !list.length && (b.f || b.g) ? 0 : copiesFor(b.copies, list); // digital, lent to us or gone: no paper copy yet
    if (isNew) list.push(shelf);
    b.copies = Math.max(1, list.length, had + d);
    setShelves(b, list);
    return { status: isNew ? 'shelfAdded' : 'incremented', copies: copiesFor(b.copies, list) };
  };
  const isbnKey = (s) => {
    const d = key(s).toUpperCase();
    return d.length === 10 ? to13(d) : d;
  };
  const dropWishes = (wishId, isbn) => {
    const k = isbnKey(isbn),
      gone = db.wish.filter((w) => w.w === wishId || (k && isbnKey(w.isbn) === k)).map((w) => w.w);
    db.wish = db.wish.filter((w) => !gone.includes(w.w));
    return gone.length ? { wishGone: gone } : {};
  };
  return {
    use(d) {
      db = d;
      return this;
    },
    // A copy of the library as it stands (the parity test compares it with the sheet).
    state() {
      return clone(db);
    },
    run(a, p) {
      if (a === 'addBook') {
        // Like _appendBooksRow_: tidied, and "AA.VV." for a dictionary or a songbook without an author.
        const t = tidyTitle_(p.title),
          au = p.author ? tidyAuthor_(p.author) : isAuthorless_(t) ? NO_AUTHOR : '';
        const b = { r: nextRow(), id: newId(), t, a: au, added: todayISO() };
        setShelves(b, splitShelves(p.shelf));
        if (p.language && p.language !== 'Italian') b.lang = p.language;
        for (const [k, v] of [
          ['isbn', p.isbn],
          ['pub', p.publisher],
          ['year', p.year],
          ['cover', p.coverUrl],
          ['sn', p.seriesName],
          ['so', p.seriesOrder],
          ['notes', p.notes],
          ['subjects', p.subjects],
          ['f', p.format],
          ['bf', splitShelves(p.format).includes(NOT_OURS) ? p.borrowedFrom : ''],
        ])
          if (v) b[k] = v;
        ownedNow(b);
        db.books.push(b);
        if (p.isbn) db.review = db.review.filter((x) => key(x.isbn) !== key(p.isbn));
        return ok(b, dropWishes(p.wishId, p.isbn));
      }
      if (a === 'saveWish') {
        if (!String(p.title || '').trim()) throw new Error('Serve almeno il titolo');
        const w = {
          t: tidyTitle_(p.title.trim()),
          a: tidyAuthor_(p.author),
          isbn: isbnKey(p.isbn),
          cover: p.cover || '',
          link: p.link || '',
          by: p.requestedBy || '',
          notes: p.notes || '',
        };
        if (p.wishId) {
          const old = db.wish.find((x) => x.w === p.wishId);
          if (!old) throw new Error('wish not found');
          Object.assign(old, w);
          return { ok: true, wish: clone(old) };
        }
        const same = db.wish.find((x) =>
          w.isbn || x.isbn ? w.isbn && isbnKey(x.isbn) === w.isbn : fold(x.t) === fold(w.t) && fold(x.a) === fold(w.a),
        );
        if (same) return { ok: true, duplicate: true, wish: clone(same) };
        w.w = 'W' + String(Math.max(0, ...db.wish.map((x) => +x.w.slice(1) || 0)) + 1).padStart(4, '0');
        w.added = todayISO();
        db.wish.push(w);
        return { ok: true, wish: clone(w) };
      }
      if (a === 'removeWish') {
        const n = db.wish.length;
        db.wish = db.wish.filter((x) => x.w !== p.wishId);
        return { ok: true, removed: n - db.wish.length, wishGone: [p.wishId] };
      }
      if (a === 'dismissReview') {
        const n = db.review.length;
        db.review = db.review.filter((x) => key(x.isbn) !== key(p.isbn));
        return { ok: true, removed: n - db.review.length };
      }
      if (a === 'setHeldBy') {
        const b = need(p);
        let list = heldOf(b.h, b.hf);
        if (p.member) {
          // One person's copy: taken (from a shelf, or over from `takeFrom`), or put back.
          const mine = list.find((x) => x.by === p.member);
          list = list.filter((x) => x.by !== p.member);
          if (p.on) {
            const other = p.takeFrom ? list.find((x) => x.by === p.takeFrom) : null;
            if (other) list = list.filter((x) => x !== other);
            // Taken again (a second tap, a write sent twice): the copy keeps its shelf.
            const from = other ? other.from : String(p.from || '').trim() || mine?.from || '';
            list.push({ by: p.member, from });
          } else if (p.library !== undefined) placeCopy(b, p.library, p.from || mine?.from);
        } else {
          // An older app's write: the whole book to one person, or to nobody.
          list = heldOf(p.heldBy, '');
          if (p.library !== undefined) placeCopy(b, p.library, p.from);
        }
        setHeld(b, list);
        return ok(b);
      }
      if (a === 'setLibrary') {
        const b = need(p),
          list = shelvesOf(b);
        let k = list.indexOf(p.from || '');
        if (k < 0) k = 0;
        if (!p.library) list.splice(k, 1);
        else if (list.length) list[k] = p.library;
        else list.push(p.library);
        setShelves(b, [...new Set(list)]);
        return ok(b);
      }
      if (a === 'removeShelf') {
        const b = need(p),
          list = shelvesOf(b),
          k = list.indexOf(p.library);
        if (k < 0) throw new Error('Il libro non è in questo scaffale');
        if (list.length < 2) throw new Error('È il suo unico scaffale: usa Cambia scaffale');
        const was = copiesFor(b.copies, list);
        list.splice(k, 1);
        b.copies = Math.max(list.length, was - 1);
        setShelves(b, list);
        return ok(b);
      }
      if (a === 'setRead') {
        const b = need(p);
        const rb = (b.rb || []).filter((m) => m !== p.member);
        const rd = { ...(b.rd || {}) };
        delete rd[p.member];
        if (p.read !== false) {
          rb.push(p.member);
          rd[p.member] = p.date || todayISO();
        }
        b.rb = rb;
        b.rd = rd;
        if (p.read !== false)
          for (const k of ['tr', 'tp', 'rn'])
            if (b[k]) {
              delete b[k][p.member];
              if (!Object.keys(b[k]).length) delete b[k];
            }
        return ok(b, { readBy: rb });
      }
      if (a === 'setToRead') {
        const b = need(p),
          tr = { ...(b.tr || {}) };
        delete tr[p.member];
        if (p.on !== false) tr[p.member] = todayISO();
        if (Object.keys(tr).length) b.tr = tr;
        else delete b.tr;
        if (b.tp) {
          delete b.tp[p.member];
          if (!Object.keys(b.tp).length) delete b.tp;
        }
        return ok(b);
      }
      if (a === 'setToReadOrder') {
        const order = {};
        for (const b of db.books) {
          if (!b.tr || !(p.member in b.tr)) continue;
          const k = (p.ids || []).indexOf(b.id);
          const tp = { ...(b.tp || {}) };
          delete tp[p.member];
          if (k >= 0) {
            tp[p.member] = order[b.id] = k + 1;
          }
          if (Object.keys(tp).length) b.tp = tp;
          else delete b.tp;
        }
        return { ok: true, order };
      }
      if (a === 'setReading') {
        const b = need(p),
          rn = { ...(b.rn || {}) };
        delete rn[p.member];
        if (p.on !== false) {
          rn[p.member] = p.date || todayISO();
          for (const k of ['tr', 'tp'])
            if (b[k]) {
              delete b[k][p.member];
              if (!Object.keys(b[k]).length) delete b[k];
            }
        }
        if (Object.keys(rn).length) b.rn = rn;
        else delete b.rn;
        return ok(b);
      }
      if (a === 'setCover') {
        const b = need(p);
        b.cover = p.cover;
        return ok(b);
      }
      // A photo goes to the family's Drive (apps-script/covers.gs): the demo has none.
      if (a === 'uploadCover') {
        need(p);
        throw new Error('Nella prova le foto non si salvano: serve il foglio di casa');
      }
      if (a === 'updateBook') {
        const b = need(p),
          q = { ...(p.patch || {}) };
        // Like handleUpdateBook: a title is never blanked; title and author are tidied.
        if ('title' in q && !String(q.title || '').trim()) delete q.title;
        if (q.title) q.title = tidyTitle_(q.title);
        if ('author' in q && q.author) q.author = tidyAuthor_(q.author);
        const map = {
          title: 't',
          author: 'a',
          publisher: 'pub',
          year: 'year',
          language: 'lang',
          isbn: 'isbn',
          notes: 'notes',
          seriesName: 'sn',
          seriesOrder: 'so',
          cover: 'cover',
          copies: 'copies',
          library: 'l',
          subjects: 'subjects',
          format: 'f',
          borrowedFrom: 'bf',
        };
        for (const k in q)
          if (map[k]) {
            if (q[k] === '' || q[k] === null) delete b[map[k]];
            else b[map[k]] = q[k];
          }
        setShelves(b, shelvesOf(b));
        if (q.title && q.title !== p.title)
          db.loans.forEach((l) => {
            if (l.book === p.title) l.book = q.title;
          });
        return ok(b);
      }
      // Like handleMarkGone in api.gs: the row stays with its reads; a blank reason undoes it.
      if (a === 'markGone') {
        const b = need(p);
        if (!p.reason) {
          delete b.g;
          return ok(b);
        }
        if (db.loans.some((l) => (l.bookId ? l.bookId === b.id : l.book === b.t)))
          throw new Error('Il libro è in prestito: segna prima la restituzione');
        b.g = p.reason;
        for (const k of ['l', 'h', 'hf', 'copies']) delete b[k];
        if (splitShelves(b.f).includes(NOT_OURS)) b.f = NOT_OURS;
        else delete b.f;
        return ok(b);
      }
      if (a === 'deleteBook') {
        const b = need(p);
        db.books = db.books.filter((x) => x !== b);
        return { ok: true };
      }
      if (a === 'lendBook') {
        const l = {
          id: 'L' + String(db.loans.length + 10).padStart(3, '0'),
          bookId: find(p)?.id || '',
          book: p.title,
          library: p.library || '',
          lentBy: p.lentBy,
          borrowedBy: p.borrowedBy,
          dateLent: todayISO(),
          expectedReturn: p.expectedReturn || '',
          notes: p.notes || '',
        };
        db.loans.push(l);
        return { ok: true, loanId: l.id, loan: clone(l) };
      }
      if (a === 'returnBook') {
        const l = db.loans.find((x) => x.id === p.loanId);
        if (!l) throw new Error('loan not found');
        db.loans = db.loans.filter((x) => x !== l);
        // Kept, with the day it came back (the sheet fills DateReturned).
        const d = todayISO().split('-');
        db.past = [{ ...l, dateReturned: `${d[2]}/${d[1]}/${d[0]}` }, ...(db.past || [])];
        if (p.library === undefined) return { ok: true };
        let b = find({ id: p.id || l.bookId, title: p.title });
        if (!b) {
          b = { r: nextRow(), id: newId(), t: tidyTitle_(p.title), a: '', l: p.library, added: todayISO() };
          db.books.push(b);
          return ok(b, { addedToBooks: true });
        }
        placeCopy(b, p.library, p.from || l.library);
        // A single copy is back on its shelf: nobody has it. With more, whoever has another keeps it.
        if (copiesFor(b.copies, shelvesOf(b)) <= 1) setHeld(b, []);
        return ok(b);
      }
      if (a === 'scanIsbn') {
        const ex = db.books.filter((b) => key(b.isbn) === key(p.isbn));
        if (ex.length) return { ok: true, status: 'duplicate', isbn: p.isbn };
        const m = look[p.isbn];
        if (!m) {
          db.review.push({ isbn: p.isbn, library: p.library || '', status: 'Manca Titolo', added: todayISO() });
          return { ok: true, status: 'notFound', isbn: p.isbn };
        }
        const b = {
          r: nextRow(),
          id: newId(),
          t: m.title,
          a: m.author,
          isbn: p.isbn,
          pub: m.publisher,
          year: m.year,
          l: p.library,
          added: todayISO(),
        };
        db.books.push(b);
        return ok(b, { status: 'added', ...dropWishes('', p.isbn) });
      }
      if (a === 'setCopies') {
        const b = db.books.find((x) => key(x.isbn) === key(p.isbn) && shelvesOf(x).includes(p.library));
        b.copies = p.copies;
        setShelves(b, shelvesOf(b));
        return ok(b, { copies: b.copies || 1 });
      }
      if (a === 'addCopies') {
        const b = need(p);
        return ok(b, { copies: addCopies(b, '', Math.trunc(Number(p.delta)) || 0).copies });
      }
      if (a === 'addCopyToShelf') {
        const same = p.isbn ? db.books.filter((x) => key(x.isbn) === key(p.isbn)) : [];
        const b = same.find((x) => shelvesOf(x).includes(p.library)) || same[0] || need(p);
        return ok(b, addCopies(b, p.library || '', 1));
      }
      throw new Error('unknown action');
    },
  };
}
