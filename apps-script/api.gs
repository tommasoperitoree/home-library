// Home Library — the web app's server, on top of the family spreadsheet.
// Deploy as: Web App, Execute as: Me, Who has access: Anyone.
//
// Files of the Apps Script project (paste each one from this folder):
//   api.gs                 this file: reading, writing, the iOS Shortcut route, the app link
//   covers.gs              cover search, shared by every path, and the cover backfill
//   enrich.gs              catalogue lookups (SBN, Open Library) and the enrichment trigger
//   HomeLibrary_v2.gs      the sheet's own menu and tools (Autori, Librerie, Serie, Statistiche)
//   EnrichISBNBooks_v2.gs  used by the iOS Shortcut route
//   Code_v2.gs             onEdit: stamps "Scanned time" when an ISBN is typed by hand
//
// Books columns are found by header name, so they can be reordered:
//   Title, Author, Library, Copies, ISBN, Publisher, Year, Language, Held By,
//   Status, Active Loans, Subjects, Notes, Cover URL, Scanned time,
//   SeriesName, SeriesOrder, ReadBy
// Loans (fixed order, the Status formula relies on B and H):
//   LoanID, Book Title, Library, Lent By (family member),
//   Borrowed By (external), Date Lent, Expected Return, Date Returned, Notes
//
// Script properties (Project Settings → Script Properties):
//   WRITE_TOKEN          key the app needs to write; set it with rotateWriteToken()
//   WEBAPP_SECRET        what the iOS Shortcut sends
//   GOOGLE_BOOKS_API_KEY optional, makes Google Books lookups reliable
//   APP_URL              optional, where the app is published (default below)

const SPREADSHEET_ID = '1HoeEFx_-alYJg6KtL9UUmmDZQZsMwSTY_biIoeSZoUw';
const DEFAULT_APP_URL = 'https://tommasoperitoree.github.io/home-library/';

// ─────────────────────────────────────────────────────────────────────────
// ROUTING
// ─────────────────────────────────────────────────────────────────────────

function doGet(e) {
  const params = _mergeParams(e);
  if (params.secret) return _routeShortcut(params);

  const action = params.action || 'books';
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  if (action === 'books') {
    return jsonResponse({
      books: parseBooks(ss.getSheetByName('Books')),
      loans: parseLoans(ss.getSheetByName('Loans')),
      updatedAt: new Date().toISOString(),
    });
  }

  if (action === 'stats') {
    const books = parseBooks(ss.getSheetByName('Books'));
    return jsonResponse({
      books: books.length,
      authors: new Set(books.map((b) => b.a).filter(Boolean)).size,
      loans: parseLoans(ss.getSheetByName('Loans')).length,
      updatedAt: new Date().toISOString(),
    });
  }

  // Catalogue lookup for the app's "type the ISBN" flow. Token-gated: it
  // spends this script's URL-fetch quota.
  if (action === 'lookup') {
    if (!checkToken(params.token)) return jsonResponse({ error: 'unauthorized' });
    const isbn = String(params.isbn || '').replace(/[^0-9Xx]/g, '');
    if (isbn.length !== 10 && isbn.length !== 13) return jsonResponse({ error: 'ISBN non valido' });
    const info = lookupIsbn_(isbn); // enrich.gs
    return jsonResponse({ ok: true, info: info || null, failed: info === undefined });
  }

  return jsonResponse({ error: 'unknown action' });
}

// Writes. The body is JSON (sent as text/plain so the browser skips the CORS
// preflight Apps Script can't answer): { action, token, ...fields }.
const ACTIONS = {
  addBook: handleAddBook,
  updateBook: handleUpdateBook,
  deleteBook: handleDeleteBook,
  setHeldBy: handleSetHeldBy,
  setLibrary: handleSetLibrary,
  setRead: handleSetRead,
  setCover: handleSetCover,
  setCopies: handleSetCopies,
  addCopyToShelf: handleAddCopyToShelf,
  lendBook: handleLendBook,
  returnBook: handleReturnBook,
  scanIsbn: handleScanIsbn,
};

