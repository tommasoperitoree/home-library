// The spreadsheet side: a short menu, the onEdit stamp, and prepareSheet,
// which turns the old spreadsheet (summary tabs, formulas, colours) into
// the plain database the app needs. Replaces HomeLibrary_v2.gs,
// EnrichISBNBooks_v2.gs and Code_v2.gs: delete those from the project.

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📚 Libreria')
    .addItem('Link per collegare l\'app', 'showConnectLink')        // api.gs
    .addItem('Cerca copertine e argomenti mancanti', 'backfillNow')  // covers.gs
    .addItem('Riordina gli argomenti', 'cleanSubjects')              // subjects.gs
    .addItem('Rifai i menu a tendina', 'setupDropdowns')
    .addSeparator()
    .addItem('Prepara il foglio per l\'app (una volta)', 'prepareSheet')
    .addToUi();
}

// A book typed into Books or ToReview by hand: stamp the date it arrived.
// (Simple triggers don't fire for edits made by scripts, which stamp it themselves.)
function onEdit(e) {
  try {
    const sheet = e.range.getSheet();
    const name = sheet.getName();
    if ((name !== 'Books' && name !== 'ToReview') || e.range.getRow() === 1) return;
    const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
    const stampC = (header.indexOf('added') >= 0 ? header.indexOf('added') : header.indexOf('scannedtime')) + 1;
    const watched = ['title', 'isbn'].map((k) => header.indexOf(k) + 1).filter((c) => c > 0);
    const first = e.range.getColumn(), last = first + e.range.getNumColumns() - 1;
    if (!stampC || !watched.some((c) => c >= first && c <= last)) return;
    for (let r = e.range.getRow(); r < e.range.getRow() + e.range.getNumRows(); r++) {
      const filled = watched.some((c) => String(sheet.getRange(r, c).getValue()).trim());
      const cell = sheet.getRange(r, stampC);
      if (filled && !cell.getValue()) cell.setValue(new Date());
    }
  } catch (err) {
    Logger.log('onEdit: ' + err);
  }
}

// ─────────────────────────────────────────────────────────────────────────
// DROPDOWNS: for typing into the sheet by hand
// ─────────────────────────────────────────────────────────────────────────
// The values the app reads and writes, offered as a list. A value that isn't
// on the list only gets a warning (a new shelf still works).
// SHELVES mirrors SHELVES in js/family.js; shelves already in the sheet are added.
const SHELVES = [
  'Libreria bianca - mansarda', 'Libreria legno - mansarda', 'Cubotti - mansarda',
  'Libreria bianca - cameretta piccoli', 'Cubotti - cameretta piccoli', 'Cubotti - cameretta grandi',
  'Mensola - cameretta grandi', 'Mensola - letto Ale', 'Libreria - scala',
];
const LANGUAGE_VALUES = ['Italian', 'English', 'Spanish', 'German', 'French', 'Latin', 'Portuguese', 'Swedish'];
const REVIEW_STATUSES = ['Manca Titolo', 'Manca Autore', 'Pronto', 'Duplicato'];

