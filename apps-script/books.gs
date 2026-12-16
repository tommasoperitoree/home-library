// Books: reading the library for the app (the compact format), finding a
// book's row, BookIDs, and the writes to a book's own row (add, edit, delete,
// gone, held by, shelf, cover). Part of the project described in api.gs.

// ─────────────────────────────────────────────────────────────────────────
// READING
// ─────────────────────────────────────────────────────────────────────────
// Compact book format shared with scripts/sync.py and js/api.js:
//   { r: row, id: BookID, t: title, a: author, l: shelves ("A, B"), lang (omitted when
//     Italian), h: held by ("Mamma, Marco": one copy each), hf: the shelf each took
//     it from, in the same order, sn/so: series name/order, isbn, pub, year, cover,
//     subjects, notes, copies (when > 1), f: digital formats ("Kindle, Apple Books"),
//     or "Da altri" for a book lent to us; bf: who lent it,
//     g: why it's no longer in the house (Regalato, Venduto, Perso, Restituito),
//     eo: the BookID of the main edition of its work (editions.gs),
//     added: 'yyyy-mm-dd',
//     rb: [read by, family order], rd: { reader: 'yyyy-mm-dd' finished },
//     tr: { reader: 'yyyy-mm-dd' added to their Da leggere },
//     tp: { reader: n, their Da leggere order, 1 first },
//     rn: { reader: 'yyyy-mm-dd' started reading it } }
// `reads` is readsByBook_(), `toRead` toReadByBook_(), `reading` readingByBook_():
// { BookID: { reader: 'yyyy-mm-dd' or '' } }.

function _bookReader_(header, reads, toRead, reading, order) {
  const idx = {};
  [
    'bookid',
    'title',
    'author',
    'library',
    'language',
    'heldby',
    'heldfrom',
    'seriesname',
    'seriesorder',
    'isbn',
    'publisher',
    'year',
    'coverurl',
    'subjects',
    'notes',
    'copies',
    'copiespershelf',
    'readby',
    'format',
    'borrowedfrom',
    'gone',
    'editionof',
  ].forEach((k) => {
    idx[k] = header.indexOf(k);
  });
  idx.added = header.indexOf('added') >= 0 ? header.indexOf('added') : header.indexOf('scannedtime');
  const tz = Session.getScriptTimeZone();
  return (row, rowNum) => {
    const raw = (k) => (idx[k] >= 0 ? row[idx[k]] : '');
    const str = (k) => {
      const v = raw(k);
      return v === null || v === undefined ? '' : String(v).trim();
    };
    const title = str('title');
    if (!title) return null;
    const book = { r: rowNum, t: title, a: str('author') };
    const put = (key, value) => {
      if (value !== '' && value !== null && value !== undefined) book[key] = value;
    };
    put('id', str('bookid'));
    put('l', joinShelves_(splitShelves_(str('library'))));
    const lang = normalizeLanguage(str('language'));
    if (lang && lang !== 'Italian') book.lang = lang;
    put('h', str('heldby'));
    put('hf', str('heldfrom'));
    put('sn', str('seriesname'));
    put('so', str('seriesorder'));
    put('isbn', str('isbn'));
    put('pub', str('publisher'));
    put('year', str('year'));
    put('cover', str('coverurl'));
    put('subjects', str('subjects'));
    put('notes', str('notes'));
    const shelves = splitShelves_(str('library'));
    const copies = copiesFor_(raw('copies'), shelves);
    if (copies > 1) book.copies = copies;
    // The copies on each shelf, when Copies alone doesn't say it (one each, the rest on the first).
    put('pc', shelves.length ? perShelfText_(shelfCounts_(shelves, raw('copies'), raw('copiespershelf'))) : '');
    put('f', joinShelves_(normalizeFormats_(str('format'))));
    put('bf', str('borrowedfrom'));
    put('g', str('gone'));
    put('eo', str('editionof'));
    const added = raw('added');
    if (isDate_(added)) book.added = Utilities.formatDate(added, tz, 'yyyy-MM-dd');
    // Who read it: the ReadLog, plus the old ReadBy column until prepareSheet folds it in.
    const when = Object.assign({}, (reads && book.id && reads[book.id]) || {});
    parseReadBy_(raw('readby')).forEach((n) => {
      if (!(n in when)) when[n] = '';
    });
    const readBy = formatReadBy_(Object.keys(when));
    if (readBy) {
      book.rb = parseReadBy_(readBy);
      const rd = {};
      book.rb.forEach((n) => {
        if (when[n]) rd[n] = when[n];
      });
      if (Object.keys(rd).length) book.rd = rd;
    }
    const wants = toRead && book.id && toRead[book.id];
    if (wants && Object.keys(wants).length) book.tr = Object.assign({}, wants);
    const place = order && book.id && order[book.id];
    if (place && Object.keys(place).length) book.tp = Object.assign({}, place);
    const now = reading && book.id && reading[book.id];
    if (now && Object.keys(now).length) book.rn = Object.assign({}, now);
    return book;
  };
}

