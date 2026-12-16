// The family's wishlist: books we'd like to buy, in the Wishlist sheet.
//
//   WishID | Title | Author | ISBN | Cover URL | Link | RequestedBy | Added | Notes
//
// One shared list; RequestedBy says who asked for each book. The sheet is
// made, and any of these columns missing from an older Wishlist added, on the
// first write. A book that reaches Books (typed in, or scanned with its ISBN)
// leaves the list.
//
// Amazon has no free catalogue API, and reading its product pages is against
// its terms (and they often answer Apps Script with a CAPTCHA), so a pasted
// Amazon link is read only for its ASIN: for a printed book that is its
// ISBN-10, and the usual catalogues (lookupIsbn_, enrich.gs) fill in the
// rest. A Kindle-only ASIN (B0…) has no ISBN: the title comes from the words
// Amazon shares before the link, otherwise the person types it in.

const WISH_HEADERS = ['WishID', 'Title', 'Author', 'ISBN', 'Cover URL', 'Link', 'RequestedBy', 'Added', 'Notes'];

// Compact format for the app (js/api.js wishFromApi):
//   { w: WishID, t: title, a: author, isbn, cover, link, by: requested by, added: 'yyyy-mm-dd', notes }
// A row typed into the sheet by hand without a WishID gets 'row:<n>' as its id.
function parseWishlist_(ss) {
  const sheet = ss.getSheetByName('Wishlist');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const get = (row, k) => (header.indexOf(k) >= 0 ? row[header.indexOf(k)] : '');
  const str = (v) => String(v === null || v === undefined ? '' : v).trim();
  const tz = Session.getScriptTimeZone();
  const out = [];
  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const t = str(get(row, 'title'));
    if (!t) continue;
    const added = get(row, 'added');
    const w = { w: str(get(row, 'wishid')) || 'row:' + (r + 1), t };
    const fields = {
      a: str(get(row, 'author')),
      isbn: str(get(row, 'isbn')).replace(/\.0$/, ''),
      cover: str(get(row, 'coverurl')),
      link: str(get(row, 'link')),
      by: str(get(row, 'requestedby')),
      added: isDate_(added) ? Utilities.formatDate(added, tz, 'yyyy-MM-dd') : '',
      notes: str(get(row, 'notes')),
    };
    for (const k in fields) if (fields[k]) w[k] = fields[k];
    out.push(w);
  }
  return out;
}

// The Wishlist sheet with every WISH_HEADERS column, made when there's none.
// Caller holds the lock.
function _wishTable_(ss) {
  let sheet = ss.getSheetByName('Wishlist');
  if (!sheet) {
    sheet = ss.insertSheet('Wishlist');
    sheet.getRange(1, 1, 1, WISH_HEADERS.length).setValues([WISH_HEADERS]);
    sheet.setFrozenRows(1);
  }
  const t = { sheet, values: sheet.getDataRange().getValues() };
  t.header = t.values[0].map(normalizeHeaderKey);
  // An empty first row (a sheet made by hand and never filled in) is just padding.
  if (t.header.every((h) => !h)) t.header = [];
  for (const name of WISH_HEADERS) {
    const k = normalizeHeaderKey(name);
    if (t.header.indexOf(k) >= 0) continue;
    const c = t.header.length;
    sheet.getRange(1, c + 1).setValue(name);
    t.header.push(k);
  }
  t.col = (k) => t.header.indexOf(k);
  return t;
}

// Row index (0-based, in t.values) of a wish: by WishID, or 'row:<n>' with the
// title as a check (row numbers shift when rows are deleted). -1 if gone.
function _wishIndex_(t, id, title) {
  id = String(id || '').trim();
  const m = id.match(/^row:(\d+)$/);
  if (m) {
    const i = Number(m[1]) - 1;
    const row = t.values[i];
    if (row && t.col('wishid') >= 0 && String(row[t.col('wishid')] || '').trim()) return -1;
    return row && i >= 1 && String(row[t.col('title')] || '').trim() === String(title || '').trim() ? i : -1;
  }
  if (!id) return -1;
  for (let i = 1; i < t.values.length; i++) if (String(t.values[i][t.col('wishid')] || '').trim() === id) return i;
  return -1;
}

