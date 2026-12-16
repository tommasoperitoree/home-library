// The lists the app and the scripts share: shelves, the family, subjects.
// They live in the sheet's Settings tab, so a new shelf, a new person or a
// renamed subject needs no change to the code:
//
//   Shelf | Short name | Room |   | Family | Face | Subject
//
// Face is the person's drawn face (SVG markup): it lives here, not in the
// public repository, and goes only to connected devices, with the library.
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

// The shelves of js/family.js (invented, like the family there: this
// repository is public): the seed of a new Settings tab.
const SHELF_SEED = [
  ['Libreria bianca - soggiorno', 'Bianca · Soggiorno', 'Soggiorno'],
  ['Libreria legno - soggiorno', 'Legno · Soggiorno', 'Soggiorno'],
  ['Cubotti - soggiorno', 'Cubotti · Soggiorno', 'Soggiorno'],
  ['Libreria bianca - studio', 'Bianca · Studio', 'Studio'],
  ['Cubotti - studio', 'Cubotti · Studio', 'Studio'],
  ['Cubotti - camera', 'Cubotti · Camera', 'Camera'],
  ['Mensola - camera', 'Mensola · Camera', 'Camera'],
  ['Mensola - corridoio', 'Mensola · Corridoio', 'Camera'],
  ['Libreria - ingresso', 'Libreria · Ingresso', 'Ingresso'],
];

// The lists in the code, kept aside the first time the tab is read.
let _settingsDefaults_ = null;
// What the tab said last: { shelves: [{ key, short, room }], family: [], faces: {}, subjects: [] }, or null.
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
      shelves: SHELVES.map((k) => {
        const s = SHELF_SEED.filter((x) => x[0] === k)[0];
        return { key: k, short: s ? s[1] : '', room: s ? s[2] : '' };
      }),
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
  const fill = (arr, values) => {
    arr.splice.apply(arr, [0, arr.length].concat(values));
  };
  fill(
    SHELVES,
    use.shelves.map((s) => s.key),
  );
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
  const col = (...names) => {
    for (const n of names) if (header.indexOf(n) >= 0) return header.indexOf(n);
    return -1;
  };
  const cShelf = col('shelf', 'shelves', 'library', 'scaffale', 'scaffali');
  const cShort = col('shortname', 'short', 'nomebreve');
  const cRoom = col('room', 'stanza');
  const cFamily = col('family', 'familymembers', 'famiglia');
  const cFace = col('face', 'faces', 'volto', 'volti');
  const cSubject = col('subject', 'subjects', 'argomento', 'argomenti');
  const str = (v) => String(v === null || v === undefined ? '' : v).trim();
  const out = { shelves: [], family: [], faces: {}, subjects: [] };
  const seen = { s: {}, f: {}, j: {} };
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const key = cShelf >= 0 ? str(row[cShelf]) : '';
    if (key && !seen.s[key]) {
      seen.s[key] = 1;
      out.shelves.push({ key, short: cShort >= 0 ? str(row[cShort]) : '', room: cRoom >= 0 ? str(row[cRoom]) : '' });
    }
    const name = cFamily >= 0 ? str(row[cFamily]) : '';
    if (name && !seen.f[name]) {
      seen.f[name] = 1;
      out.family.push(name);
      const face = cFace >= 0 ? str(row[cFace]) : '';
      if (/^<svg[\s>]/i.test(face)) out.faces[name] = face;
    }
    const subj = cSubject >= 0 ? str(row[cSubject]) : '';
    if (subj && !seen.j[subj]) {
      seen.j[subj] = 1;
      out.subjects.push(subj);
    }
  }
  return out;
}

// For the app, with the library: only when the sheet has a Settings tab, so
// the app keeps its own lists until then. { shelves: [{ k, s, r }], family, faces: { name: svg }, subjects }
function settingsPayload_(ss) {
  const use = loadSettings_(ss);
  if (!_settingsLoaded_) return null;
  const faces = {};
  use.family.forEach((n) => {
    if (_settingsLoaded_.faces[n]) faces[n] = _settingsLoaded_.faces[n];
  });
  return {
    shelves: use.shelves.map((x) => {
      const o = { k: x.key };
      if (x.short) o.s = x.short;
      if (x.room) o.r = x.room;
      return o;
    }),
    family: use.family,
    faces,
    subjects: use.subjects,
  };
}