function parseBooks(sheet, reads, toRead, reading, order) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  const read = _bookReader_(rows.shift().map(normalizeHeaderKey), reads, toRead, reading, order);
  const books = [];
  rows.forEach((row, i) => {
    const b = read(row, i + 2);
    if (b) books.push(b);
  });
  return books;
}

// Only active (unreturned) loans.
function parseLoans(sheet) {
  if (!sheet) return [];
  return _activeLoans_(sheet.getDataRange().getValues());
}
function _activeLoans_(values) {
  const rows = values.slice(1);
  const header = values[0].map(normalizeHeaderKey);
  const loans = [];
  for (const row of rows) {
    const loan = _loanFromRow_(header, row);
    if (loan && !loan._returned) {
      delete loan._returned;
      loans.push(loan);
    }
  }
  return loans;
}
// Returned loans (F2), the most recent row first: each with dateReturned.
function _pastLoans_(values) {
  const header = values[0].map(normalizeHeaderKey);
  const c = header.indexOf('datereturned');
  const past = [];
  for (let r = values.length - 1; r >= 1; r--) {
    const loan = _loanFromRow_(header, values[r]);
    if (!loan || !loan._returned) continue;
    delete loan._returned;
    loan.dateReturned = formatDateDMY(values[r][c]);
    past.push(loan);
  }
  return past;
}

// Everyone a book was ever lent to, returned loans too, the latest first: the
// lend form suggests them.
function borrowersAll_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return _borrowers_(sheet.getDataRange().getValues());
}
function _borrowers_(values) {
  const rows = values.slice(1);
  const header = values[0].map(normalizeHeaderKey);
  const names = [];
  for (let r = rows.length - 1; r >= 0; r--) {
    const l = _loanFromRow_(header, rows[r]);
    if (l && l.borrowedBy && names.indexOf(l.borrowedBy) < 0) names.push(l.borrowedBy);
  }
  return names;
}

// The library's loans, returned ones and borrowers from one read of Loans.
function loansAndBorrowers_(sheet) {
  if (!sheet) return { loans: [], past: [], borrowers: [] };
  const values = sheet.getDataRange().getValues();
  if (values.length < 2) return { loans: [], past: [], borrowers: [] };
  return { loans: _activeLoans_(values), past: _pastLoans_(values), borrowers: _borrowers_(values) };
}

function _loanFromRow_(header, row) {
  const get = (k) => (header.indexOf(k) >= 0 ? row[header.indexOf(k)] : '');
  const book = String(get('booktitle') || '').trim();
  if (!book) return null;
  return {
    id: String(get('loanid') || '').trim(),
    bookId: String(get('bookid') || '').trim(),
    book: book,
    library: String(get('library') || '').trim(),
    lentBy: String(get('lentbyfamilymember') || '').trim(),
    borrowedBy: String(get('borrowedbyexternal') || '').trim(),
    dateLent: formatDateDMY(get('datelent')),
    expectedReturn: formatDateDMY(get('expectedreturn')),
    notes: String(get('notes') || '').trim(),
    _returned: !!get('datereturned'),
  };
}

// ─────────────────────────────────────────────────────────────────────────
// FINDING A BOOK ROW
// ─────────────────────────────────────────────────────────────────────────
// The app sends the book's BookID (`id`), the row it saw (`row`) and the
// title. The BookID wins. Without one (a row not yet given an ID), the row
// is trusted only if its title still matches; otherwise the first row with
// that exact title is used.

