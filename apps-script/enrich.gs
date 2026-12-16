// Catalogue lookups (SBN, Open Library) and the enrichment trigger, which
// fills in books added with just an ISBN (Title/Author/Publisher/Year/
// Language/Subjects/Cover URL), sweeps ToReview, and gives a BookID to any
// row typed into the sheet by hand.
//
// Ported from the standalone enrich_books_from_isbn.py script (which targeted
// an Airtable base that's no longer part of this project) — same lookup
// strategy (OPAC SBN first, Open Library fallback, cover search + validation),
// rewritten to read/write the Books sheet directly instead. Summary,
// Translator, and Physical Description from the original script are dropped:
// this sheet has no columns for them.
//
// A row whose ISBN is confirmed genuinely not found (both sources responded,
// neither has a record) is moved to ToReview rather than left in Books with
// a placeholder title — Books is the live, family-facing catalog, and a
// "⚠️ ISBN non trovato" title sitting there (visible in the webapp's
// Catalogo) is just clutter. ToReview is exactly the staging area that
// already exists for "needs a human" rows (same sheet the legacy iOS
// Shortcut flow uses) — see moveNotFoundRowToToReview_ below.
//
// One-time setup (run once from the Apps Script editor, function picker):
//   installEnrichmentTrigger
// This registers two triggers for runEnrichmentBatch(): every 15 minutes, and
// whenever someone changes the sheet by hand (onSheetChange), so a row typed
// there is filled in at once. The app's own writes fill their book in as they
// add it and need neither. Every 15 minutes rather than every minute: each
// run opens the spreadsheet (about 5 s), and a free Google account has 90
// minutes a day for all its triggers together. Fewer runs also means fewer
// that hang on Google's side (a few a day were ending after 8 minutes with
// "a server error occurred", holding the lock all that time). A sheet set up with the old every-minute trigger
// is switched over by the first run after the deploy (upgradeEnrichmentTriggers_).
// To remove them later: run uninstallEnrichmentTrigger.
//
// Covers come from findCoverForBook_ (covers.gs). Optional: Project Settings →
// Script Properties → GOOGLE_BOOKS_API_KEY, since Google Books often turns
// down anonymous requests coming from Apps Script.

const ENRICH_MAX_PER_RUN = 5; // keeps each run comfortably under the 6-minute trigger limit

const ENRICH_EVERY_MINUTES = 15;
const ENRICH_TRIGGERS_VERSION = '2'; // 1: every minute; 2: every 15 minutes + on change

function installEnrichmentTrigger() {
  removeEnrichmentTriggers_();
  ScriptApp.newTrigger('runEnrichmentBatch').timeBased().everyMinutes(ENRICH_EVERY_MINUTES).create();
  ScriptApp.newTrigger('onSheetChange').forSpreadsheet(SPREADSHEET_ID).onChange().create(); // api.gs
  PropertiesService.getScriptProperties().setProperty('ENRICH_TRIGGERS', ENRICH_TRIGGERS_VERSION);
}

// A change made by hand in the sheet (a row typed, a value pasted): fill it in
// now. Changes made by the script itself don't fire it. Runs that overlap are
// skipped by runEnrichmentBatch's lock.
function onSheetChange() {
  runEnrichmentBatch();
}

// The triggers of an older setup, replaced once by the first run after a
// deploy (the deploy itself can't touch triggers). Nothing is installed where
// there was no enrichment trigger: that sheet chose to run without it.
function upgradeEnrichmentTriggers_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('ENRICH_TRIGGERS') === ENRICH_TRIGGERS_VERSION) return;
  const installed = ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'runEnrichmentBatch');
  if (installed) installEnrichmentTrigger();
  else props.setProperty('ENRICH_TRIGGERS', ENRICH_TRIGGERS_VERSION);
}

function uninstallEnrichmentTrigger() {
  removeEnrichmentTriggers_();
  PropertiesService.getScriptProperties().setProperty('ENRICH_TRIGGERS', ENRICH_TRIGGERS_VERSION);
}

function removeEnrichmentTriggers_() {
  const triggers = ScriptApp.getProjectTriggers();
  for (const trigger of triggers) {
    if (trigger.getHandlerFunction() === 'runEnrichmentBatch' || trigger.getHandlerFunction() === 'onSheetChange') {
      ScriptApp.deleteTrigger(trigger);
    }
  }
}

