// The app's copy of the write rules (localScript, js/rules.js) against the
// script's own (apps-script/*.gs): the same changes, on the same library, must
// leave the same books, loans and wishes. The app shows its guess at once and
// the sheet's answer replaces it, so any difference here is a book that
// changes on screen a second after you touch it (or, offline, until the sheet
// answers).
const test = require('node:test');
const { makeRuntime, assert } = require('./harness');

const T = 'tok';
const clone = (o) => JSON.parse(JSON.stringify(o));

// What both sides must agree on. Left out: the row (`r`, the sheet's own
// bookkeeping) and `subjects`, which the script guesses from catalogues the
// app doesn't ask.
// Empty ('', [], {}) and missing are the same to the app (fromApi reads both as none).
const empty = (v) =>
  v == null || v === '' || (Array.isArray(v) ? !v.length : typeof v === 'object' && !Object.keys(v).length);
const bookOf = (b) => {
  const { r, subjects, ...rest } = b;
  return Object.fromEntries(Object.entries(rest).filter(([, v]) => !empty(v)));
};
const booksOf = (list) => list.map(bookOf).sort((a, b) => String(a.id).localeCompare(String(b.id)));
const loansOf = (list) =>
  list
    .map(({ id, bookId, book, borrowedBy, lentBy, library }) => ({ id, bookId, book, borrowedBy, lentBy, library }))
    .sort((a, b) => a.id.localeCompare(b.id));
const wishesOf = (list) =>
  list
    .map(({ w, t, a, isbn, by, link }) => ({ w, t, a, isbn: isbn || '', by: by || '', link: link || '' }))
    .sort((a, b) => a.w.localeCompare(b.w));

// Field by field, so a failure reads "book B0002 rd: app {} script undefined", not two lists.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function differences(kind, app, script, key) {
  const out = [];
  const byKey = (list) => new Map(list.map((x) => [x[key], x]));
  const A = byKey(app),
    S = byKey(script);
  for (const k of new Set([...A.keys(), ...S.keys()])) {
    const a = A.get(k),
      b = S.get(k);
    if (!a || !b) {
      out.push(`${kind} ${k}: only in the ${a ? 'app' : 'script'}`);
      continue;
    }
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!same(a[f], b[f])) out.push(`${kind} ${k} ${f}: app ${JSON.stringify(a[f])}, script ${JSON.stringify(b[f])}`);
    }
  }
  return out;
}

