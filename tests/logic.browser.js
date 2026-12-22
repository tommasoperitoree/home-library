// The app's own logic, tested directly: sorting, search, filters, author
// matching, a book's status and the shelf check. The app's modules touch the
// page as they load, so these run in the browser, on the demo app: each test
// imports the very modules the page is using and gives them a small library
// of its own (the same compact format the sheet sends). Run with:
// npm run test:app.
const test = require('node:test');
const assert = require('assert');
const { serve, close } = require('./serve');

let browser, page, base;

// A valid ISBN-13 from its first 12 digits.
const isbn13 = (twelve) => {
  let t = 0;
  for (let i = 0; i < 12; i++) t += +twelve[i] * (i % 2 ? 3 : 1);
  return twelve + ((10 - (t % 10)) % 10);
};
const SOGG = 'Cubotti - soggiorno',
  INGR = 'Libreria - ingresso';
// Who has what, as the sheet sends it. B2's ISBN-10 is 8806219359.
const LIBRARY = {
  books: [
    { id: 'B1', t: 'Il nome della rosa', a: 'Umberto Eco', l: SOGG, isbn: isbn13('978884529261'), added: '2026-01-10' },
    { id: 'B2', t: 'La luna e i falò', a: 'Cesare Pavese', l: SOGG, isbn: '9788806219352', added: '2026-03-01' },
    {
      id: 'B3',
      t: 'Il barone rampante',
      a: 'Italo Calvino',
      l: INGR,
      isbn: isbn13('978880466823'),
      sn: 'I nostri antenati',
      so: 2,
      added: '2025-12-01',
    },
    {
      id: 'B4',
      t: 'Il visconte dimezzato',
      a: 'Italo Calvino',
      l: INGR,
      sn: 'I nostri antenati',
      so: 1,
      added: '2026-02-01',
    },
    { id: 'B5', t: 'Àlbum di famiglia', a: 'Gabriel García Márquez', l: SOGG, h: 'Giulia', added: '2026-04-01' },
    { id: 'B6', t: 'Stoner', a: 'John Williams', f: 'Da altri', bf: 'Zia Carla', added: '2026-05-01' },
    { id: 'B7', t: 'Harry Potter e la pietra filosofale', a: 'J. K. Rowling', f: 'Kindle', added: '2026-06-01' },
    { id: 'B8', t: 'Dizionario dei sinonimi', a: 'AA.VV.', g: 'Regalato', added: '2024-01-01' },
    {
      id: 'B9',
      t: 'Lessico famigliare',
      a: 'Natalia Ginzburg',
      l: SOGG,
      isbn: isbn13('978880621950'),
      added: '2026-07-01',
    },
    { id: 'B10', t: "L'amica geniale", a: 'Elena Ferrante', l: `${SOGG}, ${INGR}`, copies: 2, added: '2026-08-01' },
  ],
  loans: [
    {
      id: 'L001',
      bookId: 'B9',
      book: 'Lessico famigliare',
      borrowedBy: 'Luca B.',
      lentBy: 'Marco',
      library: SOGG,
      dateLent: '2026-01-01',
      expectedReturn: '2026-01-15',
    },
  ],
};

// Runs fn(modules, …args) in the page after loading LIBRARY into the app's state.
// fn goes to the page through Playwright (the app's CSP rightly refuses code
// made from text inside the page), so it can use only its arguments.
async function inApp(fn, ...args) {
  await page.evaluate(async (lib) => {
    const m = {
      api: await import('/js/api.js'),
      state: await import('/js/state.js'),
      lib: await import('/js/libreria.js'),
      check: await import('/js/check.js'),
      search: await import('/js/search.js'),
      scanner: await import('/js/scanner.js'),
    };
    Object.assign(m.state.S, { q: '', shelfF: '', langF: '', subjF: '', avail: 'all', sort: 'title', me: 'Marco' });
    m.state.setData(m.api.normalize(JSON.parse(JSON.stringify(lib))));
    window.__m = m;
  }, LIBRARY);
  return page.evaluate(`(${fn})(window.__m, ...${JSON.stringify(args)})`);
}
// libList() as ids, after setting the given S fields.
const listWith = (fields) =>
  inApp((m, f) => {
    Object.assign(m.state.S, f);
    return m.lib.libList().map((b) => b.id);
  }, fields);

