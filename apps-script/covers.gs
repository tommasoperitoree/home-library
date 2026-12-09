// Covers: one search shared by every path that adds a book (the app's
// scanner and lookup in api.gs, the enrichment trigger in enrich.gs, the iOS
// Shortcut in EnrichISBNBooks_v2.gs), plus a slow backfill that walks the
// Books sheet and fills in Cover URL for books that have none.
//
// Sources, in order:
//   by ISBN      Google Books (volumes API) and Open Library covers
//   by title     Google Books search (intitle + inauthor) and Open Library
//                search, accepted only when title and author match the book
// The app does the same search from the browser and saves what it finds
// (js/covers.js), so the two meet in the middle.
//
// One-time setup (function picker in the editor):
//   installCoverBackfill    every hour, ~40 books per run, until every book
//                           has been tried once; then it waits a week before
//                           trying the misses again
//   uninstallCoverBackfill  stops it
// From the sheet: menu 📚 Libreria → Cerca copertine mancanti (one run now).

const COVER_BATCH = 40;
const COVER_RETRY_DAYS = 7;

/** Best cover for { isbn, title, author }, or null. */
function findCoverForBook_(book) {
  const isbn = isbnKey_(book.isbn); // api.gs
  if (isbn.length === 13) {
    const hit = coverByIsbn_(isbn);
    if (hit) return hit;
  }
  return book.title ? coverBySearch_(book) : null;
}

function coverByIsbn_(isbn) {
  const reqs = [
    { url: googleBooksUrl_('isbn:' + isbn), muteHttpExceptions: true },
    { url: 'https://covers.openlibrary.org/b/isbn/' + isbn + '-L.jpg?default=false', muteHttpExceptions: true, followRedirects: true },
  ];
  let res;
  try { res = UrlFetchApp.fetchAll(reqs); } catch (e) { return null; }
  const google = parseJson_(res[0]);
  for (const item of (google && google.items) || []) {
    const u = googleImage_(item.volumeInfo && item.volumeInfo.imageLinks);
    if (u) return u;
  }
  // default=false makes Open Library answer 404 instead of a blank image.
  if (res[1].getResponseCode() === 200 && /^image\//.test(String(res[1].getHeaders()['Content-Type'] || res[1].getHeaders()['content-type'] || ''))) {
    return 'https://covers.openlibrary.org/b/isbn/' + isbn + '-L.jpg';
  }
  return null;
}

function coverBySearch_(book) {
  const title = String(book.title).split(/[.:;(]/)[0].trim();
  const author = String(book.author || '').split(/[,;]/)[0].trim();
  const q = 'intitle:' + title + (author ? '+inauthor:' + author : '');
  const ol = 'https://openlibrary.org/search.json?title=' + encodeURIComponent(title) + (author ? '&author=' + encodeURIComponent(author) : '') + '&limit=10&fields=title,author_name,cover_i';
  let res;
  try {
    res = UrlFetchApp.fetchAll([{ url: googleBooksUrl_(q), muteHttpExceptions: true }, { url: ol, muteHttpExceptions: true }]);
  } catch (e) {
    return null;
  }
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

function googleBooksUrl_(q) {
  const key = PropertiesService.getScriptProperties().getProperty('GOOGLE_BOOKS_API_KEY');
  return 'https://www.googleapis.com/books/v1/volumes?q=' + encodeURIComponent(q).replace(/%2B/g, '+') +
    '&maxResults=10&printType=books&fields=items(volumeInfo(title,authors,imageLinks))' + (key ? '&key=' + encodeURIComponent(key) : '');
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
// BACKFILL
// ─────────────────────────────────────────────────────────────────────────

function installCoverBackfill() {
  uninstallCoverBackfill();
  ScriptApp.newTrigger('backfillCovers').timeBased().everyHours(1).create();
  backfillCovers();
}

function uninstallCoverBackfill() {
  ScriptApp.getProjectTriggers().forEach((t) => { if (t.getHandlerFunction() === 'backfillCovers') ScriptApp.deleteTrigger(t); });
}

// Menu item: one batch now, even during the weekly pause.
function backfillCoversNow() {
  PropertiesService.getScriptProperties().deleteProperty('COVER_NEXT_PASS');
  const r = backfillCovers();
  try { SpreadsheetApp.getActive().toast(r ? `Copertine: ${r.found} trovate su ${r.tried} libri cercati` : 'Ricerca già in corso, riprova tra poco', 'Libreria', 6); } catch (e) { /* run from the editor */ }
}

// Walks Books from where the last run stopped. Takes the document lock (the
// enrichment trigger uses it too), so the two never run at once.
function backfillCovers() {
  const props = PropertiesService.getScriptProperties();
  let cursor = Number(props.getProperty('COVER_CURSOR') || 2);
  if (cursor <= 2 && Date.now() < Number(props.getProperty('COVER_NEXT_PASS') || 0)) return { tried: 0, found: 0 };
  const guard = LockService.getDocumentLock();
  if (guard && !guard.tryLock(0)) return null;
  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    const t = _booksTable_(ss); // api.gs
    const coverC = t.col('coverurl'), titleC = t.col('title'), authorC = t.col('author'), isbnC = t.col('isbn');
    if (coverC < 0 || titleC < 0) return { tried: 0, found: 0 };
    const deadline = Date.now() + 4 * 60 * 1000;
    let tried = 0, found = 0, i = Math.max(1, cursor - 1);
    for (; i < t.values.length && tried < COVER_BATCH && Date.now() < deadline; i++) {
      const row = t.values[i];
      const title = String(row[titleC] || '').trim();
      if (!title || String(row[coverC] || '').trim()) continue;
      tried++;
      const url = findCoverForBook_({ title, author: authorC >= 0 ? row[authorC] : '', isbn: isbnC >= 0 ? row[isbnC] : '' });
      // Rows can move while we search: write only if this row is still that book.
      if (url && String(t.sheet.getRange(i + 1, titleC + 1).getValue()).trim() === title) {
        t.sheet.getRange(i + 1, coverC + 1).setValue(url);
        found++;
      }
      Utilities.sleep(150);
    }
    if (i >= t.values.length) {
      props.setProperty('COVER_CURSOR', '2');
      props.setProperty('COVER_NEXT_PASS', String(Date.now() + COVER_RETRY_DAYS * 864e5));
    } else {
      props.setProperty('COVER_CURSOR', String(i + 1));
    }
    Logger.log(`Covers: ${found} found, ${tried} tried, next row ${i >= t.values.length ? 'from the top in a week' : i + 1}`);
    return { tried, found };
  } finally {
    if (guard) guard.releaseLock();
  }
}
