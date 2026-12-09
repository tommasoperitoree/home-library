// Covers: one search shared by every path that adds a book (the app's
// scanner and lookup in api.gs, the enrichment trigger in enrich.gs, the iOS
// Shortcut), and the backfill that walks the Books sheet filling in what's
// missing: Cover URL, Subjects (subjects.gs) and BookID.
//
// Sources by ISBN, in order (all fetched at once, the first real cover wins):
//   IBS / laFeltrinelli  the largest Italian catalogue, covers for almost
//                        every Italian ISBN
//   Open Library, Google Books, Amazon (by ISBN-10), Libraccio
// then, for books without an ISBN or without a hit:
//   Google Books search (intitle + inauthor) and Open Library search,
//   accepted only when title and author match the book.
// Every image is downloaded and measured: a cover is book-shaped (taller
// than wide). That throws out the shops' "Copertina in arrivo" squares,
// Amazon's 1×1 pixel and Google's 128×170 "image not available".
// The app runs the same search from the browser (js/covers.js).
//
// One-time setup (function picker in the editor):
//   installBackfill    every 10 minutes, ~30 books per run, until every book
//                      has been tried once; then it waits a week before
//                      trying the misses again
//   uninstallBackfill  stops it
// From the sheet: menu 📚 Libreria → Cerca copertine e argomenti (one run now).

const BACKFILL_BATCH = 30;
const BACKFILL_RETRY_DAYS = 7;

/** Best cover for { isbn, title, author }, or null. */
function findCoverForBook_(book) {
  const isbn = isbnKey_(book.isbn); // api.gs
  if (isbn.length === 13) {
    const hit = coverByIsbn_(isbn);
    if (hit) return hit;
  }
  return book.title ? coverBySearch_(book) : null;
}

function isbn10_(isbn13) {
  if (!/^978\d{10}$/.test(isbn13)) return '';
  const c = isbn13.slice(3, 12);
  let s = 0;
  for (let k = 0; k < 9; k++) s += (10 - k) * Number(c[k]);
  const d = (11 - (s % 11)) % 11;
  return c + (d === 10 ? 'X' : d);
}

/** Cover image links to try for a 13-digit ISBN, best source first. */
function coverCandidates_(isbn) {
  const ten = isbn10_(isbn);
  return [
    'https://www.ibs.it/images/' + isbn + '_0_536_0_75.jpg',
    'https://covers.openlibrary.org/b/isbn/' + isbn + '-L.jpg?default=false',
    'https://books.google.com/books/content?vid=ISBN' + isbn + '&printsec=frontcover&img=1&zoom=1&fife=w600',
    ten ? 'https://images-na.ssl-images-amazon.com/images/P/' + ten + '.01.LZZZZZZZ.jpg' : '',
    'https://www.libraccio.it/images/' + isbn + '_0_0_0_0.jpg',
  ].filter(Boolean);
}

function coverByIsbn_(isbn) {
  const urls = coverCandidates_(isbn);
  const res = fetchAllSafe_(urls.map((url) => ({ url, muteHttpExceptions: true, followRedirects: true })));
  for (let i = 0; i < urls.length; i++) if (isCoverResponse_(res[i])) return urls[i];
  return null;
}

// UrlFetchApp.fetchAll throws when any single request fails at the network
// level (DNS, timeout, TLS), which would lose every other answer: then each
// request again on its own, a failure becoming null.
function fetchAllSafe_(requests) {
  try {
    return UrlFetchApp.fetchAll(requests);
  } catch (e) {
    return requests.map((r) => {
      try { return UrlFetchApp.fetch(r.url, r); } catch (err) { return null; }
    });
  }
}