function _booksTable_(ss) {
  const sheet = ss.getSheetByName('Books');
  if (!sheet) throw new Error('Books sheet not found');
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  // The same array: a column _ensureColumn_ adds shows up there too.
  if (_request_) _request_.booksHeader = header;
  return { sheet, values, header, col: (k) => header.indexOf(k) };
}

// Index into t.values (row number - 1), or -1.
function _findBookIndex_(t, payload) {
  const id = String(payload.id || '').trim(),
    idC = t.col('bookid');
  if (id && idC >= 0) {
    for (let i = 1; i < t.values.length; i++) if (String(t.values[i][idC] || '').trim() === id) return i;
    // A BookID nobody has any more: that book was deleted. Never fall back to
    // the title, which would act on another copy.
    return -1;
  }
  const title = String(payload.title || '').trim();
  const titleC = t.col('title');
  if (!title || titleC < 0) return -1;
  const r = Number(payload.row) - 1;
  if (r >= 1 && r < t.values.length && String(t.values[r][titleC] || '').trim() === title) return r;
  for (let i = 1; i < t.values.length; i++) {
    if (String(t.values[i][titleC] || '').trim() === title) return i;
  }
  return -1;
}

function _needBookIndex_(t, payload) {
  const i = _findBookIndex_(t, payload);
  if (i < 0) throw new Error('book not found: ' + (payload.title || ''));
  return i;
}

// The book as it is now in the sheet, in the compact format. Its row is read
// again, so the answer shows what Sheets made of what was written (a year
// typed as text comes back a number); the header and the logs come from what
// the request already read.
function _bookAt_(ss, rowNum) {
  const sheet = ss.getSheetByName('Books');
  const header =
    (_request_ && _request_.booksHeader) ||
    sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
  const row = sheet.getRange(rowNum, 1, 1, header.length).getValues()[0];
  return _bookReader_(header, readsByBook_(ss), toReadByBook_(ss), readingByBook_(ss), toReadOrder_(ss))(row, rowNum);
}

function _bookResponse_(ss, rowNum, extra) {
  return jsonResponse(Object.assign({ ok: true, row: rowNum, book: _bookAt_(ss, rowNum) }, extra || {}));
}

// ─────────────────────────────────────────────────────────────────────────
// BOOK IDS
// ─────────────────────────────────────────────────────────────────────────

// BookIDs are never reused, even after the book with the highest one is
// deleted: the highest number ever given is kept in BOOKID_MAX, and the
// first time (no property yet) Loans and ReadLog count too, since they may
// still point at a deleted book.
function _maxBookNumber_(t) {
  const props = PropertiesService.getScriptProperties();
  let max = Number(props.getProperty('BOOKID_MAX') || 0);
  const scan = (values, c) => {
    if (c >= 0)
      for (let i = 1; i < values.length; i++) {
        const m = String(values[i][c] || '').match(/^B(\d+)$/);
        if (m) max = Math.max(max, Number(m[1]));
      }
  };
  scan(t.values, t.col('bookid'));
  if (!props.getProperty('BOOKID_MAX')) {
    ['Loans', 'ReadLog', 'ToRead'].forEach((name) => {
      const sh = t.sheet.getParent ? t.sheet.getParent().getSheetByName(name) : null;
      if (sh) {
        const v = sh.getDataRange().getValues();
        scan(v, v[0].map(normalizeHeaderKey).indexOf('bookid'));
      }
    });
  }
  return max;
}
// The next BookID, remembered at once. Caller holds the script lock.
function _nextBookId_(t) {
  const n = _maxBookNumber_(t) + 1;
  PropertiesService.getScriptProperties().setProperty('BOOKID_MAX', String(n));
  return _bookIdOf_(n);
}
const _bookIdOf_ = (n) => 'B' + String(n).padStart(4, '0');

