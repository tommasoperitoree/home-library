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
// The copies on each shelf, in Library's order. Copies Per Shelf says it
// ("1, 2"); without it, one each and the extra copies on the first. They
// always add up to Copies (never fewer than one a shelf): more go on the
// first shelf, fewer come off the first ones with two or more. Like
// fitCounts_ / shelfCounts_ / perShelfText_ in apps-script/shelves.gs.
export function fitCounts(counts, total) {
  const c = counts.slice();
  let d = total - c.reduce((a, n) => a + n, 0);
  if (c.length && d > 0) c[0] += d;
  for (let i = 0; d < 0 && i < c.length; i++)
    while (d < 0 && c[i] > 1) {
      c[i]--;
      d++;
    }
  return c;
}
export function alignedCounts(shelves, per) {
  const p = String(per ?? '')
    .split(',')
    .map((x) => Math.floor(Number(x.trim())));
  return shelves.map((_, i) => (p[i] >= 1 ? p[i] : 1));
}
export const shelfCounts = (shelves, copies, per) => fitCounts(alignedCounts(shelves, per), copiesFor(copies, shelves));
// Copies Per Shelf: nothing when Copies already says it (one on each shelf but the first).
export const perShelfText = (counts) => (counts.slice(1).every((n) => n === 1) ? '' : counts.join(', '));
// One copy from shelf k to `to` (in place): a shelf left with none goes, `to`
// taking its place if it's new. Like _moveOne_ in apps-script/shelves.gs.
export function moveOne(list, counts, k, to) {
  const j = list.indexOf(to);
  if (j === k) return;
  counts[k]--;
  if (j >= 0) counts[j]++;
  if (counts[k] > 0) {
    if (j < 0) {
      list.push(to);
      counts.push(1);
    }
  } else if (j >= 0) {
    list.splice(k, 1);
    counts.splice(k, 1);
  } else {
    list[k] = to;
    counts[k] = 1;
  }
}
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