function doPost(e) {
  const params = _mergeParams(e);
  if (params.secret) return _routeShortcut(params);
  if (!checkToken(params.token)) return jsonResponse({ error: 'unauthorized' });
  const handler = ACTIONS[params.action];
  if (!handler) return jsonResponse({ error: 'unknown action' });
  try {
    return handler(SpreadsheetApp.openById(SPREADSHEET_ID), params);
  } catch (err) {
    return jsonResponse({ error: String(err && err.message ? err.message : err) });
  }
}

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

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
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
//   { r: row, t: title, a: author, l: shelf, lang (omitted when Italian),
//     h: held by, sn/so: series name/order, isbn, pub, year, cover, subjects,
//     notes, copies (when > 1), rb: [read by], added: 'yyyy-mm-dd' }

function _bookReader_(header) {
  const idx = {};
  ['title', 'author', 'library', 'language', 'heldby', 'seriesname', 'seriesorder', 'isbn', 'publisher', 'year',
    'coverurl', 'subjects', 'notes', 'copies', 'readby', 'scannedtime'].forEach((k) => { idx[k] = header.indexOf(k); });
  const tz = Session.getScriptTimeZone();
  return (row, rowNum) => {
    const raw = (k) => (idx[k] >= 0 ? row[idx[k]] : '');
    const str = (k) => { const v = raw(k); return v === null || v === undefined ? '' : String(v).trim(); };
    const title = str('title');
    if (!title) return null;
    const book = { r: rowNum, t: title, a: str('author') };
    const put = (key, value) => { if (value !== '' && value !== null && value !== undefined) book[key] = value; };
    put('l', str('library'));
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
    const copies = Number(raw('copies')) || 1;
    if (copies > 1) book.copies = copies;
    const readBy = parseReadBy_(raw('readby'));
    if (readBy.length) book.rb = readBy;
    const added = raw('scannedtime');
    if (isDate_(added)) book.added = Utilities.formatDate(added, tz, 'yyyy-MM-dd');
    return book;
  };
}

function parseBooks(sheet) {
  if (!sheet) return [];
  const rows = sheet.getDataRange().getValues();
  const read = _bookReader_(rows.shift().map(normalizeHeaderKey));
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

function _loanFromRow_(header, row) {
  const get = (k) => (header.indexOf(k) >= 0 ? row[header.indexOf(k)] : '');
  const book = String(get('booktitle') || '').trim();
  if (!book) return null;
  return {
    id: String(get('loanid') || '').trim(),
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
// The app sends the row it saw (`row`) and the title. Rows move when one is
// deleted, so the row is trusted only if its title still matches; otherwise
// the first row with that exact title is used (the old behaviour).

function _booksTable_(ss) {
  const sheet = ss.getSheetByName('Books');
  if (!sheet) throw new Error('Books sheet not found');
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  return { sheet, values, header, col: (k) => header.indexOf(k) };
}

// Index into t.values (row number - 1), or -1.
function _findBookIndex_(t, payload) {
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
  return _bookReader_(header)(row, rowNum);
}

function _bookResponse_(ss, rowNum, extra) {
  return jsonResponse(Object.assign({ ok: true, row: rowNum, book: _bookAt_(ss, rowNum) }, extra || {}));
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
      subjects: p.subjects,
      notes: p.notes,
      seriesname: p.seriesName,
      seriesorder: _numberish_(p.seriesOrder),
      heldby: p.heldBy,
      scannedtime: new Date(),
    });
    return _bookResponse_(ss, row);
  });
}

