// Book covers: the real one when we know it, otherwise a cloth-bound cover
// drawn from the title and author — the way Apple Books shows a book it has
// no artwork for.
//
// Finding covers on the web happens in the browser (fast, parallel, and it
// doesn't spend the script's URL-fetch quota): IBS/laFeltrinelli (which has
// almost every Italian ISBN), Open Library, Google Books, Amazon and
// Libraccio by ISBN, then Google Books, Open Library and Apple Books searches
// by title and author for books without one. A sharp cover (300 px wide or
// more) beats a thumbnail. Same sources as apps-script/covers.gs. A cover found for a book without one is
// saved to the sheet (setCover), so every phone gets it; the Apps Script
// backfill (apps-script/covers.gs) does the same job from the server side.

import { esc, fold, hash, LS, sleep } from './ui.js';

/* ---------- drawing ---------- */

// [cloth, ink] pairs: muted bookcloth colours with a legible print colour.
const CLOTH = [
  ['#8e3b36', '#fbf1ea'],
  ['#2c4a6e', '#eef2f7'],
  ['#3d5c4a', '#eef4ef'],
  ['#d9a441', '#2a2112'],
  ['#2a6f77', '#eef7f7'],
  ['#ece6da', '#3a332b'],
  ['#3a3a3c', '#f2f2f7'],
  ['#c4643c', '#fff5ee'],
  ['#d8a7a0', '#3a2420'],
  ['#5e6f82', '#f3f5f8'],
  ['#6f5a86', '#f5f0fa'],
  ['#f2d17a', '#3a2f12'],
  ['#f5f3ee', '#8e3b36'],
  ['#a2455e', '#fbeef2'],
  ['#7b8f5a', '#f6f8ef'],
  ['#1f3b4d', '#f0d9a8'],
];
export const clothOf = (b) => CLOTH[hash(b.title + '\u0001' + b.author) % CLOTH.length];

// A cover someone photographed with the phone: saved in the family's Drive
// (apps-script/covers.gs uploadCover). It is the cover: never searched for again.
export const PHOTO_URL = 'https://lh3.googleusercontent.com/d/';
export const isPhoto = (url) => String(url || '').startsWith(PHOTO_URL);

/** A photo from the camera or the library, as an <img> ready to draw (turned the right way up by the browser). */
export async function loadPhoto(file) {
  const src = URL.createObjectURL(file);
  const im = new Image();
  im.src = src;
  try {
    await im.decode();
  } catch (e) {
    URL.revokeObjectURL(src);
    throw e;
  }
  return im; // its object URL is freed by cropPhoto
}

/**
 * The map from the unit square to the quadrilateral `q` ([top-left, top-right,
 * bottom-right, bottom-left], each [x, y]): (u, v) → [x, y]. A projective map
 * (Heckbert's square-to-quad), so a cover photographed at an angle comes out flat.
 */
export function quadMap(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx3 = x0 - x1 + x2 - x3,
    dy3 = y0 - y1 + y2 - y3;
  let g = 0,
    h = 0;
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const dx1 = x1 - x2,
      dx2 = x3 - x2,
      dy1 = y1 - y2,
      dy2 = y3 - y2,
      den = dx1 * dy2 - dx2 * dy1;
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  const a = x1 - x0 + g * x1,
    b = x3 - x0 + h * x3,
    d = y1 - y0 + g * y1,
    e = y3 - y0 + h * y3;
  return (u, v) => {
    const w = g * u + h * v + 1;
    return [(a * u + b * v + x0) / w, (d * u + e * v + y0) / w];
  };
}

/**
 * The part of a loaded photo inside the corners `q` ([top-left, top-right,
 * bottom-right, bottom-left], 0–1 of the photo), straightened into a
 * rectangle at most `max` px on its long side: a JPEG data URL. Its sides are
 * the average of the opposite edges, so a straight crop keeps its size.
 */
