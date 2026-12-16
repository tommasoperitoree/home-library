// What each person read, is reading and wants to read: the ReadLog and ToRead
// tabs. Part of the project described in api.gs.

// ─────────────────────────────────────────────────────────────────────────
// READING LOG
// ─────────────────────────────────────────────────────────────────────────
// ReadLog: BookID | Reader | Finished. One row per person per book (marking
// it read again moves the date). Names in FAMILY_MEMBERS order everywhere:
// the Settings tab's Family column (settings.gs), or this list without one.
const FAMILY_MEMBERS = ['Papà', 'Mamma', 'Marco', 'Giulia', 'Luca', 'Pietro', 'Elena', 'Davide'];

function parseReadBy_(value) {
  return String(value || '')
    .split(/\s*[,;]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function formatReadBy_(names) {
  const unique = Array.from(new Set(names));
  const rank = (n) => (FAMILY_MEMBERS.indexOf(n) >= 0 ? FAMILY_MEMBERS.indexOf(n) : FAMILY_MEMBERS.length);
  unique.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return unique.join(', ');
}

// ReadLog and ToRead: BookID | Reader | a date (Finished, Added); `c.finished`
// is that date column in both. ReadLog may also have Started: a row with
// Started and no Finished is a book being read now; Finished alone is an old
// read with no known start. New ReadLogs get BookID | Reader | Started | Finished.
// In a request (_request_, api.gs) each log is read once: later calls get the
// same object, and every write here keeps its `values` in step with the sheet.
const PERSON_LOGS = { ReadLog: 'Finished', ToRead: 'Added' };
function _personLog_(ss, name, create) {
  const kept = _request_ && _request_.logs[name];
  if (kept) return kept;
  let sheet = ss.getSheetByName(name);
  if (!sheet && create) {
    sheet = ss.insertSheet(name);
    const head =
      name === 'ReadLog' ? ['BookID', 'Reader', 'Started', 'Finished'] : ['BookID', 'Reader', PERSON_LOGS[name]];
    sheet.getRange(1, 1, 1, head.length).setValues([head]);
    sheet.setFrozenRows(1);
  }
  if (!sheet) return null;
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const log = {
    sheet,
    values,
    c: {
      id: header.indexOf('bookid'),
      reader: header.indexOf('reader'),
      finished: header.indexOf(normalizeHeaderKey(PERSON_LOGS[name])),
      started: header.indexOf('started'),
    },
  };
  if (_request_) _request_.logs[name] = log;
  return log;
}
// A log whose columns just changed is read again.
const _forgetLog_ = (name) => _request_ && delete _request_.logs[name];
const _readLog_ = (ss, create) => _personLog_(ss, 'ReadLog', create);
// The ReadLog with a Started column: an older one gets it just before
// Finished (BookID | Reader | Started | Finished), or at the end.
function _readLogWithStart_(ss) {
  let log = _readLog_(ss, true);
  if (log.c.started < 0) {
    if (log.c.finished >= 0) {
      log.sheet.insertColumnBefore(log.c.finished + 1);
      log.sheet.getRange(1, log.c.finished + 1).setValue('Started');
    } else log.sheet.getRange(1, log.values[0].length + 1).setValue('Started');
    _forgetLog_('ReadLog');
    log = _readLog_(ss, false);
  }
  return log;
}
const _has_ = (v) => isDate_(v) || String(v === null || v === undefined ? '' : v).trim() !== '';
const _isOpen_ = (log, row) =>
  log.c.started >= 0 && _has_(row[log.c.started]) && !(log.c.finished >= 0 && _has_(row[log.c.finished]));

// { BookID: { reader: 'yyyy-mm-dd' or '' } }, the latest date when there are
// two. `col` is the date column; `keep(row)` picks the rows (all by default).
function _byBook_(log, col, keep) {
  const out = {};
  if (!log || log.c.id < 0 || log.c.reader < 0) return out;
  const tz = Session.getScriptTimeZone();
  const c = log.c[col || 'finished'];
  for (let r = 1; r < log.values.length; r++) {
    const row = log.values[r];
    const id = String(row[log.c.id] || '').trim();
    const who = String(row[log.c.reader] || '').trim();
    if (!id || !who || (keep && !keep(row))) continue;
    const f = c >= 0 ? row[c] : '';
    const d = isDate_(f) ? Utilities.formatDate(f, tz, 'yyyy-MM-dd') : '';
    const m = (out[id] = out[id] || {});
    if (!(who in m) || d > m[who]) m[who] = d;
  }
  return out;
}
/** Who read what: { BookID: { reader: 'yyyy-mm-dd' finished, or '' } }. Rows still open don't count. */
const readsByBook_ = (ss) => {
  const log = _readLog_(ss, false);
  return _byBook_(log, 'finished', (row) => !_isOpen_(log, row));
};
/** Each person's Da leggere: { BookID: { reader: 'yyyy-mm-dd' added, or '' } }. */
const toReadByBook_ = (ss) => _byBook_(_personLog_(ss, 'ToRead', false));
/** Each person's Da leggere order, from ToRead's Priority column: { BookID: { reader: n } }, 1 first. */
function toReadOrder_(ss) {
  const out = {};
  const log = _personLog_(ss, 'ToRead', false);
  if (!log || log.c.id < 0 || log.c.reader < 0) return out;
  const c = log.values[0].map(normalizeHeaderKey).indexOf('priority');
  if (c < 0) return out;
  for (let r = 1; r < log.values.length; r++) {
    const row = log.values[r];
    const id = String(row[log.c.id] || '').trim(),
      who = String(row[log.c.reader] || '').trim(),
      n = Number(row[c]);
    if (id && who && n > 0) (out[id] = out[id] || {})[who] = n;
  }
  return out;
}
/** What each person is reading now (ReadLog rows with Started, no Finished): { BookID: { reader: 'yyyy-mm-dd' } }. */
const readingByBook_ = (ss) => {
  const log = _readLog_(ss, false);
  return _byBook_(log, 'started', (row) => _isOpen_(log, row));
};

// Deletes a log's rows of a book (of one reader, or all with reader null);
// `keep(row)`, if given, spares the rows it says yes to. Neighbouring rows go
// in one deleteRows, from the bottom up.
function _deleteFromLog_(log, id, reader, keep) {
  if (!log || log.c.id < 0) return;
  const gone = [];
  for (let r = log.values.length - 1; r >= 1; r--) {
    if (String(log.values[r][log.c.id] || '').trim() !== id) continue;
    if (reader !== null && String(log.values[r][log.c.reader] || '').trim() !== reader) continue;
    if (keep && keep(log.values[r])) continue;
    gone.push(r);
  }
  for (let k = 0; k < gone.length;) {
    let e = k;
    while (e + 1 < gone.length && gone[e + 1] === gone[e] - 1) e++;
    const top = gone[e],
      n = e - k + 1;
    if (n === 1) log.sheet.deleteRow(top + 1);
    else log.sheet.deleteRows(top + 1, n);
    log.values.splice(top, n);
    k = e + 1;
  }
}
/** All of a book's ReadLog rows (reads and reading now). */
const _deleteReads_ = (ss, id, reader) => _deleteFromLog_(_readLog_(ss, false), id, reader);
/** Its finished reads only: "Letto" undone, while a re-read in progress stays. */
const _deleteFinished_ = (ss, id, reader) => {
  const log = _readLog_(ss, false);
  _deleteFromLog_(log, id, reader, (row) => _isOpen_(log, row));
};
/** Its reading-now row only: "Sto leggendo" undone, the past reads stay. */
const _deleteOpen_ = (ss, id, reader) => {
  const log = _readLog_(ss, false);
  _deleteFromLog_(log, id, reader, (row) => !_isOpen_(log, row));
};
const _deleteToRead_ = (ss, id, reader) => _deleteFromLog_(_personLog_(ss, 'ToRead', false), id, reader);

const _asDate_ = (date) => {
  if (date instanceof Date) return date;
  const m = String(date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12) : '';
};
const _dayParam_ = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? v : new Date());

// Appends BookID | Reader | date ('yyyy-mm-dd', '' for none, or a Date) in
// the `col` date column (Finished/Added by default, or 'started').
function _appendToLog_(log, id, reader, date, col) {
  const row = new Array(log.values[0].length).fill('');
  row[log.c.id] = id;
  row[log.c.reader] = reader;
  const c = log.c[col || 'finished'];
  if (c >= 0) row[c] = _asDate_(date);
  log.sheet.appendRow(cellRow_(row));
  log.values.push(row);
}
// Sets a date cell of log row index r (`col`: 'finished' or 'started').
function _setLogDate_(log, r, col, date) {
  const v = _asDate_(date);
  log.sheet.getRange(r + 1, log.c[col] + 1).setValue(v);
  log.values[r][log.c[col]] = v;
}
// The member's open row for the book (Started, no Finished), or -1.
function _openRow_(log, id, reader) {
  for (let r = log.values.length - 1; r >= 1; r--) {
    const row = log.values[r];
    if (
      String(row[log.c.id] || '').trim() === id &&
      String(row[log.c.reader] || '').trim() === reader &&
      _isOpen_(log, row)
    )
      return r;
  }
  return -1;
}

// { id/row/title, member, read (default true), date: 'yyyy-mm-dd' (default today) }
// Finishing a book being read closes its ReadLog row (Started stays);
// otherwise a row with Finished only is added. Earlier reads are kept, so a
// re-read is a second row. read:false removes the finished reads.
function handleSetRead(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const id = _ensureBookId_(t, i);
    const rbC = t.col('readby');
    if (!id) {
      // Before prepareSheet: no BookID column, ReadBy holds the names (no dates).
      if (rbC < 0) return jsonResponse({ error: 'Books sheet missing BookID and ReadBy columns' });
      const names = parseReadBy_(t.values[i][rbC]).filter((n) => n !== member);
      if (p.read !== false) names.push(member);
      t.sheet.getRange(i + 1, rbC + 1).setValue(formatReadBy_(names));
      const old = _bookAt_(ss, i + 1);
      return jsonResponse({ ok: true, row: i + 1, book: old, readBy: old.rb || [] });
    }
    // Reading is per work (editions.gs): finished, it leaves their Da leggere on
    // every edition; "Letto" undone takes away their finished reads of every edition.
    const work = _workIdsOf_(t, i);
    if (p.read !== false) {
      const log = _readLog_(ss, true);
      const open = _openRow_(log, id, member);
      if (open > 0) _setLogDate_(log, open, 'finished', _dayParam_(p.date));
      else _appendToLog_(log, id, member, _dayParam_(p.date));
      work.forEach((x) => _deleteToRead_(ss, x, member)); // finished: off their Da leggere
    } else work.forEach((x) => _deleteFinished_(ss, x, member));
    // A name left in the old ReadBy column would bring the book back as read.
    if (rbC >= 0 && p.read === false)
      t.sheet
        .getRange(i + 1, rbC + 1)
        .setValue(formatReadBy_(parseReadBy_(t.values[i][rbC]).filter((n) => n !== member)));
    const book = _bookAt_(ss, i + 1);
    const books = _otherEditions_(ss, t, i);
    return jsonResponse(
      Object.assign({ ok: true, row: i + 1, book, readBy: book.rb || [] }, books.length ? { books } : {}),
    );
  });
}

