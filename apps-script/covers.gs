// Covers: one search shared by every path that adds a book (the app's
// scanner and lookup in api.gs, the enrichment trigger in enrich.gs, the iOS
// Shortcut), and the backfill that walks the Books sheet filling in what's
// missing: Cover URL, Subjects (subjects.gs) and BookID.
//
// Sources by ISBN, in order (all fetched at once, the first real cover wins):
//   IBS / laFeltrinelli  the largest Italian catalogue, covers for almost
//                        every Italian ISBN
//   Open Library, Google Books, Amazon (by ISBN-10), Libraccio
// then, for books without an ISBN or without a hit:
//   Google Books, Open Library and Apple Books searches (title + author),
//   accepted only when title and author match the book.
// A sharp cover (300 px wide or more) beats a thumbnail from an earlier source.
// Every image is downloaded and measured: a cover is book-shaped (taller
// than wide). That throws out the shops' "Copertina in arrivo" squares,
// Amazon's 1×1 pixel and Google's 128×170 "image not available".
// The app runs the same search from the browser (js/covers.js), with the same
// rules (js/cover-rules.js): tests/parity.test.js checks they agree.
//
// One-time setup (function picker in the editor):
//   installBackfill    every 10 minutes, ~30 books per run, until every book
//                      has been tried once; then it waits a week before
//                      trying the misses again
//   uninstallBackfill  stops it
// From the sheet: menu 📚 Libreria → Cerca copertine e argomenti (one run now)
// and → Migliora le copertine: one pass that also checks the covers already
// there, replacing a dead link or a placeholder (from any source, or clearing
// it when there's none) and a blurry one (under 300 px wide, only by the same
// ISBN), then goes back to the usual rhythm.

const BACKFILL_BATCH = 30;
const BACKFILL_RETRY_DAYS = 7;

/** Best cover for { isbn, title, author }, or null. */
function findCoverForBook_(book) {
  const isbn = isbnKey_(book.isbn); // api.gs
  if (isbn.length === 13) {
    const hit = coverByIsbn_(isbn);
    if (hit) return hit;
  }
  return book.title ? coverBySearch_(book) : null;
}

function isbn10_(isbn13) {
  if (!/^978\d{10}$/.test(isbn13)) return '';
  const c = isbn13.slice(3, 12);
  let s = 0;
  for (let k = 0; k < 9; k++) s += (10 - k) * Number(c[k]);
  const d = (11 - (s % 11)) % 11;
  return c + (d === 10 ? 'X' : d);
}

/** Cover image links to try for a 13-digit ISBN, best source first. */
function coverCandidates_(isbn) {
  const ten = isbn10_(isbn);
  return [
    'https://www.ibs.it/images/' + isbn + '_0_536_0_75.jpg',
    'https://covers.openlibrary.org/b/isbn/' + isbn + '-L.jpg?default=false',
    'https://books.google.com/books/content?vid=ISBN' + isbn + '&printsec=frontcover&img=1&zoom=1&fife=w600',
    ten ? 'https://images-na.ssl-images-amazon.com/images/P/' + ten + '.01.LZZZZZZZ.jpg' : '',
    'https://www.libraccio.it/images/' + isbn + '_0_0_0_0.jpg',
  ].filter(Boolean);
}

function coverByIsbn_(isbn) {
  const urls = coverCandidates_(isbn);
  const res = fetchAllSafe_(urls.map((url) => ({ url, muteHttpExceptions: true, followRedirects: true })));
  return bestCover_(urls, res.map(coverSize_));
}

// The first sharp cover (300 px wide or more) in source order, else the
// largest real one, else null. Same rule as bestFirst() in js/covers.js.
const SHARP_COVER = 300;
function bestCover_(urls, sizes) {
  let soft = null,
    softW = 0;
  for (let i = 0; i < urls.length; i++) {
    const s = sizes[i];
    if (!looksLikeCover_(s)) continue;
    if (s.w >= SHARP_COVER) return urls[i];
    if (s.w > softW) {
      soft = urls[i];
      softW = s.w;
    }
  }
  return soft;
}

