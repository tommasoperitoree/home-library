// Editions of one book (F8): each edition keeps its own Books row and BookID
// (its ISBN, cover, publisher, year, shelves, copies, loans, holders). Editions
// in the same language are linked into a work by the Books column "Edition Of",
// which holds the BookID of the work's main edition (empty for the main and
// for a book not linked). Translations are never linked: series and the Lingua
// filter are per language. Nothing is linked unless a person confirms it.
// The same rules are in js/rules.js (tests/parity.test.js). Part of the
// project described in api.gs.

// ─────────────────────────────────────────────────────────────────────────
// THE SAME WORK
// ─────────────────────────────────────────────────────────────────────────
// Two books (compact format) that may be editions of one work: the same
// language, the same authors (one person, however spelled), the same main
// title (before the first ". ", accents and a leading article aside) and
// different ISBNs; never a book lent to us or one no longer in the house, and
// never two different volume numbers of a series. Like workKey / sameWork in
// js/rules.js: keep the two the same.
function workKey_(b) {
  if (!b || b.g || splitShelves_(b.f).indexOf(NOT_OURS) >= 0) return '';
  const fold = (s) =>
    String(s === null || s === undefined ? '' : s)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  const main = fold(String(b.t || '').split('. ')[0])
    .replace(/^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las)\s+|^(l|un|dell|nell|all)['’]\s*/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const who = String(b.a || '')
    .split(/\s*[,;]\s*/)
    .map((n) => fold(n).replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .sort()
    .join('+');
  if (!main || !who) return '';
  return (b.lang || 'Italian') + '|' + who + '|' + main;
}
function sameWork_(a, b) {
  const k = workKey_(a);
  if (!k || k !== workKey_(b)) return false;
  const ia = isbnKey_(a.isbn),
    ib = isbnKey_(b.isbn);
  if (!ia || !ib || ia === ib) return false;
  const sa = String(a.so === null || a.so === undefined ? '' : a.so).trim(),
    sb = String(b.so === null || b.so === undefined ? '' : b.so).trim();
  return !(sa && sb && sa !== sb);
}

// ─────────────────────────────────────────────────────────────────────────
// THE WORK OF A ROW
// ─────────────────────────────────────────────────────────────────────────

const EDITION_OF = 'Edition Of';
const _bookIdAt_ = (t, i) => String(_cellAt_(t, i, 'bookid') || '').trim();
const _eoAt_ = (t, i) => String(_cellAt_(t, i, 'editionof') || '').trim();
function _idIndex_(t, id) {
  const c = t.col('bookid');
  if (!id || c < 0) return -1;
  for (let i = 1; i < t.values.length; i++) if (String(t.values[i][c] || '').trim() === id) return i;
  return -1;
}
// The BookID of row i's main edition: its own, or the one Edition Of points
// at, followed (an Edition Of typed by hand may point at another edition).
function _mainOf_(t, i) {
  let id = _bookIdAt_(t, i),
    eo = _eoAt_(t, i);
  for (let n = 0; eo && eo !== id && n < 5; n++) {
    const k = _idIndex_(t, eo);
    if (k < 0) break;
    id = eo;
    eo = _eoAt_(t, k);
  }
  return id;
}
// Row indexes of the work whose main edition is `main`, the main first.
function _workIdx_(t, main) {
  if (!main) return [];
  const out = [];
  for (let i = 1; i < t.values.length; i++) {
    const id = _bookIdAt_(t, i);
    if (id === main) out.unshift(i);
    else if (id && _mainOf_(t, i) === main) out.push(i);
  }
  return out;
}
// The BookIDs of every edition of row i's work (only its own when it has none).
function _workIdsOf_(t, i) {
  if (t.col('editionof') < 0) return [_bookIdAt_(t, i)].filter(Boolean);
  return _workIdx_(t, _mainOf_(t, i))
    .map((k) => _bookIdAt_(t, k))
    .filter(Boolean);
}
// The editions left of a work: the lowest BookID becomes the main, the others
// point at it; one alone is no work any more.
function _repointWork_(t, rows) {
  if (!rows.length) return;
  const sorted = rows.slice().sort((a, b) => _bookNum_(_bookIdAt_(t, a)) - _bookNum_(_bookIdAt_(t, b)) || a - b);
  const main = _bookIdAt_(t, sorted[0]);
  sorted.forEach((k, n) => {
    const want = n && sorted.length > 1 ? main : '';
    if (_eoAt_(t, k) !== want) _setCell_(t, k, 'editionof', want);
  });
}
const _langAt_ = (t, i) => normalizeLanguage(String(_cellAt_(t, i, 'language') || '').trim()) || 'Italian';
const _lentToUsAt_ = (t, i) => normalizeFormats_(_cellAt_(t, i, 'format')).indexOf(NOT_OURS) >= 0;
// Why row j can't join row i's work, or ''.
function _cantLink_(t, i, j) {
  if (_bookIdAt_(t, i) === _bookIdAt_(t, j)) return "Un libro non può essere un'edizione di sé stesso";
  if (_lentToUsAt_(t, i) || _lentToUsAt_(t, j)) return 'Un libro prestato da altri non si collega ad altre edizioni';
  if (_langAt_(t, i) !== _langAt_(t, j)) return 'Le traduzioni non si collegano: serve la stessa lingua';
  return '';
}

// The books of the work of `main` (or the rows given), in the compact format, read again.
function _workBooks_(ss, rows) {
  return rows.map((k) => _bookAt_(ss, k + 1)).filter(Boolean);
}
// The other editions of row i's work, as the app needs them after a change
// that touched them too; nothing when it has none.
function _otherEditions_(ss, t, i) {
  if (t.col('editionof') < 0) return [];
  const rows = _workIdx_(t, _mainOf_(t, i)).filter((k) => k !== i);
  return _workBooks_(ss, rows);
}

// ─────────────────────────────────────────────────────────────────────────
// LINKING
// ─────────────────────────────────────────────────────────────────────────

// { main, other }: BookIDs. `other`, with every edition already linked to it,
// joins the work of `main` (or of the main edition `main` belongs to). Refused
// for a book with itself, a book lent to us, or two languages.
function handleLinkEditions(ss, p) {
  const a = String(p.main || '').trim(),
    b = String(p.other || '').trim();
  if (!a || !b) return jsonResponse({ error: 'main and other are required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _idIndex_(t, a),
      j = _idIndex_(t, b);
    if (i < 0 || j < 0) return jsonResponse({ error: 'book not found: ' + (i < 0 ? a : b) });
    const why = _cantLink_(t, i, j);
    if (why) return jsonResponse({ error: why });
    _ensureColumn_(t, EDITION_OF);
    const main = _mainOf_(t, i),
      from = _mainOf_(t, j);
    if (main !== from) {
      _workIdx_(t, from).forEach((k) => _setCell_(t, k, 'editionof', main));
      const m = _idIndex_(t, main);
      if (_eoAt_(t, m)) _setCell_(t, m, 'editionof', '');
    }
    const rows = _workIdx_(t, main);
    const books = _workBooks_(ss, rows);
    return jsonResponse({ ok: true, row: rows[0] + 1, book: books[0], books });
  });
}

// { id }: that edition leaves its work. When it was the main one, the lowest
// BookID left becomes the main and the others point at it.
function handleUnlinkEdition(ss, p) {
  const id = String(p.id || '').trim();
  if (!id) return jsonResponse({ error: 'id is required' });
  return withLock_(() => {
    const t = _booksTable_(ss);
    const i = _idIndex_(t, id);
    if (i < 0) return jsonResponse({ error: 'book not found: ' + id });
    if (t.col('editionof') < 0) return _bookResponse_(ss, i + 1);
    const rest = _workIdx_(t, _mainOf_(t, i)).filter((k) => k !== i);
    if (_eoAt_(t, i)) _setCell_(t, i, 'editionof', '');
    _repointWork_(t, rest);
    return _bookResponse_(ss, i + 1, { books: _workBooks_(ss, rest) });
  });
}

// Before a row is deleted: if it's a work's main edition, the others get a new one.
function _beforeDeleteEdition_(t, i) {
  if (t.col('editionof') < 0) return [];
  const rest = _workIdx_(t, _mainOf_(t, i)).filter((k) => k !== i);
  _repointWork_(t, rest);
  return rest.map((k) => _bookIdAt_(t, k));
}

// ─────────────────────────────────────────────────────────────────────────
// "SONO LIBRI DIVERSI"
// ─────────────────────────────────────────────────────────────────────────
// Pairs a person said are different books, kept in the script property
// EDITIONS_APART and sent with the library, so no phone asks about them again.

function _apartPairs_() {
  try {
    const v = JSON.parse(PropertiesService.getScriptProperties().getProperty('EDITIONS_APART') || '[]');
    return Array.isArray(v) ? v.filter((x) => Array.isArray(x) && x.length === 2) : [];
  } catch (e) {
    return [];
  }
}
// { a, b }: BookIDs.
function handleKeepApart(ss, p) {
  const pair = [String(p.a || '').trim(), String(p.b || '').trim()].sort();
  if (!pair[0] || pair[0] === pair[1]) return jsonResponse({ error: 'two BookIDs are needed' });
  return withLock_(() => {
    const list = _apartPairs_();
    if (!list.some((x) => x[0] === pair[0] && x[1] === pair[1])) list.push(pair);
    PropertiesService.getScriptProperties().setProperty('EDITIONS_APART', JSON.stringify(list));
    return jsonResponse({ ok: true, apart: list });
  });
}

// ─────────────────────────────────────────────────────────────────────────
// SCANNING ANOTHER EDITION
// ─────────────────────────────────────────────────────────────────────────

// The book (compact format) a catalogue's `info` for `isbn` may be another
// edition of: the main edition shown for its work, or null.
function otherEditionOf_(ss, isbn, info) {
  if (!info || !info.title) return null;
  const lang = normalizeLanguage(info.language || '') || 'Italian';
  const found = {
    t: tidyTitle_(info.title),
    a: info.author ? tidyAuthor_(info.author) : '',
    isbn: isbn,
    ...(lang !== 'Italian' ? { lang } : {}),
  };
  const books = parseBooks(ss.getSheetByName('Books'));
  const hit = books.filter((b) => sameWork_(found, b))[0];
  if (!hit) return null;
  const main = hit.eo || hit.id;
  return books.filter((b) => b.id === main)[0] || hit;
}
