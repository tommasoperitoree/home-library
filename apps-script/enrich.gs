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
// Shortcut flow uses) — see moveNotFoundRowsToToReview_ below.
//
// One-time setup (run once from the Apps Script editor, function picker):
//   installEnrichmentTrigger
// This registers a trigger that calls runEnrichmentBatch() every minute.
// To remove it later: run uninstallEnrichmentTrigger.
//
// Covers come from findCoverForBook_ (covers.gs). Optional: Project Settings →
// Script Properties → GOOGLE_BOOKS_API_KEY, since Google Books often turns
// down anonymous requests coming from Apps Script.

const ENRICH_MAX_PER_RUN = 5; // keeps each run comfortably under the 6-minute trigger limit

function installEnrichmentTrigger() {
  removeEnrichmentTriggers_();
  ScriptApp.newTrigger('runEnrichmentBatch').timeBased().everyMinutes(1).create();
}

function uninstallEnrichmentTrigger() {
  removeEnrichmentTriggers_();
}

function removeEnrichmentTriggers_() {
  const triggers = ScriptApp.getProjectTriggers();
  for (const trigger of triggers) {
    if (trigger.getHandlerFunction() === 'runEnrichmentBatch') {
      ScriptApp.deleteTrigger(trigger);
    }
  }
}

// Each run: (1) fill in scan-only Books rows, (2) sweep ToReview — see
// processToReviewBatch_. A run with several lookups can take longer than the
// 1-minute interval, so overlapping runs are skipped via the document lock
// (the request handlers in api.gs use the script lock, so this never blocks
// them).
function runEnrichmentBatch() {
  const guard = LockService.getDocumentLock();
  if (guard && !guard.tryLock(0)) return;
  try {
    const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    assignMissingBookIds_(ss); // api.gs
    enrichBooksBatch_(ss);
    processToReviewBatch_(ss);
  } finally {
    if (guard) guard.releaseLock();
  }
}

function enrichBooksBatch_(ss) {
  const sheet = ss.getSheetByName('Books');
  if (!sheet) return;

  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);

  const idx = {
    title: header.indexOf('title'),
    author: header.indexOf('author'),
    isbn: header.indexOf('isbn'),
    publisher: header.indexOf('publisher'),
    year: header.indexOf('year'),
    language: header.indexOf('language'),
    subjects: header.indexOf('subjects'),
    coverUrl: header.indexOf('coverurl'),
    library: header.indexOf('library'),
    copies: header.indexOf('copies'),
    added: header.indexOf('added') >= 0 ? header.indexOf('added') : header.indexOf('scannedtime'),
  };
  if (idx.title < 0 || idx.isbn < 0) return;

  let processed = 0;
  const notFound = []; // {sheetRow, isbn, row} — handled after the loop, see below

  for (let r = 1; r < values.length && processed < ENRICH_MAX_PER_RUN; r++) {
    const row = values[r];
    const title = String(row[idx.title] || '').trim();
    const isbn = cleanIsbn_(row[idx.isbn]);
    if (title || !isbn) continue; // only pending (isbn set, title blank) rows

    processed++;
    const sheetRow = r + 1; // 1-indexed for getRange
    const info = lookupIsbn_(isbn);

    if (info === undefined) {
      // A fetch/parse error happened somewhere along the way (network blip,
      // non-200, bad JSON) rather than both sources genuinely having no
      // record. Leave the title blank so this row gets retried next run,
      // instead of treating it as a confirmed miss.
      Utilities.sleep(300);
      continue;
    }

    if (!info || !info.title) {
      // Confirmed miss — queue for move-to-ToReview. Don't touch the sheet
      // yet: deleting Books rows mid-loop would shift the row numbers this
      // loop's remaining iterations rely on (they were all computed from
      // the single getDataRange() snapshot taken above).
      notFound.push({ sheetRow, isbn, row });
      Utilities.sleep(300);
      continue;
    }

    sheet.getRange(sheetRow, idx.title + 1).setValue(info.title);
    if (idx.author >= 0 && info.author) sheet.getRange(sheetRow, idx.author + 1).setValue(info.author);
    if (idx.publisher >= 0 && info.publisher) sheet.getRange(sheetRow, idx.publisher + 1).setValue(info.publisher);

    if (idx.year >= 0 && info.year) {
      const yearMatch = String(info.year).match(/\b(\d{4})\b/);
      if (yearMatch) sheet.getRange(sheetRow, idx.year + 1).setValue(Number(yearMatch[1]));
    }

    if (idx.language >= 0 && info.language) {
      sheet.getRange(sheetRow, idx.language + 1).setValue(info.language);
    }

    if (idx.subjects >= 0 && info.subjects) sheet.getRange(sheetRow, idx.subjects + 1).setValue(info.subjects);
    if (idx.coverUrl >= 0 && info.coverUrl) sheet.getRange(sheetRow, idx.coverUrl + 1).setValue(info.coverUrl);

    Utilities.sleep(300);
  }

  if (notFound.length) moveNotFoundRowsToToReview_(ss, idx, notFound);
}

