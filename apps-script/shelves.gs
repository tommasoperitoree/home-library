// Shelves and copies: a book's shelves (Library) and how many copies it has.
// Part of the project described in api.gs.

// ─────────────────────────────────────────────────────────────────────────
// SHELVES AND COPIES
// ─────────────────────────────────────────────────────────────────────────
// One row per book. Library lists its shelves, comma-separated (what a
// Google Sheets chip dropdown with multiple selections writes); Copies is
// the total and never fewer than the shelves. Copies beyond that are on one
// of the shelves, no matter which.

function splitShelves_(v) {
  const out = [];
  String(v === null || v === undefined ? '' : v)
    .split(',')
    .forEach((x) => {
      const s = x.trim();
      if (s && out.indexOf(s) < 0) out.push(s);
    });
  return out;
}
const joinShelves_ = (shelves) => shelves.join(', ');
const copiesFor_ = (raw, shelves) => Math.max(1, shelves.length, Math.floor(Number(raw)) || 1);

// The book's copies at row index i (never fewer than its shelves).
const _copiesAt_ = (t, i) => copiesFor_(t.col('copies') >= 0 ? t.values[i][t.col('copies')] : '', _shelvesAt_(t, i));
function _shelvesAt_(t, i) {
  return t.col('library') >= 0 ? splitShelves_(t.values[i][t.col('library')]) : [];
}