function isCoverResponse_(resp) {
  if (!resp || resp.getResponseCode() !== 200) return false;
  const h = resp.getHeaders() || {};
  if (!/^image\//.test(String(h['Content-Type'] || h['content-type'] || ''))) return false;
  return looksLikeCover_(imageSize_(resp.getContent()));
}

// Book-shaped and big enough. Google's "image not available" is exactly 128×170.
function looksLikeCover_(size) {
  return !!size && size.w >= 70 && size.h >= 110 && size.h > size.w * 1.15 && !(size.w === 128 && size.h === 170);
}

/** { w, h } of a JPEG, PNG or GIF from its bytes (Apps Script bytes are signed), or null. */
function imageSize_(bytes) {
  if (!bytes || bytes.length < 24) return null;
  const b = (i) => bytes[i] & 255;
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) {
    return { w: (b(16) << 24 | b(17) << 16 | b(18) << 8 | b(19)) >>> 0, h: (b(20) << 24 | b(21) << 16 | b(22) << 8 | b(23)) >>> 0 };
  }
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return { w: b(6) | b(7) << 8, h: b(8) | b(9) << 8 };
  if (b(0) !== 0xff || b(1) !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (b(i) !== 0xff) { i++; continue; }
    const m = b(i + 1);
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b(i + 5) << 8 | b(i + 6), w: b(i + 7) << 8 | b(i + 8) };
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + (b(i + 2) << 8 | b(i + 3));
  }
  return null;
}