// Each run: (1) fill in scan-only Books rows, (2) sweep ToReview — see
// processToReviewBatch_. Runs can overlap (a change in the sheet while the
// timed one works), so a run that finds another going is skipped via the
// document lock.
// The lookups run without the script lock (they're slow and the app's writes
// must not wait for them); every write afterwards takes it and finds its row
// again by ISBN, because the app may have deleted a row in the meantime.
function runEnrichmentBatch() {
  const guard = LockService.getDocumentLock();
  if (guard && !guard.tryLock(0)) return;
  try {
    upgradeEnrichmentTriggers_();
    const ss = openLibrary_();
    withLock_(() => assignMissingBookIds_(ss)); // api.gs
    withLock_(() => seedFaces_(ss)); // settings.gs: once
    enrichBooksBatch_(ss);
    processToReviewBatch_(ss);
  } finally {
    if (guard) guard.releaseLock();
  }
}

// Row number (1-based) of the first row whose ISBN is `isbn` and, when
// blankTitle, whose Title is still empty: read now, not from an old snapshot.
// -1 when there's none. Caller holds the script lock.
function _rowByIsbn_(sheet, isbn, blankTitle) {
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const iC = header.indexOf('isbn'),
    tC = header.indexOf('title');
  for (let r = 1; r < values.length; r++) {
    if (cleanIsbn_(values[r][iC]) !== isbn) continue;
    if (blankTitle && String(values[r][tC] || '').trim()) continue;
    return r + 1;
  }
  return -1;
}

function enrichBooksBatch_(ss) {
  const sheet = ss.getSheetByName('Books');
  if (!sheet) return;
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const C = (k) => header.indexOf(k);
  if (C('title') < 0 || C('isbn') < 0) return;

  // Pending rows: an ISBN and no title yet (an ISBN-only add whose lookup failed).
  const pending = [];
  for (let r = 1; r < values.length && pending.length < ENRICH_MAX_PER_RUN; r++) {
    const isbn = cleanIsbn_(values[r][C('isbn')]);
    if (isbn && !String(values[r][C('title')] || '').trim() && pending.indexOf(isbn) < 0) pending.push(isbn);
  }

  for (const isbn of pending) {
    const info = lookupIsbn_(isbn); // slow: no lock held
    Utilities.sleep(300);
    // undefined: a source didn't answer (network, bad JSON). Leave the row
    // as it is, the next run tries again.
    if (info === undefined) continue;
    withLock_(() => {
      const row = _rowByIsbn_(sheet, isbn, true);
      if (row < 0) return; // deleted or filled in meanwhile
      if (!info || !info.title) return moveNotFoundRowToToReview_(ss, sheet, row, isbn);
      const fields = infoToBookFields_(info);
      for (const key in fields) if (C(key) >= 0) sheet.getRange(row, C(key) + 1).setValue(cellText_(fields[key]));
    }, 20000);
  }
}