test.before(async () => {
  const { chromium } = require('playwright');
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
  base = await serve();
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await page.goto(base + '/?demo');
  await page.locator('#v-libreria .cell').first().waitFor();
});
test.after(async () => {
  await browser?.close();
  close();
});

test('sorting: by title ignores articles and accents; by author goes by surname; by date, newest first', async () => {
  // Books lent to us (B6) and no longer here (B8) aren't listed until asked for.
  assert.deepEqual(await listWith({ sort: 'title' }), ['B5', 'B10', 'B3', 'B7', 'B9', 'B2', 'B1', 'B4']);
  // Calvino's two by series order, then Eco, Ferrante, Ginzburg, Márquez, Pavese, Rowling.
  assert.deepEqual(await listWith({ sort: 'author' }), ['B4', 'B3', 'B1', 'B10', 'B9', 'B5', 'B2', 'B7']);
  assert.deepEqual(await listWith({ sort: 'recent' }), ['B10', 'B9', 'B7', 'B5', 'B2', 'B4', 'B1', 'B3']);
  const keys = await inApp((m) =>
    ['Il nome della rosa', "L'amica geniale", 'Àlbum', 'The Hobbit', '«Fame»'].map(m.state.titleKey),
  );
  assert.deepEqual(keys, ['nome della rosa', 'amica geniale', 'album', 'hobbit', 'fame»']);
  const surnames = await inApp((m) =>
    [
      'Umberto Eco',
      'Gabriel García Márquez',
      'Ludwig van Beethoven',
      'Edmondo De Amicis',
      'Omero',
      'Italo Calvino, Primo Levi',
    ].map(m.state.surname),
  );
  assert.deepEqual(surnames, ['Eco', 'Márquez', 'van Beethoven', 'De Amicis', 'Omero', 'Calvino']);
});

test('search: every word, any order, without accents; an ISBN with dashes or as ISBN-10 finds its book', async () => {
  assert.deepEqual(await listWith({ q: 'falo luna' }), ['B2']);
  assert.deepEqual(await listWith({ q: 'CALVINO antenati' }), ['B3', 'B4']);
  assert.deepEqual(await listWith({ q: 'marquez' }), ['B5']);
  assert.deepEqual(await listWith({ q: 'calvino rosa' }), [], 'every word must match');
  assert.deepEqual(await listWith({ q: '978-88-06-21935-2' }), ['B2']);
  assert.deepEqual(await listWith({ q: '88-06-21935-9' }), ['B2'], 'ISBN-10');
  // The shelf's short name, and a format.
  assert.deepEqual(await listWith({ q: 'ingresso', sort: 'title' }), ['B10', 'B3', 'B4']);
  assert.deepEqual(await listWith({ q: 'kindle' }), ['B7']);
  // Searching finds the books the list hides: lent to us, no longer here.
  assert.deepEqual(await listWith({ q: 'stoner' }), ['B6']);
  assert.deepEqual(await listWith({ q: 'sinonimi' }), ['B8']);
});

test('filters: a shelf (books on two shelves on both), at home, out of place, lent to us, no longer here', async () => {
  assert.deepEqual(await listWith({ shelfF: INGR }), ['B10', 'B3', 'B4']);
  assert.deepEqual(await listWith({ shelfF: SOGG }), ['B5', 'B10', 'B9', 'B2', 'B1']);
  // At home: not lent, not digital only. Out of place: lent or in someone's hands.
  assert.deepEqual(await listWith({ avail: 'home' }), ['B5', 'B10', 'B3', 'B2', 'B1', 'B4']);
  assert.deepEqual(await listWith({ avail: 'out' }), ['B5', 'B9']);
  const { OTHERS, GONE } = await inApp((m) => ({ OTHERS: m.state.OTHERS, GONE: m.state.GONE }));
  assert.deepEqual(await listWith({ shelfF: OTHERS }), ['B6']);
  assert.deepEqual(await listWith({ shelfF: GONE }), ['B8']);
});

