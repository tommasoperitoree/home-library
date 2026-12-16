// The rules of the cover search, the same as apps-script/covers.gs's: where to
// look for an ISBN, what counts as a cover, which one wins, whether a search
// hit is the same book, reading the catalogues' answers. Nothing here loads an
// image or touches the page (covers.js does that in the browser, the script
// with UrlFetchApp), so tests/parity.test.js runs both sets of rules on the
// same books.

const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export function safeCover(url) {
  const u = String(url || '')
    .trim()
    .replace(/^http:\/\/(books\.google|books\.googleusercontent)/, 'https://$1');
  return /^https:\/\//.test(u) ? u : '';
}

export function isbn10(i) {
  if (!/^978\d{10}$/.test(i || '')) return '';
  const c = i.slice(3, 12);
  let s = 0;
  for (let k = 0; k < 9; k++) s += (10 - k) * +c[k];
  const d = (11 - (s % 11)) % 11;
  return c + (d === 10 ? 'X' : d);
}
export const digits = (s) =>
  String(s || '')
    .replace(/[^0-9Xx]/g, '')
    .toUpperCase();
export function to13(ten) {
  const c = '978' + ten.slice(0, 9);
  let s = 0;
  for (let i = 0; i < 12; i++) s += +c[i] * (i % 2 ? 3 : 1);
  return c + ((10 - (s % 10)) % 10);
}

/** Where to look for a 13-digit ISBN's cover, best source first. */
export function isbnCandidates(isbn) {
  const ten = isbn10(isbn);
  return [
    `https://www.ibs.it/images/${isbn}_0_536_0_75.jpg`,
    `https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`,
    `https://books.google.com/books/content?vid=ISBN${isbn}&printsec=frontcover&img=1&zoom=1&fife=w600`,
    ten && `https://images-na.ssl-images-amazon.com/images/P/${ten}.01.LZZZZZZZ.jpg`,
    `https://www.libraccio.it/images/${isbn}_0_0_0_0.jpg`,
  ].filter(Boolean);
}

// A real cover is book-shaped. That rules out the shops' square "Copertina
// in arrivo" and Amazon's 1×1 gif. Google has two portrait placeholders:
// "image not available" (128×170) and a grey blank book (128×184), which
// it serves for many ISBNs it has no cover for.
export function looksLikeCover(r) {
  return !!r && r.w >= 70 && r.h >= 110 && r.h > r.w * 1.15 && !(r.w === 128 && (r.h === 170 || r.h === 184));
}

const ART = /^(il|lo|la|i|gli|le|un|uno|una|the|a|an|el|los|las|der|die|das)\s+|^(l|un|dell|nell|all)['’]\s*/i;
export const core = (t) =>
  fold(
    String(t || '')
      .split(/[.:;(]/)[0]
      .replace(ART, ''),
  )
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
export const surnameOf = (a) =>
  fold(
    String(a || '')
      .split(/[,;]/)[0]
      .trim()
      .split(/\s+/)
      .pop(),
  );
// Does a search hit plausibly describe this book? Strict, because nobody
// checks what the background fill saves.
export function sameBook(b, title, authors) {
  const want = core(b.title),
    got = core(title);
  if (!want || !got) return false;
  const short = want.length < got.length ? want : got;
  if (!(want.startsWith(got) || got.startsWith(want)) || short.length < Math.min(6, want.length)) return false;
  const sn = surnameOf(b.author);
  return !sn || sn.length < 3 || fold((authors || []).join(' ')).includes(sn);
}
export const gbImage = (links) => {
  const u = links && (links.thumbnail || links.smallThumbnail);
  return u ? safeCover(u).replace(/&edge=curl/, '') + '&fife=w600' : '';
};

// Real covers, the first sharp one (300 px wide or more, in source order)
// first, then the rest from the largest: a 128 px thumbnail is a last resort.
export const SHARP = 300;
export function bestFirst(urls, sizes) {
  const ok = urls.map((u, i) => ({ u, s: sizes[i] })).filter((x) => looksLikeCover(x.s));
  const sharp = ok.filter((x) => x.s.w >= SHARP);
  const soft = ok.filter((x) => x.s.w < SHARP).sort((a, b) => b.s.w - a.s.w);
  return [...sharp, ...soft].map((x) => x.u);
}

/** The cover links in a Google Books, Open Library and Apple Books search's
 *  answers (any may be null), in that order. `strict`: only the hits that are
 *  the same book (sameBook). */
export function searchHits(b, g, o, a, strict) {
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
  return out;
}