// W0001, W0002…; never reused, like BookIDs (WISHID_MAX remembers the highest).
function _nextWishId_(t) {
  const props = PropertiesService.getScriptProperties();
  let n = Number(props.getProperty('WISHID_MAX')) || 0;
  for (let i = 1; i < t.values.length; i++) {
    const m = String(t.values[i][t.col('wishid')] || '').match(/^W(\d+)$/);
    if (m) n = Math.max(n, Number(m[1]));
  }
  props.setProperty('WISHID_MAX', String(n + 1));
  return 'W' + String(n + 1).padStart(4, '0');
}

// A wish as the app gets it, read again from the sheet.
const _wishById_ = (ss, id) => parseWishlist_(ss).filter((w) => w.w === id)[0] || null;
const _idAt_ = (t, i) => String(t.values[i][t.col('wishid')] || '').trim() || 'row:' + (i + 1);

// The same book: the same ISBN, or no ISBN and the same title and author.
function _sameWish_(t, i, isbn, title, author) {
  const row = t.values[i];
  const key = isbnKey_(isbn);
  const theirs = isbnKey_(row[t.col('isbn')]);
  if (key || theirs) return !!key && key === theirs;
  const fold = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/[^a-z0-9à-ÿ]+/g, ' ')
      .trim();
  return fold(row[t.col('title')]) === fold(title) && fold(row[t.col('author')]) === fold(author);
}