test("a book's status: lent (and how late), in someone's hands, lent to us, digital, gone, on its shelves", async () => {
  const st = await inApp((m) => {
    const s = (id) => m.state.statusOf(m.state.S.byId.get(id));
    const late = s('B9');
    return {
      B9: [late.k, late.text, late.late > 300],
      B5: [s('B5').k, s('B5').text],
      B5me: (() => {
        m.state.S.me = 'Giulia';
        return s('B5').text;
      })(),
      B6: [s('B6').k, s('B6').text],
      B7: [s('B7').k, s('B7').text],
      B8: [s('B8').k, s('B8').short],
      B10: [s('B10').k, s('B10').text],
    };
  });
  assert.deepEqual(st.B9, ['loan', 'Prestato a Luca B.', true]);
  assert.deepEqual(st.B5, ['held', "Ce l'ha Giulia"]);
  assert.equal(st.B5me, "Ce l'hai tu");
  assert.deepEqual(st.B6, ['other', 'Prestato da Zia Carla']);
  assert.deepEqual(st.B7, ['digital', 'Su Kindle']);
  assert.deepEqual(st.B8, ['gone', 'Regalato']);
  assert.deepEqual(st.B10, ['shelf', 'In libreria · Cubotti · Soggiorno, Libreria · Ingresso']);
});

test('author matching: the same person however written, initials, a typo; a new person is new', async () => {
  const r = await inApp((m) =>
    [
      'gabriel garcia marquez', // accents and capitals
      'J.K. Rowling', // dots and spaces
      'U. Eco', // initials of a name in the library
      'Umberto Ecco', // a typo, in a name long enough
      'Italo Calvino', // exactly as in the library
      'Eco', // too short to guess
      'Primo Levi', // someone new
    ].map((n) => m.state.knownAuthor(n)),
  );
  assert.deepEqual(r, ['Gabriel García Márquez', 'J. K. Rowling', 'Umberto Eco', 'Umberto Eco', null, null, null]);
  const people = await inApp((m) => {
    const p = m.state.peopleAll();
    return [p.size, p.get(m.state.personKey('Italo Calvino'))];
  });
  assert.deepEqual(people, [9, { name: 'Italo Calvino', n: 2 }]);
  const byCalvino = await inApp((m) =>
    m.state.S.books.filter(m.state.byPerson(m.state.personKey('ITALO calvino'))).map((b) => b.id),
  );
  assert.deepEqual(byCalvino, ['B3', 'B4']);
});

test('shelf check: seen, missing, out, misplaced, unknown; all well once everything is accounted for', async () => {
  const r = await inApp(
    (m, sogg, b1, b3) => {
      const ck = { shelf: sogg, seen: {}, away: [], unknown: [], here: [] };
      const scans = [b1, b1, b3, '9780000000002'].map((i) => {
        const s = m.check.checkScan(ck, i);
        return [s.k, s.book?.id || null, s.n || 0];
      });
      const ids = (l) => l.map((b) => b.id || b);
      const rep = (x) => ({
        books: ids(x.books),
        ok: ids(x.ok),
        withCode: ids(x.withCode),
        noCode: ids(x.noCode),
        out: ids(x.out),
        misplaced: ids(x.misplaced),
        unknown: x.unknown,
        allWell: x.allWell,
      });
      const first = rep(m.check.checkReport(ck));
      // The rest of the shelf: B2 scanned, B10 (no barcode) ticked by hand; the misplaced
      // one moved here, the unknown code added to the library.
      m.check.checkScan(ck, m.state.S.byId.get('B2').isbn);
      ck.here.push('B10');
      const end = { ...ck, away: [], unknown: [] };
      return { scans, first, end: rep(m.check.checkReport(end)) };
    },
    SOGG,
    LIBRARY.books[0].isbn,
    LIBRARY.books[2].isbn,
  );
  assert.deepEqual(r.scans, [
    ['ok', 'B1', 1],
    ['ok', 'B1', 2],
    ['away', 'B3', 0],
    ['unknown', null, 0],
  ]);
  assert.deepEqual(r.first, {
    books: ['B1', 'B10', 'B9', 'B5', 'B2'], // by author: Eco, Ferrante, Ginzburg, Márquez, Pavese
    ok: ['B1'],
    withCode: ['B2'],
    noCode: ['B10'],
    out: ['B9', 'B5'], // lent, in Giulia's hands: not missing
    misplaced: ['B3'],
    unknown: ['9780000000002'],
    allWell: false,
  });
  // Until December 2026 this was never true: the report tested a function's length.
  assert.equal(r.end.allWell, true);
  assert.deepEqual(r.end.ok, ['B1', 'B10', 'B2']);
});

