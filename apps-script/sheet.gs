// The spreadsheet side: a short menu, the onEdit stamp, and prepareSheet,
// which turns the old spreadsheet (summary tabs, formulas, colours) into
// the plain database the app needs. Replaces HomeLibrary_v2.gs,
// EnrichISBNBooks_v2.gs and Code_v2.gs: delete those from the project.

// One-time jobs, no longer in the menu (run them from the Apps Script editor if needed):
// prepareSheet, tidyTitles, tidyAuthors (sheet.gs), upgradeCovers (covers.gs), cleanSubjects (subjects.gs).
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📚 Libreria')
    .addItem("Link per collegare l'app", 'showConnectLink') // api.gs
    .addItem('Cerca copertine e argomenti mancanti', 'backfillNow') // covers.gs
    .addItem('Impostazioni (scaffali, famiglia, argomenti)', 'openSettings') // settings.gs
    .addItem('Rifai i menu a tendina', 'setupDropdowns')
    .addItem('Unisci i doppioni', 'mergeDuplicates')
    .addItem('Importa letture (da Goodreads e altre app)', 'importReadings')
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
    const first = e.range.getColumn(),
      last = first + e.range.getNumColumns() - 1;
    const hit = (c) => c > 0 && c >= first && c <= last;
    const libC = header.indexOf('library') + 1,
      copiesC = header.indexOf('copies') + 1,
      perC = header.indexOf('copiespershelf') + 1;
    // Library, Copies and Copies Per Shelf kept adding up (shelves.gs): Copies is
    // never fewer than the shelves; Copies Per Shelf typed by hand sets Copies.
    if (name === 'Books' && libC && copiesC && (hit(libC) || hit(copiesC) || hit(perC))) {
      for (let r = e.range.getRow(); r < e.range.getRow() + e.range.getNumRows(); r++) {
        const shelves = splitShelves_(sheet.getRange(r, libC).getValue());
        if (!shelves.length) continue;
        const cell = sheet.getRange(r, copiesC),
          perCell = perC ? sheet.getRange(r, perC) : null;
        const per = perCell ? perCell.getValue() : '';
        const counts = hit(perC) ? alignedCounts_(shelves, per) : shelfCounts_(shelves, cell.getValue(), per);
        const n = counts.reduce((a, x) => a + x, 0);
        if ((Number(cell.getValue()) || 0) !== n) cell.setValue(n);
        if (perCell && String(per) !== perShelfText_(counts)) perCell.setValue(perShelfText_(counts));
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
// SHELVES: the shelves when the sheet has no Settings tab (settings.gs loads
// the tab's into this array); shelves already in Books are added.
const SHELVES = [
  'Libreria bianca - soggiorno',
  'Libreria legno - soggiorno',
  'Cubotti - soggiorno',
  'Libreria bianca - studio',
  'Cubotti - studio',
  'Cubotti - camera',
  'Mensola - camera',
  'Mensola - corridoio',
  'Libreria - ingresso',
];
const LANGUAGE_VALUES = ['Italian', 'English', 'Spanish', 'German', 'French', 'Latin', 'Portuguese', 'Swedish'];
const REVIEW_STATUSES = ['Manca Titolo', 'Manca Autore', 'Pronto', 'Duplicato'];

/** Menu 📚 Libreria → Rifai i menu a tendina. */
function setupDropdowns() {
  const r = withLock_(() => setupDropdowns_(openLibrary_()));
  const todo = r.missing.map((m) => `• ${m.sheet} › ${m.column}: ${m.values.join(', ')}`).join('\n');
  try {
    SpreadsheetApp.getUi().alert(
      'Menu a tendina',
      `Nuovi menu su ${plural_(r.set, 'colonna', 'colonne')}; ${plural_(r.kept, "già fatto lasciato com'è", 'già fatti lasciati come sono')} (chip e selezioni multiple restano).` +
        (todo
          ? `\n\nAi menu già fatti mancano questi valori: aggiungili a mano (Dati → Convalida dei dati → la regola della colonna), così lo stile resta:\n${todo}`
          : '') +
        `\n\nPer più scaffali e più argomenti per libro, e più persone con una copia: Dati → Convalida dei dati → la regola della colonna Library (poi Subjects, Format, Held By, Held From) → Stile di visualizzazione "Chip" → spunta "Consenti selezioni multiple".`,
      SpreadsheetApp.getUi().ButtonSet.OK,
    );
  } catch (e) {
    /* from the editor */
  }
}

// Puts a dropdown on every column that has none. A column that already has
// one keeps it untouched: Apps Script can't set the Chip style or multiple
// selections, so rewriting a rule would lose them. Values the app now uses
// and an existing list lacks are only reported.
// Returns { set: columns given a rule, kept: columns left as they were,
//           missing: [{ sheet, column, values }] }.
function setupDropdowns_(ss) {
  loadSettings_(ss); // settings.gs
  if (ss.getSheetByName('ReadLog')) _readLogWithStart_(ss); // an older ReadLog gets its Started column
  const list = (values) => ({
    list: values,
    rule: SpreadsheetApp.newDataValidation().requireValueInList(values, true).setAllowInvalid(true).build(),
  });
  const date = () => ({ rule: SpreadsheetApp.newDataValidation().requireDate().setAllowInvalid(true).build() });
  const books = ss.getSheetByName('Books');
  // The columns the app fills only when first needed, made now so their menus can be set up too.
  if (books && books.getLastRow() >= 1) {
    const t = _booksTable_(ss); // books.gs
    _ensureColumn_(t, 'Held From'); // rows.gs
    _ensurePerShelfColumn_(t); // shelves.gs
  }
  const inSheet = [];
  if (books) {
    const v = books.getDataRange().getValues();
    const c = v[0].map(normalizeHeaderKey).indexOf('library');
    if (c >= 0)
      v.slice(1).forEach((r) =>
        splitShelves_(r[c]).forEach((s) => {
          if (SHELVES.indexOf(s) < 0 && inSheet.indexOf(s) < 0) inSheet.push(s);
        }),
      );
  }
  const shelves = SHELVES.concat(inSheet.sort());
  const rules = {
    Books: {
      library: list(shelves),
      language: list(LANGUAGE_VALUES),
      heldby: list(FAMILY_MEMBERS),
      heldfrom: list(shelves),
      subjects: list(SUBJECTS),
      format: list(FORMATS.concat([NOT_OURS])),
      gone: list(GONE_REASONS),
      added: date(),
      scannedtime: date(),
    },
    Loans: {
      library: list(shelves),
      lentbyfamilymember: list(FAMILY_MEMBERS),
      lentby: list(FAMILY_MEMBERS),
      datelent: date(),
      expectedreturn: date(),
      datereturned: date(),
    },
    ReadLog: { reader: list(FAMILY_MEMBERS), started: date(), finished: date() },
    ToRead: { reader: list(FAMILY_MEMBERS), added: date() },
    ToReview: {
      reviewstatus: list(REVIEW_STATUSES),
      library: list(shelves),
      language: list(LANGUAGE_VALUES),
      subjects: list(SUBJECTS),
    },
  };
  // Free text the app fills: no menu there. Sheets copies a column's menu into
  // one inserted beside it (Format's into BorrowedFrom), and a name or "1, 2"
  // would then be flagged as wrong.
  if (books && books.getMaxRows() > 1) {
    const h = books.getRange(1, 1, 1, books.getLastColumn()).getValues()[0].map(normalizeHeaderKey);
    ['borrowedfrom', 'copiespershelf'].forEach((k) => {
      if (h.indexOf(k) >= 0) books.getRange(2, h.indexOf(k) + 1, books.getMaxRows() - 1, 1).clearDataValidations();
    });
  }
  const out = { set: 0, kept: 0, missing: [] };
  for (const name in rules) {
    const sh = ss.getSheetByName(name);
    if (!sh || sh.getMaxRows() < 2) continue;
    const rawHeader = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const header = rawHeader.map(normalizeHeaderKey);
    for (const key in rules[name]) {
      const c = header.indexOf(key);
      if (c < 0) continue;
      const now = sh.getRange(2, c + 1).getDataValidation();
      if (now) {
        out.kept++;
        const want = rules[name][key].list;
        if (want && String(now.getCriteriaType()) === 'VALUE_IN_LIST') {
          const have = (now.getCriteriaValues()[0] || []).map(String);
          const lack = want.filter((v) => have.indexOf(v) < 0);
          if (lack.length) out.missing.push({ sheet: name, column: String(rawHeader[c]), values: lack });
        }
        continue;
      }
      sh.getRange(2, c + 1, sh.getMaxRows() - 1, 1).setDataValidation(rules[name][key].rule);
      out.set++;
    }
  }
  return out;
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
  try {
    ui = SpreadsheetApp.getUi();
  } catch (e) {
    /* from the editor */
  }
  if (ui) {
    const ok = ui.alert(
      "Prepara il foglio per l'app",
      "Il foglio diventa solo il database dell'app:\n\n" +
        '• Books: colonna BookID (un codice per ogni libro); via Status, Active Loans e ReadBy; "Scanned time" diventa "Added"\n' +
        '• chi ha letto cosa passa nel nuovo foglio ReadLog (BookID, Reader, Finished)\n' +
        '• Loans: colonna BookID\n' +
        '• Subjects: solo argomenti della lista (le vecchie etichette vengono sostituite o tolte)\n' +
        '• via colori, evidenziazioni e colonne nascoste; menu a tendina dove mancano (quelli già fatti restano)\n' +
        '• eliminati ' +
        DERIVED_SHEETS.join(', ') +
        ' e Wishlist se è vuota\n\n' +
        'Si può tornare indietro da File → Cronologia versioni. Continuare?',
      ui.ButtonSet.OK_CANCEL,
    );
    if (ok !== ui.Button.OK) return;
  }
  // The document lock keeps the triggers out while columns move; the script lock, the app's writes.
  const guard = LockService.getDocumentLock();
  if (guard) guard.waitLock(120000);
  let done;
  try {
    done = withLock_(() => prepareSheet_(openLibrary_()), 30000);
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
  const rbC = h.indexOf('readby'),
    idC = h.indexOf('bookid');
  if (rbC >= 0) {
    const log = _readLog_(ss, true); // api.gs
    const have = readsByBook_(ss);
    const rows = [];
    books
      .getDataRange()
      .getValues()
      .slice(1)
      .forEach((row) => {
        const id = String(row[idC] || '').trim();
        parseReadBy_(row[rbC]).forEach((who) => {
          if (id && !(have[id] && who in have[id])) rows.push([id, who, '']);
        });
      });
    if (rows.length) log.sheet.getRange(log.sheet.getLastRow() + 1, 1, rows.length, 3).setValues(rows);
    books.deleteColumn(rbC + 1);
    done.push(`ReadBy → ReadLog: ${plural_(rows.length, 'lettura', 'letture')} (senza data)`);
  } else if (!ss.getSheetByName('ReadLog')) {
    _readLog_(ss, true);
    done.push('Creato ReadLog');
  }

  // 4. The formula columns, right to left so the indexes hold.
  h = keys(books);
  ['activeloans', 'status']
    .map((k) => h.indexOf(k))
    .filter((c) => c >= 0)
    .sort((a, b) => b - a)
    .forEach((c) => {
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
    const titleC = t.col('title'),
      libC = t.col('library'),
      bidC = t.col('bookid');
    const lv = loans.getDataRange().getValues();
    const L = lv[0].map(normalizeHeaderKey);
    const out = lv.slice(1).map((row) => {
      const title = String(row[L.indexOf('booktitle')] || '').trim(),
        lib = String(row[L.indexOf('library')] || '').trim();
      const same = t.values.slice(1).filter((b) => String(b[titleC] || '').trim() === title);
      const hit = same.find((b) => libC >= 0 && splitShelves_(b[libC]).indexOf(lib) >= 0) || same[0];
      return [hit ? hit[bidC] : ''];
    });
    if (out.length) loans.getRange(2, at + 1, out.length, 1).setValues(out);
    done.push(
      `Loans: colonna BookID (${out.filter((x) => x[0]).length} su ${plural_(out.length, 'prestito collegato', 'prestiti collegati')})`,
    );
  }

  // 6. No visuals: colours, highlighting, hidden columns, banding. Dropdowns
  // stay: setupDropdowns_ only adds them where a column has none, so chips
  // and multiple selections set by hand survive a second run.
  ['Books', 'Loans', 'ReadLog', 'ToRead', 'ToReview'].forEach((name) => {
    const sh = ss.getSheetByName(name);
    if (!sh) return;
    sh.setConditionalFormatRules([]);
    sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).setBackground(null).setFontColor(null).setFontWeight(null);
    sh.showColumns(1, sh.getMaxColumns());
    sh.getBandings().forEach((b) => b.remove());
    sh.setTabColor(null);
    sh.setFrozenRows(1);
  });
  done.push('Tolti colori ed evidenziazioni');
  done.push(`Menu a tendina su ${plural_(setupDropdowns_(ss).set, 'colonna', 'colonne')}`);

  // 7. Subjects: only names from the list (subjects.gs).
  const subj = cleanSubjects_(ss);
  if (subj.replaced || subj.cleared)
    done.push(
      `Subjects: ${plural_(subj.replaced, 'sostituito', 'sostituiti')} con argomenti della lista, ${plural_(subj.cleared, 'svuotato', 'svuotati')}`,
    );
  const authors = tidyAuthors_(ss);
  if (authors) done.push(`Author: ${plural_(authors, 'autore riscritto', 'autori riscritti')} come "Nome Cognome"`);

  // 8. Summary tabs.
  const wish = ss.getSheetByName('Wishlist');
  const drop = DERIVED_SHEETS.concat(wish && wish.getLastRow() <= 1 ? ['Wishlist'] : []);
  drop.forEach((name) => {
    const sh = ss.getSheetByName(name);
    if (sh) {
      ss.deleteSheet(sh);
      done.push('Eliminato il foglio ' + name);
    }
  });
  if (wish && wish.getLastRow() > 1) done.push("Wishlist ha dei libri: lasciato com'è");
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
  try {
    ui = SpreadsheetApp.getUi();
  } catch (e) {
    /* from the editor */
  }
  const ss = openLibrary_();
  const plan = duplicatesPlan_(ss);
  const text = duplicatesText_(plan);
  Logger.log(text);
  if (!plan.merge.length) {
    if (ui) ui.alert('Unisci i doppioni', text || 'Nessun doppione da unire.', ui.ButtonSet.OK);
    return;
  }
  if (
    ui &&
    ui.alert(
      'Unisci i doppioni',
      text + '\n\nUnire adesso i libri del primo elenco? Si può tornare indietro da File → Cronologia versioni.',
      ui.ButtonSet.OK_CANCEL,
    ) !== ui.Button.OK
  )
    return;
  const guard = LockService.getDocumentLock();
  if (guard) guard.waitLock(120000);
  let n;
  try {
    n = withLock_(() => mergeDuplicates_(ss).merged, 30000);
  } finally {
    if (guard) guard.releaseLock();
  }
  if (ui)
    ui.alert(
      'Fatto',
      `${n === 1 ? '1 libro unito: ora ha una riga sola, con i suoi scaffali' : n + ' libri uniti: ognuno ora ha una riga sola, con i suoi scaffali'} e le copie sommate. Prestiti e letture puntano al BookID rimasto.`,
      ui.ButtonSet.OK,
    );
}

const _foldKey_ = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const _bookNum_ = (id) => {
  const m = String(id || '').match(/^B(\d+)$/);
  return m ? Number(m[1]) : Infinity;
};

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
    const key =
      isbn.length >= 10
        ? 'i' + isbn
        : String(get(i, 'isbn') || '').trim()
          ? ''
          : 't' + title + '|' + _foldKey_(get(i, 'author'));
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
    // The shelves of all the rows, each with the copies the rows had there.
    const shelves = [],
      counts = [];
    rows.forEach((i) => {
      const own = splitShelves_(get(i, 'library'));
      const n = shelfCounts_(own, get(i, 'copies'), get(i, 'copiespershelf'));
      own.forEach((s, k) => {
        const at = shelves.indexOf(s);
        if (at >= 0) counts[at] += n[k];
        else {
          shelves.push(s);
          counts.push(n[k]);
        }
      });
    });
    const copies = counts.reduce((a, x) => a + x, 0);
    plan.merge.push({ rows, title, shelves, copies, per: perShelfText_(counts) });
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
    plan.merge.forEach((g) =>
      out.push(
        `• ${g.title}: ${g.rows.map((i) => get(i, 'bookid') || 'riga ' + (i + 1)).join(' + ')} → ${g.copies} ${g.copies > 1 ? 'copie' : 'copia'}, ${g.shelves.join(', ')}`,
      ),
    );
  }
  if (plan.doubtful.length) {
    out.push('', `DA CONTROLLARE A MANO (${plan.doubtful.length}): restano come sono`);
    plan.doubtful.forEach((g) =>
      out.push(
        `• ${g.title} (${g.why}): ${g.rows.map((i) => `${get(i, 'bookid') || 'riga ' + (i + 1)} «${get(i, 'title')}», ${get(i, 'library') || 'senza scaffale'}`).join(' · ')}`,
      ),
    );
  }
  return out.join('\n');
}

// Merges plan.merge. Returns { merged: number of books, removed: rows deleted }.
// Caller holds the script lock.
function mergeDuplicates_(ss) {
  const plan = duplicatesPlan_(ss);
  const t = plan.table;
  if (plan.merge.some((g) => g.per)) _ensurePerShelfColumn_(t); // shelves.gs
  const c = (k) => t.col(k);
  const gone = {}; // BookID → the BookID it became
  const drop = [];
  const isBlank = (v) => v === '' || v === null || v === undefined;
  plan.merge.forEach((g) => {
    const keep = g.rows[0];
    const row = t.values[keep].slice();
    const others = g.rows.slice(1);
    t.header.forEach((k, j) => {
      if (['bookid', 'library', 'copies', 'copiespershelf', 'notes', 'added', 'scannedtime'].indexOf(k) >= 0) return;
      if (isBlank(row[j])) {
        const o = others.find((i) => !isBlank(t.values[i][j]));
        if (o !== undefined) row[j] = t.values[o][j];
      }
    });
    if (c('library') >= 0) row[c('library')] = joinShelves_(g.shelves);
    if (c('copies') >= 0) row[c('copies')] = g.copies;
    if (c('copiespershelf') >= 0) row[c('copiespershelf')] = g.per;
    if (c('notes') >= 0) {
      const notes = [];
      g.rows.forEach((i) => {
        const n = String(t.values[i][c('notes')] || '').trim();
        if (n && notes.indexOf(n) < 0) notes.push(n);
      });
      row[c('notes')] = notes.join('; ');
    }
    ['added', 'scannedtime'].forEach((k) => {
      if (c(k) < 0) return;
      const dates = g.rows.map((i) => t.values[i][c(k)]).filter(isDate_);
      if (dates.length)
        row[c(k)] = new Date(
          Math.min.apply(
            null,
            dates.map((d) => d.getTime()),
          ),
        );
    });
    t.sheet.getRange(keep + 1, 1, 1, row.length).setValues([cellRow_(row)]); // api.gs: text stays text
    const keepId = c('bookid') >= 0 ? String(row[c('bookid')] || '').trim() : '';
    others.forEach((i) => {
      const id = c('bookid') >= 0 ? String(t.values[i][c('bookid')] || '').trim() : '';
      if (id && keepId) gone[id] = keepId;
      drop.push(i);
    });
  });
  // Loans, reads (and reading now) and Da leggere follow their book to the row that stays.
  ['Loans', 'ReadLog', 'ToRead'].forEach((name) => {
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
  try {
    ui = SpreadsheetApp.getUi();
  } catch (e) {
    /* from the editor */
  }
  const ss = openLibrary_();
  const todo = titlesToTidy_(ss);
  if (!todo.length) {
    if (ui) ui.alert('Sistema i titoli', 'Tutti i titoli sono già nella forma "Titolo. Sottotitolo".', ui.ButtonSet.OK);
    return;
  }
  const sample = todo
    .slice(0, 8)
    .map((x) => `• ${x.from}\n   → ${x.to}`)
    .join('\n');
  if (
    ui &&
    ui.alert(
      'Sistema i titoli',
      `${plural_(todo.length, 'titolo', 'titoli')} da riscrivere, per esempio:\n\n${sample}\n\nI prestiti seguono il nuovo titolo. Continuare?`,
      ui.ButtonSet.OK_CANCEL,
    ) !== ui.Button.OK
  )
    return;
  const n = withLock_(() => tidyTitles_(ss), 30000);
  Logger.log(`${plural_(n, 'titolo riscritto', 'titoli riscritti')}`);
  if (ui) ui.alert('Fatto', `${plural_(n, 'titolo riscritto', 'titoli riscritti')}.`, ui.ButtonSet.OK);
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
  todo.forEach((x) => {
    col[x.i - 1] = [x.to];
  });
  t.sheet.getRange(2, c + 1, col.length, 1).setValues(col.map(cellRow_)); // api.gs: text stays text
  const renamed = {};
  todo.forEach((x) => {
    if (!(x.from in renamed)) {
      renamed[x.from] = true;
      _renameInLoans_(ss, x.from, x.to);
    }
  });
  return todo.length;
}

// ─────────────────────────────────────────────────────────────────────────
// AUTHORS: "Nome Cognome, Nome Cognome"
// ─────────────────────────────────────────────────────────────────────────

/** Run from the editor: tidies every author in Books and Wishlist (see tidyAuthor_, api.gs). */
function tidyAuthors() {
  let ui = null;
  try {
    ui = SpreadsheetApp.getUi();
  } catch (e) {
    /* from the editor */
  }
  const ss = openLibrary_();
  const todo = authorsToTidy_(ss);
  if (!todo.length) {
    Logger.log('Autori già a posto');
    if (ui) ui.alert('Sistema gli autori', 'Tutti gli autori sono già a posto.', ui.ButtonSet.OK);
    return;
  }
  const seen = {};
  const sample = todo.filter((x) => !seen[x.from] && (seen[x.from] = true)).map((x) => `• ${x.from}\n   → ${x.to}`);
  Logger.log(`${plural_(todo.length, 'autore', 'autori')} da riscrivere:\n${sample.join('\n')}`);
  if (
    ui &&
    ui.alert(
      'Sistema gli autori',
      `${plural_(todo.length, 'autore', 'autori')} da riscrivere, per esempio:\n\n${sample.slice(0, 8).join('\n')}\n\nContinuare?`,
      ui.ButtonSet.OK_CANCEL,
    ) !== ui.Button.OK
  )
    return;
  const n = withLock_(() => tidyAuthors_(ss), 30000);
  Logger.log(`${plural_(n, 'autore riscritto', 'autori riscritti')}`);
  if (ui) ui.alert('Fatto', `${plural_(n, 'autore riscritto', 'autori riscritti')}.`, ui.ButtonSet.OK);
}

// The tables whose Author column is tidied.
function _authorTables_(ss) {
  return [_booksTable_(ss), ss.getSheetByName('Wishlist') ? _wishTable_(ss) : null] // api.gs, wishlist.gs
    .filter((t) => t && t.col('author') >= 0);
}

// [{ t (table), i (row index), from, to }]: every author tidyAuthor_ would
// change, and every person written two ways ("J.K. Rowling", "J. K.
// Rowling", "Perez" and "Pérez", "Tui T. Sutherland" and "T. T.
// Sutherland") gets the spelling most of their books use. Initials and a
// full name are one person only when no other full name has those initials.
// A songbook, dictionary, Bible… with no author gets AA.VV. (isAuthorless_).
function authorsToTidy_(ss) {
  const tables = _authorTables_(ss);
  const key = (name) => _foldKey_(name).replace(/ /g, '');
  const count = {}; // key → { spelling → books }
  const rows = [];
  tables.forEach((t) => {
    const c = t.col('author'),
      ct = t.col('title');
    for (let i = 1; i < t.values.length; i++) {
      const from = String(t.values[i][c] || '').trim();
      if (!from) {
        if (ct >= 0 && isAuthorless_(t.values[i][ct])) rows.push({ t, i, from, names: [NO_AUTHOR] }); // api.gs
        continue;
      }
      const names = tidyAuthor_(from).split(', ').filter(Boolean);
      names.forEach((n) => {
        const k = key(n);
        (count[k] = count[k] || {})[n] = (count[k][n] || 0) + 1;
      });
      rows.push({ t, i, from, names });
    }
  });
  // Initials and surname: "T. T. Sutherland" and "Tui T. Sutherland" → "TT|sutherland".
  const initials = (n) => {
    const w = n.split(' ');
    if (w.length < 2) return null;
    const given = w.slice(0, -1);
    return {
      k: given.map((g) => g[0].toUpperCase()).join('') + '|' + key(w[w.length - 1]),
      short: given.every((g) => /^\p{Lu}\.$/u.test(g)),
    };
  };
  const same = {}; // initials key → [name key…]
  for (const k in count) {
    const x = initials(Object.keys(count[k])[0]);
    if (x) (same[x.k] = same[x.k] || []).push({ k, short: x.short });
  }
  const person = {}; // name key → the key whose spellings it shares
  for (const ik in same) {
    const g = same[ik];
    if (g.length < 2 || !g.some((x) => x.short) || g.filter((x) => !x.short).length > 1) continue;
    g.forEach((x) => {
      person[x.k] = g[0].k;
    });
  }
  const spellings = {}; // person → { spelling → books }
  for (const k in count) {
    const p = person[k] || k;
    for (const n in count[k]) (spellings[p] = spellings[p] || {})[n] = ((spellings[p] || {})[n] || 0) + count[k][n];
  }
  const best = {};
  for (const k in count) {
    const s = spellings[person[k] || k];
    best[k] = Object.keys(s).sort((a, b) => s[b] - s[a])[0];
  }
  return rows
    .map((x) => ({ t: x.t, i: x.i, from: x.from, to: x.names.map((n) => best[key(n)] || n).join(', ') }))
    .filter((x) => x.to !== x.from);
}

// Writes them. Caller holds the lock.
function tidyAuthors_(ss) {
  const todo = authorsToTidy_(ss);
  todo.forEach((x) => {
    const c = x.t.col('author');
    x.t.sheet.getRange(x.i + 1, c + 1).setValue(cellText_(x.to));
    x.t.values[x.i][c] = x.to;
  });
  return todo.length;
}

// ─────────────────────────────────────────────────────────────────────────
// IMPORTING READS (AND DIGITAL BOOKS) FROM OTHER APPS
// ─────────────────────────────────────────────────────────────────────────
// Goodreads, Bookshelf & co. export CSVs; matching them to the library's
// books is done once, by hand or with Claude, into a CSV that goes into this
// spreadsheet as a tab named "Import" (File → Importa → Carica → Inserisci
// nuovi fogli), so it stays as private as the rest of the sheet. Columns, by
// header name (any order, unknown ones ignored):
//   BookID   a book already here (else Title/Author/… describe a new digital one)
//   Reader   whose read or Da leggere it is
//   List     read | toread | own (own: just add the book or its format)
//   Date     yyyy-mm-dd: finished (read) or added (toread); may be empty
//   Format   Kindle, Apple Books, eBook, Audiolibro (several: "Kindle, eBook")
//   Replace  yes: the book's formats become exactly Format
//   Title, Author, ISBN, Publisher, Year, Language   for a book not in the catalogue
// Each row becomes one of:
//   { id, reader, list: 'read' | 'toread', date }       a read / on their Da leggere
//   { id, format, replace? }                             we also own it digitally
//   { book: { title, author, isbn, year, publisher, language }, format, reader, list, date }
//                                                        a digital book not in the catalogue
// Whatever is already there is skipped, so running it twice is safe; the
// tab can be deleted afterwards.
const IMPORT_TAB = 'Import';

/** The Import tab as import items, or null when there's no such tab. */
function importItems_(ss) {
  const sh = ss.getSheetByName(IMPORT_TAB);
  if (!sh) return null;
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];
  const h = values[0].map(normalizeHeaderKey);
  const col = (k) => h.indexOf(k);
  const tz = Session.getScriptTimeZone();
  const cell = (row, k) => {
    const c = col(k);
    if (c < 0) return '';
    const v = row[c];
    if (isDate_(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    return v === null || v === undefined ? '' : String(v).trim();
  };
  return values
    .slice(1)
    .map((row) => {
      const id = cell(row, 'bookid'),
        reader = cell(row, 'reader'),
        list = cell(row, 'list').toLowerCase();
      const format = cell(row, 'format'),
        date = cell(row, 'date');
      const x = {};
      if (id) x.id = id;
      else if (cell(row, 'title')) {
        x.book = {
          title: cell(row, 'title'),
          author: cell(row, 'author'),
          isbn: cell(row, 'isbn'),
          publisher: cell(row, 'publisher'),
          year: cell(row, 'year'),
          language: cell(row, 'language'),
        };
      } else return null;
      if (format) x.format = format;
      if (/^(yes|si|sì|true|1|x)$/i.test(cell(row, 'replace'))) x.replace = true;
      if (reader && (list === 'read' || list === 'toread')) {
        x.reader = reader;
        x.list = list;
        x.date = date;
      } else if (list === 'own' || x.book) x.list = 'own';
      return x;
    })
    .filter(Boolean);
}

/** Menu 📚 Libreria → Importa letture. Shows what it would add from the Import tab, then adds it. */
function importReadings() {
  const ui = SpreadsheetApp.getUi();
  const ss = openLibrary_();
  const items = importItems_(ss);
  if (!items) {
    ui.alert(
      'Importa letture',
      'Non trovo il foglio "' +
        IMPORT_TAB +
        '". Importa il file CSV preparato per l\'importazione con File → Importa → Carica → "Inserisci nuovi fogli" e chiama il nuovo foglio "' +
        IMPORT_TAB +
        '".',
      ui.ButtonSet.OK,
    );
    return;
  }
  const plan = importPlan_(ss, items);
  const reads = plan.add.filter((x) => x.list === 'read').length,
    wants = plan.add.filter((x) => x.list === 'toread').length;
  const skipped =
    (plan.already ? '\n' + plural_(plan.already, 'già presente, saltato.', 'già presenti, saltati.') : '') +
    (plan.unknown.length
      ? (plan.unknown.length === 1 ? '\nBookID non trovato, saltato: ' : '\nBookID non trovati, saltati: ') +
        plan.unknown.join(', ')
      : '');
  if (!reads && !wants && !plan.newBooks.length && !plan.formats.length) {
    ui.alert(
      'Importa letture',
      'Niente da aggiungere: il foglio "' + IMPORT_TAB + '" si può eliminare.' + skipped,
      ui.ButtonSet.OK,
    );
    return;
  }
  const who = Array.from(new Set(plan.add.map((x) => x.reader))).join(', ');
  const msg =
    (who ? 'Per ' + who + ':\n' : '') +
    '• ' +
    plural_(reads, 'lettura', 'letture') +
    ' in ReadLog\n• ' +
    plural_(wants, 'libro', 'libri') +
    ' in Da leggere (ToRead)\n' +
    '• ' +
    plural_(plan.newBooks.length, 'libro digitale nuovo', 'libri digitali nuovi') +
    (plan.newBooks.length
      ? ' (' +
        plan.newBooks
          .map((n) => n.book.title)
          .slice(0, 12)
          .join('; ') +
        (plan.newBooks.length > 12 ? '…' : '') +
        ')'
      : '') +
    '\n' +
    '• ' +
    plural_(plan.formats.length, 'libro di casa che abbiamo', 'libri di casa che abbiamo') +
    ' anche in digitale\n' +
    skipped +
    '\n\nAggiungo?';
  if (ui.alert('Importa letture', msg, ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  const r = importReadings_(ss, plan);
  ss.toast(
    plural_(r.reads, 'lettura', 'letture') +
      ', ' +
      r.toRead +
      ' Da leggere, ' +
      plural_(r.books, 'libro digitale aggiunto', 'libri digitali aggiunti') +
      (r.noCover
        ? '. ' +
          r.noCover +
          ' senza copertina: ' +
          (r.noCover === 1 ? 'la cerca' : 'le cerca') +
          ' "Cerca copertine e argomenti mancanti"'
        : '') +
      '. Il foglio "' +
      IMPORT_TAB +
      '" ora si può eliminare.',
    'Libreria',
    10,
  );
}

const IMPORT_COVER_BUDGET_MS = 150 * 1000;
const importKey_ = (b) =>
  isbnKey_(b.isbn) ||
  't:' +
    String(tidyTitle_(b.title || ''))
      .toLowerCase()
      .trim() +
    '|' +
    String(b.author || '')
      .toLowerCase()
      .trim(); // api.gs

/**
 * What would change: { add: [{ id | ref, reader, list, date }], newBooks: [{ ref, book, format }],
 * formats: [{ id, format }], already: n, unknown: [BookIDs] }. `ref` points at a newBooks entry.
 */
function importPlan_(ss, items) {
  const t = _booksTable_(ss); // api.gs
  const C = {
    id: t.col('bookid'),
    title: t.col('title'),
    author: t.col('author'),
    isbn: t.col('isbn'),
    format: t.col('format'),
  };
  const rowOf = {},
    byKey = {};
  for (let i = 1; i < t.values.length; i++) {
    const r = t.values[i],
      id = C.id >= 0 ? String(r[C.id] || '').trim() : '';
    if (!id) continue;
    rowOf[id] = r;
    const book = {
      title: C.title >= 0 ? r[C.title] : '',
      author: C.author >= 0 ? r[C.author] : '',
      isbn: C.isbn >= 0 ? r[C.isbn] : '',
    };
    byKey[importKey_(book)] = id;
    if (isbnKey_(book.isbn)) byKey[importKey_({ title: book.title, author: book.author })] = id;
  }
  const have = { read: readsByBook_(ss), toread: toReadByBook_(ss) };
  const seen = new Set(),
    add = [],
    unknown = [],
    newBooks = [],
    formats = [];
  const newByKey = {};
  let already = 0;
  (items || []).forEach((x) => {
    let id = String(x.id || '').trim(),
      ref = null;
    const format = joinShelves_(normalizeFormats_(x.format || '')); // api.gs
    if (!id && x.book && x.book.title) {
      const k = importKey_(x.book),
        k2 = importKey_({ title: x.book.title, author: x.book.author });
      id = byKey[k] || byKey[k2] || '';
      if (!id) {
        ref = newByKey[k];
        if (!ref) {
          ref = 'new' + newBooks.length;
          newByKey[k] = ref;
          newBooks.push({ ref, book: x.book, format });
        }
      }
    }
    if (id && !rowOf[id]) {
      if (unknown.indexOf(id) < 0) unknown.push(id);
      return;
    }
    if (id && format) {
      // Several items may name the same book: they add up. `replace` sets the formats outright
      // (a Goodreads "eBook" that turned out to be on Apple Books).
      const prev = formats.find((f) => f.id === id);
      const own = normalizeFormats_(prev ? prev.format : C.format >= 0 ? rowOf[id][C.format] : '');
      const want = x.replace ? normalizeFormats_(format) : normalizeFormats_(own.concat(normalizeFormats_(format)));
      if (joinShelves_(want) !== joinShelves_(own)) {
        if (prev) prev.format = joinShelves_(want);
        else formats.push({ id, format: joinShelves_(want) });
      }
    }
    const reader = String(x.reader || '').trim(),
      list = x.list === 'toread' ? 'toread' : x.list === 'read' ? 'read' : '';
    if (!reader || !list) return;
    const target = id || ref,
      key = list + '|' + target + '|' + reader;
    if (seen.has(key)) return;
    seen.add(key);
    // Already there; and a book they've read needs no place on their Da leggere.
    if (
      id &&
      ((have[list][id] && reader in have[list][id]) || (list === 'toread' && have.read[id] && reader in have.read[id]))
    ) {
      already++;
      return;
    }
    add.push(id ? { id, reader, list, date: String(x.date || '') } : { ref, reader, list, date: String(x.date || '') });
  });
  // Read in this same import: not on the Da leggere list.
  const readNow = new Set(add.filter((x) => x.list === 'read').map((x) => (x.id || x.ref) + '|' + x.reader));
  return {
    add: add.filter((x) => x.list === 'read' || !readNow.has((x.id || x.ref) + '|' + x.reader)),
    newBooks,
    formats,
    already,
    unknown,
  };
}

function importReadings_(ss, plan) {
  const ids = {};
  const out = { reads: 0, toRead: 0, books: 0, noCover: 0 };
  // New digital books first (with their cover), outside the lock: the search takes a while.
  // Within a time budget (a menu run stops at 6 minutes): books left without one get theirs
  // from the nightly cover backfill.
  const start = Date.now();
  const covers = plan.newBooks.map((n) => {
    if (Date.now() - start > IMPORT_COVER_BUDGET_MS) return '';
    try {
      return findCoverForBook_(n.book) || '';
    } catch (e) {
      return '';
    } // covers.gs
  });
  withLock_(() => {
    plan.newBooks.forEach((n, k) => {
      const b = n.book;
      const row = _appendBooksRow_(ss, {
        // api.gs
        title: b.title,
        author: b.author,
        isbn: b.isbn,
        publisher: b.publisher,
        year: _yearValue_(b.year),
        language: b.language || 'Italian',
        coverurl: covers[k],
        format: n.format || 'eBook',
        added: new Date(),
      });
      const t = _booksTable_(ss);
      ids[n.ref] = String(t.values[row - 1][t.col('bookid')] || '').trim();
      out.books++;
      if (!covers[k]) out.noCover++;
    });
    if (plan.formats.length) {
      const t = _booksTable_(ss);
      _ensureColumn_(t, 'Format');
      const fc = t.col('format'),
        idC = t.col('bookid');
      plan.formats.forEach((f) => {
        for (let i = 1; i < t.values.length; i++)
          if (String(t.values[i][idC] || '').trim() === f.id) {
            t.sheet.getRange(i + 1, fc + 1).setValue(f.format);
            break;
          }
      });
    }
    plan.add.forEach((x) => {
      const id = x.id || ids[x.ref];
      if (!id) return;
      if (x.list === 'read') {
        _appendToLog_(_readLog_(ss, true), id, x.reader, x.date);
        out.reads++;
      } else {
        _appendToLog_(_personLog_(ss, 'ToRead', true), id, x.reader, x.date || new Date());
        out.toRead++;
      }
    });
  }, 30000);
  return out;
}