// Gives a BookID to every Books row with a title or an ISBN that has none.
// Returns how many. Called by the triggers and by prepareSheet, holding the script lock.
function assignMissingBookIds_(ss) {
  const t = _booksTable_(ss);
  const c = t.col('bookid');
  if (c < 0) return 0;
  let next = _maxBookNumber_(t),
    n = 0;
  const has = (row, k) => t.col(k) >= 0 && String(row[t.col(k)] || '').trim() !== '';
  const ids = t.values.slice(1).map((row) => {
    if (String(row[c] || '').trim() || !(has(row, 'title') || has(row, 'isbn'))) return [row[c]];
    n++;
    return [_bookIdOf_(++next)];
  });
  if (n) {
    t.sheet.getRange(2, c + 1, ids.length, 1).setValues(ids);
    PropertiesService.getScriptProperties().setProperty('BOOKID_MAX', String(next));
  }
  return n;
}

// The BookID of row index i, giving it one first if needed. Caller holds the lock.
function _ensureBookId_(t, i) {
  const c = t.col('bookid');
  if (c < 0) return '';
  const id = String(t.values[i][c] || '').trim();
  if (id) return id;
  const nid = _nextBookId_(t);
  t.sheet.getRange(i + 1, c + 1).setValue(nid);
  t.values[i][c] = nid;
  return nid;
}

// ─────────────────────────────────────────────────────────────────────────
// WRITING BOOKS
// ─────────────────────────────────────────────────────────────────────────

function handleAddBook(ss, p) {
  const title = String(p.title || '').trim();
  const isbn = String(p.isbn || '').trim();
  // An ISBN-only add lands with a blank Title; runEnrichmentBatch (enrich.gs) fills it in.
  if (!title && !isbn) return jsonResponse({ error: 'title or isbn is required' });
  const editionOf = String(p.editionOf || '').trim();
  return withLock_(() => {
    // Another edition of a book we have (a person said so): same language, not lent to us.
    let main = '';
    if (editionOf) {
      const t = _booksTable_(ss),
        k = _idIndex_(t, editionOf); // editions.gs
      if (k < 0) return jsonResponse({ error: 'book not found: ' + editionOf });
      const lang = normalizeLanguage(p.language || (title ? 'Italian' : '')) || 'Italian';
      if (_langAt_(t, k) !== lang)
        return jsonResponse({ error: 'Le traduzioni non si collegano: serve la stessa lingua' });
      if (_lentToUsAt_(t, k) || normalizeFormats_(p.format).indexOf(NOT_OURS) >= 0)
        return jsonResponse({ error: 'Un libro prestato da altri non si collega ad altre edizioni' });
      main = _mainOf_(t, k);
      _ensureColumn_(t, EDITION_OF);
    }
    const row = _appendBooksRow_(ss, {
      title: title,
      author: p.author,
      library: p.shelf,
      // A manual add (it has a title) defaults to Italian; an ISBN-only add waits for the lookup.
      language: p.language || (title ? 'Italian' : ''),
      copies: Number(p.copies) || 1,
      isbn: isbn,
      publisher: p.publisher,
      year: _yearValue_(p.year),
      coverurl: p.coverUrl,
      subjects: formatSubjects_(p.subjects || ''), // subjects.gs
      notes: p.notes,
      seriesname: p.seriesName,
      seriesorder: _numberish_(p.seriesOrder),
      heldby: p.heldBy,
      format: joinShelves_(normalizeFormats_(p.format)),
      borrowedfrom: String(p.borrowedFrom || '').trim(),
      editionof: main,
      added: new Date(),
    });
    // A book typed in for a scanned ISBN no catalogue knew: it's no longer waiting.
    if (isbn) _dropFromReview_(ss, isbn);
    // Bought from the wishlist (wishId), or a wished-for ISBN: off the list.
    const wishGone = _dropWishes_(ss, p.wishId, isbn); // wishlist.gs
    return _bookResponse_(ss, row, wishGone.length ? { wishGone } : undefined);
  });
}