test('search (🔍): each kind in its own section, best match first; an ISBN finds its book', async () => {
  const r = await inApp((m) => {
    const ids = (x) => x.map((b) => b.id);
    const q = m.search.searchAll;
    return {
      calvino: { books: ids(q('calvino').books), authors: q('calvino').authors.map((a) => a.name) },
      // A title that starts with the words beats one that only has them somewhere.
      rosa: ids(q('rosa').books)[0],
      nome: ids(q('il nome').books)[0],
      // Marco (family) and Márquez (author), each in its section; accents don't matter.
      mar: { family: q('mar').family, authors: q('mar').authors.map((a) => a.name) },
      // Luca of the family and Luca B., who borrowed a book, are two people.
      luca: { family: q('luca').family, people: q('luca').people.map((p) => p.name) },
      series: q('antenati').series.map((s) => s.name),
      isbn10: { isbn: q('88-06-21935-9').isbn, books: ids(q('88-06-21935-9').books) },
      unknown: q('9780000000002'),
      empty: Object.values(q('  ')).every((v) => !v || !v.length),
      nothing: Object.values(q('zzzz')).every((v) => !v || !v.length),
    };
  });
  assert.deepEqual(r.calvino, { books: ['B3', 'B4'], authors: ['Italo Calvino'] });
  assert.equal(r.rosa, 'B1');
  assert.equal(r.nome, 'B1');
  assert.ok(r.mar.family.includes('Marco'), 'Marco: ' + r.mar.family);
  assert.deepEqual(r.mar.authors, ['Gabriel García Márquez']);
  assert.ok(r.luca.family.includes('Luca'));
  assert.deepEqual(r.luca.people, ['Luca B.']);
  assert.deepEqual(r.series, ['I nostri antenati']);
  assert.deepEqual(r.isbn10, { isbn: '9788806219352', books: ['B2'] });
  assert.equal(r.unknown.isbn, '9780000000002', 'an ISBN we lack is still read as one');
  assert.deepEqual(r.unknown.books, []);
  assert.ok(r.empty, 'nothing typed, nothing found');
  assert.ok(r.nothing);
});

test('shelf check: a book whose code is not an ISBN is found by it, on its shelf or another', async () => {
  const r = await inApp((m, sogg) => {
    const sc = m.scanner;
    const b = m.state.S.books.find((x) => x.shelves.includes(sogg));
    const other = m.state.S.books.find((x) => x.shelves.length && !x.shelves.includes(sogg));
    const was = [b.isbn, other.isbn];
    b.isbn = '8 012345 678901'; // as typed in the sheet
    other.isbn = '0123456';
    try {
      const accept = sc.knownCode(m.state.S.books);
      const ck = { shelf: sogg, seen: {}, away: [], unknown: [], here: [] };
      return {
        keys: [sc.codeKey('978-88-04-66829-8'), sc.codeKey('8012345678901'), sc.codeKey('12-34'), sc.codeKey('')],
        accepted: [accept('8012345678901'), accept('0123456'), accept('8000000000000')],
        here: m.check.checkScan(ck, '8012345678901').k,
        away: m.check.checkScan(ck, '0123456').k,
        withCode: m.check.checkReport(ck).withCode.some((x) => x.id === b.id) || !!ck.seen[b.id],
      };
    } finally {
      [b.isbn, other.isbn] = was;
    }
  }, SOGG);
  assert.deepEqual(r, {
    keys: ['9788804668298', '8012345678901', null, null],
    accepted: ['8012345678901', '0123456', null],
    here: 'ok',
    away: 'away',
    withCode: true,
  });
});
