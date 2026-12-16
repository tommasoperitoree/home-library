// Home Library — the web app's server, on top of the family spreadsheet.
// Deploy as: Web App, Execute as: Me, Who has access: Anyone.
//
// Files of the Apps Script project (paste each one from this folder):
//   api.gs       this file: reading, writing, the iOS Shortcut route, the app link
//   covers.gs    cover search, shared by every path, and the backfill
//   subjects.gs  the subject list and how a book gets its subjects
//   enrich.gs    catalogue lookups (SBN, Open Library) and the enrichment trigger
//   sheet.gs     the sheet's menu, onEdit, and prepareSheet (run once)
//   wishlist.gs  the family's wishlist and reading Amazon links
//   settings.gs  the Settings tab: shelves, family and subjects for everything
//
// The spreadsheet is only the app's database: no formulas, no colours, no
// summary tabs. Columns are found by header name, so their order is free.
//   Books     BookID, Title, Author, Library, Copies, ISBN, Publisher, Year,
//             Language, Held By, Subjects, Notes, Cover URL (or Cover), Added,
//             SeriesName, SeriesOrder, Format, BorrowedFrom, Gone
//             One row per book (per edition): Library lists every shelf it
//             is on ("A, B"), Copies counts them all and is never fewer than
//             the shelves. Format lists the digital copies we own (Kindle,
//             Apple Books, eBook, Audiolibro); a book with a Format and no
//             shelf is digital only. Copies counts paper only.
//             Format "Da altri" with no shelf: a book someone lent us to read,
//             not ours; BorrowedFrom says who. Once it gets a shelf or a
//             digital format of ours, "Da altri" and BorrowedFrom go.
//             Gone: why a book is no longer in the house (Regalato, Venduto,
//             Perso; Restituito for a book lent to us). The row stays with
//             its reads and Da leggere, with no shelf and no copies; a shelf
//             or a digital copy of ours makes it ours again and Gone goes.
//   Loans     LoanID, BookID, Book Title, Library, Lent By (family member),
//             Borrowed By (external), Date Lent, Expected Return,
//             Date Returned, Notes
//   ReadLog   BookID, Reader, Started, Finished — one row per reading: Started
//             and no Finished while it's being read, Finished alone for old
//             reads with no known start
//   ToRead    BookID, Reader, Added — each person's "Da leggere" list
//   ToReview  scanned ISBNs no catalogue knows, until someone fills in the title
//   Settings  Shelf, Short name, Room | Family | Subject — the lists the app and the
//             scripts use (settings.gs); without it, the ones in the code
//   Wishlist  WishID, Title, Author, ISBN, Cover URL, Link, RequestedBy, Added,
//             Notes — books we'd like to buy; one leaves when it reaches Books
// BookID ("B0001") never changes and is never reused: loans and reads point
// at it. Every row added by the app or the scripts gets one; rows typed by
// hand get one as soon as the sheet changes (the enrichment triggers, enrich.gs).
//
// Script properties (Project Settings → Script Properties):
//   WRITE_TOKEN          key the app needs to write; set it with rotateWriteToken()
//   WEBAPP_SECRET        what the iOS Shortcut sends
//   GOOGLE_BOOKS_API_KEY optional, makes Google Books lookups reliable
//   APP_URL              optional, where the app is published (default below)
//   COVER_FOLDER_ID      set by the script: the Drive folder of cover photos (covers.gs)

// The number of commits on main when this script was deployed, written by
// .github/workflows/deploy.yml (0 when pasted by hand: the app then never
// asks to update). The app's own version is stamped the same way.
const SCRIPT_VERSION = 0;
const SPREADSHEET_ID = '1HoeEFx_-alYJg6KtL9UUmmDZQZsMwSTY_biIoeSZoUw';
const DEFAULT_APP_URL = 'https://tommasoperitoree.github.io/home-library/';

// ─────────────────────────────────────────────────────────────────────────
// ROUTING
// ─────────────────────────────────────────────────────────────────────────

function _libraryPayload_(ss) {
  const settings = settingsPayload_(ss); // settings.gs: shelves, family, subjects from the Settings tab
  return {
    ...(settings ? { settings } : {}),
    books: parseBooks(ss.getSheetByName('Books'), readsByBook_(ss), toReadByBook_(ss), readingByBook_(ss), toReadOrder_(ss)),
    loans: parseLoans(ss.getSheetByName('Loans')),
    borrowers: borrowersAll_(ss.getSheetByName('Loans')),
    review: parseReview_(ss),
    wish: parseWishlist_(ss), // wishlist.gs
    updatedAt: new Date().toISOString(),
  };
}

function doGet(e) {
  const params = _mergeParams(e);
  if (params.secret) return _routeShortcut(params);

  const action = params.action || 'books';
  const ss = openLibrary_();

  // Reading the library needs the token too: who has what, who read what
  // and the loans (with names of people outside the family) are private.
  // The app reads with a POST (books, below), so the token stays out of URLs.
  if (action === 'books') {
    if (!checkToken(params.token)) return jsonResponse({ error: 'unauthorized' });
    return jsonResponse(_libraryPayload_(ss));
  }

  if (action === 'stats') {
    if (!checkToken(params.token)) return jsonResponse({ error: 'unauthorized' });
    const books = parseBooks(ss.getSheetByName('Books'));
    return jsonResponse({
      books: books.length,
      authors: new Set(books.map((b) => b.a).filter(Boolean)).size,
      loans: parseLoans(ss.getSheetByName('Loans')).length,
      updatedAt: new Date().toISOString(),
    });
  }

  // lookup and amazon: the app asks with a POST (READS, below), so the key
  // stays out of URLs and logs. Still answered here for copies of the app
  // that phones haven't updated yet.
  if (READS[action]) {
    if (!checkToken(params.token)) return jsonResponse({ error: 'unauthorized' });
    return READS[action](params);
  }

  return jsonResponse({ error: 'unknown action' });
}

// Questions that change nothing, token-gated because they spend this
// script's URL-fetch quota. Asked with a POST like the writes.
const READS = {
  // Catalogue lookup for the app's "type the ISBN" flow.
  lookup: (params) => {
    const isbn = String(params.isbn || '').replace(/[^0-9Xx]/g, '');
    if (isbn.length !== 10 && isbn.length !== 13) return jsonResponse({ error: 'ISBN non valido' });
    // nocover=1: the app searches covers itself, in parallel; skipping it here saves seconds.
    const info = lookupIsbn_(isbn, { cover: String(params.nocover) !== '1' }); // enrich.gs
    return jsonResponse({ ok: true, info: info || null, failed: info === undefined });
  },
  // What a pasted Amazon link points at, for the wishlist.
  amazon: (params) => jsonResponse(amazonLookup_(params.url)), // wishlist.gs
};

// Writes. The body is JSON (sent as text/plain so the browser skips the CORS
// preflight Apps Script can't answer): { action, token, ...fields }.
const ACTIONS = {
  books: (ss) => jsonResponse(_libraryPayload_(ss)),
  addBook: handleAddBook,
  updateBook: handleUpdateBook,
  deleteBook: handleDeleteBook,
  markGone: handleMarkGone,
  setHeldBy: handleSetHeldBy,
  setLibrary: handleSetLibrary,
  removeShelf: handleRemoveShelf,
  setRead: handleSetRead,
  setToRead: handleSetToRead,
  setToReadOrder: handleSetToReadOrder,
  setReading: handleSetReading,
  setCover: handleSetCover,
  uploadCover: handleUploadCover, // covers.gs: a photo of the cover
  setCopies: handleSetCopies,
  addCopies: handleAddCopies,
  addCopyToShelf: handleAddCopyToShelf,
  lendBook: handleLendBook,
  returnBook: handleReturnBook,
  scanIsbn: handleScanIsbn,
  dismissReview: handleDismissReview,
  saveWish: handleSaveWish, // wishlist.gs
  removeWish: handleRemoveWish,
};