// Once: the drawn faces that used to be public files of the app
// (icons/family/<name>.svg, last in the commit below) go into the Face
// column, next to each name, so they can leave the public repository.
// Run by the enrichment trigger; a name whose file isn't there is skipped.
// Done when every name got an answer.
const FACES_FROM_COMMIT_ = '69b3e02727333e1c132fe47f8dfb141987973979';
function seedFaces_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('FACES_SEEDED')) return 0;
  const sheet = ss.getSheetByName(SETTINGS_SHEET);
  if (!sheet || sheet.getLastRow() < 2) {
    props.setProperty('FACES_SEEDED', '1');
    return 0;
  }
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const cFamily = header.indexOf('family');
  if (cFamily < 0) {
    props.setProperty('FACES_SEEDED', '1');
    return 0;
  }
  let cFace = ['face', 'faces', 'volto', 'volti'].map((n) => header.indexOf(n)).filter((c) => c >= 0)[0];
  if (cFace === undefined) {
    // The first empty column after Family (the blank one between Family and Subject), else a new one.
    cFace = values[0].length;
    for (let c = cFamily + 1; c < values[0].length; c++)
      if (values.every((row) => String(row[c] === undefined ? '' : row[c]).trim() === '')) {
        cFace = c;
        break;
      }
    sheet.getRange(1, cFace + 1).setValue('Face');
  }
  const slug = (n) =>
    n
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  const todo = [];
  for (let r = 1; r < values.length; r++) {
    const name = String(values[r][cFamily] || '').trim();
    if (name && !String(values[r][cFace] === undefined ? '' : values[r][cFace]).trim()) todo.push({ r, name });
  }
  const base =
    'https://raw.githubusercontent.com/tommasoperitoree/home-library/' + FACES_FROM_COMMIT_ + '/icons/family/';
  const res = fetchAllSafe_(todo.map((x) => ({ url: base + slug(x.name) + '.svg', muteHttpExceptions: true }))); // covers.gs
  let put = 0,
    answered = 0;
  todo.forEach((x, k) => {
    const r = res[k];
    if (!r) return;
    answered++;
    const svg = r.getResponseCode() === 200 ? String(r.getContentText() || '').trim() : '';
    if (/^<svg[\s>]/i.test(svg)) {
      sheet.getRange(x.r + 1, cFace + 1).setValue(svg);
      put++;
    }
  });
  if (answered === todo.length) props.setProperty('FACES_SEEDED', '1');
  return put;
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
    if (c >= 0)
      v.slice(1).forEach((r) =>
        splitShelves_(r[c]).forEach((s) => {
          if (known.indexOf(s) < 0) {
            known.push(s);
            shelves.push({ key: s, short: '', room: '' });
          }
        }),
      );
  }
  const n = Math.max(shelves.length, use.family.length, use.subjects.length);
  const rows = [['Shelf', 'Short name', 'Room', '', 'Family', 'Face', 'Subject']];
  for (let i = 0; i < n; i++) {
    const s = shelves[i] || { key: '', short: '', room: '' };
    rows.push([s.key, s.short, s.room, '', use.family[i] || '', '', use.subjects[i] || '']);
  }
  const sheet = ss.insertSheet(SETTINGS_SHEET);
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sheet.setFrozenRows(1);
  try {
    sheet.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  } catch (e) {
    /* cosmetic */
  }
  loadSettings_(ss);
  return true;
}

/** Menu 📚 Libreria → Impostazioni: makes the Settings tab (once) and opens it. */
function openSettings() {
  const ss = openLibrary_();
  const made = withLock_(() => createSettings_(ss));
  try {
    ss.setActiveSheet(ss.getSheetByName(SETTINGS_SHEET));
    SpreadsheetApp.getUi().alert(
      'Impostazioni',
      (made ? 'Ho creato la scheda Settings con gli scaffali, la famiglia e gli argomenti di adesso.\n\n' : '') +
        "Qui si cambiano le liste dell'app: aggiungi una riga per un nuovo scaffale (con nome breve e stanza), una persona o un argomento; l'ordine delle righe è l'ordine nell'app. " +
        "L'app le legge al prossimo aggiornamento.\n\n" +
        'Rinominare uno scaffale o un argomento non cambia i libri che lo hanno già: cambiali anche in Books. ' +
        'Poi 📚 Libreria → Rifai i menu a tendina dice quali valori aggiungere ai menu già fatti.',
      SpreadsheetApp.getUi().ButtonSet.OK,
    );
  } catch (e) {
    /* from the editor */
  }
}
