// The lists the app and the scripts share: shelves, the family, subjects.
// They live in the sheet's Settings tab, so a new shelf, a new person or a
// renamed subject needs no change to the code:
//
//   Shelf | Short name | Room |   | Family |   | Subject
//
// Each column is read top to bottom; its order is the order everywhere (the
// family's order is the order of every list of names). Columns are found by
// header, so they can be moved; blank cells are skipped.
//
// Without a Settings tab (or with one of its columns empty) the lists in the
// code are used: SHELVES (sheet.gs), FAMILY_MEMBERS (api.gs), SUBJECTS
// (subjects.gs), and SHELF_SEED below for short names and rooms. Menu
// 📚 Libreria → Impostazioni makes the tab from them.
//
// Every entry point opens the spreadsheet with openLibrary_(), which loads
// the tab into those same arrays (in place, so every function that uses them
// sees the sheet's lists). The app gets them with the library (settings).

const SETTINGS_SHEET = 'Settings';

// The shelves as they were in js/family.js: the seed of a new Settings tab.
const SHELF_SEED = [
  ['Libreria bianca - mansarda', 'Bianca · Mansarda', 'Mansarda'],
  ['Libreria legno - mansarda', 'Legno · Mansarda', 'Mansarda'],
  ['Cubotti - mansarda', 'Cubotti · Mansarda', 'Mansarda'],
  ['Libreria bianca - cameretta piccoli', 'Bianca · Piccoli', 'Cameretta piccoli'],
  ['Cubotti - cameretta piccoli', 'Cubotti · Piccoli', 'Cameretta piccoli'],
  ['Cubotti - cameretta grandi', 'Cubotti · Grandi', 'Cameretta grandi'],
  ['Mensola - cameretta grandi', 'Mensola · Grandi', 'Cameretta grandi'],
  ['Mensola - letto Ale', 'Mensola · Letto Ale', 'Cameretta grandi'],
  ['Libreria - scala', 'Libreria · Scala', 'Scala'],
];

// The lists in the code, kept aside the first time the tab is read.
let _settingsDefaults_ = null;
// What the tab said last: { shelves: [{ key, short, room }], family: [], subjects: [] }, or null.
let _settingsLoaded_ = null;

/** The spreadsheet, with the Settings tab's lists loaded. */
function openLibrary_() {
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  loadSettings_(ss);
  return ss;
}

// Reads the Settings tab into SHELVES, FAMILY_MEMBERS and SUBJECTS. A list
// the tab doesn't give keeps the code's. Returns the lists in use.
function loadSettings_(ss) {
  if (!_settingsDefaults_) {
    _settingsDefaults_ = {
      shelves: SHELVES.map((k) => { const s = SHELF_SEED.filter((x) => x[0] === k)[0]; return { key: k, short: s ? s[1] : '', room: s ? s[2] : '' }; }),
      family: FAMILY_MEMBERS.slice(),
      subjects: SUBJECTS.slice(),
    };
  }
  const tab = readSettings_(ss);
  _settingsLoaded_ = tab;
  const use = {
    shelves: tab && tab.shelves.length ? tab.shelves : _settingsDefaults_.shelves,
    family: tab && tab.family.length ? tab.family : _settingsDefaults_.family,
    subjects: tab && tab.subjects.length ? tab.subjects : _settingsDefaults_.subjects,
  };
  const fill = (arr, values) => { arr.splice.apply(arr, [0, arr.length].concat(values)); };
  fill(SHELVES, use.shelves.map((s) => s.key));
  fill(FAMILY_MEMBERS, use.family);
  fill(SUBJECTS, use.subjects);
  return use;
}

