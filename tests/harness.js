// A small stand-in for the Apps Script runtime (SpreadsheetApp, UrlFetchApp,
// locks, properties…), enough to run apps-script/*.gs under Node against a
// spreadsheet rebuilt from tests/fixtures/books.json and loans.json: the
// shape of a real library in the old layout (duplicates, subtitles, ISBN-10s,
// loans, reads), with every title, author, publisher, ISBN and name made up.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const raw = sheetFromBundledData();
const revive = (v) => (v && typeof v === 'object' && v.__date ? new Date(v.__date) : v);

// The sheet as it is before prepareSheet (formula columns, ReadBy, "Scanned
// time", no BookID), filled from the compact JSON the nightly sync commits.
function sheetFromBundledData() {
  const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/books.json'), 'utf8'));
  const loans = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/loans.json'), 'utf8'));
  const H = [
    'Title',
    'Author',
    'Library',
    'Copies',
    'ISBN',
    'Publisher',
    'Year',
    'Language',
    'Held By',
    'Status',
    'Active Loans',
    'Subjects',
    'Notes',
    'Cover URL',
    'Scanned time',
    'SeriesName',
    'SeriesOrder',
    'ReadBy',
  ];
  const rows = [H];
  for (const b of books) {
    rows[b.r - 1] = [
      b.t,
      b.a,
      b.l || '',
      b.copies || 1,
      b.isbn || '',
      b.pub || '',
      b.year || '',
      b.lang || 'Italian',
      b.h || '',
      '',
      '',
      b.subjects || '',
      b.notes || '',
      b.cover || '',
      b.added ? { __date: b.added + 'T12:00:00' } : '',
      b.sn || '',
      b.so || '',
      (b.rb || []).join(', '),
    ];
  }
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = H.map(() => '');
  const dmy = (s) => {
    const m = String(s || '').match(/^(\d\d)\/(\d\d)\/(\d{4})$/);
    return m ? { __date: `${m[3]}-${m[2]}-${m[1]}T00:00:00` } : '';
  };
  const L = [
    [
      'LoanID',
      'Book Title',
      'Library',
      'Lent By (family member)',
      'Borrowed By (external)',
      'Date Lent',
      'Expected Return',
      'Date Returned',
      'Notes',
    ],
  ];
  for (const l of loans)
    L.push([
      l.id,
      l.book,
      l.library || '',
      l.lentBy,
      l.borrowedBy,
      dmy(l.dateLent),
      dmy(l.expectedReturn),
      '',
      l.notes || '',
    ]);
  const TR = [
    [
      'ReviewStatus',
      'ScanNote',
      'Title',
      'Author',
      'Library',
      'Copies',
      'ISBN',
      'Publisher',
      'Year',
      'Language',
      'Held By',
      'Subjects',
      'Notes',
      'Cover URL',
      'Scanned time',
      'SeriesName',
      'SeriesOrder',
      'ReadBy',
    ],
  ];
  return { Books: rows, Loans: L, ToReview: TR };
}