// Moves a confirmed-not-found Books row to ToReview, carrying over what Books
// had for it (ISBN, Library, Copies, Added), with ReviewStatus "Manca Titolo"
// so the app lists it under "libri da completare". Caller holds the lock and
// passes the row just found by _rowByIsbn_.
function moveNotFoundRowToToReview_(ss, booksSheet, rowNum, isbn) {
  const reviewSheet = ss.getSheetByName('ToReview');
  if (!reviewSheet) return; // no staging sheet to move to — leave as-is
  const header = booksSheet.getRange(1, 1, 1, booksSheet.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
  const row = booksSheet.getRange(rowNum, 1, 1, header.length).getValues()[0];
  const get = (k) => (header.indexOf(k) >= 0 ? row[header.indexOf(k)] : '');
  _appendToReview_(ss, {
    // api.gs
    ReviewStatus: 'Manca Titolo',
    ScanNote: notFoundNote_(),
    ISBN: isbn,
    Library: get('library'),
    Copies: get('copies') || 1,
    'Scanned time': get('added') || get('scannedtime'),
  });
  booksSheet.deleteRow(rowNum);
}

// ScanNote for a confirmed miss. Carries the date so processToReviewBatch_
// retries each not-found ISBN at most once a day.
function notFoundNote_() {
  return 'ISBN non trovato su SBN né OpenLibrary (verificato ' + todayStamp_() + ')';
}

function todayStamp_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

// lookupIsbn_ result -> { normalizedHeaderKey: value } for a Books/ToReview row.
function infoToBookFields_(info) {
  const fields = { title: info.title };
  if (info.author) fields.author = info.author;
  if (info.publisher) fields.publisher = info.publisher;
  const yearMatch = info.year ? String(info.year).match(/\b(\d{4})\b/) : null;
  if (yearMatch) fields.year = Number(yearMatch[1]);
  if (info.language) fields.language = info.language;
  if (info.subjects) fields.subjects = info.subjects;
  if (info.coverUrl) fields.coverurl = info.coverUrl;
  return fields;
}

// ToReview is only for books whose ISBN wasn't found. Each run:
//   - rows the enrichment filled in (ReviewStatus "Pronto"/"Manca Autore",
//     Title set) are moved to Books — including any backlog from before
//     this rule, and rows a human marked "Pronto" after fixing them;
//   - rows still without a Title (status blank, "Cercando...", or
//     "Manca Titolo" not yet retried today) get looked up again; found ->
//     filled in and moved to Books, not found -> stays as "Manca Titolo".
// Rows a human is editing keep "Manca Titolo"/"Duplicato" and are left alone
// even once they have a Title, until someone sets them to "Pronto".
const REVIEW_AUTO_MOVE_STATUSES = ['Pronto', 'Manca Autore'];
const REVIEW_RETRY_STATUSES = ['', 'Cercando...', 'Manca Titolo'];

function processToReviewBatch_(ss) {
  const sheet = ss.getSheetByName('ToReview');
  if (!sheet || sheet.getLastRow() < 2) return;

  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const c = (k) => header.indexOf(k);
  if (c('isbn') < 0 || c('title') < 0) return;

  const today = todayStamp_();
  const toMove = []; // ISBNs
  const toLook = []; // ISBNs
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const status = c('reviewstatus') >= 0 ? String(row[c('reviewstatus')] || '').trim() : '';
    const note = c('scannote') >= 0 ? String(row[c('scannote')] || '') : '';
    const isbn = cleanIsbn_(row[c('isbn')]);
    if (String(row[c('title')] || '').trim()) {
      if (REVIEW_AUTO_MOVE_STATUSES.indexOf(status) >= 0 && isbn) toMove.push(isbn);
      continue;
    }
    if (!isbn || toLook.length >= ENRICH_MAX_PER_RUN) continue;
    if (REVIEW_RETRY_STATUSES.indexOf(status) < 0) continue;
    if (status === 'Manca Titolo' && note.indexOf(today) >= 0) continue;
    toLook.push(isbn);
  }

  for (const isbn of toLook) {
    const info = lookupIsbn_(isbn); // slow: no lock held
    Utilities.sleep(300);
    if (info === undefined) continue; // fetch error — try again next run
    withLock_(() => {
      const row = _rowByIsbn_(sheet, isbn, true);
      if (row < 0) return; // typed in or dismissed from the app meanwhile
      const current = sheet.getRange(row, 1, 1, header.length).getValues()[0];
      const setCell = (key, value) => {
        if (c(key) >= 0) sheet.getRange(row, c(key) + 1).setValue(cellText_(value));
      };
      if (!info || !info.title) {
        setCell('reviewstatus', 'Manca Titolo');
        setCell('scannote', notFoundNote_());
        return;
      }
      const fields = infoToBookFields_(info);
      for (const key in fields) if (c(key) >= 0 && String(current[c(key)] || '') === '') setCell(key, fields[key]);
      setCell('reviewstatus', info.author ? 'Pronto' : 'Manca Autore');
      setCell('scannote', 'Fonte: ' + info.source);
      toMove.push(isbn);
    }, 20000);
  }

  if (!toMove.length) return;
  withLock_(() => {
    // Found again now, bottom-up so each deletion doesn't shift the rows still to move.
    const rows = toMove.map((isbn) => ({ isbn, row: _rowByIsbn_(sheet, isbn, false) })).filter((x) => x.row > 0);
    rows.sort((a, b) => b.row - a.row);
    for (const x of rows) _moveToReviewRowToBooks_(ss, sheet, x.row, x.isbn); // api.gs (re-checks the ISBN)
  }, 20000);
}