/** Menu 📚 Libreria → Rifai i menu a tendina. */
function setupDropdowns() {
  const n = withLock_(() => setupDropdowns_(SpreadsheetApp.openById(SPREADSHEET_ID)));
  try {
    SpreadsheetApp.getUi().alert('Menu a tendina', `Fatto, su ${n} colonne.\n\nPer gli argomenti, più di uno per libro: Dati → Convalida dei dati → la regola della colonna Subjects → spunta "Consenti selezioni multiple".`, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) { /* from the editor */ }
}

// Returns how many columns got a rule.
function setupDropdowns_(ss) {
  const list = (values) => SpreadsheetApp.newDataValidation().requireValueInList(values, true).setAllowInvalid(true).build();
  const date = () => SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(true).build();
  const books = ss.getSheetByName('Books');
  const inSheet = [];
  if (books) {
    const v = books.getDataRange().getValues();
    const c = v[0].map(normalizeHeaderKey).indexOf('library');
    if (c >= 0) v.slice(1).forEach((r) => { const s = String(r[c] || '').trim(); if (s && SHELVES.indexOf(s) < 0 && inSheet.indexOf(s) < 0) inSheet.push(s); });
  }
  const shelves = SHELVES.concat(inSheet.sort());
  const rules = {
    Books: { library: list(shelves), language: list(LANGUAGE_VALUES), heldby: list(FAMILY_MEMBERS), subjects: list(SUBJECTS), added: date(), scannedtime: date() },
    Loans: { library: list(shelves), lentbyfamilymember: list(FAMILY_MEMBERS), lentby: list(FAMILY_MEMBERS), datelent: date(), expectedreturn: date(), datereturned: date() },
    ReadLog: { reader: list(FAMILY_MEMBERS), finished: date() },
    ToReview: { reviewstatus: list(REVIEW_STATUSES), library: list(shelves), language: list(LANGUAGE_VALUES), subjects: list(SUBJECTS) },
  };
  let n = 0;
  for (const name in rules) {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getMaxRows() < 2) continue;
    const header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
    for (const key in rules[name]) {
      const c = header.indexOf(key);
      if (c < 0) continue;
      sh.getRange(2, c + 1, sh.getMaxRows() - 1, 1).setDataValidation(rules[name][key]);
      n++;
    }
  }
  return n;
}

// Tabs that only summarised Books for people reading the sheet: the app
// shows all of this itself.
const DERIVED_SHEETS = ['Authors', 'Libraries', 'Series Tracker', 'Stats', 'FamilyMembers', 'Books_BACKUP'];

/**
 * Menu 📚 Libreria → Prepara il foglio per l'app. Run once (safe to run
 * again: each step only does what's still to do). Undo: File → Version history.
 */
function prepareSheet() {
  let ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { /* from the editor */ }
  if (ui) {
    const ok = ui.alert('Prepara il foglio per l\'app',
      'Il foglio diventa solo il database dell\'app:\n\n' +
      '• Books: colonna BookID (un codice per ogni libro); via Status, Active Loans e ReadBy; "Scanned time" diventa "Added"\n' +
      '• chi ha letto cosa passa nel nuovo foglio ReadLog (BookID, Reader, Finished)\n' +
      '• Loans: colonna BookID\n' +
      '• Subjects: solo argomenti della lista (le vecchie etichette vengono sostituite o tolte)\n' +
      '• via colori, evidenziazioni e colonne nascoste; menu a tendina rifatti con le liste dell\'app\n' +
      '• eliminati ' + DERIVED_SHEETS.join(', ') + ' e Wishlist se è vuota\n\n' +
      'Si può tornare indietro da File → Cronologia versioni. Continuare?', ui.ButtonSet.OK_CANCEL);
    if (ok !== ui.Button.OK) return;
  }
  // The document lock keeps the triggers out while columns move; the script lock, the app's writes.
  const guard = LockService.getDocumentLock();
  if (guard) guard.waitLock(120000);
  let done;
  try {
    done = withLock_(() => prepareSheet_(SpreadsheetApp.openById(SPREADSHEET_ID)), 30000);
  } finally {
    if (guard) guard.releaseLock();
  }
  Logger.log(done.join('\n'));
  if (ui) ui.alert('Fatto', done.length ? done.join('\n') : 'Il foglio era già pronto.', ui.ButtonSet.OK);
}