// The copies on each shelf, in Library's order (fitCounts / shelfCounts /
// perShelfText / moveOne in js/rules.js). Copies Per Shelf says it ("1, 2");
// without it, one each and the extra copies on the first. They always add up
// to Copies (never fewer than one a shelf): more go on the first shelf, fewer
// come off the first ones with two or more.
function fitCounts_(counts, total) {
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
// Copies Per Shelf as written, one at least on each shelf (a missing one: one).
function alignedCounts_(shelves, per) {
  const p = String(per === null || per === undefined ? '' : per)
    .split(',')
    .map((x) => Math.floor(Number(x.trim())));
  return shelves.map((_, i) => (p[i] >= 1 ? p[i] : 1));
}
const shelfCounts_ = (shelves, copies, per) => fitCounts_(alignedCounts_(shelves, per), copiesFor_(copies, shelves));
// Copies Per Shelf: nothing when Copies already says it (one on each shelf but the first).
const perShelfText_ = (counts) => (counts.slice(1).every((n) => n === 1) ? '' : counts.join(', '));
// One copy from shelf k to `to` (in place): a shelf left with none goes, `to`
// taking its place if it's new.
function _moveOne_(list, counts, k, to) {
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
const _cellAt_ = (t, i, k) => (t.col(k) >= 0 ? t.values[i][t.col(k)] : '');
const _countsAt_ = (t, i) =>
  shelfCounts_(_shelvesAt_(t, i), _cellAt_(t, i, 'copies'), _cellAt_(t, i, 'copiespershelf'));

// Library, Copies (their sum, never below one) and Copies Per Shelf from the
// shelves and their copies; then _ownedNow_.
function _writeCounts_(t, i, shelves, counts) {
  if (t.col('library') < 0) return;
  _setCell_(t, i, 'library', joinShelves_(shelves));
  if (t.col('copies') >= 0) {
    const n = shelves.length ? counts.reduce((a, x) => a + x, 0) : copiesFor_(_cellAt_(t, i, 'copies'), []);
    if ((Number(_cellAt_(t, i, 'copies')) || 0) !== n) _setCell_(t, i, 'copies', n);
  }
  const per = shelves.length ? perShelfText_(counts) : '';
  if (per) _ensurePerShelfColumn_(t);
  if (t.col('copiespershelf') >= 0 && String(_cellAt_(t, i, 'copiespershelf')) !== per)
    _setCell_(t, i, 'copiespershelf', per);
  _ownedNow_(t, i);
}
// Copies Per Shelf, as plain text: "1, 2" must never become the number 1.2.
function _ensurePerShelfColumn_(t) {
  if (t.col('copiespershelf') >= 0) return t.col('copiespershelf');
  const c = _ensureColumn_(t, 'Copies Per Shelf');
  const r = t.sheet.getRange(1, c + 1, Math.max(1, t.sheet.getMaxRows()), 1);
  if (r.setNumberFormat) r.setNumberFormat('@');
  return c;
}

// New shelves (an edit): each keeps its copies, a new one has one; Copies
// stays, raised to the shelves. `old` and `was`: the shelves and their copies
// before the edit (default: the row as it is).
function _setShelves_(t, i, shelves, old, was) {
  old = old || _shelvesAt_(t, i);
  was = was || _countsAt_(t, i);
  const counts = shelves.map((s) => (old.indexOf(s) >= 0 ? was[old.indexOf(s)] : 1));
  _writeCounts_(t, i, shelves, fitCounts_(counts, copiesFor_(_cellAt_(t, i, 'copies'), shelves)));
}

// A book lent to us ("Da altri"), or one no longer in the house (Gone), that
// now has a shelf or a digital copy of ours is ours: drop "Da altri", who lent
// it and Gone.
function _ownedNow_(t, i) {
  const fc = t.col('format');
  const formats = fc >= 0 ? normalizeFormats_(t.values[i][fc]) : [];
  const own = formats.filter((f) => f !== NOT_OURS);
  if (t.col('gone') >= 0 && String(t.values[i][t.col('gone')] || '').trim() && (_shelvesAt_(t, i).length || own.length))
    _setCell_(t, i, 'gone', '');
  if (fc < 0) return;
  if (formats.indexOf(NOT_OURS) < 0) return;
  if (!_shelvesAt_(t, i).length && !own.length) return;
  _setCell_(t, i, 'format', joinShelves_(own));
  const bc = t.col('borrowedfrom');
  if (bc >= 0 && t.values[i][bc] !== '') _setCell_(t, i, 'borrowedfrom', '');
}

// A copy comes back to `to` (put back, a returned loan) from `from`, the
// shelf it left. Back where it was, or from a shelf not known to one it's
// already on: nothing changes. Otherwise it moves from there (or the first).
function _placeCopy_(t, i, to, from) {
  to = String(to || '').trim();
  if (!to) return;
  const shelves = _shelvesAt_(t, i),
    counts = _countsAt_(t, i);
  if (!shelves.length) return _writeCounts_(t, i, [to], [copiesFor_(_cellAt_(t, i, 'copies'), [])]);
  const k = shelves.indexOf(String(from || '').trim());
  if (k < 0 ? shelves.indexOf(to) >= 0 : shelves[k] === to) return;
  _moveOne_(shelves, counts, k < 0 ? 0 : k, to);
  _writeCounts_(t, i, shelves, counts);
}

function isbnKey_(raw) {
  const s = String(raw || '')
    .replace(/[^0-9Xx]/g, '')
    .toUpperCase();
  if (s.length !== 10) return s;
  const core = '978' + s.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(core[i]) * (i % 2 ? 3 : 1);
  return core + ((10 - (sum % 10)) % 10);
}

function _findBooksByIsbn_(ss, isbn) {
  const t = _booksTable_(ss);
  const key = isbnKey_(isbn);
  const isbnC = t.col('isbn');
  if (!key || isbnC < 0) return [];
  const get = (r, k) => (t.col(k) >= 0 ? t.values[r][t.col(k)] : '');
  const out = [];
  for (let r = 1; r < t.values.length; r++) {
    if (isbnKey_(t.values[r][isbnC]) !== key) continue;
    const shelves = splitShelves_(get(r, 'library'));
    out.push({
      row: r + 1,
      id: String(get(r, 'bookid') || '').trim(),
      title: String(get(r, 'title') || '').trim(),
      author: String(get(r, 'author') || '').trim(),
      library: joinShelves_(shelves),
      shelves,
      copies: copiesFor_(get(r, 'copies'), shelves),
      perShelf: shelfCounts_(shelves, get(r, 'copies'), get(r, 'copiespershelf')),
      cover: String(get(r, 'coverurl') || '').trim(),
      heldBy: String(get(r, 'heldby') || '').trim(),
    });
  }
  return out;
}

// `delta` more copies of the book at row index i, on `library` (added to its
// shelves if it isn't there; no shelf: just the count). Caller holds the lock.
// Returns { row, copies, status: 'incremented' | 'shelfAdded' }.
function _addCopiesAt_(t, i, library, delta) {
  library = String(library || '').trim();
  const shelves = _shelvesAt_(t, i);
  // Digital only or lent to us: no paper copy yet, so the first shelf brings one, not two.
  const gone = String(_cellAt_(t, i, 'gone') || '').trim() !== '';
  const paperless = !shelves.length && (gone || normalizeFormats_(_cellAt_(t, i, 'format')).length > 0);
  const had = paperless ? 0 : copiesFor_(_cellAt_(t, i, 'copies'), shelves);
  const isNew = !!library && shelves.indexOf(library) < 0;
  let counts = _countsAt_(t, i);
  if (!shelves.length) {
    if (library) {
      shelves.push(library);
      counts = [Math.max(1, had + delta)];
    } else if (t.col('copies') >= 0) _setCell_(t, i, 'copies', Math.max(1, had + delta));
  } else if (isNew) {
    shelves.push(library);
    counts.push(Math.max(1, delta));
  } else if (library) {
    const k = shelves.indexOf(library);
    counts[k] = Math.max(1, counts[k] + delta);
  } else counts = fitCounts_(counts, Math.max(1, shelves.length, had + delta));
  _writeCounts_(t, i, shelves, counts);
  return {
    row: i + 1,
    copies: copiesFor_(_cellAt_(t, i, 'copies'), _shelvesAt_(t, i)),
    status: isNew ? 'shelfAdded' : 'incremented',
  };
}

// The row of this ISBN to add copies to: the one already on `library`, else the first.
function _isbnRowIndex_(ss, isbn, library) {
  const matches = _findBooksByIsbn_(ss, isbn);
  if (!matches.length) return -1;
  const here = matches.find((m) => m.shelves.indexOf(String(library || '').trim()) >= 0);
  return (here || matches[0]).row - 1;
}

// Adds `delta` copies of this ISBN on this shelf. Caller holds the lock.
function _bumpCopies_(ss, isbn, library, delta) {
  const i = _isbnRowIndex_(ss, isbn, library);
  return i < 0 ? null : _addCopiesAt_(_booksTable_(ss), i, library, delta);
}

// { id | row+title, delta }: that many copies more (or fewer, never below one
// per shelf). A difference, not a number, so two people pressing + at once,
// or a + queued offline, add up instead of one overwriting the other.
function handleAddCopies(ss, p) {
  const delta = Math.trunc(Number(p.delta));
  if (!delta) return jsonResponse({ error: 'delta is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const r = _addCopiesAt_(t, i, '', delta);
    return _bookResponse_(ss, r.row, { copies: r.copies });
  });
}

// Kept for older clients: Copies by ISBN + shelf. The app now uses addCopies.
function handleSetCopies(ss, p) {
  const copies = Math.floor(Number(p.copies));
  if (!(copies >= 1)) return jsonResponse({ error: 'copies must be at least 1' });
  return withLock_(() => {
    const match = _findBooksByIsbn_(ss, p.isbn).find((m) => m.shelves.indexOf(String(p.library || '').trim()) >= 0);
    if (!match) return jsonResponse({ error: 'book not found on this shelf' });
    const t = _booksTable_(ss);
    const i = match.row - 1;
    _setCell_(t, i, 'copies', copies);
    _setShelves_(t, i, _shelvesAt_(t, i)); // the shelves' copies made to add up
    return _bookResponse_(ss, match.row, { copies: copiesFor_(_cellAt_(t, i, 'copies'), _shelvesAt_(t, i)) });
  });
}

// One more copy on `library`: the book's row counts one more, and gets that
// shelf if it wasn't on it. Found by ISBN, or by id/row/title for books
// without one.
function handleAddCopyToShelf(ss, p) {
  return withLock_(() => {
    const r = _addCopy_(ss, p);
    return _bookResponse_(ss, r.row, { status: r.status, copies: r.copies });
  });
}

// { row, status: 'incremented' | 'shelfAdded', copies }. Caller holds the lock.
function _addCopy_(ss, p) {
  const t = _booksTable_(ss);
  let i = p.isbn ? _isbnRowIndex_(ss, p.isbn, p.library) : -1;
  if (i < 0) i = _needBookIndex_(t, p);
  return _addCopiesAt_(t, i, p.library, 1);
}