// { wishId?, title, author, isbn, cover, link, requestedBy, notes }. With
// wishId the wish is changed; otherwise added, unless it's already on the
// list (the same book, or the same Amazon link): then that one comes back,
// with duplicate: true, or, if it was only "Da Amazon (…)" waiting for its
// title, it gets this title (filled: true).
const PLACEHOLDER_TITLE = /^Da Amazon \(/;
function handleSaveWish(ss, p) {
  return jsonResponse(saveWish_(ss, p));
}

// The same, for the app and the iOS Shortcut: a plain object out.
function saveWish_(ss, p) {
  const title = tidyTitle_(String(p.title || '').trim());
  if (!title) return { error: 'Serve almeno il titolo' };
  const isbn = String(p.isbn || '')
    .replace(/[^0-9Xx]/g, '')
    .toUpperCase();
  const link = _cleanLink_(p.link);
  const fields = {
    title,
    author: tidyAuthor_(p.author), // api.gs
    isbn: isbn ? isbnKey_(isbn) : '',
    coverurl: String(p.cover || '').trim(),
    link,
    requestedby: String(p.requestedBy || '').trim(),
    notes: String(p.notes || '').trim(),
  };
  return withLock_(() => {
    const t = _wishTable_(ss);
    let i = -1;
    if (p.wishId) {
      i = _wishIndex_(t, p.wishId, p.oldTitle || title);
      if (i < 0) return { error: 'wish not found' };
    } else {
      for (let k = 1; k < t.values.length; k++) {
        const theirs = String(t.values[k][t.col('title')] || '').trim();
        const sameLink = !!link && _cleanLink_(t.values[k][t.col('link')]) === link;
        if (!theirs || !(sameLink || _sameWish_(t, k, isbn, title, fields.author))) continue;
        if (!PLACEHOLDER_TITLE.test(theirs) || PLACEHOLDER_TITLE.test(title))
          return { ok: true, duplicate: true, wish: _wishById_(ss, _idAt_(t, k)) };
        // Shared again, now with its title: fill in what was missing, keep the rest.
        for (const f in fields) if (fields[f] === '' && f !== 'notes') delete fields[f];
        fields.notes = '';
        i = k;
        p = Object.assign({}, p, { filled: true });
        break;
      }
    }
    if (i >= 0) {
      fields.wishid = String(t.values[i][t.col('wishid')] || '').trim() || _nextWishId_(t);
      for (const k in fields) t.sheet.getRange(i + 1, t.col(k) + 1).setValue(cellText_(fields[k]));
      return p.filled
        ? { ok: true, filled: true, wish: _wishById_(ss, fields.wishid) }
        : { ok: true, wish: _wishById_(ss, fields.wishid) };
    }
    fields.wishid = _nextWishId_(t);
    fields.added = new Date();
    const row = new Array(t.header.length).fill('');
    for (const k in fields) if (fields[k] !== '') row[t.col(k)] = fields[k];
    t.sheet.appendRow(cellRow_(row));
    return { ok: true, wish: _wishById_(ss, fields.wishid) };
  });
}

// { wishId, title }: off the list (not wanted any more).
function handleRemoveWish(ss, p) {
  return withLock_(() => {
    const sheet = ss.getSheetByName('Wishlist');
    if (!sheet) return jsonResponse({ ok: true, removed: 0 });
    const t = _wishTable_(ss);
    const i = _wishIndex_(t, p.wishId, p.title);
    if (i < 0) return jsonResponse({ ok: true, removed: 0 });
    const id = _idAt_(t, i);
    sheet.deleteRow(i + 1);
    return jsonResponse({ ok: true, removed: 1, wishGone: [id] });
  });
}

// After a book reaches Books: the wish it came from (wishId) and any wish
// with its ISBN leave the list. Returns the ids removed. Caller holds the lock.
function _dropWishes_(ss, wishId, isbn) {
  const sheet = ss.getSheetByName('Wishlist');
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getDataRange().getValues();
  const header = values[0].map(normalizeHeaderKey);
  const cId = header.indexOf('wishid'),
    cIsbn = header.indexOf('isbn');
  const key = isbnKey_(isbn);
  const byRow = String(wishId || '').match(/^row:(\d+)$/);
  const gone = [];
  for (let r = values.length - 1; r >= 1; r--) {
    const id = cId >= 0 ? String(values[r][cId] || '').trim() : '';
    const hit =
      (wishId && (id === wishId || (byRow && !id && Number(byRow[1]) === r + 1))) ||
      (key && cIsbn >= 0 && isbnKey_(values[r][cIsbn]) === key);
    if (!hit) continue;
    sheet.deleteRow(r + 1);
    gone.push(id || 'row:' + (r + 1));
  }
  return gone;
}

// ─────────────────────────────────────────────────────────────────────────
// AMAZON LINKS
// ─────────────────────────────────────────────────────────────────────────

// Only Amazon's own hosts are ever fetched: this must not become a way to
// make the script fetch anything else.
const AMAZON_HOST =
  /^(?:www\.|smile\.|m\.)?amazon\.(?:it|com|co\.uk|de|fr|es|nl|ca|com\.au|co\.jp|in|com\.br|com\.mx|se|pl|com\.be)$/i;
const AMAZON_SHORT = /^(?:amzn\.(?:eu|to|com|asia)|a\.co)$/i;
const _hostOf_ = (url) => {
  const m = String(url || '').match(/^https?:\/\/([^/?#:]+)/i);
  return m ? m[1].toLowerCase() : '';
};
const isAmazonUrl_ = (url) => AMAZON_HOST.test(_hostOf_(url)) || AMAZON_SHORT.test(_hostOf_(url));

// The ASIN in an Amazon product link, or ''.
function asinOf_(url) {
  if (!AMAZON_HOST.test(_hostOf_(url))) return '';
  const m = String(url).match(
    /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN|o\/ASIN|d)\/([A-Z0-9]{10})(?=[/?#]|$)/i,
  );
  return m ? m[1].toUpperCase() : '';
}

// An ASIN that is a valid ISBN-10 (printed books), as ISBN-13; else ''.
function isbnFromAsin_(asin) {
  if (!/^\d{9}[\dX]$/.test(asin || '')) return '';
  let s = 0;
  for (let i = 0; i < 10; i++) s += (10 - i) * (asin[i] === 'X' ? 10 : Number(asin[i]));
  return s % 11 === 0 ? isbnKey_(asin) : '';
}

// A link worth keeping: Amazon's canonical /dp/ASIN form, or any http(s) link as given.
function _cleanLink_(raw) {
  const url = String(raw || '').trim();
  if (!/^https?:\/\//i.test(url)) return '';
  const asin = asinOf_(url);
  return asin ? 'https://' + _hostOf_(url).replace(/^(?:smile|m)\./, 'www.') + '/dp/' + asin : url;
}

// Follows a short link (amzn.eu/d/…, a.co/…) to the product page, one hop at
// a time so every hop can be checked. '' when it doesn't lead to Amazon.
function _resolveAmazon_(url) {
  for (let hop = 0; hop < 5; hop++) {
    if (!isAmazonUrl_(url)) return '';
    if (asinOf_(url)) return url;
    let r;
    try {
      r = UrlFetchApp.fetch(url, {
        followRedirects: false,
        muteHttpExceptions: true,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
    } catch (e) {
      return '';
    }
    const h = r.getHeaders() || {};
    const next = h.Location || h.location;
    if (!next) return AMAZON_HOST.test(_hostOf_(url)) ? url : '';
    url = /^https?:/i.test(next) ? next : 'https://' + _hostOf_(url) + (next.charAt(0) === '/' ? '' : '/') + next;
  }
  return '';
}

// The words Amazon puts before the link when a product is shared, which are
// the only place the title is for a Kindle edition (no ISBN):
//   "Il nome della rosa : Eco, Umberto: Amazon.it: Libri https://…"
//   "Un libro eBook : Rossi, Mario: Amazon.it: Kindle Store https://…"
//   "Amazon.it: Il nome della rosa - Eco, Umberto - Libri https://…"
//   "Il nome della rosa di Umberto Eco https://…"
// → { title, author } or null when the words are just an invitation
// ("Dai un'occhiata a questo prodotto su Amazon").
function titleFromShared_(raw) {
  const s = String(raw || '');
  let at = s.search(/https?:\/\//i);
  if (at < 0) at = s.search(/\b(?:amzn|amazon)\.[a-z.]+\//i); // a link without https://
  let t = (at < 0 ? '' : s.slice(0, at)).replace(/\s+/g, ' ').trim();
  if (!t) return null;
  t = t
    .replace(/^amazon\.[a-z.]+\s*:\s*/i, '') // "Amazon.it: X - Y - Libri"
    .replace(/\s*[:\-–]\s*amazon\.[a-z.]+\b.*$/i, '') // "X : Y: Amazon.it: Libri"
    .replace(/\s+-\s+(?:libri|kindle store|ebook kindle)\s*$/i, '')
    .replace(/[\s:,\-–]+$/, '')
    .trim();
  if (!t || /occhiata|check (?:this |it )?out|look at|guarda (?:questo|qui)|condivis|shared|^amazon\b|scopri/i.test(t))
    return null;
  let parts = t.split(/\s+:\s+/);
  if (parts.length === 1 && /^.+\s+-\s+[^-]+,\s*[^-]+$/.test(t)) parts = t.split(/\s+-\s+/); // "Title - Eco, Umberto"
  let title = parts[0],
    author = parts.length > 1 ? parts.slice(1).join(' ') : '';
  if (!author) {
    const m = title.match(/^(.+?)\s+di\s+([A-ZÀ-Ý][^\s,]+(?:\s+[A-ZÀ-Ý][^\s,]+){0,3})$/);
    if (m) {
      title = m[1];
      author = m[2];
    }
  }
  title = title
    .replace(/\s+(?:e-?book(?:\s+kindle)?|edizione kindle|kindle edition)\s*$/i, '')
    .replace(/\s*\((?:italian|english) edition\)\s*$/i, '')
    .trim();
  const one = author.match(/^([^,]+),\s*([^,]+)$/); // "Eco, Umberto" → "Umberto Eco"
  if (one) author = one[2].trim() + ' ' + one[1].trim();
  if (title.length < 2) return null;
  return { title: tidyTitle_(title), author: tidyAuthor_(author) };
}

// GET ?action=amazon&url=…: what a pasted Amazon link points at.
//   { ok, link, asin, isbn, info }  info: lookupIsbn_'s, or the shared text's
//   { title, author, coverUrl: '' }, or null when nothing could be read.
function amazonLookup_(raw) {
  const pasted = String(raw || '').match(/https?:\/\/\S+/);
  if (!pasted || !isAmazonUrl_(pasted[0])) return { error: 'Non è un link di Amazon' };
  const url = _resolveAmazon_(pasted[0].replace(/[).,;]+$/, ''));
  const asin = asinOf_(url);
  if (!asin)
    return {
      error:
        'In questo link non trovo un prodotto di Amazon: aprilo nel browser e copia il link lungo (quello con /dp/), o cerca il libro per titolo',
    };
  const link = _cleanLink_(url);
  const isbn = isbnFromAsin_(asin);
  if (isbn) {
    const info = lookupIsbn_(isbn); // enrich.gs
    if (info) return { ok: true, link, asin, isbn, info };
  }
  // No ISBN (a Kindle edition) or no catalogue knows it: the title Amazon wrote in the shared text, if any,
  // with the author and cover the catalogues give for that title.
  const said = titleFromShared_(raw);
  return { ok: true, link, asin, isbn, info: said ? _completeByTitle_(said) : null };
}

// { title, author } from the shared text → { title, author, coverUrl }: the
// author from a Google Books title search when the text had none, the cover
// from the usual searches (findCoverForBook_, covers.gs). Best effort: what
// can't be found stays empty.
function _completeByTitle_(said) {
  let author = said.author || '';
  if (!author) {
    const title = String(said.title)
      .split(/[.:;(]/)[0]
      .trim();
    const g = parseJson_(
      fetchAllSafe_([
        { url: googleBooksUrl_('intitle:' + title, 'items(volumeInfo(title,authors))'), muteHttpExceptions: true },
      ])[0],
    );
    const hit = ((g && g.items) || [])
      .map((it) => it.volumeInfo || {})
      .find((v) => (v.authors || []).length && sameBook_({ title: said.title }, v.title, v.authors));
    if (hit) author = tidyAuthor_(hit.authors.join(', '));
  }
  let coverUrl;
  try {
    coverUrl = findCoverForBook_({ title: said.title, author }) || '';
  } catch (e) {
    coverUrl = '';
  }
  return { title: said.title, author, coverUrl };
}

// ─────────────────────────────────────────────────────────────────────────
// THE iOS SHORTCUT: Share → Da comprare
// ─────────────────────────────────────────────────────────────────────────

/**
 * A link shared from the Amazon app (or Safari) through the "Da comprare"
 * Shortcut. Params: secret, action 'wish', url (the shared link, or the
 * shared text with a link in it), by (who would like it; optional). Answers
 * { ok, message } for the Shortcut to show.
 */
function _handleWishShortcut(params) {
  const shared = String(params.url || params.text || '').trim();
  if (!shared)
    return jsonResponse({ ok: false, message: "Nessun link ricevuto: condividi il libro dall'app di Amazon." });
  const r = amazonLookup_(shared);
  if (r.error) return jsonResponse({ ok: false, message: r.error });
  const info = r.info || {};
  const by = String(params.by || '').trim();
  const ss = openLibrary_();
  // Nothing says which book it is (a Kindle edition shared without its title):
  // the row keeps the link, the title is fixed later in the app.
  const title = info.title || 'Da Amazon (' + r.asin + ')';
  const saved = saveWish_(ss, {
    title,
    author: info.author || '',
    isbn: r.isbn || '',
    cover: info.coverUrl || '',
    link: r.link,
    requestedBy: FAMILY_MEMBERS.indexOf(by) >= 0 ? by : '',
    notes: info.title ? '' : 'Titolo da completare',
  });
  if (saved.error) return jsonResponse({ ok: false, message: saved.error });
  const name = '«' + saved.wish.t + '»';
  if (saved.filled)
    return jsonResponse({
      ok: true,
      wish: saved.wish,
      message: '✓ ' + name + ': titolo aggiunto al libro da comprare',
    });
  if (saved.duplicate)
    return jsonResponse({ ok: true, duplicate: true, message: name + ' è già nella lista dei libri da comprare' });
  const owned = r.isbn ? _findBooksByIsbn_(ss, r.isbn).length > 0 : false;
  return jsonResponse({
    ok: true,
    wish: saved.wish,
    message: info.title
      ? '✓ ' + name + ' tra i libri da comprare' + (owned ? " (attenzione: ce l'abbiamo già)" : '')
      : "✓ Aggiunto con il link: Amazon non mi dice il titolo, scrivilo nell'app (Da comprare)",
  });
}
