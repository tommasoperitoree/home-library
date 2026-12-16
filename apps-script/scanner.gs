// The app's scanner: a scanned ISBN becomes a book, a copy, or a row in
// ToReview. Part of the project described in api.gs.

// ─────────────────────────────────────────────────────────────────────────
// THE APP'S SCANNER
// ─────────────────────────────────────────────────────────────────────────
// The app picks a shelf, then sends each barcode:
//   already in Books         -> { status: 'duplicate', matches }, nothing written
//   waiting in ToReview      -> { status: 'pendingReview' }
//   another edition of a book we have (the app asks with editions: true)
//                            -> { status: 'otherEdition', work, found }, nothing
//                               written: a person says whether to link it (addBook)
//   found in the catalogues  -> Books row, { status: 'added', book }
//   confirmed not found      -> ToReview "Manca Titolo", { status: 'notFound' }
//   lookup failed (network)  -> Books row with blank Title for runEnrichmentBatch
//                               to retry, { status: 'queued' }

function handleScanIsbn(ss, p) {
  const r = scanIsbn_(ss, p.isbn, p.library, { editions: !!p.editions });
  if (r.error) return jsonResponse(r);
  if (r.status === 'added') return _bookResponse_(ss, r.row, r);
  return jsonResponse(r);
}

// The scan itself, shared by the app and the iOS Shortcut. Plain object out.
// opts.editions: say so when the book found may be another edition of one we
// have (the app asks; the Shortcut and older apps add it as a book of its own).
function scanIsbn_(ss, rawIsbn, rawLibrary, opts) {
  const isbn = String(rawIsbn || '')
    .replace(/[^0-9Xx]/g, '')
    .toUpperCase();
  if (isbn.length !== 10 && isbn.length !== 13) return { error: 'ISBN non valido: ' + isbn };
  const library = String(rawLibrary || '').trim();

  const matches = _findBooksByIsbn_(ss, isbn);
  if (matches.length) return { ok: true, status: 'duplicate', isbn, matches };
  const pending = _findToReviewByIsbn_(ss, isbn);
  if (pending)
    return { ok: true, status: 'pendingReview', isbn, library: pending.library, reviewStatus: pending.status };

  const info = lookupIsbn_(isbn); // slow (several fetches): before taking the lock
  if (info && opts && opts.editions) {
    const work = otherEditionOf_(ss, isbn, info); // editions.gs
    if (work) return { ok: true, status: 'otherEdition', isbn, library, work, found: info };
  }

  return withLock_(() => {
    const again = _findBooksByIsbn_(ss, isbn); // the same book scanned twice in a row
    if (again.length) return { ok: true, status: 'duplicate', isbn, matches: again };

    if (info === null) {
      _appendToReview_(ss, {
        ReviewStatus: 'Manca Titolo',
        ScanNote: notFoundNote_(), // enrich.gs
        ISBN: isbn,
        Library: library,
        Copies: 1,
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
  return values
    .filter((row) => String(get(row, 'isbn')).trim())
    .map((row) => {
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
  for (let r = values.length - 1; r >= 1; r--)
    if (isbnKey_(values[r][c]) === key) {
      sheet.deleteRow(r + 1);
      n++;
    }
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