// patch: any of title, author, publisher, year, language, isbn, notes,
// subjects, seriesName, seriesOrder, cover, copies, library. A new title is
// carried over to the Loans rows that point at the old one.
const PATCH_COLUMNS = {
  title: 'title', author: 'author', publisher: 'publisher', year: 'year', language: 'language',
  isbn: 'isbn', notes: 'notes', subjects: 'subjects', seriesName: 'seriesname', seriesOrder: 'seriesorder',
  cover: 'coverurl', copies: 'copies', library: 'library',
};
function handleUpdateBook(ss, p) {
  const patch = p.patch || {};
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const rowNum = i + 1;
    const oldTitle = String(t.values[i][t.col('title')] || '').trim();
    for (const key in patch) {
      const colKey = PATCH_COLUMNS[key];
      const c = colKey ? t.col(colKey) : -1;
      if (c < 0) continue;
      let v = patch[key] === null || patch[key] === undefined ? '' : String(patch[key]).trim();
      if (key === 'title' && !v) continue; // never blank a title
      if (key === 'year') v = _yearValue_(v);
      if (key === 'seriesOrder') v = _numberish_(v);
      if (key === 'copies') v = Math.max(1, Math.floor(Number(v)) || 1);
      if (key === 'language') v = v ? normalizeLanguage(v) : '';
      t.sheet.getRange(rowNum, c + 1).setValue(v);
    }
    const newTitle = String(patch.title || '').trim();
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
    if (String(values[r][c] || '').trim() === oldTitle) sheet.getRange(r + 1, c + 1).setValue(newTitle);
  }
}

// Removes a Books row. Refused while the book is out on loan and no other
// copy carries the same title (the loan would lose its book).
function handleDeleteBook(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const title = String(t.values[i][t.col('title')] || '').trim();
    const others = t.values.filter((row, k) => k > 0 && k !== i && String(row[t.col('title')] || '').trim() === title).length;
    const onLoan = parseLoans(ss.getSheetByName('Loans')).some((l) => l.book === title);
    if (onLoan && !others) return jsonResponse({ error: 'Il libro è in prestito: segna prima la restituzione' });
    t.sheet.deleteRow(i + 1);
    return jsonResponse({ ok: true, deletedRow: i + 1 });
  });
}

// Who has the book in hand right now (an informal marker, not a loan).
// Library changes only when the person picked a shelf (`library`), as in
// "Rimetti a posto".
function handleSetHeldBy(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const heldC = t.col('heldby');
    if (heldC < 0) return jsonResponse({ error: 'Books sheet missing Held By column' });
    t.sheet.getRange(i + 1, heldC + 1).setValue(String(p.heldBy || '').trim());
    if (p.library !== undefined && p.library !== null && t.col('library') >= 0) {
      t.sheet.getRange(i + 1, t.col('library') + 1).setValue(String(p.library).trim());
    }
    _setComputedStatusFormulas_(t.sheet, t.header, i + 1);
    return _bookResponse_(ss, i + 1);
  });
}

// Moves the book to another home shelf ("Cambia scaffale").
function handleSetLibrary(ss, p) {
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    if (t.col('library') < 0) return jsonResponse({ error: 'Books sheet missing Library column' });
    t.sheet.getRange(i + 1, t.col('library') + 1).setValue(String(p.library || '').trim());
    return _bookResponse_(ss, i + 1);
  });
}

function handleSetCover(ss, p) {
  const cover = String(p.cover || '').trim();
  if (cover && !/^https:\/\//.test(cover)) return jsonResponse({ error: 'cover must be an https link' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    if (t.col('coverurl') < 0) return jsonResponse({ error: 'Books sheet missing Cover URL column' });
    t.sheet.getRange(i + 1, t.col('coverurl') + 1).setValue(cover);
    return _bookResponse_(ss, i + 1);
  });
}

// ─────────────────────────────────────────────────────────────────────────
// READ BY
// ─────────────────────────────────────────────────────────────────────────
// Books.ReadBy holds "Papà, Tommi" (comma + space, like a Sheets multi-select
// dropdown), kept in FAMILY_MEMBERS order — the same order as MEMBERS in js/family.js.
const FAMILY_MEMBERS = ['Papà', 'Mamma', 'Tommi', 'Vitto', 'Checco', 'Giachi', 'Gio', 'Ale'];

function parseReadBy_(value) {
  return String(value || '').split(/\s*[,;]\s*/).map((s) => s.trim()).filter(Boolean);
}

function formatReadBy_(names) {
  const unique = Array.from(new Set(names));
  const rank = (n) => (FAMILY_MEMBERS.indexOf(n) >= 0 ? FAMILY_MEMBERS.indexOf(n) : FAMILY_MEMBERS.length);
  unique.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return unique.join(', ');
}