// { id/row/title, member, on (default true) }: the book in or out of the
// member's Da leggere.
function handleSetToRead(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const id = _ensureBookId_(t, i);
    if (!id) return jsonResponse({ error: "Prepara il foglio per l'app prima (serve la colonna BookID)" });
    // Already on their list as another edition of the same work: nothing to add.
    const others = _workIdsOf_(t, i).filter((x) => x !== id);
    const log = _personLog_(ss, 'ToRead', false);
    const listed = (x) =>
      !!log &&
      log.values.some(
        (row, r) =>
          r > 0 && String(row[log.c.id] || '').trim() === x && String(row[log.c.reader] || '').trim() === member,
      );
    if (p.on !== false && others.some(listed)) return _bookResponse_(ss, i + 1);
    _deleteToRead_(ss, id, member);
    if (p.on !== false) _appendToLog_(_personLog_(ss, 'ToRead', true), id, member, new Date());
    return _bookResponse_(ss, i + 1);
  });
}

// { member, ids: [BookID, …] }: the member's Da leggere in this order. ToRead
// gets a Priority column (1 first); their rows not in `ids` lose their number
// and come after, oldest first, like a book just added.
function handleSetToReadOrder(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  const ids = (Array.isArray(p.ids) ? p.ids : []).map((x) => String(x || '').trim());
  return withLock_(() => {
    const log = _personLog_(ss, 'ToRead', false);
    if (!log || log.c.id < 0 || log.c.reader < 0) return jsonResponse({ ok: true, order: {} });
    let c = log.values[0].map(normalizeHeaderKey).indexOf('priority');
    if (c < 0) {
      c = log.values[0].length;
      log.sheet.getRange(1, c + 1).setValue('Priority');
    }
    const order = {};
    const col = log.values.slice(1).map((row) => {
      if (String(row[log.c.reader] || '').trim() !== member) return [c < row.length ? row[c] : ''];
      const id = String(row[log.c.id] || '').trim(),
        k = ids.indexOf(id);
      if (k >= 0) order[id] = k + 1;
      return [k >= 0 ? k + 1 : ''];
    });
    if (col.length) log.sheet.getRange(2, c + 1, col.length, 1).setValues(col);
    log.values.forEach((row, r) => {
      if (r) row[c] = col[r - 1][0];
      else if (!row[c]) row[c] = 'Priority';
    });
    return jsonResponse({ ok: true, order });
  });
}

// { id/row/title, member, on (default true), date: 'yyyy-mm-dd' (default today) }:
// the member starts reading the book (a ReadLog row with Started and no
// Finished), moves the start to another day if already reading it, or stops
// (on: false: that row goes). Starting takes it off their Da leggere.
function handleSetReading(ss, p) {
  const member = String(p.member || '').trim();
  if (!member) return jsonResponse({ error: 'member is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _needBookIndex_(t, p);
    const id = _ensureBookId_(t, i);
    if (!id) return jsonResponse({ error: "Prepara il foglio per l'app prima (serve la colonna BookID)" });
    if (p.on === false) _deleteOpen_(ss, id, member);
    else {
      const log = _readLogWithStart_(ss);
      const open = _openRow_(log, id, member);
      if (open > 0) _setLogDate_(log, open, 'started', _dayParam_(p.date));
      else _appendToLog_(log, id, member, _dayParam_(p.date), 'started');
      // Off their Da leggere, whichever edition of the work is on it (editions.gs).
      _workIdsOf_(t, i).forEach((x) => _deleteToRead_(ss, x, member));
    }
    const books = p.on === false ? [] : _otherEditions_(ss, t, i);
    return _bookResponse_(ss, i + 1, books.length ? { books } : undefined);
  });
}
