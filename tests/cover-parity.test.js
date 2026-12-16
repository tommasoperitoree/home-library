// The cover search exists twice: in the browser (js/covers.js, its rules in
// js/cover-rules.js) and in the script (apps-script/covers.gs), which serves
// the Shortcut, the enrichment trigger and the backfill, where there is no
// browser. Loading an image differs (an <img> there, UrlFetchApp here); the
// rules must not. These tests give both the same inputs and expect the same
// answer: where to look, what counts as a cover, which one wins, whether a
// search hit is the same book, and what a catalogue's answer yields.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('vm');
const { makeRuntime } = require('./harness');

const gs = (() => {
  const R = makeRuntime();
  const get = (name) => vm.runInContext(name, R.ctx);
  return {
    candidates: get('coverCandidates_'),
    looks: get('looksLikeCover_'),
    best: get('bestCover_'),
    same: get('sameBook_'),
    hits: get('searchHits_'),
    image: get('googleImage_'),
    isbn10: get('isbn10_'),
    isbnKey: get('isbnKey_'),
  };
})();
const app = () => import('../js/cover-rules.js');
// Results from the script's sandbox, compared as plain data.
const plain = (v) => JSON.parse(JSON.stringify(v ?? null));

test('covers, parity: the same places to look for an ISBN, best first', async () => {
  const m = await app();
  for (const isbn of ['9788806219352', '9788845292613', '9791255022077', '9780306406157']) {
    assert.deepEqual(m.isbnCandidates(isbn), plain(gs.candidates(isbn)), isbn);
    assert.equal(m.isbn10(isbn), gs.isbn10(isbn), 'ISBN-10 of ' + isbn);
  }
  // An ISBN-10 is searched as its ISBN-13 on both sides (to13 in the app, isbnKey_ here).
  for (const ten of ['8806219359', '880621935X', '0306406152']) {
    const d = m.digits(ten);
    assert.equal(m.to13(d), gs.isbnKey(ten), ten);
  }
});

test('covers, parity: the same images count as covers', async () => {
  const m = await app();
  const W = [1, 69, 70, 100, 127, 128, 129, 200, 299, 300, 600, 1200];
  const H = [1, 109, 110, 140, 147, 170, 184, 200, 345, 450, 900, 1800];
  for (const w of W) for (const h of H) assert.equal(m.looksLikeCover({ w, h }), gs.looks({ w, h }), `${w}×${h}`);
  assert.equal(m.looksLikeCover(null), gs.looks(null));
});

test('covers, parity: the same cover wins (the first sharp one, else the largest)', async () => {
  const m = await app();
  // Random candidate lists, the same seed every run.
  let seed = 7;
  // mulberry32: 32-bit integer maths (a plain multiply would lose precision and repeat).
  const rnd = (n) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
  const SIZES = [
    null,
    { w: 1, h: 1 },
    { w: 500, h: 500 },
    { w: 128, h: 170 },
    { w: 128, h: 184 },
    { w: 128, h: 196 },
    { w: 180, h: 270 },
    { w: 299, h: 450 },
    { w: 300, h: 450 },
    { w: 536, h: 800 },
    { w: 600, h: 900 },
    { w: 250, h: 380 },
  ];
  for (let k = 0; k < 2000; k++) {
    const n = 1 + rnd(6);
    const urls = Array.from({ length: n }, (_, i) => 'u' + i);
    const sizes = urls.map(() => SIZES[rnd(SIZES.length)]);
    assert.equal(m.bestFirst(urls, sizes)[0] || null, gs.best(urls, sizes), JSON.stringify(sizes));
  }
});