function handleSetRead(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const readC = t.col('readby');
    if (readC < 0) return jsonResponse({ error: 'Books sheet missing ReadBy column' });
    const names = parseReadBy_(t.values[i][readC]).filter((n) => n !== member);
    if (p.read !== false) names.push(member);
    const value = formatReadBy_(names);
    t.sheet.getRange(i + 1, readC + 1).setValue(value);
    return _bookResponse_(ss, i + 1, { readBy: parseReadBy_(value) });
  });
}

// ─────────────────────────────────────────────────────────────────────────
// COPIES
// ─────────────────────────────────────────────────────────────────────────
// Same ISBN on the same shelf = one row with Copies > 1. Same ISBN on another
// shelf = its own row.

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
    out.push({
      row: r + 1,
      title: String(get(r, 'title') || '').trim(),
      author: String(get(r, 'author') || '').trim(),
      library: String(get(r, 'library') || '').trim(),
      copies: Number(get(r, 'copies')) || 1,
      cover: String(get(r, 'coverurl') || '').trim(),
      heldBy: String(get(r, 'heldby') || '').trim(),
    });
  }
  return out;
}

// Adds `delta` copies to the row with this ISBN on this shelf. Caller holds the lock.
function _bumpCopies_(ss, isbn, library, delta) {
  const match = _findBooksByIsbn_(ss, isbn).find((m) => m.library === library);
  if (!match) return null;
  const t = _booksTable_(ss);
  if (t.col('copies') < 0) return null;
  const copies = Math.max(1, match.copies + delta);
  t.sheet.getRange(match.row, t.col('copies') + 1).setValue(copies);
  return { row: match.row, copies };
}

// Kept for older clients: Copies by ISBN + shelf. The app now uses updateBook.
function handleSetCopies(ss, p) {
  const copies = Math.floor(Number(p.copies));
  if (!(copies >= 1)) return jsonResponse({ error: 'copies must be at least 1' });
  return withLock_(() => {
    const match = _findBooksByIsbn_(ss, p.isbn).find((m) => m.library === String(p.library || '').trim());
    if (!match) return jsonResponse({ error: 'book not found on this shelf' });
    const t = _booksTable_(ss);
    t.sheet.getRange(match.row, t.col('copies') + 1).setValue(copies);
    return _bookResponse_(ss, match.row, { copies });
  });
}

// One more copy on `library`: bumps Copies if that shelf already has the
// book, otherwise a new row copying the bibliographic columns of an
// existing one. Works by ISBN, or by row/title for books without one.
function handleAddCopyToShelf(ss, p) {
  const library = String(p.library || '').trim();
  return withLock_(() => {
    const t = _booksTable_(ss);
    let sourceIdx = -1;
    if (p.isbn) {
      const bumped = _bumpCopies_(ss, p.isbn, library, 1);
      if (bumped) return _bookResponse_(ss, bumped.row, { status: 'incremented', copies: bumped.copies });
      const matches = _findBooksByIsbn_(ss, p.isbn);
      if (matches.length) sourceIdx = matches[0].row - 1;
    }
    if (sourceIdx < 0) sourceIdx = _needBookIndex_(t, p);
    const source = t.values[sourceIdx];
    const title = String(source[t.col('title')] || '').trim();
    if (!p.isbn) {
      // Without an ISBN, a row with the same title on that shelf is the same book.
      for (let r = 1; r < t.values.length; r++) {
        if (String(t.values[r][t.col('title')] || '').trim() === title && String(t.values[r][t.col('library')] || '').trim() === library) {
          const copies = (Number(t.values[r][t.col('copies')]) || 1) + 1;
          t.sheet.getRange(r + 1, t.col('copies') + 1).setValue(copies);
          return _bookResponse_(ss, r + 1, { status: 'incremented', copies });
        }
      }
    }
    const skip = ['library', 'copies', 'heldby', 'status', 'activeloans', 'notes', 'readby', 'scannedtime'];
    const fields = {};
    t.header.forEach((k, i) => { if (k && skip.indexOf(k) < 0) fields[k] = source[i]; });
    fields.library = library;
    fields.copies = 1;
    fields.scannedtime = new Date();
    const row = _appendBooksRow_(ss, fields);
    return _bookResponse_(ss, row, { status: 'added', copies: 1 });
  });
}