function doPost(e) {
  const params = _mergeParams(e);
  if (params.secret) return _routeShortcut(params);
  if (!checkToken(params.token)) return jsonResponse({ error: 'unauthorized' });
  if (READS[params.action]) return READS[params.action](params);
  const handler = ACTIONS[params.action];
  if (!handler) return jsonResponse({ error: 'unknown action' });
  // The app names each write (rid). A write sent again, because the answer
  // never reached the phone and it was kept to send later, gets the answer
  // it had the first time instead of being done twice (an extra copy, a
  // second loan). Answers are kept for 6 hours. The rid is claimed under the
  // lock before the write starts, so a copy that arrives while the first is
  // still running is told 'busy' (the app keeps it and asks again later, when
  // the answer is there) instead of being done a second time.
  const rid = String(params.rid || '').slice(0, 64);
  const cache = rid && params.action !== 'books' ? CacheService.getScriptCache() : null;
  const key = 'rid:' + rid;
  if (cache) {
    const seen = withLock_(() => {
      const v = cache.get(key);
      if (!v) cache.put(key, RID_PENDING_, 600); // the longest a write can run, with room
      return v;
    });
    if (seen === RID_PENDING_) return jsonResponse({ error: 'busy' });
    if (seen) return ContentService.createTextOutput(seen).setMimeType(ContentService.MimeType.JSON);
  }
  let out;
  try {
    out = handler(openLibrary_(), params);
  } catch (err) {
    out = jsonResponse({ error: String(err && err.message ? err.message : err) });
  }
  if (cache) {
    const text = out.getContent();
    // Only what worked: a refused write can be tried again. A value is at most 100 KB.
    if (text.length < 90000 && !/^\{"error"/.test(text)) cache.put(key, text, 21600);
    else cache.remove(key);
  }
  return out;
}
const RID_PENDING_ = '…';

// Query-string params merged with a JSON body, whichever are present: the
// iOS Shortcut and the app send different shapes.
function _mergeParams(e) {
  let params = (e && e.parameter) || {};
  if (e && e.postData && e.postData.contents) {
    try {
      params = Object.assign({}, params, JSON.parse(e.postData.contents));
    } catch (err) {
      // not JSON: keep e.parameter
    }
  }
  return params;
}

function checkToken(token) {
  const expected = PropertiesService.getScriptProperties().getProperty('WRITE_TOKEN');
  return !!expected && token === expected;
}

// Every answer says which deploy of this script wrote it (`v`): the app,
// stamped the same way, knows from it that a newer version of itself is out.
function jsonResponse(data) {
  // Not on errors: they stay exactly { error } (doPost's rid cache recognises them by that).
  const out = data && typeof data === 'object' && !Array.isArray(data) && !('error' in data) ? Object.assign({}, data, { v: SCRIPT_VERSION }) : data;
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Runs fn holding the script lock (every write handler does).
function withLock_(fn, ms) {
  const lock = LockService.getScriptLock();
  lock.waitLock(ms || 10000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// ─────────────────────────────────────────────────────────────────────────
// READING
// ─────────────────────────────────────────────────────────────────────────
// Compact book format shared with scripts/sync.py and js/api.js:
//   { r: row, id: BookID, t: title, a: author, l: shelves ("A, B"), lang (omitted when
//     Italian), h: held by, sn/so: series name/order, isbn, pub, year, cover,
//     subjects, notes, copies (when > 1), f: digital formats ("Kindle, Apple Books"),
//     or "Da altri" for a book lent to us; bf: who lent it,
//     g: why it's no longer in the house (Regalato, Venduto, Perso, Restituito),
//     added: 'yyyy-mm-dd',
//     rb: [read by, family order], rd: { reader: 'yyyy-mm-dd' finished },
//     tr: { reader: 'yyyy-mm-dd' added to their Da leggere },
//     tp: { reader: n, their Da leggere order, 1 first },
//     rn: { reader: 'yyyy-mm-dd' started reading it } }
// `reads` is readsByBook_(), `toRead` toReadByBook_(), `reading` readingByBook_():
// { BookID: { reader: 'yyyy-mm-dd' or '' } }.

function _bookReader_(header, reads, toRead, reading, order) {
  const idx = {};
  ['bookid', 'title', 'author', 'library', 'language', 'heldby', 'seriesname', 'seriesorder', 'isbn', 'publisher', 'year',
    'coverurl', 'subjects', 'notes', 'copies', 'readby', 'format', 'borrowedfrom', 'gone'].forEach((k) => { idx[k] = header.indexOf(k); });
  idx.added = header.indexOf('added') >= 0 ? header.indexOf('added') : header.indexOf('scannedtime');
  const tz = Session.getScriptTimeZone();
  return (row, rowNum) => {
    const raw = (k) => (idx[k] >= 0 ? row[idx[k]] : '');
    const str = (k) => { const v = raw(k); return v === null || v === undefined ? '' : String(v).trim(); };
    const title = str('title');
    if (!title) return null;
    const book = { r: rowNum, t: title, a: str('author') };
    const put = (key, value) => { if (value !== '' && value !== null && value !== undefined) book[key] = value; };
    put('id', str('bookid'));
    put('l', joinShelves_(splitShelves_(str('library'))));
    const lang = normalizeLanguage(str('language'));
    if (lang && lang !== 'Italian') book.lang = lang;
    put('h', str('heldby'));
    put('sn', str('seriesname'));
    put('so', str('seriesorder'));
    put('isbn', str('isbn'));
    put('pub', str('publisher'));
    put('year', str('year'));
    put('cover', str('coverurl'));
    put('subjects', str('subjects'));
    put('notes', str('notes'));
    const copies = copiesFor_(raw('copies'), splitShelves_(str('library')));
    if (copies > 1) book.copies = copies;
    put('f', joinShelves_(normalizeFormats_(str('format'))));
    put('bf', str('borrowedfrom'));
    put('g', str('gone'));
    const added = raw('added');
    if (isDate_(added)) book.added = Utilities.formatDate(added, tz, 'yyyy-MM-dd');
    // Who read it: the ReadLog, plus the old ReadBy column until prepareSheet folds it in.
    const when = Object.assign({}, (reads && book.id && reads[book.id]) || {});
    parseReadBy_(raw('readby')).forEach((n) => { if (!(n in when)) when[n] = ''; });
    const readBy = formatReadBy_(Object.keys(when));
    if (readBy) {
      book.rb = parseReadBy_(readBy);
      const rd = {};
      book.rb.forEach((n) => { if (when[n]) rd[n] = when[n]; });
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
  const rows = sheet.getDataRange().getValues();
  const header = rows.shift().map(normalizeHeaderKey);
  const loans = [];
  for (const row of rows) {
    const loan = _loanFromRow_(header, row);
    if (loan && !loan._returned) { delete loan._returned; loans.push(loan); }
  }
  return loans;
}

// Everyone a book was ever lent to, returned loans too, the latest first: the
// lend form suggests them.
function borrowersAll_(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  const rows = sheet.getDataRange().getValues();
  const header = rows.shift().map(normalizeHeaderKey);
  const names = [];
  for (let r = rows.length - 1; r >= 0; r--) {
    const l = _loanFromRow_(header, rows[r]);
    if (l && l.borrowedBy && names.indexOf(l.borrowedBy) < 0) names.push(l.borrowedBy);
  }
  return names;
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
  return { sheet, values, header, col: (k) => header.indexOf(k) };
}

// Index into t.values (row number - 1), or -1.
function _findBookIndex_(t, payload) {
  const id = String(payload.id || '').trim(), idC = t.col('bookid');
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

// The book as it is now in the sheet, in the compact format.
function _bookAt_(ss, rowNum) {
  const sheet = ss.getSheetByName('Books');
  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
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
    if (c >= 0) for (let i = 1; i < values.length; i++) {
      const m = String(values[i][c] || '').match(/^B(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    }
  };
  scan(t.values, t.col('bookid'));
  if (!props.getProperty('BOOKID_MAX')) {
    ['Loans', 'ReadLog', 'ToRead'].forEach((name) => {
      const sh = t.sheet.getParent ? t.sheet.getParent().getSheetByName(name) : null;
      if (sh) { const v = sh.getDataRange().getValues(); scan(v, v[0].map(normalizeHeaderKey).indexOf('bookid')); }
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
  let next = _maxBookNumber_(t), n = 0;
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
  return withLock_(() => {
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
  title: 'title', author: 'author', publisher: 'publisher', year: 'year', language: 'language',
  isbn: 'isbn', notes: 'notes', subjects: 'subjects', seriesName: 'seriesname', seriesOrder: 'seriesorder',
  cover: 'coverurl', copies: 'copies', library: 'library', format: 'format', borrowedFrom: 'borrowedfrom',
};
function handleUpdateBook(ss, p) {
  const patch = p.patch || {};
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const rowNum = i + 1;
    const oldTitle = String(t.values[i][t.col('title')] || '').trim();
    if ('format' in patch) _ensureColumn_(t, 'Format');
    if ('borrowedFrom' in patch && String(patch.borrowedFrom || '').trim()) _ensureColumn_(t, 'BorrowedFrom');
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
      t.sheet.getRange(rowNum, c + 1).setValue(cellText_(v));
      t.values[i][c] = v;
    }
    if ('copies' in patch || 'library' in patch) _keepCopies_(t, i);
    _ownedNow_(t, i);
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
    t.sheet.deleteRow(i + 1);
    if (id) { _deleteReads_(ss, id, null); _deleteToRead_(ss, id, null); }
    return jsonResponse({ ok: true, deletedRow: i + 1 });
  });
}

// Whether row index i is out on loan. A loan points at its BookID; an old
// one without it, at the title (any other copy with that title is enough).
function _onLoan_(ss, t, i) {
  const title = String(t.values[i][t.col('title')] || '').trim();
  const id = t.col('bookid') >= 0 ? String(t.values[i][t.col('bookid')] || '').trim() : '';
  const others = t.values.filter((row, k) => k > 0 && k !== i && String(row[t.col('title')] || '').trim() === title).length;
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
    _setCell_(t, i, 'gone', reason);
    if (t.col('library') >= 0) _setCell_(t, i, 'library', '');
    if (t.col('heldby') >= 0) _setCell_(t, i, 'heldby', '');
    if (t.col('copies') >= 0) _setCell_(t, i, 'copies', '');
    if (t.col('format') >= 0) _setCell_(t, i, 'format', normalizeFormats_(t.values[i][t.col('format')]).indexOf(NOT_OURS) >= 0 ? NOT_OURS : '');
    return _bookResponse_(ss, i + 1);
  });
}

// Writes one cell of row index i (a normalized header key) and keeps t.values in step.
function _setCell_(t, i, key, v) {
  const c = t.col(key);
  if (c < 0) return;
  t.sheet.getRange(i + 1, c + 1).setValue(cellText_(v));
  t.values[i][c] = v;
}

// Who has the book in hand right now (an informal marker, not a loan).
// Library changes only when the person picked a shelf (`library`) the book
// isn't on, as in "Rimetti a posto" (see _placeCopy_).
function handleSetHeldBy(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const heldC = t.col('heldby');
    if (heldC < 0) return jsonResponse({ error: 'Books sheet missing Held By column' });
    t.sheet.getRange(i + 1, heldC + 1).setValue(cellText_(String(p.heldBy || '').trim()));
    if (p.library !== undefined && p.library !== null) _placeCopy_(t, i, p.library, p.from);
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
    const shelves = _shelvesAt_(t, i);
    const to = String(p.library || '').trim();
    const from = String(p.from || '').trim();
    let k = shelves.indexOf(from);
    if (k < 0) k = 0;
    if (!to) shelves.splice(k, 1);
    else if (shelves.length) shelves[k] = to;
    else shelves.push(to);
    _setShelves_(t, i, shelves);
    return _bookResponse_(ss, i + 1);
  });
}

// "Togli da questo scaffale": that shelf no longer has a copy (it left the
// house): one copy less. A book's only shelf can't go this way.
function handleRemoveShelf(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const shelves = _shelvesAt_(t, i);
    const k = shelves.indexOf(String(p.library || '').trim());
    if (k < 0) return jsonResponse({ error: 'Il libro non è in questo scaffale' });
    if (shelves.length < 2) return jsonResponse({ error: 'È il suo unico scaffale: usa Cambia scaffale' });
    shelves.splice(k, 1);
    const c = t.col('copies');
    if (c >= 0) {
      const copies = Math.max(shelves.length, (Number(t.values[i][c]) || 1) - 1);
      t.sheet.getRange(i + 1, c + 1).setValue(copies);
      t.values[i][c] = copies;
    }
    _setShelves_(t, i, shelves);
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

// ─────────────────────────────────────────────────────────────────────────
// READING LOG
// ─────────────────────────────────────────────────────────────────────────
// ReadLog: BookID | Reader | Finished. One row per person per book (marking
// it read again moves the date). Names in FAMILY_MEMBERS order everywhere:
// the Settings tab's Family column (settings.gs), or this list without one.
const FAMILY_MEMBERS = ['Papà', 'Mamma', 'Marco', 'Giulia', 'Luca', 'Pietro', 'Elena', 'Davide'];

function parseReadBy_(value) {
  return String(value || '').split(/\s*[,;]\s*/).map((s) => s.trim()).filter(Boolean);
}

function formatReadBy_(names) {
  const unique = Array.from(new Set(names));
  const rank = (n) => (FAMILY_MEMBERS.indexOf(n) >= 0 ? FAMILY_MEMBERS.indexOf(n) : FAMILY_MEMBERS.length);
  unique.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return unique.join(', ');
}

// ReadLog and ToRead: BookID | Reader | a date (Finished, Added); `c.finished`
// is that date column in both. ReadLog may also have Started: a row with
// Started and no Finished is a book being read now; Finished alone is an old
// read with no known start. New ReadLogs get BookID | Reader | Started | Finished.
const PERSON_LOGS = { ReadLog: 'Finished', ToRead: 'Added' };
function _personLog_(ss, name, create) {
  let sheet = ss.getSheetByName(name);
  if (!sheet && create) {
    sheet = ss.insertSheet(name);
    const head = name === 'ReadLog' ? ['BookID', 'Reader', 'Started', 'Finished'] : ['BookID', 'Reader', PERSON_LOGS[name]];
    sheet.getRange(1, 1, 1, head.length).setValues([head]);
    sheet.setFrozenRows(1);
  }
  if (!sheet) return null;
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  return { sheet, values, c: { id: header.indexOf('bookid'), reader: header.indexOf('reader'), finished: header.indexOf(normalizeHeaderKey(PERSON_LOGS[name])), started: header.indexOf('started') } };
}
const _readLog_ = (ss, create) => _personLog_(ss, 'ReadLog', create);
// The ReadLog with a Started column: an older one gets it just before
// Finished (BookID | Reader | Started | Finished), or at the end.
function _readLogWithStart_(ss) {
  let log = _readLog_(ss, true);
  if (log.c.started < 0) {
    if (log.c.finished >= 0) {
      log.sheet.insertColumnBefore(log.c.finished + 1);
      log.sheet.getRange(1, log.c.finished + 1).setValue('Started');
    } else log.sheet.getRange(1, log.values[0].length + 1).setValue('Started');
    log = _readLog_(ss, false);
  }
  return log;
}
const _has_ = (v) => isDate_(v) || String(v === null || v === undefined ? '' : v).trim() !== '';
const _isOpen_ = (log, row) => log.c.started >= 0 && _has_(row[log.c.started]) && !(log.c.finished >= 0 && _has_(row[log.c.finished]));

// { BookID: { reader: 'yyyy-mm-dd' or '' } }, the latest date when there are
// two. `col` is the date column; `keep(row)` picks the rows (all by default).
function _byBook_(log, col, keep) {
  const out = {};
  if (!log || log.c.id < 0 || log.c.reader < 0) return out;
  const tz = Session.getScriptTimeZone();
  const c = log.c[col || 'finished'];
  for (let r = 1; r < log.values.length; r++) {
    const row = log.values[r];
    const id = String(row[log.c.id] || '').trim();
    const who = String(row[log.c.reader] || '').trim();
    if (!id || !who || (keep && !keep(row))) continue;
    const f = c >= 0 ? row[c] : '';
    const d = isDate_(f) ? Utilities.formatDate(f, tz, 'yyyy-MM-dd') : '';
    const m = (out[id] = out[id] || {});
    if (!(who in m) || d > m[who]) m[who] = d;
  }
  return out;
}
/** Who read what: { BookID: { reader: 'yyyy-mm-dd' finished, or '' } }. Rows still open don't count. */
const readsByBook_ = (ss) => { const log = _readLog_(ss, false); return _byBook_(log, 'finished', (row) => !_isOpen_(log, row)); };
/** Each person's Da leggere: { BookID: { reader: 'yyyy-mm-dd' added, or '' } }. */
const toReadByBook_ = (ss) => _byBook_(_personLog_(ss, 'ToRead', false));
/** Each person's Da leggere order, from ToRead's Priority column: { BookID: { reader: n } }, 1 first. */
function toReadOrder_(ss) {
  const out = {};
  const log = _personLog_(ss, 'ToRead', false);
  if (!log || log.c.id < 0 || log.c.reader < 0) return out;
  const c = log.values[0].map(normalizeHeaderKey).indexOf('priority');
  if (c < 0) return out;
  for (let r = 1; r < log.values.length; r++) {
    const row = log.values[r];
    const id = String(row[log.c.id] || '').trim(), who = String(row[log.c.reader] || '').trim(), n = Number(row[c]);
    if (id && who && n > 0) (out[id] = out[id] || {})[who] = n;
  }
  return out;
}
/** What each person is reading now (ReadLog rows with Started, no Finished): { BookID: { reader: 'yyyy-mm-dd' } }. */
const readingByBook_ = (ss) => { const log = _readLog_(ss, false); return _byBook_(log, 'started', (row) => _isOpen_(log, row)); };

// Deletes a log's rows of a book (of one reader, or all with reader null);
// `keep(row)`, if given, spares the rows it says yes to.
function _deleteFromLog_(log, id, reader, keep) {
  if (!log || log.c.id < 0) return;
  for (let r = log.values.length - 1; r >= 1; r--) {
    if (String(log.values[r][log.c.id] || '').trim() !== id) continue;
    if (reader !== null && String(log.values[r][log.c.reader] || '').trim() !== reader) continue;
    if (keep && keep(log.values[r])) continue;
    log.sheet.deleteRow(r + 1);
  }
}
/** All of a book's ReadLog rows (reads and reading now). */
const _deleteReads_ = (ss, id, reader) => _deleteFromLog_(_readLog_(ss, false), id, reader);
/** Its finished reads only: "Letto" undone, while a re-read in progress stays. */
const _deleteFinished_ = (ss, id, reader) => { const log = _readLog_(ss, false); _deleteFromLog_(log, id, reader, (row) => _isOpen_(log, row)); };
/** Its reading-now row only: "Sto leggendo" undone, the past reads stay. */
const _deleteOpen_ = (ss, id, reader) => { const log = _readLog_(ss, false); _deleteFromLog_(log, id, reader, (row) => !_isOpen_(log, row)); };
const _deleteToRead_ = (ss, id, reader) => _deleteFromLog_(_personLog_(ss, 'ToRead', false), id, reader);

const _asDate_ = (date) => {
  if (date instanceof Date) return date;
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : '';
};
const _dayParam_ = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? v : new Date());

// Appends BookID | Reader | date ('yyyy-mm-dd', '' for none, or a Date) in
// the `col` date column (Finished/Added by default, or 'started').
function _appendToLog_(log, id, reader, date, col) {
  const row = new Array(log.values[0].length).fill('');
  row[log.c.id] = id;
  row[log.c.reader] = reader;
  const c = log.c[col || 'finished'];
  if (c >= 0) row[c] = _asDate_(date);
  log.sheet.appendRow(cellRow_(row));
}
// The member's open row for the book (Started, no Finished), or -1.
function _openRow_(log, id, reader) {
  for (let r = log.values.length - 1; r >= 1; r--) {
    const row = log.values[r];
    if (String(row[log.c.id] || '').trim() === id && String(row[log.c.reader] || '').trim() === reader && _isOpen_(log, row)) return r;
  }
  return -1;
}

// { id/row/title, member, read (default true), date: 'yyyy-mm-dd' (default today) }
// Finishing a book being read closes its ReadLog row (Started stays);
// otherwise a row with Finished only is added. Earlier reads are kept, so a
// re-read is a second row. read:false removes the finished reads.
function handleSetRead(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const id = _ensureBookId_(t, i);
    const rbC = t.col('readby');
    if (!id) {
      // Before prepareSheet: no BookID column, ReadBy holds the names (no dates).
      if (rbC < 0) return jsonResponse({ error: 'Books sheet missing BookID and ReadBy columns' });
      const names = parseReadBy_(t.values[i][rbC]).filter((n) => n !== member);
      if (p.read !== false) names.push(member);
      t.sheet.getRange(i + 1, rbC + 1).setValue(formatReadBy_(names));
      const old = _bookAt_(ss, i + 1);
      return jsonResponse({ ok: true, row: i + 1, book: old, readBy: old.rb || [] });
    }
    if (p.read !== false) {
      const log = _readLog_(ss, true);
      const open = _openRow_(log, id, member);
      if (open > 0) log.sheet.getRange(open + 1, log.c.finished + 1).setValue(_asDate_(_dayParam_(p.date)));
      else _appendToLog_(log, id, member, _dayParam_(p.date));
      _deleteToRead_(ss, id, member); // finished: off their Da leggere
    } else _deleteFinished_(ss, id, member);
    // A name left in the old ReadBy column would bring the book back as read.
    if (rbC >= 0 && p.read === false) t.sheet.getRange(i + 1, rbC + 1).setValue(formatReadBy_(parseReadBy_(t.values[i][rbC]).filter((n) => n !== member)));
    const book = _bookAt_(ss, i + 1);
    return jsonResponse({ ok: true, row: i + 1, book, readBy: book.rb || [] });
  });
}

// { id/row/title, member, on (default true) }: the book in or out of the
// member's Da leggere.
function handleSetToRead(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const id = _ensureBookId_(t, i);
    if (!id) return jsonResponse({ error: 'Prepara il foglio per l\'app prima (serve la colonna BookID)' });
    _deleteToRead_(ss, id, member);
    if (p.on !== false) _appendToLog_(_personLog_(ss, 'ToRead', true), id, member, new Date());
    return _bookResponse_(ss, i + 1);
  });
}

// { member, ids: [BookID, …] }: the member's Da leggere in this order. ToRead
// gets a Priority column (1 first); their rows not in `ids` lose their number
// and come after, oldest first, like a book just added.
function handleSetToReadOrder(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  const ids = (Array.isArray(p.ids) ? p.ids : []).map((x) => String(x || '').trim());
  return withLock_(() => {
    const log = _personLog_(ss, 'ToRead', false);
    if (!log || log.c.id < 0 || log.c.reader < 0) return jsonResponse({ ok: true, order: {} });
    let c = log.values[0].map(normalizeHeaderKey).indexOf('priority');
    if (c < 0) { c = log.values[0].length; log.sheet.getRange(1, c + 1).setValue('Priority'); }
    const order = {};
    const col = log.values.slice(1).map((row) => {
      if (String(row[log.c.reader] || '').trim() !== member) return [c < row.length ? row[c] : ''];
      const id = String(row[log.c.id] || '').trim(), k = ids.indexOf(id);
      if (k >= 0) order[id] = k + 1;
      return [k >= 0 ? k + 1 : ''];
    });
    if (col.length) log.sheet.getRange(2, c + 1, col.length, 1).setValues(col);
    return jsonResponse({ ok: true, order });
  });
}

// { id/row/title, member, on (default true), date: 'yyyy-mm-dd' (default today) }:
// the member starts reading the book (a ReadLog row with Started and no
// Finished), moves the start to another day if already reading it, or stops
// (on: false: that row goes). Starting takes it off their Da leggere.
function handleSetReading(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const id = _ensureBookId_(t, i);
    if (!id) return jsonResponse({ error: 'Prepara il foglio per l\'app prima (serve la colonna BookID)' });
    if (p.on === false) _deleteOpen_(ss, id, member);
    else {
      const log = _readLogWithStart_(ss);
      const open = _openRow_(log, id, member);
      if (open > 0) log.sheet.getRange(open + 1, log.c.started + 1).setValue(_asDate_(_dayParam_(p.date)));
      else _appendToLog_(log, id, member, _dayParam_(p.date), 'started');
      _deleteToRead_(ss, id, member);
    }
    return _bookResponse_(ss, i + 1);
  });
}