test('covers, parity: the same search hits are the same book', async () => {
  const m = await app();
  const cases = [
    [{ title: 'Il nome della rosa', author: 'Umberto Eco' }, 'Nome della rosa', ['Umberto Eco']],
    [{ title: 'Il nome della rosa', author: 'Umberto Eco' }, 'Il nome della rosa: romanzo', ['U. Eco']],
    [{ title: 'Il nome della rosa', author: 'Umberto Eco' }, 'Il nome della rosa', ['Leonardo Sciascia']],
    // A hit's title much shorter than the book's: too short to trust under 6 letters.
    [{ title: 'Il nome della rosa', author: 'Umberto Eco' }, 'Nome', ['Umberto Eco']],
    [{ title: 'Il nome della rosa', author: 'Umberto Eco' }, 'Il nome', ['Umberto Eco']],
    [{ title: 'Il barone rampante', author: 'Italo Calvino' }, 'Barone', ['Italo Calvino']],
    [
      { title: "L'amica geniale. Infanzia, adolescenza", author: 'Elena Ferrante' },
      "L'amica geniale",
      ['Elena Ferrante'],
    ],
    [{ title: 'La luna e i falò', author: 'Cesare Pavese' }, 'La luna e i falo', ['PAVESE, CESARE']],
    [{ title: 'Emma', author: 'Jane Austen' }, 'Emma (Penguin Classics)', ['Jane Austen']],
    [{ title: 'Emma', author: 'Jane Austen' }, 'Emmanuel', ['Jane Austen']],
    [{ title: 'Il mondo nuovo', author: 'Aldous Huxley' }, 'Il mondo nuovo - Ritorno al mondo nuovo', ['Huxley']],
    [{ title: 'Canti', author: '' }, 'Canti', []],
    [{ title: 'Odissea', author: 'Omero' }, 'Odissea', ['Homer']],
    [{ title: 'It', author: 'Stephen King' }, 'It', ['Stephen King']],
    [{ title: 'Le città invisibili', author: 'Italo Calvino, Primo Levi' }, 'Città invisibili', ['Calvino']],
    [{ title: '', author: 'Nessuno' }, 'Qualcosa', ['Nessuno']],
    [{ title: 'Der Prozess', author: 'Franz Kafka' }, 'Prozess', ['Kafka, Franz']],
  ];
  for (const [b, title, authors] of cases)
    assert.equal(m.sameBook(b, title, authors), gs.same(b, title, authors), `${b.title} / ${title} / ${authors}`);
});

test("covers, parity: the same covers from the catalogues' answers, and Google's links made the same way", async () => {
  const m = await app();
  const book = { title: 'Il barone rampante', author: 'Italo Calvino' };
  const google = {
    items: [
      {
        volumeInfo: {
          title: 'Il barone rampante',
          authors: ['Italo Calvino'],
          imageLinks: {
            thumbnail:
              'http://books.google.com/books/content?id=a&printsec=frontcover&img=1&zoom=1&edge=curl&source=gbs_api',
          },
        },
      },
      {
        volumeInfo: {
          title: 'Il visconte dimezzato',
          authors: ['Italo Calvino'],
          imageLinks: { thumbnail: 'http://books.google.com/x' },
        },
      },
      {
        volumeInfo: {
          title: 'Barone rampante',
          authors: ['Calvino'],
          imageLinks: { smallThumbnail: 'https://books.google.com/y?id=b' },
        },
      },
      { volumeInfo: { title: 'Il barone rampante' } },
    ],
  };
  const open = {
    docs: [
      { title: 'Il barone rampante', author_name: ['Italo Calvino'], cover_i: 123 },
      { title: 'Il barone rampante', author_name: ['Altri'], cover_i: 9 },
      { title: 'Il barone rampante' },
    ],
  };
  const itunes = {
    results: [
      {
        trackName: 'Il barone rampante',
        artistName: 'Italo Calvino',
        artworkUrl100: 'https://is1.mzstatic.com/a/100x100bb.jpg',
      },
      { trackName: 'Altro', artistName: 'Italo Calvino', artworkUrl100: 'https://is1.mzstatic.com/b/100x100bb.jpg' },
    ],
  };
  for (const [g, o, a] of [
    [google, open, itunes],
    [null, open, null],
    [google, null, itunes],
    [null, null, null],
    [{}, { docs: [] }, { results: [] }],
  ])
    assert.deepEqual(m.searchHits(book, g, o, a, true), plain(gs.hits(book, g, o, a)));
  assert.equal(m.searchHits(book, google, open, itunes, true).length, 4, 'the right book from each catalogue');
  for (const links of [
    { thumbnail: 'http://books.google.com/b?id=1&edge=curl' },
    { smallThumbnail: 'https://books.google.com/b?id=2' },
    { thumbnail: 'https://books.googleusercontent.com/c' },
    {},
    null,
  ])
    assert.equal(m.gbImage(links) || null, gs.image(links), JSON.stringify(links));
});