function makeSheet(name, rows) {
  let data = rows.map((r) => r.map(revive));
  let cols = Math.max(...data.map((r) => r.length), 1);
  const width = () => cols;
  const pad = (r) => {
    cols = Math.max(cols, r.length);
    while (r.length < cols) r.push('');
    return r;
  };
  const rowAt = (n) => {
    while (data.length < n) data.push([]);
    return pad(data[n - 1]);
  };
  const validations = {}; // column (1-based) → rule
  const fmt = {
    setBackground() {
      return fmt;
    },
    setFontColor() {
      return fmt;
    },
    setFontWeight() {
      return fmt;
    },
    clearDataValidations() {
      return fmt;
    },
  };
  // What Sheets does with a string it's given: one starting with ' is text
  // (the ' isn't kept), one starting with = is a formula (#ERROR! here, and
  // noted in `formulas`), and one that reads as a day/month becomes a date.
  const formulas = [];
  const put = (v) => {
    if (typeof v !== 'string') return v;
    if (v[0] === "'") return v.slice(1);
    if (v[0] === '=') {
      formulas.push(v);
      return '#ERROR!';
    }
    const m = v.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
    return m ? new Date(+(m[3] || 2026), m[2] - 1, +m[1]) : v;
  };
  const sheet = {
    name,
    getName: () => name,
    getDataRange: () => ({ getValues: () => data.map((r) => pad(r.slice())) }),
    getLastRow: () => data.length,
    getLastColumn: () => width(),
    getMaxRows: () => 1000,
    getMaxColumns: () => width(),
    appendRow: (row) => {
      data.push(pad(row.map(put)));
    },
    deleteRow: (n) => {
      data.splice(n - 1, 1);
    },
    insertColumnBefore: (c) => {
      cols = width() + 1;
      data.forEach((r) => {
        pad(r);
        r.splice(c - 1, 0, '');
      });
    },
    insertColumnAfter: (c) => {
      cols = width() + 1;
      data.forEach((r) => {
        pad(r);
        r.splice(c, 0, '');
      });
    },
    deleteColumn: (c) => {
      cols = width() - 1;
      data.forEach((r) => {
        pad(r);
        r.splice(c - 1, 1);
      });
    },
    setConditionalFormatRules() {},
    showColumns() {},
    getBandings: () => [],
    setTabColor() {},
    setFrozenRows() {},
    getRange: (row, col, nr = 1, nc = 1) => ({
      ...fmt,
      getValue: () => (data[row - 1] || [])[col - 1] ?? '',
      getValues: () =>
        Array.from({ length: nr }, (_, i) =>
          Array.from({ length: nc }, (_, j) => (data[row - 1 + i] || [])[col - 1 + j] ?? ''),
        ),
      setValue: (v) => {
        rowAt(row)[col - 1] = put(v);
      },
      setValues: (vs) =>
        vs.forEach((r, i) =>
          r.forEach((v, j) => {
            rowAt(row + i)[col - 1 + j] = put(v);
          }),
        ),
      setDataValidation: (rule) => {
        validations[col] = rule;
      },
      getDataValidation: () => {
        const r = validations[col];
        return r
          ? {
              getCriteriaType: () => (r.list ? 'VALUE_IN_LIST' : 'DATE_IS_VALID_DATE'),
              getCriteriaValues: () => (r.list ? [r.list, true] : []),
            }
          : null;
      },
    }),
    _data: () => data,
    _formulas: formulas,
    _validations: validations,
  };
  return sheet;
}