// ─────────────────────────────────────────────────────────────────────────
// SHELVES AND COPIES
// ─────────────────────────────────────────────────────────────────────────
// One row per book. Library lists its shelves, comma-separated (what a
// Google Sheets chip dropdown with multiple selections writes); Copies is
// the total and never fewer than the shelves. Copies beyond that are on one
// of the shelves, no matter which.

function splitShelves_(v) {
  const out = [];
  String(v === null || v === undefined ? '' : v).split(',').forEach((x) => {
    const s = x.trim();
    if (s && out.indexOf(s) < 0) out.push(s);
  });
  return out;
}
const joinShelves_ = (shelves) => shelves.join(', ');
const copiesFor_ = (raw, shelves) => Math.max(1, shelves.length, Math.floor(Number(raw)) || 1);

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
  if (t.col('gone') >= 0 && String(t.values[i][t.col('gone')] || '').trim() && (_shelvesAt_(t, i).length || own.length)) _setCell_(t, i, 'gone', '');
  if (fc < 0) return;
  if (formats.indexOf(NOT_OURS) < 0) return;
  if (!_shelvesAt_(t, i).length && !own.length) return;
  const v = joinShelves_(own);
  t.sheet.getRange(i + 1, fc + 1).setValue(v);
  t.values[i][fc] = v;
  const bc = t.col('borrowedfrom');
  if (bc >= 0 && t.values[i][bc] !== '') {
    t.sheet.getRange(i + 1, bc + 1).setValue('');
    t.values[i][bc] = '';
  }
}

