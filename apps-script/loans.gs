// Loans: lending a book and getting it back (the Loans tab). Part of the
// project described in api.gs.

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
      loanid: id,
      bookid: bookId,
      booktitle: title,
      library: p.library || '',
      lentbyfamilymember: p.lentBy || '',
      lentby: p.lentBy || '',
      borrowedbyexternal: borrowedBy,
      borrowedby: borrowedBy,
      datelent: p.dateLent ? new Date(p.dateLent) : new Date(),
      expectedreturn: p.expectedReturn ? new Date(p.expectedReturn) : '',
      notes: p.notes || '',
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
    for (let r = 1; r < values.length; r++)
      if (String(values[r][idC] || '').trim() === loanId) {
        loanRow = r + 1;
        break;
      }
    if (loanRow < 0) return jsonResponse({ error: 'loan not found: ' + loanId });
    sheet.getRange(loanRow, returnedC + 1).setValue(p.dateReturned ? new Date(p.dateReturned) : new Date());

    if (p.library === undefined || p.library === null || !p.title) return jsonResponse({ ok: true, row: loanRow });
    const t = _booksTable_(ss);
    const loanBookId =
      header.indexOf('bookid') >= 0 ? String(values[loanRow - 1][header.indexOf('bookid')] || '').trim() : '';
    const i = _findBookIndex_(t, Object.assign({}, p, { id: p.id || loanBookId }));
    if (i < 0) {
      const bookRow = _appendBooksRow_(ss, {
        title: String(p.title).trim(),
        library: String(p.library).trim(),
        copies: 1,
        added: new Date(),
      });
      return _bookResponse_(ss, bookRow, { addedToBooks: true });
    }
    const loanShelf =
      header.indexOf('library') >= 0 ? String(values[loanRow - 1][header.indexOf('library')] || '').trim() : '';
    _placeCopy_(t, i, p.library, p.from || loanShelf);
    // A single copy is back on its shelf: nobody has it. With more, whoever has another keeps it.
    if (t.col('heldby') >= 0 && _copiesAt_(t, i) <= 1) _setHeld_(t, i, []);
    return _bookResponse_(ss, i + 1);
  });
}