// ─────────────────────────────────────────────────────────────────────────
// LOANS
// ─────────────────────────────────────────────────────────────────────────

// Appends a Loans row. `library` records which shelf the copy came from;
// Books is untouched (its Status formula picks the loan up by itself).
function handleLendBook(ss, p) {
  const sheet = ss.getSheetByName('Loans');
  if (!sheet) return jsonResponse({ error: 'Loans sheet not found' });
  const title = String(p.title || '').trim();
  const borrowedBy = String(p.borrowedBy || '').trim();
  if (!title) return jsonResponse({ error: 'title is required' });
  if (!borrowedBy) return jsonResponse({ error: 'Scrivi a chi lo presti' });
  return withLock_(() => {
    // Same convention as addLoanEntry (HomeLibrary_v2.gs), but never reusing an id.
    const ids = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues().map((r) => Number(String(r[0]).replace(/\D/g, '')) || 0) : [];
    const id = 'L' + String(Math.max(sheet.getLastRow() - 1, ...ids, 0) + 1).padStart(3, '0');
    const dateLent = p.dateLent ? new Date(p.dateLent) : new Date();
    const expectedReturn = p.expectedReturn ? new Date(p.expectedReturn) : '';
    sheet.appendRow([id, title, p.library || '', p.lentBy || '', borrowedBy, dateLent, expectedReturn, '', p.notes || '']);
    const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
    const loan = _loanFromRow_(header, sheet.getRange(sheet.getLastRow(), 1, 1, header.length).getValues()[0]);
    delete loan._returned;
    return jsonResponse({ ok: true, loanId: id, row: sheet.getLastRow(), loan });
  });
}

// Marks a loan returned. With `title` + `library` the book also goes back on
// that shelf (and out of anyone's hands); a lent title that was never
// catalogued gets a Books row there.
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
    const i = _findBookIndex_(t, p);
    if (i < 0) {
      const bookRow = _appendBooksRow_(ss, { title: String(p.title).trim(), library: String(p.library).trim(), copies: 1, scannedtime: new Date() });
      return _bookResponse_(ss, bookRow, { addedToBooks: true });
    }
    if (t.col('library') >= 0) t.sheet.getRange(i + 1, t.col('library') + 1).setValue(String(p.library).trim());
    if (t.col('heldby') >= 0) t.sheet.getRange(i + 1, t.col('heldby') + 1).setValue('');
    _setComputedStatusFormulas_(t.sheet, t.header, i + 1);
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
  const isbn = String(p.isbn || '').replace(/[^0-9Xx]/g, '').toUpperCase();
  if (isbn.length !== 10 && isbn.length !== 13) return jsonResponse({ error: 'ISBN non valido: ' + isbn });
  const library = String(p.library || '').trim();

  const matches = _findBooksByIsbn_(ss, isbn);
  if (matches.length) return jsonResponse({ ok: true, status: 'duplicate', isbn, matches });
  const pending = _findToReviewByIsbn_(ss, isbn);
  if (pending) return jsonResponse({ ok: true, status: 'pendingReview', isbn, library: pending.library, reviewStatus: pending.status });

  const info = lookupIsbn_(isbn); // slow (several fetches): before taking the lock

  return withLock_(() => {
    const again = _findBooksByIsbn_(ss, isbn); // the same book scanned twice in a row
    if (again.length) return jsonResponse({ ok: true, status: 'duplicate', isbn, matches: again });

    if (info === null) {
      _appendToReview_(ss, {
        'ReviewStatus': 'Manca Titolo',
        'ScanNote': notFoundNote_(), // enrich.gs
        'ISBN': isbn,
        'Library': library,
        'Copies': 1,
        'Scanned time': new Date(),
      });
      return jsonResponse({ ok: true, status: 'notFound', isbn, library });
    }

    const fields = Object.assign({ isbn, library, copies: 1, scannedtime: new Date() }, info ? infoToBookFields_(info) : {});
    const row = _appendBooksRow_(ss, fields);
    if (!info) return jsonResponse({ ok: true, status: 'queued', isbn, library, row });
    return _bookResponse_(ss, row, { status: 'added', isbn, library });
  }, 20000);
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
// skipped), gives it the Status/Active Loans formulas, returns its row
// number. Caller holds the script lock.
function _appendBooksRow_(ss, fields) {
  if (!(Number(fields.copies) >= 1)) fields = Object.assign({}, fields, { copies: 1 });
  const t = _booksTable_(ss);
  const row = new Array(t.header.length).fill('');
  for (const key in fields) {
    const i = t.header.indexOf(key);
    const v = fields[key];
    if (i >= 0 && v !== undefined && v !== null && v !== '') row[i] = v;
  }
  t.sheet.appendRow(row);
  const rowNum = t.sheet.getLastRow();
  _setComputedStatusFormulas_(t.sheet, t.header, rowNum);
  return rowNum;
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
  sheet.appendRow(row);
  return sheet.getLastRow();
}

