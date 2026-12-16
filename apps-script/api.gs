// Home Library — the web app's server, on top of the family spreadsheet.
// Deploy as: Web App, Execute as: Me, Who has access: Anyone.
//
// Files of the Apps Script project (paste each one from this folder):
//   api.gs       this file: routing every request, the app link, the iOS Shortcut
//   books.gs     reading the library; writing a book's row; BookIDs
//   readlog.gs   ReadLog and ToRead: read, reading, Da leggere
//   shelves.gs   shelves and copies
//   editions.gs  editions of one book linked into a work (Edition Of)
//   loans.gs     lending and returning
//   scanner.gs   the app's scanner, and ToReview
//   rows.gs      rows and small helpers every file uses
//   tidy.gs      how titles and authors are written (copied in js/tidy.js)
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
//             SeriesName, SeriesOrder, Format, BorrowedFrom, Gone, Edition Of
//             One row per edition: Library lists every shelf it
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
//             Edition Of: the BookID of the main edition of the work this
//             edition belongs to (same language only, linked by a person);
//             empty for the main one and a book not linked (editions.gs).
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
//   EDITIONS_APART       set by the script: pairs a person said aren't editions of one book (editions.gs)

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
    books: parseBooks(
      ss.getSheetByName('Books'),
      readsByBook_(ss),
      toReadByBook_(ss),
      readingByBook_(ss),
      toReadOrder_(ss),
    ),
    ...loansAndBorrowers_(ss.getSheetByName('Loans')),
    review: parseReview_(ss),
    wish: parseWishlist_(ss), // wishlist.gs
    apart: _apartPairs_(), // editions.gs: pairs not to propose as editions again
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
    return inRequest_(() => jsonResponse(_libraryPayload_(ss)));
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
  linkEditions: handleLinkEditions, // editions.gs
  unlinkEdition: handleUnlinkEdition,
  keepApart: handleKeepApart,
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
    out = inRequest_(() => handler(openLibrary_(), params));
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
  const out =
    data && typeof data === 'object' && !Array.isArray(data) && !('error' in data)
      ? Object.assign({}, data, { v: SCRIPT_VERSION })
      : data;
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// Runs fn holding the script lock (every write handler does).
// What one request has read so far (B1): ReadLog and ToRead (readlog.gs)
// and the Books header (books.gs), each read once and kept in step with the
// request's own writes. null outside a request (the menu's tools), where
// every call reads the sheet again as before.
let _request_ = null;
function inRequest_(fn) {
  _request_ = { logs: {}, booksHeader: null };
  try {
    return fn();
  } finally {
    _request_ = null;
  }
}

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
        "<p>Apri questo link su ogni telefono o computer di casa: l'app si collega da sola e lo ricorda.</p>" +
        '<p><a href="' +
        link +
        '" target="_blank" style="word-break:break-all">' +
        link +
        '</a></p>' +
        '<p style="color:#888">Contiene la chiave per modificare il foglio: mandalo solo a chi vive in casa.</p></div>',
    )
      .setWidth(460)
      .setHeight(240);
    SpreadsheetApp.getUi().showModalDialog(html, "Collega l'app");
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
  return jsonResponse({
    ok: true,
    message: 'Arricchimento eseguito: i libri trovati sono in Books, gli altri restano in ToReview',
  });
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
    return jsonResponse({
      ok: true,
      row: c.row,
      isbn,
      title,
      incrementedCopies: c.status === 'incremented',
      copies: c.copies,
      message:
        c.status === 'incremented'
          ? `✓ "${title}" — copia aggiuntiva${where} (ora ${c.copies})`
          : `✓ "${title}" — una copia anche${where} (ora ${c.copies})`,
    });
  }
  if (r.status === 'pendingReview')
    return jsonResponse({
      ok: false,
      duplicate: true,
      message: `⚠️ ISBN già in ToReview — in attesa di revisione, non aggiunto di nuovo.`,
    });
  if (r.status === 'notFound')
    return jsonResponse({
      ok: true,
      isbn,
      message: `ISBN ${isbn} in ToReview — titolo non trovato, controlla manualmente`,
    });
  if (r.status === 'queued')
    return jsonResponse({
      ok: true,
      row: r.row,
      isbn,
      message: `ISBN ${isbn} aggiunto${where}: titolo e autore arrivano tra qualche minuto`,
    });
  return jsonResponse({
    ok: true,
    row: r.row,
    isbn,
    title: r.title,
    movedToBooks: true,
    message: `✓ "${r.title}" aggiunto a Books${where}`,
  });
}