// Copies ≥ number of shelves, ≥ 1. Returns the copies now in the row.
function _keepCopies_(t, i) {
  const c = t.col('copies');
  if (c < 0) return 1;
  const now = Number(t.values[i][c]) || 0;
  const want = copiesFor_(now, _shelvesAt_(t, i));
  if (want !== now) {
    t.sheet.getRange(i + 1, c + 1).setValue(want);
    t.values[i][c] = want;
  }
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
  const s = String(raw || '').replace(/[^0-9Xx]/g, '').toUpperCase();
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
  const paperless = !shelves.length && (gone || (t.col('format') >= 0 && normalizeFormats_(t.values[i][t.col('format')]).length > 0));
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

// ─────────────────────────────────────────────────────────────────────────
// LOANS
// ─────────────────────────────────────────────────────────────────────────

// Appends a Loans row pointing at the book's BookID. `library` records which
// shelf the copy came from; Books is untouched.
function handleLendBook(ss, p) {
  const sheet = ss.getSheetByName('Loans');
  if (!sheet) return jsonResponse({ error: 'Loans sheet not found' });
  const title = String(p.title || '').trim();
  const borrowedBy = String(p.borrowedBy || '').trim();
  if (!title) return jsonResponse({ error: 'title is required' });
  if (!borrowedBy) return jsonResponse({ error: 'Scrivi a chi lo presti' });
  return withLock_(() => {
    const values = sheet.getDataRange().getValues();
    const header = values[0].map(normalizeHeaderKey);
    const idC = header.indexOf('loanid');
    // L001, L002…: one more than the highest, never reusing an id.
    const nums = values.slice(1).map((r) => Number(String(idC >= 0 ? r[idC] : '').replace(/\D/g, '')) || 0);
    const id = 'L' + String(Math.max(values.length - 1, ...nums, 0) + 1).padStart(3, '0');
    const t = _booksTable_(ss);
    const bi = _findBookIndex_(t, p);
    const bookId = bi >= 0 ? _ensureBookId_(t, bi) : '';
    const fields = {
      loanid: id, bookid: bookId, booktitle: title, library: p.library || '', lentbyfamilymember: p.lentBy || '', lentby: p.lentBy || '',
      borrowedbyexternal: borrowedBy, borrowedby: borrowedBy, datelent: p.dateLent ? new Date(p.dateLent) : new Date(),
      expectedreturn: p.expectedReturn ? new Date(p.expectedReturn) : '', notes: p.notes || '',
    };
    sheet.appendRow(cellRow_(header.map((k) => (k in fields ? fields[k] : ''))));
    const loan = _loanFromRow_(header, sheet.getRange(sheet.getLastRow(), 1, 1, header.length).getValues()[0]);
    delete loan._returned;
    return jsonResponse({ ok: true, loanId: id, row: sheet.getLastRow(), loan });
  });
}

// Marks a loan returned. With `title` + `library` the copy also goes back on
// that shelf (and out of anyone's hands): see _placeCopy_, the loan's own
// shelf being the one it left. A lent title that was never catalogued gets a
// Books row there.
function handleReturnBook(ss, p) {
  const sheet = ss.getSheetByName('Loans');
  if (!sheet) return jsonResponse({ error: 'Loans sheet not found' });
  const loanId = String(p.loanId || '').trim();
  if (!loanId) return jsonResponse({ error: 'loanId is required' });
  return withLock_(() => {
    const values = sheet.getDataRange().getValues();
    const header = values[0].map(normalizeHeaderKey);
    const idC = header.indexOf('loanid');
    const returnedC = header.indexOf('datereturned');
    if (idC < 0 || returnedC < 0) return jsonResponse({ error: 'Loans sheet missing LoanID/Date Returned columns' });
    let loanRow = -1;
    for (let r = 1; r < values.length; r++) if (String(values[r][idC] || '').trim() === loanId) { loanRow = r + 1; break; }
    if (loanRow < 0) return jsonResponse({ error: 'loan not found: ' + loanId });
    sheet.getRange(loanRow, returnedC + 1).setValue(p.dateReturned ? new Date(p.dateReturned) : new Date());

    if (p.library === undefined || p.library === null || !p.title) return jsonResponse({ ok: true, row: loanRow });
    const t = _booksTable_(ss);
    const loanBookId = header.indexOf('bookid') >= 0 ? String(values[loanRow - 1][header.indexOf('bookid')] || '').trim() : '';
    const i = _findBookIndex_(t, Object.assign({}, p, { id: p.id || loanBookId }));
    if (i < 0) {
      const bookRow = _appendBooksRow_(ss, { title: String(p.title).trim(), library: String(p.library).trim(), copies: 1, added: new Date() });
      return _bookResponse_(ss, bookRow, { addedToBooks: true });
    }
    const loanShelf = header.indexOf('library') >= 0 ? String(values[loanRow - 1][header.indexOf('library')] || '').trim() : '';
    _placeCopy_(t, i, p.library, p.from || loanShelf);
    if (t.col('heldby') >= 0) t.sheet.getRange(i + 1, t.col('heldby') + 1).setValue('');
    return _bookResponse_(ss, i + 1);
  });
}

// ─────────────────────────────────────────────────────────────────────────
// THE APP'S SCANNER
// ─────────────────────────────────────────────────────────────────────────
// The app picks a shelf, then sends each barcode:
//   already in Books         -> { status: 'duplicate', matches }, nothing written
//   waiting in ToReview      -> { status: 'pendingReview' }
//   found in the catalogues  -> Books row, { status: 'added', book }
//   confirmed not found      -> ToReview "Manca Titolo", { status: 'notFound' }
//   lookup failed (network)  -> Books row with blank Title for runEnrichmentBatch
//                               to retry, { status: 'queued' }

function handleScanIsbn(ss, p) {
  const r = scanIsbn_(ss, p.isbn, p.library);
  if (r.error) return jsonResponse(r);
  if (r.status === 'added') return _bookResponse_(ss, r.row, r);
  return jsonResponse(r);
}

// The scan itself, shared by the app and the iOS Shortcut. Plain object out.
function scanIsbn_(ss, rawIsbn, rawLibrary) {
  const isbn = String(rawIsbn || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  if (isbn.length !== 10 && isbn.length !== 13) return { error: 'ISBN non valido: ' + isbn };
  const library = String(rawLibrary || '').trim();

  const matches = _findBooksByIsbn_(ss, isbn);
  if (matches.length) return { ok: true, status: 'duplicate', isbn, matches };
  const pending = _findToReviewByIsbn_(ss, isbn);
  if (pending) return { ok: true, status: 'pendingReview', isbn, library: pending.library, reviewStatus: pending.status };

  const info = lookupIsbn_(isbn); // slow (several fetches): before taking the lock

  return withLock_(() => {
    const again = _findBooksByIsbn_(ss, isbn); // the same book scanned twice in a row
    if (again.length) return { ok: true, status: 'duplicate', isbn, matches: again };

    if (info === null) {
      _appendToReview_(ss, {
        'ReviewStatus': 'Manca Titolo',
        'ScanNote': notFoundNote_(), // enrich.gs
        'ISBN': isbn,
        'Library': library,
        'Copies': 1,
        'Scanned time': new Date(),
      });
      return { ok: true, status: 'notFound', isbn, library };
    }

    const fields = Object.assign({ isbn, library, copies: 1, added: new Date() }, info ? infoToBookFields_(info) : {});
    const row = _appendBooksRow_(ss, fields);
    const wishGone = _dropWishes_(ss, '', isbn); // bought, now on a shelf: off the wishlist
    return { ok: true, status: info ? 'added' : 'queued', isbn, library, row, title: info ? info.title : '', wishGone };
  }, 20000);
}

// ToReview rows waiting for someone to type the book in, for the app's
// "Da completare" list: { isbn, library, title, author, status, added }.
function parseReview_(ss) {
  const sheet = ss.getSheetByName('ToReview');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getDataRange().getValues();
  const header = values.shift().map(normalizeHeaderKey);
  const get = (row, k) => (header.indexOf(k) >= 0 ? row[header.indexOf(k)] : '');
  const tz = Session.getScriptTimeZone();
  return values.filter((row) => String(get(row, 'isbn')).trim()).map((row) => {
    const added = get(row, 'scannedtime') || get(row, 'added');
    return {
      isbn: String(get(row, 'isbn')).replace(/\.0$/, '').trim(),
      library: String(get(row, 'library') || '').trim(),
      title: String(get(row, 'title') || '').trim(),
      author: String(get(row, 'author') || '').trim(),
      status: String(get(row, 'reviewstatus') || '').trim(),
      added: isDate_(added) ? Utilities.formatDate(added, tz, 'yyyy-MM-dd') : '',
    };
  });
}

// Deletes the ToReview rows with this ISBN. Caller holds the lock.
function _dropFromReview_(ss, isbn) {
  const sheet = ss.getSheetByName('ToReview');
  if (!sheet || sheet.getLastRow() < 2) return 0;
  const values = sheet.getDataRange().getValues();
  const c = values[0].map(normalizeHeaderKey).indexOf('isbn');
  const key = isbnKey_(isbn);
  let n = 0;
  if (c < 0 || !key) return 0;
  for (let r = values.length - 1; r >= 1; r--) if (isbnKey_(values[r][c]) === key) { sheet.deleteRow(r + 1); n++; }
  return n;
}

// "Togli dalla lista": a scanned ISBN nobody wants to type in (a wrong scan, a magazine).
function handleDismissReview(ss, p) {
  if (!String(p.isbn || '').trim()) return jsonResponse({ error: 'isbn is required' });
  return withLock_(() => jsonResponse({ ok: true, removed: _dropFromReview_(ss, p.isbn) }));
}

function _findToReviewByIsbn_(ss, isbn) {
  const sheet = ss.getSheetByName('ToReview');
  if (!sheet || sheet.getLastRow() < 2) return null;
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const isbnC = header.indexOf('isbn');
  const key = isbnKey_(isbn);
  if (isbnC < 0 || !key) return null;
  for (let r = 1; r < values.length; r++) {
    if (isbnKey_(values[r][isbnC]) !== key) continue;
    const libC = header.indexOf('library');
    const stC = header.indexOf('reviewstatus');
    return {
      row: r + 1,
      library: libC >= 0 ? String(values[r][libC] || '').trim() : '',
      status: stC >= 0 ? String(values[r][stC] || '').trim() : '',
    };
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
// ROWS AND FORMULAS
// ─────────────────────────────────────────────────────────────────────────

// Appends a Books row from { normalizedHeaderKey: value } (blank values
// skipped) with a new BookID, returns its row number. Caller holds the lock.
function _appendBooksRow_(ss, fields) {
  fields = Object.assign({}, fields);
  if ('library' in fields) fields.library = joinShelves_(splitShelves_(fields.library));
  if (fields.title) fields.title = tidyTitle_(fields.title);
  if (fields.author) fields.author = tidyAuthor_(fields.author);
  else if (fields.title && isAuthorless_(fields.title)) fields.author = NO_AUTHOR;
  fields.copies = copiesFor_(fields.copies, splitShelves_(fields.library));
  // Digital only: no paper copy to count.
  if (fields.format && !splitShelves_(fields.library).length) fields.copies = '';
  // On a shelf or digital of ours, it isn't lent to us.
  const formats = normalizeFormats_(fields.format || '');
  const own = formats.filter((f) => f !== NOT_OURS);
  if (formats.length !== own.length && (splitShelves_(fields.library).length || own.length)) { fields.format = joinShelves_(own); fields.borrowedfrom = ''; }
  if (formats.indexOf(NOT_OURS) < 0) fields.borrowedfrom = '';
  const t = _booksTable_(ss);
  if (fields.format) _ensureColumn_(t, 'Format');
  if (fields.borrowedfrom) _ensureColumn_(t, 'BorrowedFrom');
  // "Added" was called "Scanned time" before prepareSheet.
  if ('added' in fields && t.header.indexOf('added') < 0) fields.scannedtime = fields.added;
  if ('scannedtime' in fields && t.header.indexOf('scannedtime') < 0) fields.added = fields.scannedtime;
  delete fields.bookid;
  if (t.col('bookid') >= 0) fields.bookid = _nextBookId_(t);
  const row = new Array(t.header.length).fill('');
  for (const key in fields) {
    const i = t.header.indexOf(key);
    const v = fields[key];
    if (i >= 0 && v !== undefined && v !== null && v !== '') row[i] = v;
  }
  t.sheet.appendRow(cellRow_(row));
  return t.sheet.getLastRow();
}

// Digital formats, in this order; anything else typed by hand is kept as is.
const FORMATS = ['Kindle', 'Apple Books', 'eBook', 'Audiolibro'];
// Not a format we own: a book someone lent us to read. Always last.
const NOT_OURS = 'Da altri';
function normalizeFormats_(value) {
  const canon = (x) => {
    const k = String(x).toLowerCase().replace(/[^a-z]/g, '');
    if (k === 'kindle' || k === 'kindleedition' || k === 'amazonkindle') return 'Kindle';
    if (k === 'applebooks' || k === 'ibooks' || k === 'apple') return 'Apple Books';
    if (k === 'ebook' || k === 'epub' || k === 'pdf' || k === 'digitale') return 'eBook';
    if (k === 'audiolibro' || k === 'audiobook' || k === 'audible') return 'Audiolibro';
    if (k === 'daaltri' || k === 'prestatodaaltri' || k === 'nonnostro' || k === 'borrowed') return NOT_OURS;
    return String(x).trim();
  };
  const list = splitShelves_(Array.isArray(value) ? value.join(', ') : value).map(canon).filter(Boolean);
  const rank = (f) => (FORMATS.indexOf(f) >= 0 ? FORMATS.indexOf(f) : f === NOT_OURS ? FORMATS.length + 1 : FORMATS.length);
  return Array.from(new Set(list)).sort((a, b) => rank(a) - rank(b));
}

// Adds a column at the end of Books when the sheet doesn't have it yet.
function _ensureColumn_(t, name) {
  const key = normalizeHeaderKey(name);
  if (t.col(key) >= 0) return t.col(key);
  const c = t.header.length;
  t.sheet.getRange(1, c + 1).setValue(name);
  t.header.push(key);
  t.values.forEach((r, i) => { r[c] = i === 0 ? name : ''; });
  return c;
}

// Appends a ToReview row from { 'Header Name': value }.
function _appendToReview_(ss, fields) {
  const sheet = ss.getSheetByName('ToReview');
  if (!sheet) return null;
  const headerRaw = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const row = new Array(headerRaw.length).fill('');
  headerRaw.forEach((name, i) => {
    const v = fields[String(name).trim()];
    if (v !== undefined && v !== null && v !== '') row[i] = v;
  });
  sheet.appendRow(cellRow_(row));
  return sheet.getLastRow();
}

// Moves one ToReview row to Books (shared columns copied by header name) and
// deletes it from ToReview; when Books already has the ISBN, that row counts
// the copies instead (and gets the shelf). Re-checks the ISBN so a stale row number never moves
// the wrong book. Caller holds the script lock. Returns { row, incremented, copies } or null.
function _moveToReviewRowToBooks_(ss, reviewSheet, rowNum, expectedIsbn) {
  if (rowNum < 2 || rowNum > reviewSheet.getLastRow()) return null;
  const headerRaw = reviewSheet.getRange(1, 1, 1, reviewSheet.getLastColumn()).getValues()[0];
  const header = headerRaw.map(normalizeHeaderKey);
  const data = reviewSheet.getRange(rowNum, 1, 1, headerRaw.length).getValues()[0];
  const get = (k) => (header.indexOf(k) >= 0 ? data[header.indexOf(k)] : '');

  if (expectedIsbn && isbnKey_(get('isbn')) !== isbnKey_(expectedIsbn)) return null;
  if (!String(get('title') || '').trim()) return null;

  const library = String(get('library') || '').trim();
  const copies = Number(get('copies')) || 1;
  const isbn = get('isbn');

  let result;
  const bumped = isbn ? _bumpCopies_(ss, isbn, library, copies) : null;
  if (bumped) {
    result = { row: bumped.row, incremented: true, copies: bumped.copies };
  } else {
    const fields = {};
    header.forEach((k, i) => {
      if (k && ['reviewstatus', 'scannote', 'status', 'activeloans', 'readby', 'bookid'].indexOf(k) < 0) fields[k] = data[i];
    });
    fields.copies = copies;
    result = { row: _appendBooksRow_(ss, fields), incremented: false, copies };
  }
  reviewSheet.deleteRow(rowNum);
  return result;
}

// ─────────────────────────────────────────────────────────────────────────
// SMALL HELPERS
// ─────────────────────────────────────────────────────────────────────────

// Strips spaces/punctuation so "Library/Shelf" or "Lent By (family member)" match predictably.
// Other names a column may be given by hand, and the one the code uses.
const HEADER_ALIASES = { cover: 'coverurl', coverimage: 'coverurl', copertina: 'coverurl' };
function normalizeHeaderKey(h) {
  const k = String(h).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  return HEADER_ALIASES[k] || k;
}

function normalizeLanguage(raw) {
  if (!raw) return '';
  // Includes the ISO 639-2 codes OPAC SBN returns (ita, eng, ger, ...).
  const map = {
    italiano: 'Italian', italian: 'Italian', it: 'Italian', ita: 'Italian',
    inglese: 'English', english: 'English', en: 'English', eng: 'English',
    spagnolo: 'Spanish', spanish: 'Spanish', es: 'Spanish', spa: 'Spanish',
    tedesco: 'German', german: 'German', de: 'German', ger: 'German', deu: 'German',
    francese: 'French', french: 'French', fr: 'French', fre: 'French', fra: 'French',
    latino: 'Latin', latin: 'Latin', la: 'Latin', lat: 'Latin',
    portoghese: 'Portuguese', portuguese: 'Portuguese', pt: 'Portuguese', por: 'Portuguese',
    svedese: 'Swedish', swedish: 'Swedish', sv: 'Swedish', swe: 'Swedish',
  };
  return map[String(raw).trim().toLowerCase()] || raw;
}

const isDate_ = (v) => Object.prototype.toString.call(v) === '[object Date]';

// Text written to the sheet stays the text that was typed. Sheets turns a
// string starting with = (or + - @) into a formula, and one that looks like a
// date or a fraction ("3/4", "1-2", "12.5.2020") into a date: a title, a note,
// a borrower's name or a series number typed that way would be lost. A
// leading apostrophe tells Sheets "this is text"; it isn't part of the value
// (getValue gives the text back without it). Numbers and dates pass as they are.
const FORMULA_START_ = /^[=+\-@]/;
const DATE_LIKE_ = /^\d{1,4}\s*[\/.\-]\s*\d{1,4}(\s*[\/.\-]\s*\d{1,4})?$/;
function cellText_(v) {
  if (typeof v !== 'string' || !v) return v;
  return FORMULA_START_.test(v) || DATE_LIKE_.test(v.trim()) ? "'" + v : v;
}
const cellRow_ = (row) => row.map(cellText_);

function formatDateDMY(value) {
  if (!value) return '';
  if (isDate_(value)) {
    return `${String(value.getDate()).padStart(2, '0')}/${String(value.getMonth() + 1).padStart(2, '0')}/${value.getFullYear()}`;
  }
  return String(value).trim();
}

// Titles are written "Titolo. Sottotitolo": the catalogues' "Titolo : sottotitolo"
// (and "Titolo: sottotitolo") become a full stop and a capital. A title that
// already ends in ? ! . … keeps its own mark. "12:30" stays as it is.
function tidyTitle_(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw).replace(/\s+/g, ' ').trim();
  const re = /\s*:\s*/g;
  let out = '', at = 0, m;
  while ((m = re.exec(s))) {
    if (m.index < at) continue;
    const before = s[m.index - 1] || '', after = s[m.index + m[0].length] || '';
    if (m[0] === ':' && /\d/.test(before) && /\d/.test(after)) continue;
    out += s.slice(at, m.index);
    at = m.index + m[0].length;
    if (!after) break; // a colon at the end: dropped
    if (!/[.?!…]$/.test(out)) out += '.';
    out += ' ';
    // The subtitle's first letter, past any opening quote or bracket (not "17 giorni").
    const k = s.slice(at).search(/[\p{L}\p{N}]/u);
    if (k >= 0 && /\p{L}/u.test(s[at + k]) && !/:/.test(s.slice(at, at + k))) {
      out += s.slice(at, at + k) + s[at + k].toLocaleUpperCase('it');
      at += k + 1;
      re.lastIndex = at;
    }
  }
  return out + s.slice(at);
}

// Authors are written "Nome Cognome, Nome Cognome": the catalogues' dates and
// roles in angle brackets ("Umberto <1932-2016> Eco", "Laura <traduttrice>
// Russo") go, initials get a space ("J.K. Rowling" → "J. K. Rowling", not
// "AA.VV."), "; " between names becomes ", ", a name given twice is kept once,
// two people run together ("Luciana Giussani Angela Giussani") are split, and
// a pope is "Papa Benedetto XVI" (see popeName_).
function tidyAuthor_(raw) {
  const s = dropAuthorBrackets_(raw);
  const out = [], seen = {};
  for (let name of s.split(/\s*[;,]\s*/)) {
    name = name.replace(/(?<!\p{L})(\p{Lu})\.\s*(?=\p{Lu})/gu, '$1. ').replace(/\s+/g, ' ').trim();
    name = popeName_(name);
    const two = name.match(/^(\S+) (\S+) (\S+) \2$/); // "Luciana Giussani Angela Giussani"
    for (const one of two ? [two[1] + ' ' + two[2], two[3] + ' ' + two[2]] : [name]) {
      const key = one.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      if (!key || seen[key]) continue;
      seen[key] = true;
      out.push(one);
    }
  }
  return out.join(', ');
}

// Books that have no author of their own: songbooks, dictionaries,
// encyclopedias, Bibles and Gospels, liturgy, the driving-licence manuals,
// Le mille e una notte. Written "AA.VV." when the author is empty (never over
// an author someone wrote: "Canto di Natale", "La prima Bibbia" by Franceschini).
const NO_AUTHOR = 'AA.VV.';
function isAuthorless_(title) {
  const t = String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return /\b(canti|canto|cancionero|canzoniere|liederbuch|songbook|book of hours|dizionari[oe]?|dictionar(y|ies)|enciclopedia|encyclopedia|atlante|bibbia|vangel[oi]|atti degli apostoli|triduo|liturgi[ae]|messale|patenti|mille e una notte)\b/.test(t);
}

// Angle brackets out: dates and roles go, but SBN's "Benedictus <papa ; 16.>"
// keeps "papa 16." (without the ";" that would split it in two).
function dropAuthorBrackets_(raw) {
  return String(raw === null || raw === undefined ? '' : raw)
    .replace(/<([^>]*)>/g, (m, inside) => (/\bpapa\b/i.test(inside) ? ' ' + inside.replace(/[;,]/g, ' ') + ' ' : ' '));
}

// "Benedictus 16. papa", "Papa Benedictus XVI", "papa Francesco" →
// "Papa Benedetto XVI", "Papa Francesco": "Papa", the Italian name, the
// number in Roman numerals. Only with the word "papa" ("Mary Pope Osborne"
// and "Joseph Ratzinger" stay as they are).
const POPE_NAMES_ = {
  benedictus: 'Benedetto', franciscus: 'Francesco', ioannes: 'Giovanni', johannes: 'Giovanni', iohannes: 'Giovanni',
  paulus: 'Paolo', pius: 'Pio', leo: 'Leone', gregorius: 'Gregorio', clemens: 'Clemente', innocentius: 'Innocenzo',
  urbanus: 'Urbano', bonifatius: 'Bonifacio', sixtus: 'Sisto', alexander: 'Alessandro',
};
function popeName_(name) {
  if (!/(^|\s)papa(\s|$)/i.test(name)) return name;
  let n = '';
  const words = name.split(/\s+/).filter((w) => {
    if (/^papa$/i.test(w)) return false;
    const arabic = w.match(/^(\d+)\.?$/);
    if (arabic) { n = romanNumeral_(Number(arabic[1])); return false; }
    if (/^[IVXL]+\.?$/.test(w)) { n = w.replace('.', ''); return false; }
    return true;
  }).map((w) => POPE_NAMES_[w.toLowerCase()] || w);
  if (!words.length) return name;
  return ['Papa'].concat(words, n ? [n] : []).join(' ');
}

function romanNumeral_(n) {
  let out = '';
  [[50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']].forEach(([v, r]) => { while (n >= v) { out += r; n -= v; } });
  return out;
}

const _yearValue_ = (v) => { const m = String(v || '').match(/\b(\d{4})\b/); return m ? Number(m[1]) : ''; };
const _numberish_ = (v) => (/^\d+$/.test(String(v || '').trim()) ? Number(v) : String(v || '').trim());

// ─────────────────────────────────────────────────────────────────────────
// CONNECTING THE APP
// ─────────────────────────────────────────────────────────────────────────
// Each phone needs WRITE_TOKEN once. It travels inside a link
// (<app>#connect=<code>) that the app reads, stores and removes from the
// address bar, so the token never sits in the public repository.

function _appUrl_() {
  return PropertiesService.getScriptProperties().getProperty('APP_URL') || DEFAULT_APP_URL;
}

function connectLink_() {
  const token = PropertiesService.getScriptProperties().getProperty('WRITE_TOKEN');
  if (!token) throw new Error('WRITE_TOKEN non impostato: esegui rotateWriteToken.');
  const code = Utilities.base64EncodeWebSafe(JSON.stringify({ t: token })).replace(/=+$/, '');
  return _appUrl_() + '#connect=' + code;
}

// Menu 📚 Libreria → Link per collegare l'app (or run it from the editor:
// the link is also written to the execution log).
function showConnectLink() {
  const link = connectLink_();
  Logger.log(link);
  try {
    const html = HtmlService.createHtmlOutput(
      '<div style="font:15px -apple-system,system-ui,sans-serif;line-height:1.45">' +
      '<p>Apri questo link su ogni telefono o computer di casa: l\'app si collega da sola e lo ricorda.</p>' +
      '<p><a href="' + link + '" target="_blank" style="word-break:break-all">' + link + '</a></p>' +
      '<p style="color:#888">Contiene la chiave per modificare il foglio: mandalo solo a chi vive in casa.</p></div>'
    ).setWidth(460).setHeight(240);
    SpreadsheetApp.getUi().showModalDialog(html, 'Collega l\'app');
  } catch (e) {
    // Run from the script editor: no dialog, the link is in the log.
  }
}

// Generates a new random WRITE_TOKEN. Every device must then open the new
// link once; devices with the old one become read-only.
function rotateWriteToken() {
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  PropertiesService.getScriptProperties().setProperty('WRITE_TOKEN', token);
  Logger.log('Nuovo WRITE_TOKEN impostato. Link: ' + connectLink_());
}

// ─────────────────────────────────────────────────────────────────────────
// THE iOS SHORTCUT
// ─────────────────────────────────────────────────────────────────────────
// Secret-gated (WEBAPP_SECRET), not token-gated. The Shortcut shows
// `message`; keep { ok, message } in every answer.

function getWebappSecret_() {
  return PropertiesService.getScriptProperties().getProperty('WEBAPP_SECRET');
}

function _routeShortcut(params) {
  const expected = getWebappSecret_();
  if (!expected || params.secret !== expected) {
    return jsonResponse({ ok: false, message: 'Failed: secret non valido.' });
  }
  try {
    if (params.action === 'enrich') return _handleEnrichShortcut();
    if (params.action === 'wish') return _handleWishShortcut(params); // wishlist.gs
    return _handleAddBookShortcut(params);
  } catch (err) {
    return jsonResponse({ ok: false, message: 'Failed: ' + err.toString() });
  }
}

// The Shortcut's "enrich" button: one run of the enrichment trigger now.
function _handleEnrichShortcut() {
  runEnrichmentBatch(); // enrich.gs
  return jsonResponse({ ok: true, message: 'Arricchimento eseguito: i libri trovati sono in Books, gli altri restano in ToReview' });
}

/**
 * An ISBN scan from the iOS Shortcut. Params: isbn, secret, library (optional).
 * Same path as the app's scanner (scanIsbn_), except that a book already in
 * Books counts one more copy, on this shelf (added to its shelves if it
 * wasn't there). Answers { ok, message, … }.
 */
function _handleAddBookShortcut(params) {
  const isbn = String(params.isbn || '').replace(/[^0-9Xx]/g, '');
  if (!isbn) return jsonResponse({ ok: false, message: 'Failed: nessun ISBN fornito.' });
  const library = String(params.library || '').trim();
  const ss = openLibrary_();
  const where = library ? ` in "${library}"` : '';
  const r = scanIsbn_(ss, isbn, library);
  if (r.error) return jsonResponse({ ok: false, message: 'Failed: ' + r.error });
  if (r.status === 'duplicate') {
    const c = withLock_(() => _addCopy_(ss, { isbn, library }));
    const title = r.matches[0].title;
    return jsonResponse({ ok: true, row: c.row, isbn, title, incrementedCopies: c.status === 'incremented', copies: c.copies,
      message: c.status === 'incremented' ? `✓ "${title}" — copia aggiuntiva${where} (ora ${c.copies})` : `✓ "${title}" — una copia anche${where} (ora ${c.copies})` });
  }
  if (r.status === 'pendingReview') return jsonResponse({ ok: false, duplicate: true, message: `⚠️ ISBN già in ToReview — in attesa di revisione, non aggiunto di nuovo.` });
  if (r.status === 'notFound') return jsonResponse({ ok: true, isbn, message: `ISBN ${isbn} in ToReview — titolo non trovato, controlla manualmente` });
  if (r.status === 'queued') return jsonResponse({ ok: true, row: r.row, isbn, message: `ISBN ${isbn} aggiunto${where}: titolo e autore arrivano tra qualche minuto` });
  return jsonResponse({ ok: true, row: r.row, isbn, title: r.title, movedToBooks: true, message: `✓ "${r.title}" aggiunto a Books${where}` });
}