function prepareSheet_(ss) {
  const done = [];
  const keys = (sh) => sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
  const books = ss.getSheetByName('Books');
  if (!books) throw new Error('Books sheet not found');

  // 1. BookID, first column.
  if (keys(books).indexOf('bookid') < 0) {
    books.insertColumnBefore(1);
    books.getRange(1, 1).setValue('BookID');
  }
  const ids = assignMissingBookIds_(ss); // api.gs
  if (ids) done.push(`Books: ${ids} BookID assegnati`);

  // 2. "Scanned time" → "Added".
  let h = keys(books);
  if (h.indexOf('scannedtime') >= 0 && h.indexOf('added') < 0) {
    books.getRange(1, h.indexOf('scannedtime') + 1).setValue('Added');
    done.push('Books: "Scanned time" ora si chiama "Added"');
  }

  // 3. ReadBy → ReadLog.
  h = keys(books);
  const rbC = h.indexOf('readby'), idC = h.indexOf('bookid');
  if (rbC >= 0) {
    const log = _readLog_(ss, true); // api.gs
    const have = readsByBook_(ss);
    const rows = [];
    books.getDataRange().getValues().slice(1).forEach((row) => {
      const id = String(row[idC] || '').trim();
      parseReadBy_(row[rbC]).forEach((who) => { if (id && !(have[id] && who in have[id])) rows.push([id, who, '']); });
    });
    if (rows.length) log.sheet.getRange(log.sheet.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
    books.deleteColumn(rbC + 1);
    done.push(`ReadBy → ReadLog: ${rows.length} letture (senza data)`);
  } else if (!ss.getSheetByName('ReadLog')) {
    _readLog_(ss, true);
    done.push('Creato ReadLog');
  }

  // 4. The formula columns, right to left so the indexes hold.
  h = keys(books);
  ['activeloans', 'status'].map((k) => h.indexOf(k)).filter((c) => c >= 0).sort((a, b) => b - a).forEach((c) => {
    books.deleteColumn(c + 1);
    done.push(`Books: tolta la colonna ${c === h.indexOf('status') ? 'Status' : 'Active Loans'}`);
  });

  // 5. Loans: BookID after LoanID, matched by title (the copy on the loan's shelf first).
  const loans = ss.getSheetByName('Loans');
  if (loans && keys(loans).indexOf('bookid') < 0) {
    const lh = keys(loans);
    const at = Math.max(0, lh.indexOf('loanid')) + 1; // 1-based column of LoanID
    loans.insertColumnAfter(at);
    loans.getRange(1, at + 1).setValue('BookID');
    const t = _booksTable_(ss);
    const titleC = t.col('title'), libC = t.col('library'), bidC = t.col('bookid');
    const lv = loans.getDataRange().getValues();
    const L = lv[0].map(normalizeHeaderKey);
    const out = lv.slice(1).map((row) => {
      const title = String(row[L.indexOf('booktitle')] || '').trim(), lib = String(row[L.indexOf('library')] || '').trim();
      const same = t.values.slice(1).filter((b) => String(b[titleC] || '').trim() === title);
      const hit = same.find((b) => libC >= 0 && String(b[libC] || '').trim() === lib) || same[0];
      return [hit ? hit[bidC] : ''];
    });
    if (out.length) loans.getRange(2, at + 1, out.length, 1).setValues(out);
    done.push(`Loans: colonna BookID (${out.filter((x) => x[0]).length} su ${out.length} prestiti collegati)`);
  }

  // 6. No visuals: colours, highlighting, dropdowns, hidden columns, banding.
  ['Books', 'Loans', 'ReadLog', 'ToReview'].forEach((name) => {
    const sh = ss.getSheetByName(name);
    if (!sh) return;
    sh.setConditionalFormatRules([]);
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setBackground(null).setFontColor(null).setFontWeight(null).clearDataValidations();
    sh.showColumns(1, sh.getMaxColumns());
    sh.getBandings().forEach((b) => b.remove());
    sh.setTabColor(null);
    sh.setFrozenRows(1);
  });
  done.push('Tolti colori ed evidenziazioni');
  done.push(`Menu a tendina su ${setupDropdowns_(ss)} colonne`);

  // 7. Subjects: only names from the list (subjects.gs).
  const subj = cleanSubjects_(ss);
  if (subj.replaced || subj.cleared) done.push(`Subjects: ${subj.replaced} sostituiti con argomenti della lista, ${subj.cleared} svuotati`);

  // 8. Summary tabs.
  const wish = ss.getSheetByName('Wishlist');
  const drop = DERIVED_SHEETS.concat(wish && wish.getLastRow() <= 1 ? ['Wishlist'] : []);
  drop.forEach((name) => {
    const sh = ss.getSheetByName(name);
    if (sh) { ss.deleteSheet(sh); done.push('Eliminato il foglio ' + name); }
  });
  if (wish && wish.getLastRow() > 1) done.push('Wishlist ha dei libri: lasciato com\'è');
  return done;
}
