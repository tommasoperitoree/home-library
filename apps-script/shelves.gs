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

// Writes Library, then raises Copies if there are now more shelves than copies.
function _setShelves_(t, i, shelves) {
  const c = t.col('library');
  if (c < 0) return;
  const v = joinShelves_(shelves);
  t.sheet.getRange(i + 1, c + 1).setValue(cellText_(v));
  t.values[i][c] = v;
  _keepCopies_(t, i);
  _ownedNow_(t, i);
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

// Copies ≥ number of shelves, ≥ 1. Returns the copies now in the row.
function _keepCopies_(t, i) {
  const c = t.col('copies');
  if (c < 0) return 1;
  const now = Number(t.values[i][c]) || 0;
  const want = copiesFor_(now, _shelvesAt_(t, i));
  if (want !== now) _setCell_(t, i, 'copies', want);
  return want;
}

// A copy comes back to `to` (putting it back, a returned loan). Already one of
// its shelves: nothing changes. Otherwise the copy that was on `from` (when
// given and that shelf has no spare copy) or a spare copy (Copies > shelves)
// lands there; failing both, the first shelf's copy moves.
function _placeCopy_(t, i, to, from) {
  to = String(to || '').trim();
  const shelves = _shelvesAt_(t, i);
  if (!to || shelves.indexOf(to) >= 0) return;
  const copies = t.col('copies') >= 0 ? Number(t.values[i][t.col('copies')]) || 1 : 1;
  const k = shelves.indexOf(String(from || '').trim());
  if (!shelves.length || copies > shelves.length) shelves.push(to);
  else shelves[k >= 0 ? k : 0] = to;
  _setShelves_(t, i, shelves);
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
  const c = t.col('copies');
  // Digital only or lent to us: no paper copy yet, so the first shelf brings one, not two.
  const gone = t.col('gone') >= 0 && String(t.values[i][t.col('gone')] || '').trim() !== '';
  const paperless =
    !shelves.length && (gone || (t.col('format') >= 0 && normalizeFormats_(t.values[i][t.col('format')]).length > 0));
  const had = c >= 0 && !paperless ? copiesFor_(t.values[i][c], shelves) : paperless ? 0 : 1;
  const isNew = !!library && shelves.indexOf(library) < 0;
  if (isNew) shelves.push(library);
  if (c >= 0) {
    const copies = Math.max(1, shelves.length, had + delta);
    t.sheet.getRange(i + 1, c + 1).setValue(copies);
    t.values[i][c] = copies;
  }
  if (isNew) _setShelves_(t, i, shelves);
  return { row: i + 1, copies: c >= 0 ? t.values[i][c] : 1, status: isNew ? 'shelfAdded' : 'incremented' };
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
    t.sheet.getRange(match.row, t.col('copies') + 1).setValue(copies);
    t.values[match.row - 1][t.col('copies')] = copies;
    const now = _keepCopies_(t, match.row - 1);
    return _bookResponse_(ss, match.row, { copies: now });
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