function coverBySearch_(book) {
  const title = String(book.title).split(/[.:;(]/)[0].trim();
  const author = String(book.author || '').split(/[,;]/)[0].trim();
  const q = 'intitle:' + title + (author ? '+inauthor:' + author : '');
  const ol = 'https://openlibrary.org/search.json?title=' + encodeURIComponent(title) + (author ? '&author=' + encodeURIComponent(author) : '') + '&limit=10&fields=title,author_name,cover_i';
  const res = fetchAllSafe_([{ url: googleBooksUrl_(q, 'items(volumeInfo(title,authors,imageLinks))'), muteHttpExceptions: true }, { url: ol, muteHttpExceptions: true }]);
  const google = parseJson_(res[0]);
  for (const item of (google && google.items) || []) {
    const v = item.volumeInfo || {};
    const u = googleImage_(v.imageLinks);
    if (u && sameBook_(book, v.title, v.authors)) return u;
  }
  const open = parseJson_(res[1]);
  for (const d of (open && open.docs) || []) {
    if (d.cover_i && sameBook_(book, d.title, d.author_name)) return 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-L.jpg';
  }
  return null;
}

/** Google Books' categories for an ISBN ("Juvenile Fiction; Religion"), or ''. */
function googleCategories_(isbn) {
  let resp;
  try {
    resp = UrlFetchApp.fetch(googleBooksUrl_('isbn:' + isbn, 'items(volumeInfo(categories))'), { muteHttpExceptions: true });
  } catch (e) {
    return '';
  }
  const data = parseJson_(resp);
  const out = [];
  for (const item of (data && data.items) || []) ((item.volumeInfo || {}).categories || []).forEach((c) => out.push(c));
  return out.join('; ');
}

function googleBooksUrl_(q, fields) {
  const key = PropertiesService.getScriptProperties().getProperty('GOOGLE_BOOKS_API_KEY');
  return 'https://www.googleapis.com/books/v1/volumes?q=' + encodeURIComponent(q).replace(/%2B/g, '+') +
    '&maxResults=10&printType=books&fields=' + fields + (key ? '&key=' + encodeURIComponent(key) : '');
}

function googleImage_(links) {
  const u = links && (links.thumbnail || links.smallThumbnail);
  return u ? String(u).replace(/^http:/, 'https:').replace(/&edge=curl/, '') + '&fife=w600' : null;
}

function parseJson_(resp) {
  if (!resp || resp.getResponseCode() !== 200) return null;
  try { return JSON.parse(resp.getContentText()); } catch (e) { return null; }
}

// Same rule as sameBook() in js/covers.js: titles agree (ignoring articles,
// accents and subtitles) and the author's surname appears among the authors.
function sameBook_(book, title, authors) {
  const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const core = (s) => fold(String(s || '').split(/[.:;(]/)[0].replace(/^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las|der|die|das)\s+|^(l|un|dell|nell|all)['’]\s*/i, '')).replace(/[^a-z0-9]+/g, ' ').trim();
  const want = core(book.title), got = core(title);
  if (!want || !got) return false;
  const shorter = want.length < got.length ? want : got;
  if (!(want.indexOf(got) === 0 || got.indexOf(want) === 0) || shorter.length < Math.min(6, want.length)) return false;
  const surname = fold(String(book.author || '').split(/[,;]/)[0].trim().split(/\s+/).pop());
  return !surname || surname.length < 3 || fold((authors || []).join(' ')).indexOf(surname) >= 0;
}

// ─────────────────────────────────────────────────────────────────────────
// BACKFILL: covers, subjects and BookIDs for the books already in the sheet
// ─────────────────────────────────────────────────────────────────────────

function installBackfill() {
  uninstallBackfill();
  ScriptApp.newTrigger('backfillBooks').timeBased().everyMinutes(10).create();
  backfillBooks();
}

function uninstallBackfill() {
  // backfillCovers: the hourly trigger of the previous version.
  ScriptApp.getProjectTriggers().forEach((t) => { if (['backfillBooks', 'backfillCovers'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t); });
}

// Menu item: one batch now, even during the weekly pause.
function backfillNow() {
  PropertiesService.getScriptProperties().deleteProperty('BACKFILL_NEXT_PASS');
  const r = backfillBooks();
  try {
    SpreadsheetApp.getActive().toast(r ? `${r.tried} libri cercati: ${r.covers} copertine, ${r.subjects} argomenti` : 'Ricerca già in corso, riprova tra poco', 'Libreria', 6);
  } catch (e) { /* run from the editor */ }
}

// Walks Books from where the last run stopped. Takes the document lock (the
// enrichment trigger uses it too), so the two never run at once.
function backfillBooks() {
  const props = PropertiesService.getScriptProperties();
  const cursor = Number(props.getProperty('BACKFILL_CURSOR') || 2);
  if (cursor <= 2 && Date.now() < Number(props.getProperty('BACKFILL_NEXT_PASS') || 0)) return { tried: 0, covers: 0, subjects: 0 };
  const guard = LockService.getDocumentLock();
  if (guard && !guard.tryLock(0)) return null;
  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    withLock_(() => assignMissingBookIds_(ss)); // api.gs
    const t = _booksTable_(ss); // api.gs
    const C = { id: t.col('bookid'), title: t.col('title'), author: t.col('author'), isbn: t.col('isbn'), cover: t.col('coverurl'), subjects: t.col('subjects') };
    if (C.title < 0) return { tried: 0, covers: 0, subjects: 0 };
    const deadline = Date.now() + 4 * 60 * 1000;
    let tried = 0, covers = 0, subjects = 0, i = Math.max(1, cursor - 1);
    for (; i < t.values.length && tried < BACKFILL_BATCH && Date.now() < deadline; i++) {
      const row = t.values[i];
      const get = (k) => (C[k] >= 0 ? String(row[C[k]] || '').trim() : '');
      const book = { title: get('title'), author: get('author'), isbn: get('isbn'), subjects: get('subjects') };
      if (!book.title) continue;
      const needCover = C.cover >= 0 && !get('cover');
      const needSubjects = C.subjects >= 0 && !isClassified_(book.subjects) && (book.isbn || book.subjects);
      if (!needCover && !needSubjects) continue;
      tried++;
      const url = needCover ? findCoverForBook_(book) : null;
      const found = needSubjects ? formatSubjects_(classifyBook_(book)) : ''; // subjects.gs
      // Rows can move while we search: write only if this row is still that book.
      const still = C.id >= 0 && get('id')
        ? String(t.sheet.getRange(i + 1, C.id + 1).getValue()).trim() === get('id')
        : String(t.sheet.getRange(i + 1, C.title + 1).getValue()).trim() === book.title;
      if (!still) continue;
      if (url) { t.sheet.getRange(i + 1, C.cover + 1).setValue(url); covers++; }
      if (found) { t.sheet.getRange(i + 1, C.subjects + 1).setValue(found); subjects++; }
      // Nothing from the list: an old free-text heading (an author, "Sublime") goes.
      else if (needSubjects && book.subjects) t.sheet.getRange(i + 1, C.subjects + 1).setValue('');
      Utilities.sleep(150);
    }
    if (i >= t.values.length) {
      props.setProperty('BACKFILL_CURSOR', '2');
      props.setProperty('BACKFILL_NEXT_PASS', String(Date.now() + BACKFILL_RETRY_DAYS * 864e5));
    } else {
      props.setProperty('BACKFILL_CURSOR', String(i + 1));
    }
    Logger.log(`Backfill: ${tried} books, ${covers} covers, ${subjects} subjects, next row ${i >= t.values.length ? 'from the top in a week' : i + 1}`);
    return { tried, covers, subjects };
  } finally {
    if (guard) guard.releaseLock();
  }
}
