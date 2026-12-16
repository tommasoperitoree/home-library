// Rows and small helpers shared by every file: appending a Books row, cell
// values, dates, ISBNs. Part of the project described in api.gs.

// "1 libro", "2 libri": the app's plural (js/ui.js), for messages in the sheet.
function plural_(n, one, many) {
  return `${n} ${n === 1 ? one : many}`;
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
  if (formats.length !== own.length && (splitShelves_(fields.library).length || own.length)) {
    fields.format = joinShelves_(own);
    fields.borrowedfrom = '';
  }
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
    const k = String(x)
      .toLowerCase()
      .replace(/[^a-z]/g, '');
    if (k === 'kindle' || k === 'kindleedition' || k === 'amazonkindle') return 'Kindle';
    if (k === 'applebooks' || k === 'ibooks' || k === 'apple') return 'Apple Books';
    if (k === 'ebook' || k === 'epub' || k === 'pdf' || k === 'digitale') return 'eBook';
    if (k === 'audiolibro' || k === 'audiobook' || k === 'audible') return 'Audiolibro';
    if (k === 'daaltri' || k === 'prestatodaaltri' || k === 'nonnostro' || k === 'borrowed') return NOT_OURS;
    return String(x).trim();
  };
  const list = splitShelves_(Array.isArray(value) ? value.join(', ') : value)
    .map(canon)
    .filter(Boolean);
  const rank = (f) =>
    FORMATS.indexOf(f) >= 0 ? FORMATS.indexOf(f) : f === NOT_OURS ? FORMATS.length + 1 : FORMATS.length;
  return Array.from(new Set(list)).sort((a, b) => rank(a) - rank(b));
}

// Adds a column at the end of Books when the sheet doesn't have it yet.
function _ensureColumn_(t, name) {
  const key = normalizeHeaderKey(name);
  if (t.col(key) >= 0) return t.col(key);
  const c = t.header.length;
  t.sheet.getRange(1, c + 1).setValue(name);
  t.header.push(key);
  t.values.forEach((r, i) => {
    r[c] = i === 0 ? name : '';
  });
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
      if (k && ['reviewstatus', 'scannote', 'status', 'activeloans', 'readby', 'bookid'].indexOf(k) < 0)
        fields[k] = data[i];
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
  const k = String(h)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return HEADER_ALIASES[k] || k;
}

function normalizeLanguage(raw) {
  if (!raw) return '';
  // Includes the ISO 639-2 codes OPAC SBN returns (ita, eng, ger, ...).
  const map = {
    italiano: 'Italian',
    italian: 'Italian',
    it: 'Italian',
    ita: 'Italian',
    inglese: 'English',
    english: 'English',
    en: 'English',
    eng: 'English',
    spagnolo: 'Spanish',
    spanish: 'Spanish',
    es: 'Spanish',
    spa: 'Spanish',
    tedesco: 'German',
    german: 'German',
    de: 'German',
    ger: 'German',
    deu: 'German',
    francese: 'French',
    french: 'French',
    fr: 'French',
    fre: 'French',
    fra: 'French',
    latino: 'Latin',
    latin: 'Latin',
    la: 'Latin',
    lat: 'Latin',
    portoghese: 'Portuguese',
    portuguese: 'Portuguese',
    pt: 'Portuguese',
    por: 'Portuguese',
    svedese: 'Swedish',
    swedish: 'Swedish',
    sv: 'Swedish',
    swe: 'Swedish',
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
const DATE_LIKE_ = /^\d{1,4}\s*[/.-]\s*\d{1,4}(\s*[/.-]\s*\d{1,4})?$/;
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

const _yearValue_ = (v) => {
  const m = String(v || '').match(/\b(\d{4})\b/);
  return m ? Number(m[1]) : '';
};
const _numberish_ = (v) => (/^\d+$/.test(String(v || '').trim()) ? Number(v) : String(v || '').trim());