// patch: any of title, author, publisher, year, language, isbn, notes,
// subjects, seriesName, seriesOrder, cover, copies, library, format,
// borrowedFrom. A new title is
// carried over to the Loans rows that point at the old one.
const PATCH_COLUMNS = {
  title: 'title',
  author: 'author',
  publisher: 'publisher',
  year: 'year',
  language: 'language',
  isbn: 'isbn',
  notes: 'notes',
  subjects: 'subjects',
  seriesName: 'seriesname',
  seriesOrder: 'seriesorder',
  cover: 'coverurl',
  copies: 'copies',
  library: 'library',
  format: 'format',
  borrowedFrom: 'borrowedfrom',
};
function handleUpdateBook(ss, p) {
  const patch = p.patch || {};
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const rowNum = i + 1;
    const oldTitle = String(t.values[i][t.col('title')] || '').trim();
    const oldShelves = _shelvesAt_(t, i),
      oldCounts = _countsAt_(t, i);
    if ('format' in patch) _ensureColumn_(t, 'Format');
    if ('borrowedFrom' in patch && String(patch.borrowedFrom || '').trim()) _ensureColumn_(t, 'BorrowedFrom');
    _editRow_(t, i, () => {
      for (const key in patch) {
        const colKey = PATCH_COLUMNS[key];
        const c = colKey ? t.col(colKey) : -1;
        if (c < 0) continue;
        let v = patch[key] === null || patch[key] === undefined ? '' : String(patch[key]).trim();
        if (key === 'title' && !v) continue; // never blank a title
        if (key === 'title') v = tidyTitle_(v);
        if (key === 'author') v = tidyAuthor_(v);
        if (key === 'year') v = _yearValue_(v);
        if (key === 'seriesOrder') v = _numberish_(v);
        if (key === 'copies') v = Math.max(1, Math.floor(Number(v)) || 1);
        if (key === 'library') v = joinShelves_(splitShelves_(v));
        if (key === 'format') v = joinShelves_(normalizeFormats_(v));
        if (key === 'language') v = v ? normalizeLanguage(v) : '';
        if (key === 'subjects') v = formatSubjects_(Array.isArray(patch[key]) ? patch[key] : v);
        _setCell_(t, i, colKey, v);
      }
      // Each shelf keeps its copies, a new one has one; they add up to Copies.
      if ('copies' in patch || 'library' in patch) _setShelves_(t, i, _shelvesAt_(t, i), oldShelves, oldCounts);
      _ownedNow_(t, i);
    });
    const newTitle = patch.title ? tidyTitle_(patch.title) : '';
    if (newTitle && newTitle !== oldTitle) _renameInLoans_(ss, oldTitle, newTitle);
    return _bookResponse_(ss, rowNum);
  });
}

function _renameInLoans_(ss, oldTitle, newTitle) {
  const sheet = ss.getSheetByName('Loans');
  if (!sheet || sheet.getLastRow() < 2) return;
  const values = sheet.getDataRange().getValues();
  const c = values[0].map(normalizeHeaderKey).indexOf('booktitle');
  if (c < 0) return;
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][c] || '').trim() === oldTitle) sheet.getRange(r + 1, c + 1).setValue(cellText_(newTitle));
  }
}

// Removes a Books row. Refused while the book is out on loan and no other
// copy carries the same title (the loan would lose its book).
function handleDeleteBook(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const id = t.col('bookid') >= 0 ? String(t.values[i][t.col('bookid')] || '').trim() : '';
    if (_onLoan_(ss, t, i)) return jsonResponse({ error: 'Il libro è in prestito: segna prima la restituzione' });
    // The main edition of a work: the others get a new one first (editions.gs).
    const rest = _beforeDeleteEdition_(t, i);
    t.sheet.deleteRow(i + 1);
    if (id) {
      _deleteReads_(ss, id, null);
      _deleteToRead_(ss, id, null);
    }
    if (!rest.length) return jsonResponse({ ok: true, deletedRow: i + 1 });
    const after = _booksTable_(ss);
    const books = rest.map((x) => _bookAt_(ss, _idIndex_(after, x) + 1));
    return jsonResponse({ ok: true, deletedRow: i + 1, books });
  });
}

// Whether row index i is out on loan. A loan points at its BookID; an old
// one without it, at the title (any other copy with that title is enough).
function _onLoan_(ss, t, i) {
  const title = String(t.values[i][t.col('title')] || '').trim();
  const id = t.col('bookid') >= 0 ? String(t.values[i][t.col('bookid')] || '').trim() : '';
  const others = t.values.filter(
    (row, k) => k > 0 && k !== i && String(row[t.col('title')] || '').trim() === title,
  ).length;
  return parseLoans(ss.getSheetByName('Loans')).some((l) => (l.bookId ? l.bookId === id : l.book === title && !others));
}