function makeRuntime({ fetch = () => ({ code: 404, body: '' }) } = {}) {
  const sheets = {
    Books: makeSheet('Books', raw.Books),
    Loans: makeSheet('Loans', raw.Loans),
    ToReview: makeSheet('ToReview', raw.ToReview),
    Stats: makeSheet('Stats', [['x']]),
    Authors: makeSheet('Authors', [['Name']]),
    Wishlist: makeSheet('Wishlist', [['Title']]),
  };
  const spreadsheet = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => {
      sheets[n] = makeSheet(n, [[]]);
      sheets[n].getParent = () => spreadsheet;
      return sheets[n];
    },
    deleteSheet: (sh) => {
      delete sheets[sh.getName()];
    },
  };
  Object.values(sheets).forEach((sh) => {
    sh.getParent = () => spreadsheet;
  });
  const props = { WRITE_TOKEN: 'tok', WEBAPP_SECRET: 'sec' };
  const lock = { waitLock() {}, tryLock: () => true, releaseLock() {} };
  const resp = (r) => ({
    getResponseCode: () => r.code,
    getContentText: () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)),
    getContent: () => r.bytes || [],
    getHeaders: () => r.headers || {},
    getAllHeaders: () => r.headers || {},
    getBlob: () => ({ getBytes: () => [1, 2, 3] }),
  });
  const fetched = [];
  const cache = {}; // CacheService
  const triggers = []; // ScriptApp
  // DriveApp: folders and files by id, enough for the cover photos (covers.gs).
  const drive = { folders: {}, files: {}, n: 0 };
  const driveFile = (blob, folder) => {
    const id = 'F' + ++drive.n;
    const f = (drive.files[id] = {
      id,
      name: blob.name,
      type: blob.type,
      bytes: blob.bytes,
      folder,
      sharing: null,
      trashed: false,
    });
    return {
      getId: () => id,
      setSharing: (a, p) => {
        f.sharing = a + ':' + p;
      },
      setTrashed: (v) => {
        f.trashed = v;
      },
    };
  };
  const DriveApp = {
    Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK' },
    Permission: { VIEW: 'VIEW' },
    createFolder: (name) => {
      const id = 'D' + ++drive.n;
      drive.folders[id] = { id, name, trashed: false };
      return DriveApp.getFolderById(id);
    },
    getFolderById: (id) => {
      const d = drive.folders[id];
      if (!d) throw new Error('no folder ' + id);
      return {
        getId: () => id,
        getUrl: () => 'https://drive.google.com/drive/folders/' + id,
        isTrashed: () => d.trashed,
        createFile: (blob) => driveFile(blob, id),
      };
    },
    getFileById: (id) => {
      const f = drive.files[id];
      if (!f) throw new Error('no file ' + id);
      const parents = f.folder ? [f.folder] : [];
      return {
        getId: () => id,
        setTrashed: (v) => {
          f.trashed = v;
        },
        getParents: () => {
          let k = 0;
          return { hasNext: () => k < parents.length, next: () => ({ getId: () => parents[k++] }) };
        },
      };
    },
  };
  const ctx = {
    console,
    DriveApp,
    SpreadsheetApp: {
      openById: () => spreadsheet,
      getUi: () => {
        throw new Error('no ui');
      },
      getActive: () => ({ toast() {} }),
      newDataValidation: () => {
        const rule = {};
        return {
          requireValueInList(v) {
            rule.list = v;
            return this;
          },
          requireDate() {
            rule.date = true;
            return this;
          },
          setAllowInvalid(a) {
            rule.allowInvalid = a;
            return this;
          },
          build: () => rule,
        };
      },
    },
    LockService: { getScriptLock: () => lock, getDocumentLock: () => lock },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props[k] ?? null,
        setProperty: (k, v) => {
          props[k] = v;
        },
        deleteProperty: (k) => {
          delete props[k];
        },
      }),
    },
    ContentService: {
      createTextOutput: (s) => ({
        s,
        getContent() {
          return this.s;
        },
        setMimeType() {
          return this;
        },
      }),
      MimeType: { JSON: 'json' },
    },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (k in cache ? cache[k] : null),
        put: (k, v) => {
          cache[k] = v;
        },
        remove: (k) => {
          delete cache[k];
        },
      }),
    },
    Session: { getScriptTimeZone: () => 'Europe/Rome' },
    Utilities: {
      formatDate: (d, tz, f) =>
        f
          .replace('yyyy', d.getFullYear())
          .replace('MM', String(d.getMonth() + 1).padStart(2, '0'))
          .replace('dd', String(d.getDate()).padStart(2, '0')),
      getUuid: () => 'aaaaaaaa-bbbb-cccc-dddd-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0'),
      base64Decode: (s) => [...Buffer.from(s, 'base64')],
      newBlob: (bytes, type, name) => ({ bytes, type, name }),
      base64EncodeWebSafe: (s) => Buffer.from(s).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      sleep() {},
    },
    UrlFetchApp: {
      fetch: (url) => {
        fetched.push(url);
        return resp(fetch(url));
      },
      fetchAll: (reqs) =>
        reqs.map((r) => {
          fetched.push(r.url);
          return resp(fetch(r.url));
        }),
    },
    // Triggers, kept in `triggers` ({ fn, every } for timers, { fn, on: 'change' }).
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ t, getHandlerFunction: () => t.fn })),
      newTrigger: (fn) => {
        const add = (t) => ({
          create() {
            triggers.push({ fn, ...t });
          },
        });
        return {
          timeBased: () => ({ everyHours: (h) => add({ every: h * 60 }), everyMinutes: (m) => add({ every: m }) }),
          forSpreadsheet: (id) => ({
            onChange: () => add({ on: 'change', id }),
            onEdit: () => add({ on: 'edit', id }),
          }),
        };
      },
      deleteTrigger: (x) => {
        const k = triggers.indexOf(x.t);
        if (k >= 0) triggers.splice(k, 1);
      },
    },
    HtmlService: {
      createHtmlOutput: () => ({
        setWidth() {
          return this;
        },
        setHeight() {
          return this;
        },
      }),
    },
    Logger: { log() {} },
  };
  vm.createContext(ctx);
  const dir = path.join(ROOT, 'apps-script') + '/';
  // Every file of the project, api.gs first, as one script (Apps Script compiles them together).
  const src = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.gs'))
    .sort((a, b) => (b === 'api.gs') - (a === 'api.gs') || a.localeCompare(b))
    .map((f) => fs.readFileSync(dir + f, 'utf8'))
    .join('\n');
  // Top-level const/let are not globals in a vm script, so expose what the tests need.
  vm.runInContext(src + '\n;this.__x = { ACTIONS, SUBJECTS, connectLink_ };', ctx);
  const post = (body) => JSON.parse(ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(body) } }).s);
  // Reads need the token like writes; `anon: true` leaves it out.
  const get = (parameter, anon) =>
    JSON.parse(ctx.doGet({ parameter: anon ? parameter : { token: props.WRITE_TOKEN, ...parameter } }).s);
  const prepare = () => ctx.prepareSheet_(spreadsheet);
  return { ctx, sheets, props, post, get, fetched, prepare, drive, triggers, cache };
}

module.exports = { makeRuntime, assert };