// Each lookup_* function below returns one of three things:
//   an info object  — found
//   null             — confirmed: the source responded normally and has no
//                      record for this ISBN
//   undefined        — unknown: the request itself failed (network error,
//                      non-200, unparseable body) — NOT the same as "no
//                      record", and must not be treated as a final answer.
// opts.cover === false: no cover search (the app looks for one from the browser at the same time).
function lookupIsbn_(isbn, opts) {
  let erred = false;

  let result = lookupSbn_(isbn);
  if (result === undefined) {
    erred = true;
    result = null;
  }

  if (!result) {
    Utilities.sleep(300);
    const ol = lookupOpenLibrary_(isbn);
    if (ol === undefined) erred = true;
    else if (ol) result = ol;
  }

  if (result) {
    result.title = tidyTitle_(result.title); // api.gs: "Titolo. Sottotitolo"
    result.author = tidyAuthor_(result.author) || (isAuthorless_(result.title) ? NO_AUTHOR : null); // api.gs: "Nome Cognome, Nome Cognome", or AA.VV.
    result.coverUrl =
      opts && opts.cover === false ? null : findCoverForBook_({ isbn, title: result.title, author: result.author }); // covers.gs
    // No Dewey number or useful heading: Google Books' categories, when it answers.
    if (!result.subjects) result.subjects = formatSubjects_(subjectsFor_({ words: [googleCategories_(isbn)] })) || null;
    // SBN usually gives the language; Open Library (jscmd=data) never does.
    if (!result.language) result.language = languageFromIsbn_(isbn);
    return result;
  }

  // Neither source found it. If at least one of them failed to respond
  // rather than cleanly answering "no match", the verdict is unknown —
  // propagate that so the caller retries later instead of giving up.
  return erred ? undefined : null;
}

// Parsed JSON, or undefined when the request failed (network, non-200, bad body).
function fetchJson_(url) {
  let resp;
  try {
    resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  } catch (e) {
    return undefined;
  }
  if (resp.getResponseCode() !== 200) return undefined;
  try {
    return JSON.parse(resp.getContentText());
  } catch (e) {
    return undefined;
  }
}

// The SBN record for an ISBN: the brief record, its language and subject
// headings, and the Dewey number from the full record (a second request,
// only for books SBN has). null = not in SBN, undefined = SBN didn't answer.
function sbnRecord_(isbn) {
  const data = fetchJson_('https://opac.sbn.it/opacmobilegw/search.json?isbn=' + encodeURIComponent(isbn));
  if (!data || data.error) return undefined;
  const record = (data.briefRecords || [])[0];
  if (!record) return null;
  let language = null;
  const soggetti = [];
  for (const facet of data.facetRecords || []) {
    const values = facet.facetValues || [];
    if (facet.facetName === 'lingua' && Array.isArray(values[0]) && values[0].length > 1)
      language = normalizeLanguage(String(values[0][1]));
    if (facet.facetName === 'soggettof')
      values.forEach((v) => {
        if (Array.isArray(v) && v[0] && soggetti.indexOf(String(v[0]).trim()) < 0) soggetti.push(String(v[0]).trim());
      });
  }
  let dewey = '';
  if (record.codiceIdentificativo) {
    const full = fetchJson_(
      'https://opac.sbn.it/opacmobilegw/full.json?bid=' + encodeURIComponent(record.codiceIdentificativo),
    );
    if (full && full.classificazioneDewey) dewey = String(full.classificazioneDewey);
  }
  return { record, language, soggetti: soggetti.join('; '), dewey };
}