// Moves one ToReview row to Books (shared columns copied by header name) and
// deletes it from ToReview; bumps Copies instead when Books already has the
// ISBN on that shelf. Re-checks the ISBN so a stale row number never moves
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
      if (k && k !== 'reviewstatus' && k !== 'scannote' && k !== 'status' && k !== 'activeloans') fields[k] = data[i];
    });
    fields.copies = copies;
    result = { row: _appendBooksRow_(ss, fields), incremented: false, copies };
  }
  reviewSheet.deleteRow(rowNum);
  return result;
}

function columnLetter_(oneBasedIndex) {
  let n = oneBasedIndex;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Status: "In prestito" (an unreturned Loans row) > "Con <Held By>" > "In libreria".
// Active Loans: count of unreturned Loans rows for this title, "-" when 0
// (read through N() by Status, since text > 0 is TRUE in Sheets).
// Loans!B = Book Title, Loans!H = Date Returned.
function _statusFormulaBuilders_(header) {
  const titleCol = header.indexOf('title');
  const heldByCol = header.indexOf('heldby');
  const statusCol = header.indexOf('status');
  const activeLoansCol = header.indexOf('activeloans');
  if (titleCol < 0 || statusCol < 0 || activeLoansCol < 0) return null;
  const titleL = columnLetter_(titleCol + 1);
  const activeL = columnLetter_(activeLoansCol + 1);
  const heldL = heldByCol >= 0 ? columnLetter_(heldByCol + 1) : null;
  return {
    statusCol,
    activeLoansCol,
    activeLoans: (r) => `=LET(n,IFERROR(SUMPRODUCT((Loans!B$2:B$2000=${titleL}${r})*(Loans!H$2:H$2000="")),0),IF(n>0,n,"-"))`,
    status: (r) => (heldL
      ? `=IF(N(${activeL}${r})>0,"In prestito",IF(${heldL}${r}<>"","Con "&${heldL}${r},"In libreria"))`
      : `=IF(N(${activeL}${r})>0,"In prestito","In libreria")`),
  };
}

function _setComputedStatusFormulas_(sheet, header, rowNum) {
  const f = _statusFormulaBuilders_(header);
  if (!f) return;
  sheet.getRange(rowNum, f.activeLoansCol + 1).setFormula(f.activeLoans(rowNum));
  sheet.getRange(rowNum, f.statusCol + 1).setFormula(f.status(rowNum));
}

// ─────────────────────────────────────────────────────────────────────────
// SMALL HELPERS
// ─────────────────────────────────────────────────────────────────────────

// Strips spaces/punctuation so "Library/Shelf" or "Lent By (family member)" match predictably.
function normalizeHeaderKey(h) {
  return String(h).trim().toLowerCase().replace(/[^a-z0-9]/g, '');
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

function formatDateDMY(value) {
  if (!value) return '';
  if (isDate_(value)) {
    return `${String(value.getDate()).padStart(2, '0')}/${String(value.getMonth() + 1).padStart(2, '0')}/${value.getFullYear()}`;
  }
  return String(value).trim();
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
// LEGACY iOS SHORTCUT ROUTE — kept exactly as the Shortcut expects it
// ─────────────────────────────────────────────────────────────────────────
// Secret-gated (WEBAPP_SECRET), not token-gated. Writes a stub row to
// ToReview, enriches it inline (enrichSingleRow in EnrichISBNBooks_v2.gs)
// and moves it to Books when found. Do not change the response shapes
// without updating the Shortcut.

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
    return _handleAddBookShortcut(params);
  } catch (err) {
    return jsonResponse({ ok: false, message: 'Failed: ' + err.toString() });
  }
}

function _handleEnrichShortcut() {
  const result = runEnrichment(); // EnrichISBNBooks_v2.gs
  if (result.error) return jsonResponse({ ok: false, message: 'Failed: ' + result.error });
  const message =
    'Arricchiti: ' + result.enriched +
    (result.notFound.length ? ', non trovati: ' + result.notFound.length : '') +
    (result.remaining ? ', rimasti: ' + result.remaining + ' (riesegui)' : '');
  return jsonResponse({ ok: true, enriched: result.enriched, notFound: result.notFound, remaining: result.remaining || 0, message });
}

/** An ISBN scan from the iOS Shortcut. Params: isbn, secret, library (optional). */
function _handleAddBookShortcut(params) {
  const isbn = (params.isbn || '').toString().replace(/[^0-9Xx]/g, '').trim();
  if (!isbn) return jsonResponse({ ok: false, message: 'Failed: nessun ISBN fornito.' });
  const library = String(params.library || '').trim();
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);

  // Same ISBN on the same shelf: another copy (bump Copies). On another
  // shelf: a different copy, its own row. Pending in ToReview on the same
  // shelf: refused, it isn't final yet.
  const match = _findExistingIsbnShortcut(isbn, ss);
  if (match && match.library === library) {
    if (match.sheet === 'Books') return _incrementCopiesShortcut_(ss, match.row, library);
    return jsonResponse({ ok: false, duplicate: true, message: `⚠️ ISBN già in ToReview per "${library}" — in attesa di revisione, non aggiunto di nuovo.` });
  }

  const reviewSheet = ss.getSheetByName('ToReview');
  if (!reviewSheet) return jsonResponse({ ok: false, message: 'Failed: foglio ToReview non trovato. Hai eseguito il Setup?' });

  const headerRow = reviewSheet.getRange(1, 1, 1, reviewSheet.getLastColumn()).getValues()[0];
  const col = _buildColMapShortcut(headerRow);
  const newRow = new Array(headerRow.length).fill('');
  if (col['ReviewStatus']) newRow[col['ReviewStatus'] - 1] = 'Cercando...';
  if (col['ScanNote']) newRow[col['ScanNote'] - 1] = 'Scansionato via Shortcut';
  if (col['ISBN']) newRow[col['ISBN'] - 1] = isbn;
  if (col['Library']) newRow[col['Library'] - 1] = library;
  if (col['Copies']) newRow[col['Copies'] - 1] = 1;
  if (col['Scanned time']) newRow[col['Scanned time'] - 1] = new Date();
  reviewSheet.appendRow(newRow);
  const row = reviewSheet.getLastRow();

  const found = enrichSingleRow(reviewSheet, row, col, isbn); // EnrichISBNBooks_v2.gs
  const title = String(col['Title'] ? reviewSheet.getRange(row, col['Title']).getValue() : '');
  const status = String(col['ReviewStatus'] ? reviewSheet.getRange(row, col['ReviewStatus']).getValue() : '');

  if (found) {
    const moved = withLock_(() => _moveToReviewRowToBooks_(ss, reviewSheet, row, isbn));
    if (moved) {
      const where = library ? ` in "${library}"` : '';
      const message = moved.incremented ? `✓ "${title}" — copia aggiuntiva${where} (ora ${moved.copies})` : `✓ "${title}" aggiunto a Books${where}`;
      return jsonResponse({ ok: true, row: moved.row, isbn, title, status, movedToBooks: true, message });
    }
  }
  const message = found ? `✓ "${title}" aggiunto a ToReview — ${status}` : `ISBN ${isbn} in ToReview — titolo non trovato, controlla manualmente`;
  return jsonResponse({ ok: true, row, isbn, title, status, message });
}