/** { w, h } of a fetched image, or null when it isn't one. */
function coverSize_(resp) {
  if (!resp || resp.getResponseCode() !== 200) return null;
  const h = resp.getHeaders() || {};
  if (!/^image\//.test(String(h['Content-Type'] || h['content-type'] || ''))) return null;
  return imageSize_(resp.getContent());
}

// UrlFetchApp.fetchAll throws when any single request fails at the network
// level (DNS, timeout, TLS), which would lose every other answer: then each
// request again on its own, a failure becoming null.
function fetchAllSafe_(requests) {
  try {
    return UrlFetchApp.fetchAll(requests);
  } catch (e) {
    return requests.map((r) => {
      try {
        return UrlFetchApp.fetch(r.url, r);
      } catch (err) {
        return null;
      }
    });
  }
}

// Book-shaped and big enough. Google's two portrait placeholders are exactly
// 128×170 ("image not available") and 128×184 (a grey blank book).
function looksLikeCover_(size) {
  return (
    !!size &&
    size.w >= 70 &&
    size.h >= 110 &&
    size.h > size.w * 1.15 &&
    !(size.w === 128 && (size.h === 170 || size.h === 184))
  );
}

/** { w, h } of a JPEG, PNG or GIF from its bytes (Apps Script bytes are signed), or null. */
function imageSize_(bytes) {
  if (!bytes || bytes.length < 24) return null;
  const b = (i) => bytes[i] & 255;
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) {
    return {
      w: ((b(16) << 24) | (b(17) << 16) | (b(18) << 8) | b(19)) >>> 0,
      h: ((b(20) << 24) | (b(21) << 16) | (b(22) << 8) | b(23)) >>> 0,
    };
  }
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46) return { w: b(6) | (b(7) << 8), h: b(8) | (b(9) << 8) };
  if (b(0) !== 0xff || b(1) !== 0xd8) return null;
  let i = 2;
  while (i + 9 < bytes.length) {
    if (b(i) !== 0xff) {
      i++;
      continue;
    }
    const m = b(i + 1);
    if (m === 0xff) {
      i++;
      continue;
    }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
      return { h: (b(i + 5) << 8) | b(i + 6), w: (b(i + 7) << 8) | b(i + 8) };
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    i += 2 + ((b(i + 2) << 8) | b(i + 3));
  }
  return null;
}