// "Non è più nostro" (F1): given away, sold or lost, or, for a book lent to
// us, given back (Restituito). Unlike deleteBook the row stays, with its
// reads and Da leggere: it loses its shelves, its copies, who holds it and
// our digital formats, and Gone says why. A blank reason undoes it for a book
// lent to us ("Ce l'abbiamo ancora"); one of ours comes back with a shelf
// (addCopyToShelf, or scanning it), which clears Gone in _ownedNow_.
// Refused while on loan.
const GONE_REASONS = ['Regalato', 'Venduto', 'Perso', 'Restituito'];
function handleMarkGone(ss, p) {
  const reason = String(p.reason || '').trim();
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    if (!reason) {
      if (t.col('gone') >= 0) _setCell_(t, i, 'gone', '');
      return _bookResponse_(ss, i + 1);
    }
    if (_onLoan_(ss, t, i)) return jsonResponse({ error: 'Il libro è in prestito: segna prima la restituzione' });
    _ensureColumn_(t, 'Gone');
    _editRow_(t, i, () => {
      _setCell_(t, i, 'gone', reason);
      _setCell_(t, i, 'library', '');
      _setCell_(t, i, 'heldby', '');
      _setCell_(t, i, 'heldfrom', '');
      _setCell_(t, i, 'copies', '');
      _setCell_(t, i, 'copiespershelf', '');
      if (t.col('format') >= 0)
        _setCell_(
          t,
          i,
          'format',
          normalizeFormats_(t.values[i][t.col('format')]).indexOf(NOT_OURS) >= 0 ? NOT_OURS : '',
        );
    });
    return _bookResponse_(ss, i + 1);
  });
}

// Writes one cell of row index i (a normalized header key; nothing if the
// column isn't there) and keeps t.values in step. Inside _editRow_ the write
// waits for the end of the edit.
function _setCell_(t, i, key, v) {
  const c = t.col(key);
  if (c < 0) return;
  t.values[i][c] = v;
  if (t.batch && t.batch.i === i) t.batch.cols[c] = true;
  else t.sheet.getRange(i + 1, c + 1).setValue(cellText_(v));
}

// Runs fn, then writes the cells of row index i it set through _setCell_ in
// one setValues per run of neighbouring columns (B1). Cells it didn't set are
// never written back: rewritten, text like an ISBN could become a number.
function _editRow_(t, i, fn) {
  if (t.batch) return fn(); // inside another edit: that one writes
  t.batch = { i, cols: {} };
  try {
    return fn();
  } finally {
    const cols = Object.keys(t.batch.cols)
      .map(Number)
      .sort((a, b) => a - b);
    t.batch = null;
    for (let k = 0; k < cols.length;) {
      let e = k;
      while (e + 1 < cols.length && cols[e + 1] === cols[e] + 1) e++;
      const run = t.values[i].slice(cols[k], cols[e] + 1).map(cellText_);
      t.sheet.getRange(i + 1, cols[k] + 1, 1, run.length).setValues([run]);
      k = e + 1;
    }
  }
}

// Who has the book in hand right now (an informal marker, not a loan).
// Library changes only when the person picked a shelf (`library`) the book
// isn't on, as in "Rimetti a posto" (see _placeCopy_).
// Who has a copy off its shelf (heldOf / heldCells in js/rules.js): Held By
// "Mamma, Marco", one copy each, and Held From, the shelf each took it from,
// in the same order ('' if not known).
function _heldOf_(h, hf) {
  const by = [];
  String(h === null || h === undefined ? '' : h)
    .split(',')
    .forEach((x) => {
      const s = x.trim();
      if (s && by.indexOf(s) < 0) by.push(s);
    });
  const from = String(hf === null || hf === undefined ? '' : hf)
    .split(',')
    .map((x) => x.trim());
  return by.map((x, i) => ({ by: x, from: from[i] || '' }));
}
// Held From without the unknown shelves at its end (a missing one is unknown too).
function _setHeld_(t, i, list) {
  const from = list.map((x) => x.from);
  while (from.length && !from[from.length - 1]) from.pop();
  if (from.length) _ensureColumn_(t, 'Held From');
  _setCell_(t, i, 'heldby', list.map((x) => x.by).join(', '));
  _setCell_(t, i, 'heldfrom', from.join(', '));
}
const _heldAt_ = (t, i) =>
  _heldOf_(
    t.col('heldby') >= 0 ? t.values[i][t.col('heldby')] : '',
    t.col('heldfrom') >= 0 ? t.values[i][t.col('heldfrom')] : '',
  );