export function cropPhoto(
  im,
  q = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
  max = 1200,
) {
  const W = im.naturalWidth,
    H = im.naturalHeight;
  const P = q.map(([x, y]) => [x * W, y * H]);
  const len = (a, b) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1]);
  const ow0 = Math.max(1, (len(0, 1) + len(3, 2)) / 2),
    oh0 = Math.max(1, (len(0, 3) + len(1, 2)) / 2);
  const k = Math.min(1, max / Math.max(ow0, oh0));
  const ow = Math.max(1, Math.round(ow0 * k)),
    oh = Math.max(1, Math.round(oh0 * k));
  // Only the corners' bounding box is read, at about the output's scale.
  const xs = P.map((p) => p[0]),
    ys = P.map((p) => p[1]);
  const bx = Math.max(0, Math.floor(Math.min(...xs))),
    by = Math.max(0, Math.floor(Math.min(...ys)));
  const bw = Math.max(1, Math.min(W, Math.ceil(Math.max(...xs))) - bx),
    bh = Math.max(1, Math.min(H, Math.ceil(Math.max(...ys))) - by);
  const sw = Math.max(1, Math.round(bw * k)),
    sh = Math.max(1, Math.round(bh * k));
  const src = document.createElement('canvas');
  src.width = sw;
  src.height = sh;
  const sctx = src.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(im, bx, by, bw, bh, 0, 0, sw, sh);
  const S = sctx.getImageData(0, 0, sw, sh).data;
  const c = document.createElement('canvas');
  c.width = ow;
  c.height = oh;
  const ctx = c.getContext('2d'),
    out = ctx.createImageData(ow, oh),
    O = out.data;
  const map = quadMap(P.map(([x, y]) => [(x - bx) * (sw / bw), (y - by) * (sh / bh)]));
  for (let j = 0, o = 0; j < oh; j++) {
    const v = (j + 0.5) / oh;
    for (let i = 0; i < ow; i++, o += 4) {
      // Bilinear: the four source pixels around the point, weighted.
      let [x, y] = map((i + 0.5) / ow, v);
      x = Math.min(sw - 1, Math.max(0, x - 0.5));
      y = Math.min(sh - 1, Math.max(0, y - 0.5));
      const x0 = x | 0,
        y0 = y | 0,
        x1 = Math.min(sw - 1, x0 + 1),
        y1 = Math.min(sh - 1, y0 + 1),
        fx = x - x0,
        fy = y - y0;
      const p00 = (y0 * sw + x0) * 4,
        p10 = (y0 * sw + x1) * 4,
        p01 = (y1 * sw + x0) * 4,
        p11 = (y1 * sw + x1) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = S[p00 + ch] + (S[p10 + ch] - S[p00 + ch]) * fx,
          bot = S[p01 + ch] + (S[p11 + ch] - S[p01 + ch]) * fx;
        O[o + ch] = top + (bot - top) * fy;
      }
      O[o + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return c.toDataURL('image/jpeg', 0.85);
}
export const freePhoto = (im) => {
  if (im?.src.startsWith('blob:')) URL.revokeObjectURL(im.src);
};

export function safeCover(url) {
  const u = String(url || '')
    .trim()
    .replace(/^http:\/\/(books\.google|books\.googleusercontent)/, 'https://$1');
  return /^https:\/\//.test(u) ? u : '';
}

// The <img> sits on top of the drawn cover; if it fails to load it removes
// itself and the drawn one shows through. On load it tells its frame the
// real aspect ratio, so covers keep their shape (bottom-aligned, like Books).
// That ratio is remembered on this device, so next time the frame has the
// right shape before the image arrives and nothing jumps.
const RATIO_KEY = 'hl.covR';
const ratios = LS.get(RATIO_KEY, {});
let ratiosDirty = null;
const ratioKey = (src) => hash(src).toString(36);
const fitRatio = (r) => (r > 0.45 && r < 0.95 ? r : 0);
let onDead = null;
/** `fn(url)` is called when a cover link answers 404: the image is gone. */
export const onDeadCover = (fn) => {
  onDead = fn;
};

// Covers this page has already shown: a new <img> for one of them (a list
// redrawn, a strip, the book's page) is decoded at once instead of lazily,
// so it appears in the same frame instead of after the drawn cover.
const shown = new Set();
const cov = {
  load(img) {
    // A placeholder that loads fine (Google's grey book, a pixel) is no
    // cover: show the drawn one, and look for a real one. A square picture
    // book is fine.
    const w = img.naturalWidth,
      h = img.naturalHeight;
    if (w < 70 || h < 110 || (w === 128 && (h === 170 || h === 184))) {
      const src = img.getAttribute('src');
      img.parentNode?.style.removeProperty('--r');
      img.remove();
      if (!checked.has(src)) {
        checked.add(src);
        onDead?.(src);
      }
      return;
    }
    shown.add(img.getAttribute('src'));
    const r = fitRatio(img.naturalWidth / img.naturalHeight);
    if (!r) return;
    img.parentNode.style.setProperty('--r', r.toFixed(3));
    const k = ratioKey(img.getAttribute('src'));
    if (ratios[k] !== +r.toFixed(3)) {
      ratios[k] = +r.toFixed(3);
      clearTimeout(ratiosDirty);
      ratiosDirty = setTimeout(() => LS.set(RATIO_KEY, ratios), 2000);
    }
  },
  error(img) {
    const src = img.getAttribute('src');
    img.parentNode?.style.removeProperty('--r');
    img.remove();
    if (navigator.onLine !== false) isGone(src).then((gone) => gone && onDead?.(src));
  },
};
// Every cover <img> (data-cov) reports here. Listened for on the document, in
// the capture phase (load and error don't bubble), instead of inline
// onload/onerror attributes: the Content Security Policy forbids those.
document.addEventListener(
  'load',
  (e) => {
    if (e.target.dataset?.cov !== undefined) cov.load(e.target);
  },
  true,
);
document.addEventListener(
  'error',
  (e) => {
    if (e.target.dataset?.cov !== undefined) cov.error(e.target);
  },
  true,
);
// Only an answer that says so counts: hosts that allow CORS let us read the
// status, and a 404 means the cover is gone. A timeout, a refusal or a host
// that doesn't allow CORS (IBS, Google) proves nothing: rate limits happen.
const checked = new Set();
async function isGone(src) {
  if (checked.has(src)) return false;
  checked.add(src);
  try {
    const r = await fetch(src, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    return r.status === 404 || r.status === 410;
  } catch {
    return false;
  }
}

export function coverInner(b) {
  const src = safeCover(b.cover);
  // a word too long for one line (Frankenstein) makes the title smaller, not broken in two
  const long = Math.max(
    0,
    ...String(b.title || '')
      .split(/\s+/)
      .map((w) => w.length),
  );
  const fit = long > 10 ? `;--fit:${Math.max(0.6, 10 / long).toFixed(2)}` : '';
  return (
    `<span class="gc"${fit ? ` style="${fit.slice(1)}"` : ''}><b>${esc(b.title)}</b> <i>${esc(b.author)}</i></span>` +
    (src
      ? `<img src="${esc(src)}" alt=""${shown.has(src) ? ' decoding="sync"' : ' loading="lazy" decoding="async"'} referrerpolicy="no-referrer" data-cov>`
      : '')
  );
}
// digital: a purple dot on the cover, for a book we only have as an eBook.
export function coverHTML(b, digital) {
  const [c, t] = clothOf(b);
  const src = safeCover(b.cover);
  const r = src && ratios[ratioKey(src)];
  return `<span class="cv" style="--c:${c};--t:${t}${r ? `;--r:${r}` : ''}">${coverInner(b)}${digital ? '<i class="dig" title="Solo digitale"></i>' : ''}</span>`;
}

/* ---------- finding covers on the web ---------- */

function isbn10(i) {
  if (!/^978\d{10}$/.test(i || '')) return '';
  const c = i.slice(3, 12);
  let s = 0;
  for (let k = 0; k < 9; k++) s += (10 - k) * +c[k];
  const d = (11 - (s % 11)) % 11;
  return c + (d === 10 ? 'X' : d);
}
const digits = (s) =>
  String(s || '')
    .replace(/[^0-9Xx]/g, '')
    .toUpperCase();

// Loads an image without CORS and reports its size, or null.
function probe(url, ms = 8000) {
  return new Promise((res) => {
    const im = new Image();
    const t = setTimeout(() => {
      im.src = '';
      res(null);
    }, ms);
    im.referrerPolicy = 'no-referrer';
    im.onload = () => {
      clearTimeout(t);
      res({ w: im.naturalWidth, h: im.naturalHeight });
    };
    im.onerror = () => {
      clearTimeout(t);
      res(null);
    };
    im.src = url;
  });
}
// A real cover is book-shaped. That rules out the shops' square "Copertina
// in arrivo" and Amazon's 1×1 gif. Google has two portrait placeholders:
// "image not available" (128×170) and a grey blank book (128×184), which
// it serves for many ISBNs it has no cover for.
function looksLikeCover(r) {
  return !!r && r.w >= 70 && r.h >= 110 && r.h > r.w * 1.15 && !(r.w === 128 && (r.h === 170 || r.h === 184));
}

async function getJSON(url, ms = 9000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

const ART = /^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las|der|die|das)\s+|^(l|un|dell|nell|all)['’]\s*/i;
const core = (t) =>
  fold(
    String(t || '')
      .split(/[.:;(]/)[0]
      .replace(ART, ''),
  )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const surnameOf = (a) =>
  fold(
    String(a || '')
      .split(/[,;]/)[0]
      .trim()
      .split(/\s+/)
      .pop(),
  );
// Does a search hit plausibly describe this book? Strict, because nobody
// checks what the background fill saves.
function sameBook(b, title, authors) {
  const want = core(b.title),
    got = core(title);
  if (!want || !got) return false;
  const short = want.length < got.length ? want : got;
  if (!(want.startsWith(got) || got.startsWith(want)) || short.length < Math.min(6, want.length)) return false;
  const sn = surnameOf(b.author);
  return !sn || sn.length < 3 || fold((authors || []).join(' ')).includes(sn);
}
const gbImage = (links) => {
  const u = links && (links.thumbnail || links.smallThumbnail);
  return u ? safeCover(u).replace(/&edge=curl/, '') + '&fife=w600' : '';
};

async function byIsbn(isbn) {
  const ten = isbn10(isbn);
  const urls = [
    `https://www.ibs.it/images/${isbn}_0_536_0_75.jpg`,
    `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`,
    `https://books.google.com/books/content?vid=ISBN${isbn}&printsec=frontcover&img=1&zoom=1&fife=w600`,
    ten && `https://images-na.ssl-images-amazon.com/images/P/${ten}.01.LZZZZZZZ.jpg`,
    `https://www.libraccio.it/images/${isbn}_0_0_0_0.jpg`,
  ].filter(Boolean);
  const sizes = await Promise.all(urls.map((u) => probe(u)));
  return bestFirst(urls, sizes);
}

// Real covers, the first sharp one (300 px wide or more, in source order)
// first, then the rest from the largest: a 128 px thumbnail is a last resort.
const SHARP = 300;
function bestFirst(urls, sizes) {
  const ok = urls.map((u, i) => ({ u, s: sizes[i] })).filter((x) => looksLikeCover(x.s));
  const sharp = ok.filter((x) => x.s.w >= SHARP);
  const soft = ok.filter((x) => x.s.w < SHARP).sort((a, b) => b.s.w - a.s.w);
  return [...sharp, ...soft].map((x) => x.u);
}

async function bySearch(b, strict) {
  const q = (s) => encodeURIComponent(String(s).replace(/["']/g, ' ').trim());
  const title = String(b.title).split(/[.:;(]/)[0];
  const gq = `intitle:${q(title)}${b.author ? '+inauthor:' + q(String(b.author).split(/[,;]/)[0]) : ''}`;
  const [g, o, a] = await Promise.all([
    getJSON(
      `https://www.googleapis.com/books/v1/volumes?q=${gq}&maxResults=10&printType=books&fields=items(volumeInfo(title,authors,imageLinks))`,
    ),
    getJSON(
      `https://openlibrary.org/search.json?title=${q(title)}${b.author ? '&author=' + q(String(b.author).split(/[,;]/)[0]) : ''}&limit=10&fields=title,author_name,cover_i`,
    ),
    getJSON(
      `https://itunes.apple.com/search?term=${q(title + ' ' + String(b.author || '').split(/[,;]/)[0])}&country=it&entity=ebook&limit=10`,
    ),
  ]);
  const out = [];
  for (const it of g?.items || []) {
    const v = it.volumeInfo || {};
    const u = gbImage(v.imageLinks);
    if (u && (!strict || sameBook(b, v.title, v.authors))) out.push(u);
  }
  for (const d of o?.docs || []) {
    if (d.cover_i && (!strict || sameBook(b, d.title, d.author_name)))
      out.push(`https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg`);
  }
  // Apple Books: the ebook's cover, usually the same as the paper edition's.
  for (const r of a?.results || []) {
    if (r.artworkUrl100 && (!strict || sameBook(b, r.trackName, [r.artistName])))
      out.push(r.artworkUrl100.replace(/\/\d+x\d+bb\./, '/600x600bb.'));
  }
  if (!strict) return out;
  // Searches can point at images that turn out to be placeholders.
  const sizes = await Promise.all(out.map((u) => probe(u)));
  return bestFirst(out, sizes).slice(0, 1);
}

/** Books matching a free-text search (title, author, or both), for the
 *  wishlist: Google Books and Open Library, the ones with an ISBN first.
 *  [{ title, author, isbn, year, publisher, cover }] */
export async function searchBooks(text) {
  const q = encodeURIComponent(String(text).replace(/["']/g, ' ').trim());
  if (!q) return [];
  const [g, o] = await Promise.all([
    getJSON(
      `https://www.googleapis.com/books/v1/volumes?q=${q}&maxResults=20&printType=books&fields=items(volumeInfo(title,subtitle,authors,publishedDate,publisher,industryIdentifiers,imageLinks))`,
    ),
    getJSON(
      `https://openlibrary.org/search.json?q=${q}&limit=15&fields=title,author_name,first_publish_year,publisher,isbn,cover_i`,
    ),
  ]);
  const out = [],
    seen = new Set();
  const add = (b) => {
    const k = b.isbn || 't:' + core(b.title) + '|' + surnameOf(b.author);
    if (!b.title || seen.has(k)) return;
    seen.add(k);
    out.push(b);
  };
  for (const it of g?.items || []) {
    const v = it.volumeInfo || {};
    const ids = v.industryIdentifiers || [];
    const isbn =
      (ids.find((x) => x.type === 'ISBN_13') || ids.find((x) => x.type === 'ISBN_10') || {}).identifier || '';
    add({
      title: v.title + (v.subtitle ? '. ' + v.subtitle : ''),
      author: (v.authors || []).join(', '),
      isbn: isbn.length === 10 ? to13(isbn) : isbn,
      year: String(v.publishedDate || '').slice(0, 4),
      publisher: v.publisher || '',
      cover: gbImage(v.imageLinks),
    });
  }
  for (const d of o?.docs || []) {
    // Open Library's isbn lists every edition of the work: only an Italian one is safe to
    // pick (the family buys in Italian); otherwise none, and Amazon gets a search instead.
    const isbn = (d.isbn || []).find((x) => /^(97888|97912)\d{8}$/.test(x)) || '';
    add({
      title: d.title,
      author: (d.author_name || []).slice(0, 2).join(', '),
      isbn,
      year: d.first_publish_year ? String(d.first_publish_year) : '',
      publisher: (d.publisher || [])[0] || '',
      cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : '',
    });
  }
  return out.sort((a, b) => !!b.isbn - !!a.isbn).slice(0, 20);
}

/** A link to the book on Amazon: the product page for an ISBN-13 starting 978, otherwise a search. */
export function amazonLink(b) {
  const ten = isbn10(digits(b.isbn).length === 10 ? to13(digits(b.isbn)) : digits(b.isbn));
  if (ten) return `https://www.amazon.it/dp/${ten}`;
  const q = digits(b.isbn) || [b.title, String(b.author || '').split(/[,;]/)[0]].filter(Boolean).join(' ');
  return `https://www.amazon.it/s?k=${encodeURIComponent(q)}&i=stripbooks`;
}

/** First good cover for a book, or ''. */
export async function findCover(b) {
  const isbn = digits(b.isbn);
  if (isbn.length === 13 || isbn.length === 10) {
    const hits = await byIsbn(isbn.length === 10 ? to13(isbn) : isbn);
    if (hits.length) return hits[0];
  }
  return b.title ? (await bySearch(b, true))[0] || '' : '';
}

/** Every plausible cover, for the person to choose from. */
export async function coverChoices(b) {
  const isbn = digits(b.isbn);
  const [a, s] = await Promise.all([
    isbn.length >= 10 ? byIsbn(isbn.length === 10 ? to13(isbn) : isbn) : [],
    b.title ? bySearch(b, false) : [],
  ]);
  const seen = new Set();
  const all = [...a, ...s].filter((u) => !seen.has(u) && seen.add(u));
  const sizes = await Promise.all(all.map((u) => probe(u, 6000)));
  return all.filter((_, i) => looksLikeCover(sizes[i])).slice(0, 12);
}
function to13(ten) {
  const c = '978' + ten.slice(0, 9);
  let s = 0;
  for (let i = 0; i < 12; i++) s += +c[i] * (i % 2 ? 3 : 1);
  return c + ((10 - (s % 10)) % 10);
}

/* ---------- filling the gaps in the background ---------- */

// Remembers, per device, what was already looked for (so a book with no
// cover anywhere isn't searched again for a month) and what was found
// (so a device that can't write still shows it).
const TRIED_KEY = 'hl.covTried';
const FOUND_KEY = 'hl.covFound';
const keyOf = (b) => digits(b.isbn) || 't:' + core(b.title) + '|' + surnameOf(b.author);
const MONTH = 30 * 864e5;

export function applyFound(books) {
  const found = LS.get(FOUND_KEY, {});
  for (const b of books) if (!b.cover && found[keyOf(b)]) b.cover = found[keyOf(b)];
}
export const missingCount = (books) => books.filter((b) => !safeCover(b.cover)).length;

let current = null; // the search in progress
let stop = false;
/**
 * Looks for covers of books that have none, a few at a time.
 * `save(book, url)` persists a hit; `progress(done, total, hits)` is called
 * at the start and after each batch. The automatic search (a few seconds
 * after the app opens) yields to one asked for with `force`: it stops after
 * its current batch and the forced one starts.
 */
export async function fillMissing(books, opts) {
  if (current) {
    if (!opts.force) return 0;
    opts.progress?.(0, 0, 0);
    stop = true;
    await current.catch(() => 0);
  }
  stop = false;
  current = searchMissing(books, opts);
  try {
    return await current;
  } finally {
    current = null;
  }
}

async function searchMissing(books, { save, progress, limit = 60, force = false }) {
  const tried = LS.get(TRIED_KEY, {});
  const found = LS.get(FOUND_KEY, {});
  const now = Date.now();
  const todo = books
    .filter((b) => !safeCover(b.cover) && (force || !(now - (tried[keyOf(b)] || 0) < MONTH)))
    .slice(0, limit);
  let hits = 0;
  const STEP = force ? 6 : 3; // the automatic one leaves room for the covers on screen
  progress?.(0, todo.length, 0);
  try {
    for (let i = 0; i < todo.length && !stop; i += STEP) {
      await Promise.all(
        todo.slice(i, i + STEP).map(async (b) => {
          const url = await findCover(b).catch(() => '');
          tried[keyOf(b)] = Date.now();
          if (!url || b.cover) return;
          hits++;
          b.cover = url;
          found[keyOf(b)] = url;
          await save(b, url);
        }),
      );
      LS.set(TRIED_KEY, tried);
      LS.set(FOUND_KEY, found);
      progress?.(i + STEP, todo.length, hits);
      await sleep(150);
    }
  } finally {
    LS.set(TRIED_KEY, tried);
    LS.set(FOUND_KEY, found);
  }
  return hits;
}