// An ISBN-10 or 13 as its ISBN-13 digits ('' for none), like isbnKey_ in apps-script/shelves.gs.
export function isbn13(s) {
  const d = String(s ?? '')
    .replace(/[^0-9X]/gi, '')
    .toUpperCase();
  if (d.length !== 10) return d;
  const c = '978' + d.slice(0, 9);
  let t = 0;
  for (let i = 0; i < 12; i++) t += +c[i] * (i % 2 ? 3 : 1);
  return c + ((10 - (t % 10)) % 10);
}
// Editions of one book (F8). Two books (compact format) that may be editions
// of one work: the same language, the same authors (one person, however
// spelled), the same main title (before the first ". ", accents and a leading
// article aside) and different ISBNs; never a book lent to us or one no longer
// in the house, and never two different volume numbers of a series. Like
// workKey_ / sameWork_ in apps-script/editions.gs: keep the two the same.
export function workKey(b) {
  if (!b || b.g || splitShelves(b.f).includes(NOT_OURS)) return '';
  const fold = (s) =>
    String(s ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const main = fold(String(b.t || '').split('. ')[0])
    .replace(/^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las)\s+|^(l|un|dell|nell|all)['’]\s*/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const who = String(b.a || '')
    .split(/\s*[,;]\s*/)
    .map((n) => fold(n).replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .sort()
    .join('+');
  if (!main || !who) return '';
  return (b.lang || 'Italian') + '|' + who + '|' + main;
}
export function sameWork(a, b) {
  const k = workKey(a);
  if (!k || k !== workKey(b)) return false;
  const ia = isbn13(a.isbn),
    ib = isbn13(b.isbn);
  if (!ia || !ib || ia === ib) return false;
  const sa = String(a.so ?? '').trim(),
    sb = String(b.so ?? '').trim();
  return !(sa && sb && sa !== sb);
}
const bookNum = (id) => {
  const m = String(id || '').match(/^B(\d+)$/);
  return m ? Number(m[1]) : Infinity;
};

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
  const countsOf = (b) => shelfCounts(shelvesOf(b), b.copies, b.pc);
  // Library, Copies (their sum) and Copies Per Shelf from the shelves and their copies.
  const writeCounts = (b, list, counts) => {
    if (list.length) b.l = list.join(', ');
    else delete b.l;
    const n = list.length ? counts.reduce((a, x) => a + x, 0) : copiesFor(b.copies, []);
    if (n > 1) b.copies = n;
    else delete b.copies;
    const pc = list.length ? perShelfText(counts) : '';
    if (pc) b.pc = pc;
    else delete b.pc;
    ownedNow(b);
  };
  // New shelves (an edit, a new book): each keeps its copies, a new one has one;
  // Copies stays, raised to the shelves. `old`/`was`: before the edit.
  const setShelves = (b, list, old = shelvesOf(b), was = countsOf(b)) => {
    const counts = list.map((s) => (old.includes(s) ? was[old.indexOf(s)] : 1));
    writeCounts(b, list, fitCounts(counts, copiesFor(b.copies, list)));
  };
  const setHeld = (b, list) => {
    const c = heldCells(list);
    for (const k of ['h', 'hf'])
      if (c[k]) b[k] = c[k];
      else delete b[k];
  };
  // A copy comes back to `to` (put back, a returned loan) from `from`, the
  // shelf it left. Back where it was, or from a shelf not known to one it's
  // already on: nothing changes. Otherwise it moves from there (or the first).
  const placeCopy = (b, to, from) => {
    const list = shelvesOf(b),
      counts = countsOf(b);
    if (!to) return;
    if (!list.length) return writeCounts(b, [to], [copiesFor(b.copies, [])]);
    const k = list.indexOf(from || '');
    if (k < 0 ? list.includes(to) : list[k] === to) return;
    moveOne(list, counts, k < 0 ? 0 : k, to);
    writeCounts(b, list, counts);
  };
  // `d` more copies (fewer when negative): on `shelf` (added if new), or with
  // no shelf the count only (more on the first shelf, fewer off the first ones).
  const addCopies = (b, shelf, d) => {
    const list = shelvesOf(b),
      isNew = !!shelf && !list.includes(shelf);
    const had = !list.length && (b.f || b.g) ? 0 : copiesFor(b.copies, list); // digital, lent to us or gone: no paper copy yet
    let counts = countsOf(b);
    if (!list.length) {
      if (shelf) {
        list.push(shelf);
        counts = [Math.max(1, had + d)];
      } else b.copies = Math.max(1, had + d);
    } else if (isNew) {
      list.push(shelf);
      counts.push(Math.max(1, d));
    } else if (shelf) counts[list.indexOf(shelf)] = Math.max(1, counts[list.indexOf(shelf)] + d);
    else counts = fitCounts(counts, Math.max(1, list.length, had + d));
    writeCounts(b, list, counts);
    return { status: isNew ? 'shelfAdded' : 'incremented', copies: copiesFor(b.copies, shelvesOf(b)) };
  };
  const isbnKey = (s) => {
    const d = key(s).toUpperCase();
    return d.length === 10 ? to13(d) : d;
  };
  // Editions (apps-script/editions.gs): the main edition of b's work, the work's books (the main first).
  const mainOf = (b) => {
    let id = b.id,
      eo = b.eo;
    for (let n = 0; eo && eo !== id && n < 5; n++) {
      const x = db.books.find((y) => y.id === eo);
      if (!x) break;
      id = eo;
      eo = x.eo;
    }
    return id;
  };
  const work = (main) => {
    const list = db.books.filter((x) => x.id !== main && mainOf(x) === main);
    const m = db.books.find((x) => x.id === main);
    return m ? [m, ...list] : list;
  };
  const workOf = (b) => work(mainOf(b));
  const others = (b) => (workOf(b).length > 1 ? workOf(b).filter((x) => x !== b) : []);
  const withOthers = (b, extra) => {
    const o = others(b);
    return ok(b, { ...extra, ...(o.length ? { books: o.map(clone) } : {}) });
  };
  const langOf = (b) => b.lang || 'Italian';
  const lentToUs = (b) => splitShelves(b.f).includes(NOT_OURS);
  const setEo = (b, v) => {
    if (v) b.eo = v;
    else delete b.eo;
  };
  // The editions left: the lowest BookID is the main, the others point at it; one alone is no work.
  const repoint = (rest) => {
    const sorted = rest.slice().sort((a, b) => bookNum(a.id) - bookNum(b.id) || a.r - b.r);
    sorted.forEach((x, n) => setEo(x, n && sorted.length > 1 ? sorted[0].id : ''));
  };
  const cantLink = (a, b) =>
    a === b
      ? "Un libro non può essere un'edizione di sé stesso"
      : lentToUs(a) || lentToUs(b)
        ? 'Un libro prestato da altri non si collega ad altre edizioni'
        : langOf(a) !== langOf(b)
          ? 'Le traduzioni non si collegano: serve la stessa lingua'
          : '';
  const dropFrom = (x, k, m) => {
    if (!x[k]) return;
    delete x[k][m];
    if (!Object.keys(x[k]).length) delete x[k];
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
        // Another edition of a book we have, said by a person: same language, not lent to us.
        let main = '';
        if (p.editionOf) {
          const of = db.books.find((x) => x.id === p.editionOf);
          if (!of) throw new Error('book not found: ' + p.editionOf);
          if (langOf(of) !== (p.language || (p.title ? 'Italian' : '') || 'Italian'))
            throw new Error('Le traduzioni non si collegano: serve la stessa lingua');
          if (lentToUs(of) || splitShelves(p.format).includes(NOT_OURS))
            throw new Error('Un libro prestato da altri non si collega ad altre edizioni');
          main = mainOf(of);
        }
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
          ['eo', main],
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
        // One copy from `from` (default the first shelf) to `library`; no library: that shelf goes,
        // its copies to the first.
        const b = need(p),
          list = shelvesOf(b),
          counts = countsOf(b);
        let k = list.indexOf(p.from || '');
        if (k < 0) k = 0;
        if (!p.library) {
          if (list.length) {
            const n = counts[k];
            list.splice(k, 1);
            counts.splice(k, 1);
            if (counts.length) counts[0] += n;
          }
        } else if (list.length) moveOne(list, counts, k, p.library);
        else {
          list.push(p.library);
          counts.push(copiesFor(b.copies, []));
        }
        writeCounts(b, list, counts);
        return ok(b);
      }
      if (a === 'removeShelf') {
        // One copy fewer on that shelf; the shelf goes with its last one, never the book's last shelf.
        const b = need(p),
          list = shelvesOf(b),
          counts = countsOf(b),
          k = list.indexOf(p.library);
        if (k < 0) throw new Error('Il libro non è in questo scaffale');
        if (counts[k] > 1) counts[k]--;
        else {
          if (list.length < 2) throw new Error('È il suo unico scaffale: usa Cambia scaffale');
          list.splice(k, 1);
          counts.splice(k, 1);
        }
        writeCounts(b, list, counts);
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
        if (p.read !== false) {
          for (const k of ['tr', 'tp', 'rn']) dropFrom(b, k, p.member);
          // Reading is per work: off their Da leggere on every edition.
          for (const x of others(b)) for (const k of ['tr', 'tp']) dropFrom(x, k, p.member);
        } else
          for (const x of others(b)) {
            // "Letto" undone: their finished reads of every edition go.
            x.rb = (x.rb || []).filter((m) => m !== p.member);
            dropFrom(x, 'rd', p.member);
            if (!x.rb.length) delete x.rb;
          }
        if (!b.rb.length) delete b.rb;
        if (!Object.keys(b.rd).length) delete b.rd;
        return withOthers(b, { readBy: rb });
      }
      if (a === 'setToRead') {
        const b = need(p);
        // Already on their list as another edition of the same work: nothing to add.
        if (p.on !== false && others(b).some((x) => x.tr && p.member in x.tr)) return ok(b);
        const tr = { ...(b.tr || {}) };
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
          // Off their Da leggere, whichever edition of the work is on it.
          for (const x of workOf(b)) for (const k of ['tr', 'tp']) dropFrom(x, k, p.member);
        }
        if (Object.keys(rn).length) b.rn = rn;
        else delete b.rn;
        return p.on === false ? ok(b) : withOthers(b);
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
          q = { ...(p.patch || {}) },
          old = shelvesOf(b),
          was = countsOf(b);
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
        setShelves(b, shelvesOf(b), old, was);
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
        for (const k of ['l', 'h', 'hf', 'copies', 'pc']) delete b[k];
        if (splitShelves(b.f).includes(NOT_OURS)) b.f = NOT_OURS;
        else delete b.f;
        return ok(b);
      }
      if (a === 'deleteBook') {
        const b = need(p);
        if (db.loans.some((l) => (l.bookId ? l.bookId === b.id : l.book === b.t)))
          throw new Error('Il libro è in prestito: segna prima la restituzione');
        // The main edition of a work: the others get a new one first.
        const rest = workOf(b).filter((x) => x !== b);
        repoint(rest);
        db.books = db.books.filter((x) => x !== b);
        return { ok: true, ...(rest.length ? { books: rest.map(clone) } : {}) };
      }
      if (a === 'linkEditions') {
        const x = db.books.find((y) => y.id === p.main),
          y = db.books.find((z) => z.id === p.other);
        if (!x || !y) throw new Error('book not found: ' + (x ? p.other : p.main));
        const why = cantLink(x, y);
        if (why) throw new Error(why);
        const main = mainOf(x),
          from = mainOf(y);
        if (main !== from) {
          for (const z of work(from)) setEo(z, main);
          setEo(
            db.books.find((z) => z.id === main),
            '',
          );
        }
        const books = work(main).map(clone);
        return { ok: true, row: books[0].r, book: books[0], books };
      }
      if (a === 'unlinkEdition') {
        const b = db.books.find((x) => x.id === p.id);
        if (!b) throw new Error('book not found: ' + p.id);
        const rest = workOf(b).filter((x) => x !== b);
        setEo(b, '');
        repoint(rest);
        return ok(b, { books: rest.map(clone) });
      }
      if (a === 'keepApart') {
        const pair = [String(p.a || ''), String(p.b || '')].sort();
        if (!pair[0] || pair[0] === pair[1]) throw new Error('two BookIDs are needed');
        db.apart = db.apart || [];
        if (!db.apart.some((x) => x[0] === pair[0] && x[1] === pair[1])) db.apart.push(pair);
        return { ok: true, apart: clone(db.apart) };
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
        // Another edition of a book we have: the app asks a person (editions: true).
        if (m && p.editions) {
          const found = { t: tidyTitle_(m.title), a: m.author ? tidyAuthor_(m.author) : '', isbn: p.isbn };
          if (m.language && m.language !== 'Italian') found.lang = m.language;
          const hit = db.books.find((x) => sameWork(found, x));
          if (hit) {
            const w = db.books.find((x) => x.id === mainOf(hit)) || hit;
            return {
              ok: true,
              status: 'otherEdition',
              isbn: p.isbn,
              library: p.library || '',
              work: clone(w),
              found: m,
            };
          }
        }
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