// { member, on, from (the shelf it's taken from), takeFrom (who had it) } takes
// one person's copy, or puts it back ({ member, on: false, library }). An
// older app's { heldBy } gives the whole book to one person, or to nobody.
function handleSetHeldBy(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    if (t.col('heldby') < 0) return jsonResponse({ error: 'Books sheet missing Held By column' });
    let list = _heldAt_(t, i);
    const member = String(p.member || '').trim();
    _editRow_(t, i, () => {
      if (member) {
        const mine = list.filter((x) => x.by === member)[0];
        list = list.filter((x) => x.by !== member);
        if (p.on) {
          const other = p.takeFrom ? list.filter((x) => x.by === String(p.takeFrom).trim())[0] : null;
          if (other) list = list.filter((x) => x !== other);
          // Taken again (a second tap, a write sent twice): the copy keeps its shelf.
          const from = other ? other.from : String(p.from || '').trim() || (mine && mine.from) || '';
          list.push({ by: member, from });
        } else if (p.library !== undefined && p.library !== null)
          _placeCopy_(t, i, p.library, p.from || (mine && mine.from));
      } else {
        list = _heldOf_(p.heldBy, '');
        if (p.library !== undefined && p.library !== null) _placeCopy_(t, i, p.library, p.from);
      }
      _setHeld_(t, i, list);
    });
    return _bookResponse_(ss, i + 1);
  });
}

// Moves one copy to another shelf ("Cambia scaffale"): the copy on `from`
// (default: the first shelf) goes to `library`. Copies doesn't change.
function handleSetLibrary(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    if (t.col('library') < 0) return jsonResponse({ error: 'Books sheet missing Library column' });
    const shelves = _shelvesAt_(t, i),
      counts = _countsAt_(t, i);
    const to = String(p.library || '').trim();
    const from = String(p.from || '').trim();
    let k = shelves.indexOf(from);
    if (k < 0) k = 0;
    if (!to) {
      // That shelf goes; its copies to the first.
      if (shelves.length) {
        const n = counts[k];
        shelves.splice(k, 1);
        counts.splice(k, 1);
        if (counts.length) counts[0] += n;
      }
    } else if (shelves.length) _moveOne_(shelves, counts, k, to);
    else {
      shelves.push(to);
      counts.push(copiesFor_(_cellAt_(t, i, 'copies'), []));
    }
    _writeCounts_(t, i, shelves, counts);
    return _bookResponse_(ss, i + 1);
  });
}

// "Togli una copia da questo scaffale" (it left the house): one copy less
// there, the shelf going with its last one. A book's only copy can't go this way.
function handleRemoveShelf(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const shelves = _shelvesAt_(t, i),
      counts = _countsAt_(t, i);
    const k = shelves.indexOf(String(p.library || '').trim());
    if (k < 0) return jsonResponse({ error: 'Il libro non è in questo scaffale' });
    // One copy fewer there; the shelf goes with its last one, never the book's last shelf.
    if (counts[k] > 1) counts[k]--;
    else {
      if (shelves.length < 2) return jsonResponse({ error: 'È il suo unico scaffale: usa Cambia scaffale' });
      shelves.splice(k, 1);
      counts.splice(k, 1);
    }
    _writeCounts_(t, i, shelves, counts);
    return _bookResponse_(ss, i + 1);
  });
}

function handleSetCover(ss, p) {
  const cover = String(p.cover || '').trim();
  if (cover && !/^https:\/\//.test(cover)) return jsonResponse({ error: 'cover must be an https link' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    if (t.col('coverurl') < 0) return jsonResponse({ error: 'Books sheet missing Cover URL (or Cover) column' });
    const old = String(t.values[i][t.col('coverurl')] || '').trim();
    t.sheet.getRange(i + 1, t.col('coverurl') + 1).setValue(cover);
    if (old !== cover) trashPhoto_(ss, old); // covers.gs: a photo nobody shows any more, if it is one of ours
    return _bookResponse_(ss, i + 1);
  });
}