function _findExistingIsbnShortcut(isbn, ss) {
  for (const sheetName of ['Books', 'ToReview']) {
    const sh = ss.getSheetByName(sheetName);
    if (!sh || sh.getLastRow() < 2) continue;
    const data = sh.getDataRange().getValues();
    const isbnC = data[0].indexOf('ISBN');
    const libC = data[0].indexOf('Library');
    if (isbnC < 0) continue;
    for (let i = 1; i < data.length; i++) {
      const existing = String(data[i][isbnC]).replace(/[^0-9Xx]/g, '');
      if (existing && existing === isbn) {
        return { sheet: sheetName, row: i + 1, library: libC >= 0 ? String(data[i][libC] || '').trim() : '' };
      }
    }
  }
  return null;
}

function _incrementCopiesShortcut_(ss, rowNum, library) {
  const sheet = ss.getSheetByName('Books');
  const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
  const copiesCol = header.indexOf('copies');
  if (copiesCol < 0) return jsonResponse({ ok: true, incrementedCopies: true, message: '✓ Copia aggiuntiva registrata (colonna Copie non trovata).' });
  return withLock_(() => {
    const cell = sheet.getRange(rowNum, copiesCol + 1);
    const newCount = (Number(cell.getValue()) || 1) + 1;
    cell.setValue(newCount);
    return jsonResponse({ ok: true, incrementedCopies: true, copies: newCount, message: `✓ Copia aggiuntiva — "${library}" ora ha ${newCount} copie di questo ISBN.` });
  });
}