function coverBySearch_(book) {
  const title = String(book.title)
    .split(/[.:;(]/)[0]
    .trim();
  const author = String(book.author || '')
    .split(/[,;]/)[0]
    .trim();
  const q = 'intitle:' + title + (author ? '+inauthor:' + author : '');
  const ol =
    'https://openlibrary.org/search.json?title=' +
    encodeURIComponent(title) +
    (author ? '&author=' + encodeURIComponent(author) : '') +
    '&limit=10&fields=title,author_name,cover_i';
  const apple =
    'https://itunes.apple.com/search?term=' +
    encodeURIComponent(title + ' ' + author) +
    '&country=it&entity=ebook&limit=10';
  const res = fetchAllSafe_(
    [googleBooksUrl_(q, 'items(volumeInfo(title,authors,imageLinks))'), ol, apple].map((url) => ({
      url,
      muteHttpExceptions: true,
    })),
  );
  const urls = searchHits_(book, parseJson_(res[0]), parseJson_(res[1]), parseJson_(res[2])).slice(0, 6);
  if (!urls.length) return null;
  const imgs = fetchAllSafe_(urls.map((url) => ({ url, muteHttpExceptions: true, followRedirects: true })));
  return bestCover_(urls, imgs.map(coverSize_));
}

// The cover links in a Google Books, Open Library and Apple Books search's
// answers (any may be null) that are the same book, in that order. The same
// as searchHits() in js/cover-rules.js (tests/parity.test.js).
function searchHits_(book, google, open, itunes) {
  const found = [];
  for (const item of (google && google.items) || []) {
    const v = item.volumeInfo || {};
    const u = googleImage_(v.imageLinks);
    if (u && sameBook_(book, v.title, v.authors)) found.push(u);
  }
  for (const d of (open && open.docs) || []) {
    if (d.cover_i && sameBook_(book, d.title, d.author_name))
      found.push('https://covers.openlibrary.org/b/id/' + d.cover_i + '-L.jpg');
  }
  // Apple Books: the ebook's cover, usually the paper edition's.
  for (const r of (itunes && itunes.results) || []) {
    if (r.artworkUrl100 && sameBook_(book, r.trackName, [r.artistName]))
      found.push(String(r.artworkUrl100).replace(/\/\d+x\d+bb\./, '/600x600bb.'));
  }
  return found;
}

/** Google Books' categories for an ISBN ("Juvenile Fiction; Religion"), or ''. */
function googleCategories_(isbn) {
  let resp;
  try {
    resp = UrlFetchApp.fetch(googleBooksUrl_('isbn:' + isbn, 'items(volumeInfo(categories))'), {
      muteHttpExceptions: true,
    });
  } catch (e) {
    return '';
  }
  const data = parseJson_(resp);
  const out = [];
  for (const item of (data && data.items) || []) ((item.volumeInfo || {}).categories || []).forEach((c) => out.push(c));
  return out.join('; ');
}

function googleBooksUrl_(q, fields) {
  const key = PropertiesService.getScriptProperties().getProperty('GOOGLE_BOOKS_API_KEY');
  return (
    'https://www.googleapis.com/books/v1/volumes?q=' +
    encodeURIComponent(q).replace(/%2B/g, '+') +
    '&maxResults=10&printType=books&fields=' +
    fields +
    (key ? '&key=' + encodeURIComponent(key) : '')
  );
}

function googleImage_(links) {
  const u = links && (links.thumbnail || links.smallThumbnail);
  return u
    ? String(u)
        .replace(/^http:/, 'https:')
        .replace(/&edge=curl/, '') + '&fife=w600'
    : null;
}

function parseJson_(resp) {
  if (!resp || resp.getResponseCode() !== 200) return null;
  try {
    return JSON.parse(resp.getContentText());
  } catch (e) {
    return null;
  }
}

// Same rule as sameBook() in js/covers.js: titles agree (ignoring articles,
// accents and subtitles) and the author's surname appears among the authors.
function sameBook_(book, title, authors) {
  const fold = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();
  const core = (s) =>
    fold(
      String(s || '')
        .split(/[.:;(]/)[0]
        .replace(
          /^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las|der|die|das)\s+|^(l|un|dell|nell|all)['’]\s*/i,
          '',
        ),
    )
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  const want = core(book.title),
    got = core(title);
  if (!want || !got) return false;
  const shorter = want.length < got.length ? want : got;
  if (!(want.indexOf(got) === 0 || got.indexOf(want) === 0) || shorter.length < Math.min(6, want.length)) return false;
  const surname = fold(
    String(book.author || '')
      .split(/[,;]/)[0]
      .trim()
      .split(/\s+/)
      .pop(),
  );
  return !surname || surname.length < 3 || fold((authors || []).join(' ')).indexOf(surname) >= 0;
}

// ─────────────────────────────────────────────────────────────────────────
// BACKFILL: covers, subjects and BookIDs for the books already in the sheet
// ─────────────────────────────────────────────────────────────────────────

function installBackfill() {
  uninstallBackfill();
  ScriptApp.newTrigger('backfillBooks').timeBased().everyMinutes(10).create();
  backfillBooks();
}

function uninstallBackfill() {
  // backfillCovers: the hourly trigger of the previous version.
  ScriptApp.getProjectTriggers().forEach((t) => {
    if (['backfillBooks', 'backfillCovers'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
}

// Menu item: one batch now, even during the weekly pause.
function upgradeCovers() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('COVER_UPGRADE', '1');
  props.setProperty('BACKFILL_CURSOR', '2');
  props.deleteProperty('BACKFILL_NEXT_PASS');
  const running = ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'backfillBooks');
  if (!running) ScriptApp.newTrigger('backfillBooks').timeBased().everyMinutes(10).create();
  const r = backfillBooks();
  try {
    SpreadsheetApp.getActive().toast(
      (r
        ? `Primo giro: ${plural_(r.tried, 'libro controllato', 'libri controllati')}, ${plural_(r.covers, 'copertina nuova', 'copertine nuove')}. `
        : '') + 'Continua da solo ogni 10 minuti finché non ha visto tutti i libri.',
      'Libreria',
      8,
    );
  } catch (e) {
    /* run from the editor */
  }
}

// The cover in the sheet: 'ok' (sharp, or an image we can't judge, like a
// square picture book someone chose), 'soft' (a book-shaped image under
// 300 px wide), 'dead' (gone, not an image, or a known placeholder).
// Network trouble counts as ok: never replace a cover because a shop was slow.
function coverState_(url) {
  let resp;
  try {
    resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
  } catch (e) {
    return { state: 'ok' };
  }
  const code = resp.getResponseCode();
  if (code === 404 || code === 410) return { state: 'dead' };
  if (code !== 200) return { state: 'ok' };
  const size = coverSize_(resp);
  if (isPlaceholder_(size, resp.getContent().length)) return { state: 'dead' };
  if (!looksLikeCover_(size)) return { state: 'ok' };
  return size.w >= SHARP_COVER ? { state: 'ok' } : { state: 'soft', w: size.w };
}

// Images that are never a cover: not an image, a pixel, Google's two
// placeholders, and the shops' square "Copertina in arrivo" (recognised by
// size and byte count, since a real square cover has the same size).
function isPlaceholder_(size, bytes) {
  if (!size || size.w < 70 || size.h < 110) return true;
  if (size.w === 128 && (size.h === 170 || size.h === 184)) return true;
  return (
    (size.w === 536 && size.h === 536 && bytes === 15264) || (size.w === 1080 && size.h === 1080 && bytes === 49744)
  );
}

/**
 * For the upgrade pass: the cover to write instead of the one at `url`
 * ('' to clear a dead one, so the drawn cover shows and the backfill tries
 * again later), or null to leave it.
 */
function betterCover_(book, url) {
  if (isPhotoCover_(url)) return null; // someone photographed it: that's the cover
  const now = coverState_(url);
  if (now.state === 'ok') return null;
  if (now.state === 'dead') return findCoverForBook_(book) || '';
  // Blurry: only the same ISBN, and only if it really is wider.
  const isbn = isbnKey_(book.isbn);
  if (isbn.length !== 13) return null;
  const urls = coverCandidates_(isbn).filter((u) => u !== url);
  const res = fetchAllSafe_(urls.map((u) => ({ url: u, muteHttpExceptions: true, followRedirects: true })));
  const sizes = res.map(coverSize_);
  const best = bestCover_(urls, sizes);
  const w = best ? sizes[urls.indexOf(best)].w : 0;
  return w > now.w * 1.3 ? best : null;
}

function backfillNow() {
  PropertiesService.getScriptProperties().deleteProperty('BACKFILL_NEXT_PASS');
  const r = backfillBooks();
  try {
    SpreadsheetApp.getActive().toast(
      r
        ? `${plural_(r.tried, 'libro cercato', 'libri cercati')}: ${plural_(r.covers, 'copertina', 'copertine')}, ${plural_(r.subjects, 'argomento', 'argomenti')}`
        : 'Ricerca già in corso, riprova tra poco',
      'Libreria',
      6,
    );
  } catch (e) {
    /* run from the editor */
  }
}

// Walks Books from where the last run stopped. Takes the document lock (the
// enrichment trigger uses it too), so the two never run at once.
function backfillBooks() {
  const props = PropertiesService.getScriptProperties();
  const cursor = Number(props.getProperty('BACKFILL_CURSOR') || 2);
  if (cursor <= 2 && Date.now() < Number(props.getProperty('BACKFILL_NEXT_PASS') || 0))
    return { tried: 0, covers: 0, subjects: 0 };
  const guard = LockService.getDocumentLock();
  if (guard && !guard.tryLock(0)) return null;
  try {
    const ss = openLibrary_();
    withLock_(() => assignMissingBookIds_(ss)); // api.gs
    const t = _booksTable_(ss); // api.gs
    const C = {
      id: t.col('bookid'),
      title: t.col('title'),
      author: t.col('author'),
      isbn: t.col('isbn'),
      cover: t.col('coverurl'),
      subjects: t.col('subjects'),
    };
    if (C.title < 0) return { tried: 0, covers: 0, subjects: 0 };
    const deadline = Date.now() + 4 * 60 * 1000;
    const upgrade = props.getProperty('COVER_UPGRADE') === '1';
    let tried = 0,
      covers = 0,
      subjects = 0,
      i = Math.max(1, cursor - 1),
      byAuthor = null;
    for (; i < t.values.length && tried < (upgrade ? 80 : BACKFILL_BATCH) && Date.now() < deadline; i++) {
      const row = t.values[i];
      const get = (k) => (C[k] >= 0 ? String(row[C[k]] || '').trim() : '');
      const book = { title: get('title'), author: get('author'), isbn: get('isbn'), subjects: get('subjects') };
      if (!book.title) continue;
      // A songbook, dictionary, Bible… without author: AA.VV. (api.gs).
      if (
        C.author >= 0 &&
        !book.author &&
        isAuthorless_(book.title) &&
        String(t.sheet.getRange(i + 1, C.title + 1).getValue()).trim() === book.title
      ) {
        t.sheet.getRange(i + 1, C.author + 1).setValue(NO_AUTHOR);
        book.author = NO_AUTHOR;
      }
      const needCover = C.cover >= 0 && !get('cover');
      const checkCover = upgrade && C.cover >= 0 && !needCover;
      // Without an ISBN too: SBN by title and author, or the author's other books.
      const needSubjects = C.subjects >= 0 && !isClassified_(book.subjects);
      if (!needCover && !needSubjects && !checkCover) continue;
      tried++;
      const url = needCover ? findCoverForBook_(book) : checkCover ? betterCover_(book, get('cover')) : null;
      const found = needSubjects
        ? formatSubjects_(classifyBook_(book, byAuthor || (byAuthor = authorSubjectsIndex_(t))))
        : ''; // subjects.gs
      // Rows can move while we search: write only if this row is still that book.
      const still =
        C.id >= 0 && get('id')
          ? String(t.sheet.getRange(i + 1, C.id + 1).getValue()).trim() === get('id')
          : String(t.sheet.getRange(i + 1, C.title + 1).getValue()).trim() === book.title;
      if (!still) continue;
      if (url) {
        t.sheet.getRange(i + 1, C.cover + 1).setValue(url);
        covers++;
      } else if (url === '' && checkCover) t.sheet.getRange(i + 1, C.cover + 1).setValue('');
      if (found) {
        t.sheet.getRange(i + 1, C.subjects + 1).setValue(found);
        subjects++;
      }
      // Nothing from the list: an old free-text heading (an author, "Sublime") goes.
      else if (needSubjects && book.subjects) t.sheet.getRange(i + 1, C.subjects + 1).setValue('');
      Utilities.sleep(150);
    }
    if (i >= t.values.length) {
      props.setProperty('BACKFILL_CURSOR', '2');
      props.deleteProperty('COVER_UPGRADE');
      props.setProperty('BACKFILL_NEXT_PASS', String(Date.now() + BACKFILL_RETRY_DAYS * 864e5));
    } else {
      props.setProperty('BACKFILL_CURSOR', String(i + 1));
    }
    Logger.log(
      `Backfill: ${tried} books, ${covers} covers, ${subjects} subjects, next row ${i >= t.values.length ? 'from the top in a week' : i + 1}`,
    );
    return { tried, covers, subjects };
  } finally {
    if (guard) guard.releaseLock();
  }
}

// ─────────────────────────────────────────────────────────────────────────
// PHOTOS: a cover photographed with the phone
// ─────────────────────────────────────────────────────────────────────────
// For the books no catalogue has a cover for. The app shrinks the photo
// (about 1200 px on the long side, a JPEG of 100–300 KB) and sends it as a
// data URL; the script saves it in a Drive folder of its own, shares it as
// "anyone with the link can view" and writes its link into Cover URL. The
// link is the image itself (lh3.googleusercontent.com/d/<id>), so it shows in
// an <img> like any other cover. A new photo of the same book, or another
// cover chosen for it, sends the old photo to the Drive trash.
// The folder's id is kept in the script property COVER_FOLDER_ID; delete the
// property and the next photo makes a new folder.
const PHOTO_FOLDER = 'Libreria — copertine';
const PHOTO_URL = 'https://lh3.googleusercontent.com/d/';
const PHOTO_MAX_CHARS = 4 * 1024 * 1024; // base64: about 3 MB of picture

/** A cover that is one of our photos: never replaced by a search. */
function isPhotoCover_(url) {
  return String(url || '').indexOf(PHOTO_URL) === 0;
}

/**
 * Run once from the editor after updating the script: Google asks for access
 * to Drive (for the photos), and the folder is made. Until then a photo from
 * the app fails, and so may the web app's other answers.
 */
function authorizeCoverPhotos() {
  const f = photoFolder_();
  Logger.log('Foto delle copertine in: ' + f.getUrl());
}

function photoFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('COVER_FOLDER_ID');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {
      /* gone: make another */
    }
  }
  const f = DriveApp.createFolder(PHOTO_FOLDER);
  props.setProperty('COVER_FOLDER_ID', f.getId());
  return f;
}

// The photo a cover link pointed at, once no book shows it any more. Only a
// file in our own photo folder is ever trashed: a cover link can be typed or
// pasted by anyone who can write to the sheet, and the script runs as the
// sheet's owner, so a link to any other file of theirs must leave it alone.
// A photo another book still uses stays too.
function trashPhoto_(ss, url) {
  if (!isPhotoCover_(url)) return false;
  const id = url.slice(PHOTO_URL.length).split(/[?=#/]/)[0];
  const folderId = PropertiesService.getScriptProperties().getProperty('COVER_FOLDER_ID');
  if (!id || !folderId) return false;
  const t = _booksTable_(ss); // api.gs
  const c = t.col('coverurl');
  if (c >= 0 && t.values.some((row, k) => k > 0 && String(row[c] || '').trim() === url)) return false;
  try {
    const file = DriveApp.getFileById(id);
    let ours = false;
    for (const parents = file.getParents(); parents.hasNext();)
      if (parents.next().getId() === folderId) {
        ours = true;
        break;
      }
    if (!ours) return false;
    file.setTrashed(true);
    return true;
  } catch (e) {
    return false; // already gone, or not ours
  }
}

// { id | row+title, image: 'data:image/jpeg;base64,…' } → the book, with the photo as its cover.
function handleUploadCover(ss, p) {
  const m = String(p.image || '').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return jsonResponse({ error: "La foto non è un'immagine" });
  if (m[2].length > PHOTO_MAX_CHARS) return jsonResponse({ error: 'La foto è troppo grande' });
  // Find the book before saving anything, so a deleted book leaves no file behind.
  const t = _booksTable_(ss); // api.gs
  const i = _needBookIndex_(t, p);
  if (t.col('coverurl') < 0) return jsonResponse({ error: 'Books sheet missing Cover URL (or Cover) column' });
  const idC = t.col('bookid'),
    titleC = t.col('title');
  const name =
    [idC >= 0 ? t.values[i][idC] : '', titleC >= 0 ? t.values[i][titleC] : '']
      .map((s) => String(s || '').trim())
      .filter(Boolean)
      .join(' ')
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .slice(0, 120) || 'copertina';
  const ext = m[1] === 'image/png' ? '.png' : m[1] === 'image/webp' ? '.webp' : '.jpg';
  // Drive takes a few seconds: done outside the lock, the sheet written under it.
  const file = photoFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name + ext));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const url = PHOTO_URL + file.getId();
  let old = '';
  const out = withLock_(() => {
    const now = _booksTable_(ss);
    const k = _findBookIndex_(now, p);
    if (k < 0) return null;
    const c = now.col('coverurl');
    old = String(now.values[k][c] || '').trim();
    now.sheet.getRange(k + 1, c + 1).setValue(url);
    return _bookResponse_(ss, k + 1);
  });
  if (!out) {
    file.setTrashed(true);
    return jsonResponse({ error: 'book not found: ' + (p.title || '') });
  }
  if (old !== url) trashPhoto_(ss, old);
  return out;
}