// The Settings tab as lists, or null when there's no tab.
function readSettings_(ss) {
  const sheet = ss.getSheetByName(SETTINGS_SHEET);
  if (!sheet || sheet.getLastRow() < 1) return null;
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const col = (...names) => { for (const n of names) if (header.indexOf(n) >= 0) return header.indexOf(n); return -1; };
  const cShelf = col('shelf', 'shelves', 'library', 'scaffale', 'scaffali');
  const cShort = col('shortname', 'short', 'nomebreve');
  const cRoom = col('room', 'stanza');
  const cFamily = col('family', 'familymembers', 'famiglia');
  const cSubject = col('subject', 'subjects', 'argomento', 'argomenti');
  const str = (v) => String(v === null || v === undefined ? '' : v).trim();
  const out = { shelves: [], family: [], subjects: [] };
  const seen = { s: {}, f: {}, j: {} };
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const key = cShelf >= 0 ? str(row[cShelf]) : '';
    if (key && !seen.s[key]) { seen.s[key] = 1; out.shelves.push({ key, short: cShort >= 0 ? str(row[cShort]) : '', room: cRoom >= 0 ? str(row[cRoom]) : '' }); }
    const name = cFamily >= 0 ? str(row[cFamily]) : '';
    if (name && !seen.f[name]) { seen.f[name] = 1; out.family.push(name); }
    const subj = cSubject >= 0 ? str(row[cSubject]) : '';
    if (subj && !seen.j[subj]) { seen.j[subj] = 1; out.subjects.push(subj); }
  }
  return out;
}

// For the app, with the library: only when the sheet has a Settings tab, so
// the app keeps its own lists until then. { shelves: [{ k, s, r }], family, subjects }
function settingsPayload_(ss) {
  const use = loadSettings_(ss);
  if (!_settingsLoaded_) return null;
  return {
    shelves: use.shelves.map((x) => { const o = { k: x.key }; if (x.short) o.s = x.short; if (x.room) o.r = x.room; return o; }),
    family: use.family,
    subjects: use.subjects,
  };
}

// Makes the Settings tab from the lists in use, plus any shelf the Books
// sheet uses that isn't on them. Leaves an existing tab alone. Returns true
// when it made one. Caller holds the lock.
function createSettings_(ss) {
  if (ss.getSheetByName(SETTINGS_SHEET)) return false;
  const use = loadSettings_(ss);
  const shelves = use.shelves.slice();
  const books = ss.getSheetByName('Books');
  if (books) {
    const v = books.getDataRange().getValues();
    const c = v[0].map(normalizeHeaderKey).indexOf('library');
    const known = shelves.map((s) => s.key);
    if (c >= 0) v.slice(1).forEach((r) => splitShelves_(r[c]).forEach((s) => { if (known.indexOf(s) < 0) { known.push(s); shelves.push({ key: s, short: '', room: '' }); } }));
  }
  const n = Math.max(shelves.length, use.family.length, use.subjects.length);
  const rows = [['Shelf', 'Short name', 'Room', '', 'Family', '', 'Subject']];
  for (let i = 0; i < n; i++) {
    const s = shelves[i] || { key: '', short: '', room: '' };
    rows.push([s.key, s.short, s.room, '', use.family[i] || '', '', use.subjects[i] || '']);
  }
  const sheet = ss.insertSheet(SETTINGS_SHEET);
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sheet.setFrozenRows(1);
  try { sheet.getRange(1, 1, 1, rows[0].length).setFontWeight('bold'); } catch (e) { /* cosmetic */ }
  loadSettings_(ss);
  return true;
}

/** Menu 📚 Libreria → Impostazioni: makes the Settings tab (once) and opens it. */
function openSettings() {
  const ss = openLibrary_();
  const made = withLock_(() => createSettings_(ss));
  try {
    ss.setActiveSheet(ss.getSheetByName(SETTINGS_SHEET));
    SpreadsheetApp.getUi().alert('Impostazioni',
      (made ? 'Ho creato la scheda Settings con gli scaffali, la famiglia e gli argomenti di adesso.\n\n' : '') +
      'Qui si cambiano le liste dell\'app: aggiungi una riga per un nuovo scaffale (con nome breve e stanza), una persona o un argomento; l\'ordine delle righe è l\'ordine nell\'app. ' +
      'L\'app le legge al prossimo aggiornamento.\n\n' +
      'Rinominare uno scaffale o un argomento non cambia i libri che lo hanno già: cambiali anche in Books. ' +
      'Poi 📚 Libreria → Rifai i menu a tendina dice quali valori aggiungere ai menu già fatti.',
      SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) { /* from the editor */ }
}