test('parity: every write gives the same library through the script and through the app', async () => {
  const { localScript } = await import('../js/rules.js');
  const R = makeRuntime();
  R.prepare();
  const start = R.get({ action: 'books' });
  const L = localScript().use(
    clone({
      books: start.books,
      loans: start.loans,
      past: start.past || [],
      review: start.review || [],
      wish: start.wish || [],
    }),
  );

  const shelfA = 'Cubotti - soggiorno',
    shelfB = 'Libreria - ingresso';
  const pick = start.books.find(
    (b) => b.l && !b.l.includes(',') && !b.f && !start.loans.some((l) => l.bookId === b.id),
  );
  assert.ok(pick, 'a book to work with');
  const id = pick.id;
  let t = pick.t;
  let added = null,
    loan = null;

  // [what it is, action, payload]. Payloads are built when the step runs, from what earlier steps made.
  const steps = [
    [
      'add a paper book',
      'addBook',
      () => ({
        title: 'Lessico famigliare',
        author: 'Natalia Ginzburg',
        shelf: shelfA,
        isbn: '9788806219505',
        year: '1963',
        publisher: 'Einaudi',
      }),
    ],
    [
      'add one lent to us',
      'addBook',
      () => ({ title: 'Stoner', author: 'John Williams', format: 'Da altri', borrowedFrom: 'Zia Carla' }),
    ],
    [
      'add one typed carelessly',
      'addBook',
      () => ({ title: '  il barone rampante ', author: 'CALVINO, ITALO', shelf: shelfB }),
    ],
    [
      'add a dictionary without an author',
      'addBook',
      () => ({ title: 'Dizionario italiano : Garzanti', shelf: shelfB }),
    ],
    [
      'a wish typed carelessly',
      'saveWish',
      () => ({ title: 'la luna e i falò : romanzo', author: 'Cesare <1908-1950> Pavese', requestedBy: 'Marco' }),
    ],
    ['add a Kindle book', 'addBook', () => ({ title: 'Il nome della rosa', author: 'Umberto Eco', format: 'Kindle' })],
    ['read', 'setRead', () => ({ id, title: t, member: 'Marco', read: true, date: '2026-11-02' })],
    ['unread', 'setRead', () => ({ id, title: t, member: 'Marco', read: false })],
    ['on Da leggere', 'setToRead', () => ({ id, title: t, member: 'Sara', on: true })],
    ['started', 'setReading', () => ({ id, title: t, member: 'Sara', on: true, date: '2026-12-01' })],
    ['taken', 'setHeldBy', () => ({ id, title: t, heldBy: 'Marco' })],
    ['put back elsewhere', 'setHeldBy', () => ({ id, title: t, heldBy: '', library: shelfB })],
    ['one more copy', 'addCopies', () => ({ id, title: t, delta: 1 })],
    ['a copy on another shelf', 'addCopyToShelf', () => ({ id, title: t, library: shelfA })],
    // Several copies (#78): one each, from a shelf; one taken over; each put back.
    ['Mamma takes a copy', 'setHeldBy', () => ({ id, title: t, member: 'Mamma', on: true, from: shelfA })],
    ['Marco takes another', 'setHeldBy', () => ({ id, title: t, member: 'Marco', on: true, from: '' })],
    ["Sara takes Mamma's", 'setHeldBy', () => ({ id, title: t, member: 'Sara', on: true, takeFrom: 'Mamma' })],
    [
      'Marco puts his back elsewhere',
      'setHeldBy',
      () => ({ id, title: t, member: 'Marco', on: false, library: shelfB }),
    ],
    ['Sara puts hers back', 'setHeldBy', () => ({ id, title: t, member: 'Sara', on: false, library: shelfA })],
    ['Marco takes one again', 'setHeldBy', () => ({ id, title: t, member: 'Marco', on: true, from: shelfA })],
    // Copies per shelf: one more on a shelf it's on, one moved, one fewer, back elsewhere, edits.
    ['a copy more where it is', 'addCopyToShelf', () => ({ id, title: t, library: shelfA })],
    ['and another', 'addCopies', () => ({ id, title: t, delta: 1 })],
    ['one copy moved', 'setLibrary', () => ({ id, title: t, from: shelfA, library: shelfB })],
    ['one fewer there', 'removeShelf', () => ({ id, title: t, library: shelfA })],
    [
      'his back elsewhere',
      'setHeldBy',
      () => ({ id, title: t, member: 'Marco', on: false, from: shelfA, library: shelfB }),
    ],
    [
      'shelves edited',
      'updateBook',
      () => ({ id, title: t, patch: { library: `Mensola - corridoio, ${shelfB}, ${shelfA}` } }),
    ],
    ['copies edited', 'updateBook', () => ({ id, title: t, patch: { copies: 5 } })],
    ['copies edited down', 'updateBook', () => ({ id, title: t, patch: { copies: 2 } })],
    ['one shelf less', 'removeShelf', () => ({ id, title: t, library: shelfA })],
    ['moved', 'setLibrary', () => ({ id, title: t, library: shelfA })],
    [
      'edited',
      'updateBook',
      () => ({
        id,
        title: t,
        patch: { notes: 'Prima edizione', year: '1950', seriesName: 'Classici', seriesOrder: '3' },
      }),
    ],
    [
      'renamed carelessly, and a blank title ignored',
      'updateBook',
      () => ({ id, title: t, patch: { author: 'J.K.  Rowling; J.K. Rowling' } }),
    ],
    ['retitled', 'updateBook', () => ({ id, title: t, patch: { title: 'Titolo nuovo : sottotitolo' } })],
    ['a new cover', 'setCover', () => ({ id, title: t, cover: 'https://covers.example/x.jpg' })],
    ['lent', 'lendBook', () => ({ id, title: t, borrowedBy: 'Luca B.', lentBy: 'Marco', library: shelfA })],
    ['returned', 'returnBook', () => ({ loanId: loan, id, title: t, library: shelfA })],
    ['given away', 'markGone', () => ({ id, title: t, reason: 'Regalato' })],
    ['back on a shelf', 'addCopyToShelf', () => ({ id, title: t, library: shelfB })],
    ['the lent-to-us book given back', 'markGone', () => ({ id: added.stoner, title: 'Stoner', reason: 'Restituito' })],
    ['the lent-to-us book bought', 'addCopyToShelf', () => ({ id: added.stoner, title: 'Stoner', library: shelfA })],
    [
      'a wish',
      'saveWish',
      () => ({ title: 'Il Gattopardo', author: 'Giuseppe Tomasi di Lampedusa', requestedBy: 'Sara' }),
    ],
    // Editions (F8): linked when added or later, reading per work, translations refused, the main removed.
    [
      'another edition, linked as it is added',
      'addBook',
      () => ({
        title: 'Lessico famigliare',
        author: 'Natalia Ginzburg',
        shelf: shelfB,
        isbn: '9788804668237',
        publisher: 'Mondadori',
        editionOf: added.lessico,
      }),
      { name: 'lessico2' },
    ],
    [
      'a third edition, added on its own',
      'addBook',
      () => ({
        title: 'Lessico famigliare : romanzo',
        author: 'Natalia Ginzburg',
        shelf: shelfA,
        isbn: '9788806180010',
      }),
      { name: 'lessico3' },
    ],
    [
      'a translation',
      'addBook',
      () => ({ title: 'Lessico famigliare', author: 'Natalia Ginzburg', language: 'English', isbn: '9781681370088' }),
      { name: 'lexicon' },
    ],
    [
      'a translation added as an edition: refused',
      'addBook',
      () => ({ title: 'Family Lexicon', language: 'English', isbn: '9781681370089', editionOf: added.lessico }),
      { refused: true },
    ],
    ['linked from the tip', 'linkEditions', () => ({ main: added.lessico, other: added.lessico3 })],
    [
      'a translation linked: refused',
      'linkEditions',
      () => ({ main: added.lessico, other: added.lexicon }),
      { refused: true },
    ],
    [
      'a book with itself: refused',
      'linkEditions',
      () => ({ main: added.lessico, other: added.lessico }),
      { refused: true },
    ],
    [
      'one lent to us',
      'addBook',
      () => ({ title: 'Lessico famigliare', author: 'Natalia Ginzburg', isbn: '9788806224127', format: 'Da altri' }),
      { name: 'lent' },
    ],
    [
      'a book lent to us: refused',
      'linkEditions',
      () => ({ main: added.lessico, other: added.lent }),
      { refused: true },
    ],
    ['Sara wants one edition', 'setToRead', () => ({ id: added.lessico2, member: 'Sara' })],
    ['and another one: nothing added', 'setToRead', () => ({ id: added.lessico3, member: 'Sara' })],
    ['Sara starts a third', 'setReading', () => ({ id: added.lessico, member: 'Sara', date: '2026-12-02' })],
    ['Marco wants one', 'setToRead', () => ({ id: added.lessico3, member: 'Marco' })],
    ['and reads another', 'setRead', () => ({ id: added.lessico2, member: 'Marco', date: '2026-12-05' })],
    ['and again on a third', 'setRead', () => ({ id: added.lessico, member: 'Marco', date: '2026-12-06' })],
    ['Letto undone on the work', 'setRead', () => ({ id: added.lessico3, member: 'Marco', read: false })],
    ['the main unlinked: a new main', 'unlinkEdition', () => ({ id: added.lessico })],
    ['linked back, to the other main', 'linkEditions', () => ({ main: added.lessico, other: added.lessico2 })],
    ['one edition given away stays linked', 'markGone', () => ({ id: added.lessico3, reason: 'Regalato' })],
    ['two books said apart', 'keepApart', () => ({ a: added.lessico, b: added.lexicon })],
    ['removed by mistake', 'deleteBook', () => ({ id: added.lessico, title: 'Lessico famigliare' })],
    ['the last two unlinked', 'unlinkEdition', () => ({ id: added.lessico3 })],
  ];

  const diffs = [];
  for (const [what, action, make, opt = {}] of steps) {
    const p = make();
    const s = R.post({ action, token: T, ...p });
    let l;
    try {
      l = L.run(action, clone(p));
    } catch (e) {
      l = { error: e.message };
    }
    if (opt.refused) {
      if (!s.error || !l.error || s.error !== l.error)
        diffs.push(`${what}: script ${s.error || 'ok'}, app ${l.error || 'ok'}`);
      continue;
    }
    if (s.error || l.error) {
      diffs.push(`${what}: script ${s.error || 'ok'}, app ${l.error || 'ok'}`);
      continue;
    }
    if (action === 'addBook') {
      added = added || {};
      const name =
        opt.name || { 'Lessico famigliare': 'lessico', Stoner: 'stoner', 'Il nome della rosa': 'rosa' }[p.title];
      if (name) added[name] = s.book.id;
    }
    if (action === 'lendBook') loan = s.loanId;
    if (action === 'updateBook' && p.id === id && s.book) t = s.book.t;
    // The app can only guess a new loan's id (it doesn't see returned loans, which
    // the sheet counts): the queue swaps in the sheet's id when it answers (write/flush in api.js). So does this.
    if (s.loanId && l.loanId !== s.loanId) {
      const st = L.state();
      st.loans.forEach((x) => {
        if (x.id === l.loanId) x.id = s.loanId;
      });
      L.use(st);
    }
    // After each change, the whole library on both sides.
    const now = R.get({ action: 'books' });
    const app = L.state();
    const d = [
      ...differences('book', booksOf(app.books), booksOf(now.books), 'id'),
      ...differences('loan', loansOf(app.loans), loansOf(now.loans), 'id'),
      ...differences('returned loan', loansOf(app.past || []), loansOf(now.past || []), 'id'),
      ...differences('wish', wishesOf(app.wish), wishesOf(now.wish || []), 'w'),
      ...(same(app.apart || [], now.apart || [])
        ? []
        : [`apart: app ${JSON.stringify(app.apart)}, script ${JSON.stringify(now.apart)}`]),
    ];
    // What the answer says changed: the same books on both sides (the app merges them).
    const ids = (r) => [r.book?.id, ...(r.books || []).map((b) => b.id)].filter(Boolean).sort();
    if (!same(ids(s), ids(l))) d.push(`answer's books: app ${ids(l)}, script ${ids(s)}`);
    if (d.length) {
      diffs.push(`${what} (${action}):\n  ${d.join('\n  ')}`);
      break;
    } // the next steps would only repeat it
  }
  assert.deepEqual(diffs, [], diffs.join('\n\n'));
});