// Moves confirmed-not-found rows out of Books and into ToReview, carrying
// over whatever Books already had for them (ISBN, Library, Copies, Scanned
// time), with ReviewStatus "Manca Titolo" so they show up for a human to
// fill in manually — same staging sheet and ReviewStatus values the legacy
// iOS Shortcut flow already uses (apps-script/api.gs's _handleAddBookShortcut).
// Deletes from Books in descending row order so each deletion doesn't shift
// the row numbers of the others still queued in this same call.
function moveNotFoundRowsToToReview_(ss, booksIdx, entries) {
  const reviewSheet = ss.getSheetByName('ToReview');
  if (!reviewSheet) return; // no staging sheet to move to — leave as-is

  const booksSheet = ss.getSheetByName('Books');
  const reviewHeaderRaw = reviewSheet.getRange(1, 1, 1, reviewSheet.getLastColumn()).getValues()[0];
  const reviewCol = {};
  reviewHeaderRaw.forEach((name, i) => { if (name) reviewCol[String(name).trim()] = i + 1; });

  const sorted = entries.slice().sort((a, b) => b.sheetRow - a.sheetRow);

  for (const entry of sorted) {
    const row = entry.row;
    const newRow = new Array(reviewHeaderRaw.length).fill('');
    const set = (name, value) => {
      const col = reviewCol[name];
      if (col && value !== undefined && value !== null && value !== '') newRow[col - 1] = value;
    };

    set('ReviewStatus', 'Manca Titolo');
    set('ScanNote', notFoundNote_());
    set('ISBN', entry.isbn);
    if (booksIdx.library >= 0) set('Library', row[booksIdx.library]);
    if (booksIdx.copies >= 0) set('Copies', row[booksIdx.copies] || 1);
    if (booksIdx.added >= 0) set('Scanned time', row[booksIdx.added]);

    reviewSheet.appendRow(newRow);
    booksSheet.deleteRow(entry.sheetRow);
  }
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
  const toMove = []; // { row, isbn }
  let lookups = 0;

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const status = c('reviewstatus') >= 0 ? String(row[c('reviewstatus')] || '').trim() : '';
    const note = c('scannote') >= 0 ? String(row[c('scannote')] || '') : '';
    const title = String(row[c('title')] || '').trim();
    const isbn = cleanIsbn_(row[c('isbn')]);
    const sheetRow = r + 1;

    if (title) {
      if (REVIEW_AUTO_MOVE_STATUSES.indexOf(status) >= 0) toMove.push({ row: sheetRow, isbn });
      continue;
    }
    if (!isbn || lookups >= ENRICH_MAX_PER_RUN) continue;
    if (REVIEW_RETRY_STATUSES.indexOf(status) < 0) continue;
    if (status === 'Manca Titolo' && note.indexOf(today) >= 0) continue;

    lookups++;
    const info = lookupIsbn_(isbn);
    Utilities.sleep(300);
    if (info === undefined) continue; // fetch error — try again next run

    const setCell = (key, value) => {
      if (c(key) >= 0) sheet.getRange(sheetRow, c(key) + 1).setValue(value);
    };
    if (!info || !info.title) {
      setCell('reviewstatus', 'Manca Titolo');
      setCell('scannote', notFoundNote_());
      continue;
    }

    const fields = infoToBookFields_(info);
    for (const key in fields) {
      if (c(key) >= 0 && String(row[c(key)] || '') === '') setCell(key, fields[key]);
    }
    setCell('reviewstatus', info.author ? 'Pronto' : 'Manca Autore');
    setCell('scannote', 'Fonte: ' + info.source);
    toMove.push({ row: sheetRow, isbn });
  }

  if (!toMove.length) return;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // Bottom-up, so each deletion doesn't shift the rows still to move.
    toMove.sort((a, b) => b.row - a.row);
    for (const entry of toMove) {
      _moveToReviewRowToBooks_(ss, sheet, entry.row, entry.isbn); // api.gs
    }
  } finally {
    lock.releaseLock();
  }
}

// Each lookup_* function below returns one of three things:
//   an info object  — found
//   null             — confirmed: the source responded normally and has no
//                      record for this ISBN
//   undefined        — unknown: the request itself failed (network error,
//                      non-200, unparseable body) — NOT the same as "no
//                      record", and must not be treated as a final answer.
function lookupIsbn_(isbn) {
  let erred = false;

  let result = lookupSbn_(isbn);
  if (result === undefined) { erred = true; result = null; }

  if (!result) {
    Utilities.sleep(300);
    const ol = lookupOpenLibrary_(isbn);
    if (ol === undefined) erred = true;
    else if (ol) result = ol;
  }

  if (result) {
    result.coverUrl = findCoverForBook_({ isbn, title: result.title, author: result.author }); // covers.gs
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
    if (facet.facetName === 'lingua' && Array.isArray(values[0]) && values[0].length > 1) language = normalizeLanguage(String(values[0][1]));
    if (facet.facetName === 'soggettof') values.forEach((v) => { if (Array.isArray(v) && v[0] && soggetti.indexOf(String(v[0]).trim()) < 0) soggetti.push(String(v[0]).trim()); });
  }
  let dewey = '';
  if (record.codiceIdentificativo) {
    const full = fetchJson_('https://opac.sbn.it/opacmobilegw/full.json?bid=' + encodeURIComponent(record.codiceIdentificativo));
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
  const data = fetchJson_('https://openlibrary.org/api/books?bibkeys=ISBN:' + encodeURIComponent(isbn) + '&format=json&jscmd=data');
  if (data === undefined) return undefined;
  const record = data && data['ISBN:' + isbn];
  if (!record || !record.title) return null;
  const classes = record.classifications || {};
  return {
    title: record.title,
    authors: (record.authors || []).map((a) => a.name).filter(Boolean).join(', '),
    publishers: (record.publishers || []).map((p) => p.name).filter(Boolean).join(', '),
    date: record.publish_date || '',
    dewey: String((classes.dewey_decimal_class || [])[0] || ''),
    subjects: (record.subjects || []).map((x) => x.name || x).filter(Boolean).join('; '),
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

function formatAuthorName_(raw) {
  if (!raw) return raw;
  const formatted = [];
  for (let part of String(raw).split(';')) {
    part = part.trim();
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
  return formatted.length ? formatted.join('; ') : null;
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