function _buildColMapShortcut(headerRow) {
  const m = {};
  headerRow.forEach((name, i) => { if (name) m[String(name).trim()] = i + 1; });
  return m;
}

// ─────────────────────────────────────────────────────────────────────────
// ONE-OFF: bring every existing Books row up to the current rules
// ─────────────────────────────────────────────────────────────────────────
// Run once from the editor; safe to re-run. Status/Active Loans formulas,
// blank Copies -> 1, language codes -> names (or guessed from the ISBN),
// ReadBy reformatted with a family-member dropdown (then tick "Allow
// multiple selections" by hand in Data → Data validation).
function migrateBooksSheet_oneOff() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  withLock_(() => {
    const t = _booksTable_(ss);
    const n = t.values.length - 1;
    if (n < 1) return;
    const rows = t.values.slice(1);
    const hasData = (row) => String(row[t.col('title')] || '').trim() !== '' || (t.col('isbn') >= 0 && String(row[t.col('isbn')] || '').trim() !== '');

    const f = _statusFormulaBuilders_(t.header);
    if (f) {
      const status = [], active = [];
      for (let i = 0; i < n; i++) { status.push([f.status(i + 2)]); active.push([f.activeLoans(i + 2)]); }
      t.sheet.getRange(2, f.statusCol + 1, n, 1).setFormulas(status);
      t.sheet.getRange(2, f.activeLoansCol + 1, n, 1).setFormulas(active);
    }
    const copiesC = t.col('copies');
    if (copiesC >= 0) t.sheet.getRange(2, copiesC + 1, n, 1).setValues(rows.map((row) => [hasData(row) && !(Number(row[copiesC]) >= 1) ? 1 : row[copiesC]]));
    const langC = t.col('language');
    if (langC >= 0) {
      const isbnC = t.col('isbn');
      t.sheet.getRange(2, langC + 1, n, 1).setValues(rows.map((row) => {
        const raw = String(row[langC] || '').trim();
        if (raw) return [normalizeLanguage(raw)];
        return [(hasData(row) && isbnC >= 0 ? languageFromIsbn_(row[isbnC]) : null) || ''];
      }));
    }
    const readC = t.col('readby');
    if (readC >= 0) {
      t.sheet.getRange(2, readC + 1, n, 1).setValues(rows.map((row) => [formatReadBy_(parseReadBy_(row[readC]))]));
      const rule = SpreadsheetApp.newDataValidation().requireValueInList(FAMILY_MEMBERS, true).setAllowInvalid(true).build();
      t.sheet.getRange(2, readC + 1, t.sheet.getMaxRows() - 1, 1).setDataValidation(rule);
    }
  }, 30000);
}