test('parity: the same-work key (F8) gives the same answer in the app and in the script', async () => {
  const { sameWork, workKey } = await import('../js/rules.js');
  const R = makeRuntime();
  const base = { t: 'Lessico famigliare', a: 'Natalia Ginzburg', isbn: '9788806219505' };
  const other = { ...base, isbn: '9788804668237' };
  // [what, a, b, are they editions of one work?]
  const cases = [
    ['same title and author, another ISBN', base, other, true],
    ['a subtitle', base, { ...other, t: 'Lessico famigliare. Romanzo' }, true],
    ['a leading article and accents', { ...base, t: "L'isola del tesoro" }, { ...other, t: 'Isola del tesòro' }, true],
    ['the author spelled another way', base, { ...other, a: 'NATALIA  Ginzburg' }, true],
    [
      'two authors in another order',
      { ...base, a: 'Carlo Fruttero, Franco Lucentini' },
      { ...other, a: 'Franco Lucentini; Carlo Fruttero' },
      true,
    ],
    ['a volume number on one only', { ...base, sn: 'Opere', so: '2' }, other, true],
    ['a translation', base, { ...other, lang: 'English' }, false],
    ['two translations in the same language', { ...base, lang: 'English' }, { ...other, lang: 'English' }, true],
    ['the same ISBN: the same book', base, { ...base }, false],
    ['an ISBN-10 and its ISBN-13', { ...base, isbn: '8806219502' }, { ...base, isbn: '9788806219505' }, false],
    ['no ISBN on one', base, { ...other, isbn: '' }, false],
    ['a book lent to us', base, { ...other, f: 'Da altri' }, false],
    ['a book no longer in the house', base, { ...other, g: 'Regalato' }, false],
    ['two volumes of a series', { ...base, so: '1' }, { ...other, so: '2' }, false],
    ['another title', base, { ...other, t: 'Le voci della sera' }, false],
    ['another author', base, { ...other, a: 'Cesare Pavese' }, false],
    ['no author', { ...base, a: '' }, { ...other, a: '' }, false],
  ];
  const out = [];
  for (const [what, a, b, want] of cases) {
    const app = sameWork(a, b),
      script = R.ctx.sameWork_(a, b);
    if (app !== want || script !== want) out.push(`${what}: want ${want}, app ${app}, script ${script}`);
    if (workKey(a) !== R.ctx.workKey_(a)) out.push(`${what}: key app ${workKey(a)}, script ${R.ctx.workKey_(a)}`);
  }
  assert.deepEqual(out, [], out.join('\n'));
});