function lookupSbn_(isbn) {
  const sbn = sbnRecord_(isbn);
  if (!sbn) return sbn; // null or undefined, see above
  const record = sbn.record;
  let title = record.titolo;
  if (title && title.indexOf(' / ') !== -1) title = title.split(' / ')[0];
  if (title) title = title.replace(/^'+/, '').trim();
  if (!title) return null;
  const pub = parsePubblicazione_(record.pubblicazione);
  return {
    source: 'OPAC SBN',
    title: title,
    author: formatAuthorName_(record.autorePrincipale),
    publisher: pub.publisher,
    year: pub.year,
    language: sbn.language,
    subjects: formatSubjects_(subjectsFor_({ dewey: sbn.dewey, words: [sbn.soggetti] })) || null, // subjects.gs
  };
}

// Open Library's edition record: title, authors, publishers, date, and its
// Dewey number and subjects when it has them. null / undefined as above.
function openLibraryRecord_(isbn) {
  const data = fetchJson_(
    'https://openlibrary.org/api/books?bibkeys=ISBN:' + encodeURIComponent(isbn) + '&format=json&jscmd=data',
  );
  if (data === undefined) return undefined;
  const record = data && data['ISBN:' + isbn];
  if (!record || !record.title) return null;
  const classes = record.classifications || {};
  return {
    title: record.title,
    authors: (record.authors || [])
      .map((a) => a.name)
      .filter(Boolean)
      .join(', '),
    publishers: (record.publishers || [])
      .map((p) => p.name)
      .filter(Boolean)
      .join(', '),
    date: record.publish_date || '',
    dewey: String((classes.dewey_decimal_class || [])[0] || ''),
    subjects: (record.subjects || [])
      .map((x) => x.name || x)
      .filter(Boolean)
      .join('; '),
  };
}

function lookupOpenLibrary_(isbn) {
  const ol = openLibraryRecord_(isbn);
  if (!ol) return ol;
  return {
    source: 'Open Library',
    title: ol.title,
    author: ol.authors || null,
    publisher: ol.publishers || null,
    year: ol.date || null,
    language: null,
    subjects: formatSubjects_(subjectsFor_({ dewey: ol.dewey, words: [ol.subjects] })) || null,
  };
}

// SBN's "Eco, Umberto <1932-2016>; Rossi, Mario" → "Umberto Eco, Mario Rossi".
// The dates (or a role, "<traduttrice>") go before the name is turned round,
// or they'd land between first name and surname.
function formatAuthorName_(raw) {
  if (!raw) return raw;
  const formatted = [];
  for (let part of dropAuthorBrackets_(raw).split(';')) {
    // api.gs
    part = part.replace(/\s+/g, ' ').trim();
    if (!part) continue;
    const commaIdx = part.indexOf(',');
    if (commaIdx !== -1) {
      const last = part.slice(0, commaIdx).trim();
      const first = part.slice(commaIdx + 1).trim();
      formatted.push((first + ' ' + last).trim());
    } else {
      formatted.push(part);
    }
  }
  return formatted.length ? tidyAuthor_(formatted.join(', ')) : null; // api.gs
}

function parsePubblicazione_(value) {
  if (!value) return { publisher: null, year: null };
  const yearMatch = String(value).match(/\b(\d{4})\b/);
  const year = yearMatch ? yearMatch[1] : null;

  let publisher = null;
  const colonIdx = value.indexOf(':');
  if (colonIdx !== -1) {
    const afterColon = value.slice(colonIdx + 1);
    const commaIdx = afterColon.indexOf(',');
    const beforeComma = commaIdx !== -1 ? afterColon.slice(0, commaIdx) : afterColon;
    publisher = beforeComma.trim() || null;
  }

  return { publisher, year };
}

// Best guess at a book's language from its ISBN registration group: 88 /
// 979-12 are Italian-language publishers, 0/1 English, 2 French, 3 German,
// 84 Spanish. Only a fallback when the catalogue record has no language — a
// publisher can still print in another language.
function languageFromIsbn_(raw) {
  const isbn = isbnKey_(raw); // api.gs — ISBN-10 converted to 13
  if (isbn.length !== 13) return null;
  if (/^97888|^97912/.test(isbn)) return 'Italian';
  if (/^978[01]/.test(isbn)) return 'English';
  if (/^9782/.test(isbn)) return 'French';
  if (/^9783/.test(isbn)) return 'German';
  if (/^97884/.test(isbn)) return 'Spanish';
  return null;
}

function cleanIsbn_(raw) {
  return String(raw || '').replace(/[^0-9Xx]/g, '');
}
