// The spreadsheet side: a short menu, the onEdit stamp, and prepareSheet,
// which turns the old spreadsheet (summary tabs, formulas, colours) into
// the plain database the app needs. Replaces HomeLibrary_v2.gs,
// EnrichISBNBooks_v2.gs and Code_v2.gs: delete those from the project.

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📚 Libreria')
    .addItem('Link per collegare l\'app', 'showConnectLink')        // api.gs
    .addItem('Cerca copertine e argomenti mancanti', 'backfillNow')  // covers.gs
    .addItem('Migliora le copertine', 'upgradeCovers')  // covers.gs
    .addItem('Riordina gli argomenti', 'cleanSubjects')              // subjects.gs
    .addItem('Rifai i menu a tendina', 'setupDropdowns')
    .addItem('Unisci i doppioni', 'mergeDuplicates')
    .addItem('Sistema i titoli (Titolo. Sottotitolo)', 'tidyTitles')
    .addSeparator()
    .addItem('Prepara il foglio per l\'app (una volta)', 'prepareSheet')
    .addToUi();
}

// A book typed into Books or ToReview by hand: stamp the date it arrived.
// A shelf added to a book's Library by hand: Copies goes up to the number
// of shelves when it was lower.
// (Simple triggers don't fire for edits made by scripts, which do both themselves.)
function onEdit(e) {
  try {
    const sheet = e.range.getSheet();
    const name = sheet.getName();
    if ((name !== 'Books' && name !== 'ToReview') || e.range.getRow() === 1) return;
    const header = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
    const first = e.range.getColumn(), last = first + e.range.getNumColumns() - 1;
    const hit = (c) => c > 0 && c >= first && c <= last;
    const libC = header.indexOf('library') + 1, copiesC = header.indexOf('copies') + 1;
    if (name === 'Books' && libC && copiesC && (hit(libC) || hit(copiesC))) {
      for (let r = e.range.getRow(); r < e.range.getRow() + e.range.getNumRows(); r++) {
        const n = splitShelves_(sheet.getRange(r, libC).getValue()).length; // api.gs
        const cell = sheet.getRange(r, copiesC);
        if (n && !((Number(cell.getValue()) || 0) >= n)) cell.setValue(n);
      }
    }
    const stampC = (header.indexOf('added') >= 0 ? header.indexOf('added') : header.indexOf('scannedtime')) + 1;
    const watched = ['title', 'isbn'].map((k) => header.indexOf(k) + 1).filter((c) => c > 0);
    if (!stampC || !watched.some(hit)) return;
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
    SpreadsheetApp.getUi().alert('Menu a tendina', `Fatto, su ${n} colonne.\n\nPer più scaffali e più argomenti per libro: Dati → Convalida dei dati → la regola della colonna Library (poi quella di Subjects) → Stile di visualizzazione "Chip" → spunta "Consenti selezioni multiple".`, SpreadsheetApp.getUi().ButtonSet.OK);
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
    if (c >= 0) v.slice(1).forEach((r) => splitShelves_(r[c]).forEach((s) => { if (SHELVES.indexOf(s) < 0 && inSheet.indexOf(s) < 0) inSheet.push(s); }));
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
      const hit = same.find((b) => libC >= 0 && splitShelves_(b[libC]).indexOf(lib) >= 0) || same[0];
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

// ─────────────────────────────────────────────────────────────────────────
// DUPLICATES: one row per book
// ─────────────────────────────────────────────────────────────────────────
// Before the Library column could list several shelves, a copy on another
// shelf had its own row, and some books were typed in twice. Rows are the
// same book when they have the same ISBN, or no ISBN and the same title and
// author; they are merged only when nothing contradicts that: the same title,
// no two different authors, a shelf on every row, no two different people
// holding it. Everything else is listed, for a person to look at.

/** Menu 📚 Libreria → Unisci i doppioni. Shows what it would do, then does it. */
function mergeDuplicates() {
  let ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { /* from the editor */ }
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const plan = duplicatesPlan_(ss);
  const text = duplicatesText_(plan);
  Logger.log(text);
  if (!plan.merge.length) {
    if (ui) ui.alert('Unisci i doppioni', text || 'Nessun doppione da unire.', ui.ButtonSet.OK);
    return;
  }
  if (ui && ui.alert('Unisci i doppioni', text + '\n\nUnire adesso i libri del primo elenco? Si può tornare indietro da File → Cronologia versioni.', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  const guard = LockService.getDocumentLock();
  if (guard) guard.waitLock(120000);
  let n;
  try {
    n = withLock_(() => mergeDuplicates_(ss).merged, 30000);
  } finally {
    if (guard) guard.releaseLock();
  }
  if (ui) ui.alert('Fatto', `${n} libri uniti: ognuno ora ha una riga sola, con i suoi scaffali e le copie sommate. Prestiti e letture puntano al BookID rimasto.`, ui.ButtonSet.OK);
}

const _foldKey_ = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const _bookNum_ = (id) => { const m = String(id || '').match(/^B(\d+)$/); return m ? Number(m[1]) : Infinity; };

// { merge: [{ rows: [index…], title, shelves, copies }], doubtful: [{ rows, title, why }] },
// rows being indexes into the Books values (row number - 1), kept row first.
function duplicatesPlan_(ss) {
  const t = _booksTable_(ss);
  const get = (i, k) => (t.col(k) >= 0 ? t.values[i][t.col(k)] : '');
  const groups = {};
  for (let i = 1; i < t.values.length; i++) {
    const title = _foldKey_(get(i, 'title'));
    if (!title) continue;
    const isbn = isbnKey_(get(i, 'isbn'));
    const key = isbn.length >= 10 ? 'i' + isbn : String(get(i, 'isbn') || '').trim() ? '' : 't' + title + '|' + _foldKey_(get(i, 'author'));
    if (key) (groups[key] = groups[key] || []).push(i);
  }
  const plan = { merge: [], doubtful: [] };
  Object.keys(groups).forEach((key) => {
    const rows = groups[key];
    if (rows.length < 2) return;
    rows.sort((a, b) => _bookNum_(get(a, 'bookid')) - _bookNum_(get(b, 'bookid')) || a - b);
    const distinct = (k, f) => new Set(rows.map((i) => f(get(i, k))).filter(Boolean)).size;
    const why = [];
    if (distinct('title', _foldKey_) > 1) why.push('titoli diversi');
    if (distinct('author', _foldKey_) > 1) why.push('autori diversi');
    if (rows.some((i) => !splitShelves_(get(i, 'library')).length)) why.push('una riga senza scaffale');
    if (distinct('heldby', (v) => String(v || '').trim()) > 1) why.push('in mano a persone diverse');
    const title = String(get(rows[0], 'title')).trim();
    if (why.length) return plan.doubtful.push({ rows, title, why: why.join(', ') });
    const shelves = [];
    let copies = 0;
    rows.forEach((i) => {
      const own = splitShelves_(get(i, 'library'));
      own.forEach((s) => { if (shelves.indexOf(s) < 0) shelves.push(s); });
      copies += copiesFor_(get(i, 'copies'), own);
    });
    plan.merge.push({ rows, title, shelves, copies });
  });
  const byTitle = (a, b) => _foldKey_(a.title).localeCompare(_foldKey_(b.title));
  plan.merge.sort(byTitle);
  plan.doubtful.sort(byTitle);
  plan.table = t;
  return plan;
}

function duplicatesText_(plan) {
  const t = plan.table;
  const get = (i, k) => (t.col(k) >= 0 ? String(t.values[i][t.col(k)] || '').trim() : '');
  const out = [];
  if (plan.merge.length) {
    out.push(`DA UNIRE (${plan.merge.length})`);
    plan.merge.forEach((g) => out.push(`• ${g.title}: ${g.rows.map((i) => get(i, 'bookid') || 'riga ' + (i + 1)).join(' + ')} → ${g.copies} ${g.copies > 1 ? 'copie' : 'copia'}, ${g.shelves.join(', ')}`));
  }
  if (plan.doubtful.length) {
    out.push('', `DA CONTROLLARE A MANO (${plan.doubtful.length}): restano come sono`);
    plan.doubtful.forEach((g) => out.push(`• ${g.title} (${g.why}): ${g.rows.map((i) => `${get(i, 'bookid') || 'riga ' + (i + 1)} «${get(i, 'title')}», ${get(i, 'library') || 'senza scaffale'}`).join(' · ')}`));
  }
  return out.join('\n');
}

// Merges plan.merge. Returns { merged: number of books, removed: rows deleted }.
// Caller holds the script lock.
function mergeDuplicates_(ss) {
  const plan = duplicatesPlan_(ss);
  const t = plan.table;
  const c = (k) => t.col(k);
  const gone = {}; // BookID → the BookID it became
  const drop = [];
  const isBlank = (v) => v === '' || v === null || v === undefined;
  plan.merge.forEach((g) => {
    const keep = g.rows[0];
    const row = t.values[keep].slice();
    const others = g.rows.slice(1);
    t.header.forEach((k, j) => {
      if (['bookid', 'library', 'copies', 'notes', 'added', 'scannedtime'].indexOf(k) >= 0) return;
      if (isBlank(row[j])) { const o = others.find((i) => !isBlank(t.values[i][j])); if (o !== undefined) row[j] = t.values[o][j]; }
    });
    if (c('library') >= 0) row[c('library')] = joinShelves_(g.shelves);
    if (c('copies') >= 0) row[c('copies')] = g.copies;
    if (c('notes') >= 0) {
      const notes = [];
      g.rows.forEach((i) => { const n = String(t.values[i][c('notes')] || '').trim(); if (n && notes.indexOf(n) < 0) notes.push(n); });
      row[c('notes')] = notes.join('; ');
    }
    ['added', 'scannedtime'].forEach((k) => {
      if (c(k) < 0) return;
      const dates = g.rows.map((i) => t.values[i][c(k)]).filter(isDate_);
      if (dates.length) row[c(k)] = new Date(Math.min.apply(null, dates.map((d) => d.getTime())));
    });
    t.sheet.getRange(keep + 1, 1, 1, row.length).setValues([row]);
    const keepId = c('bookid') >= 0 ? String(row[c('bookid')] || '').trim() : '';
    others.forEach((i) => {
      const id = c('bookid') >= 0 ? String(t.values[i][c('bookid')] || '').trim() : '';
      if (id && keepId) gone[id] = keepId;
      drop.push(i);
    });
  });
  // Loans and reads follow their book to the row that stays.
  ['Loans', 'ReadLog'].forEach((name) => {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getLastRow() < 2) return;
    const v = sh.getDataRange().getValues();
    const k = v[0].map(normalizeHeaderKey).indexOf('bookid');
    if (k < 0) return;
    for (let r = 1; r < v.length; r++) {
      const id = String(v[r][k] || '').trim();
      if (gone[id]) sh.getRange(r + 1, k + 1).setValue(gone[id]);
    }
  });
  drop.sort((a, b) => b - a).forEach((i) => t.sheet.deleteRow(i + 1));
  return { merged: plan.merge.length, removed: drop.length };
}

// ─────────────────────────────────────────────────────────────────────────
// TITLES: "Titolo. Sottotitolo"
// ─────────────────────────────────────────────────────────────────────────

/** Menu 📚 Libreria → Sistema i titoli. Rewrites "Titolo : sottotitolo" as "Titolo. Sottotitolo". */
function tidyTitles() {
  let ui = null;
  try { ui = SpreadsheetApp.getUi(); } catch (e) { /* from the editor */ }
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  const todo = titlesToTidy_(ss);
  if (!todo.length) { if (ui) ui.alert('Sistema i titoli', 'Tutti i titoli sono già nella forma "Titolo. Sottotitolo".', ui.ButtonSet.OK); return; }
  const sample = todo.slice(0, 8).map((x) => `• ${x.from}\n   → ${x.to}`).join('\n');
  if (ui && ui.alert('Sistema i titoli', `${todo.length} titoli da riscrivere, per esempio:\n\n${sample}\n\nI prestiti seguono il nuovo titolo. Continuare?`, ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  const n = withLock_(() => tidyTitles_(ss), 30000);
  Logger.log(`${n} titoli riscritti`);
  if (ui) ui.alert('Fatto', `${n} titoli riscritti.`, ui.ButtonSet.OK);
}

// [{ i (row index), from, to }] for every Books title tidyTitle_ would change.
function titlesToTidy_(ss) {
  const t = _booksTable_(ss);
  const c = t.col('title');
  const out = [];
  if (c < 0) return out;
  for (let i = 1; i < t.values.length; i++) {
    const from = String(t.values[i][c] || '').trim();
    const to = tidyTitle_(from);
    if (from && to !== from) out.push({ i, from, to });
  }
  return out;
}

// Writes them, and renames the Loans rows that go by title. Caller holds the lock.
function tidyTitles_(ss) {
  const todo = titlesToTidy_(ss);
  if (!todo.length) return 0;
  const t = _booksTable_(ss);
  const c = t.col('title');
  const col = t.values.slice(1).map((row) => [row[c]]);
  todo.forEach((x) => { col[x.i - 1] = [x.to]; });
  t.sheet.getRange(2, c + 1, col.length, 1).setValues(col);
  const renamed = {};
  todo.forEach((x) => { if (!(x.from in renamed)) { renamed[x.from] = true; _renameInLoans_(ss, x.from, x.to); } });
  return todo.length;
}