test('parity: the tidy rules in js/tidy.js are the same text as in apps-script/tidy.gs', () => {
  const fs = require('fs'),
    path = require('path');
  const api = fs.readFileSync(path.join(__dirname, '../apps-script/tidy.gs'), 'utf8');
  const rules = fs.readFileSync(path.join(__dirname, '../js/tidy.js'), 'utf8');
  const from = '// Titles are written "Titolo. Sottotitolo"',
    last = 'function romanNumeral_(n) {';
  const a = api.indexOf(from),
    b = api.indexOf('\n}\n', api.indexOf(last)) + 3;
  assert.ok(a > 0 && b > a, 'the block is still in tidy.gs');
  assert.ok(
    rules.includes(api.slice(a, b)),
    'js/tidy.js holds the same text: copy it again from apps-script/tidy.gs (from "' +
      from +
      '" to the end of romanNumeral_)',
  );
});

test('parity: the lists for a sheet without a Settings tab are the same in the app and in the script', async () => {
  // The Settings tab is the source in use (settings.gs, applySettings in family.js);
  // these are what a new sheet starts from, kept in four places.
  const vm = require('vm');
  const R = makeRuntime();
  const gs = JSON.parse(
    vm.runInContext(
      'JSON.stringify({ FORMATS, GONE_REASONS, NOT_OURS, FAMILY_MEMBERS, SHELVES, SHELF_SEED, SUBJECTS, LANGUAGE_VALUES })',
      R.ctx,
    ),
  );
  const rules = await import('../js/rules.js');
  const family = await import('../js/family.js');
  assert.deepEqual(rules.FORMATS, gs.FORMATS, 'formats');
  assert.equal(rules.NOT_OURS, gs.NOT_OURS, 'NOT_OURS');
  assert.deepEqual([...rules.GONE_REASONS, rules.GIVEN_BACK], gs.GONE_REASONS, 'why a book left');
  assert.deepEqual(
    family.MEMBERS.map((m) => m.name),
    gs.FAMILY_MEMBERS,
    'family',
  );
  assert.deepEqual(
    family.SHELVES.map((s) => [s.key, s.short, s.room]),
    gs.SHELF_SEED,
    'shelves: settings.gs SHELF_SEED',
  );
  assert.deepEqual(
    family.SHELVES.map((s) => s.key),
    gs.SHELVES,
    'shelves: sheet.gs SHELVES',
  );
  assert.deepEqual(family.SUBJECTS, gs.SUBJECTS, 'subjects');
  assert.deepEqual(Object.keys(family.LANGUAGES), gs.LANGUAGE_VALUES, 'languages');
  // scripts/sync.py, read as text (a Python list of plain strings is JSON once its quotes are).
  const py = require('fs').readFileSync(require('path').join(__dirname, '../scripts/sync.py'), 'utf8');
  const pyList = (name) => JSON.parse(py.match(new RegExp(`^${name} = (\\[.*\\])$`, 'm'))[1].replace(/'/g, '"'));
  assert.deepEqual(pyList('FAMILY'), gs.FAMILY_MEMBERS, 'family: sync.py');
  assert.deepEqual(pyList('FORMATS'), gs.FORMATS, 'formats: sync.py');
});
