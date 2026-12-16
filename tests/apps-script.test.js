// Run with: node --test
// Exercises the Apps Script web app (apps-script/*.gs) on a copy of the
// library rebuilt from data/*.json, with the network mocked. The copy starts
// in the sheet's old layout; prepareSheet turns it into the new one, and
// every test after that runs on the new layout.
const test = require('node:test');
const fs = require('fs');
const path = require('path');
const { makeRuntime, assert } = require('./harness');
const t = (name, fn) => test(name, fn);
const BOOKS = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/books.json'), 'utf8'));
const FIRST = BOOKS[0];
const T = 'tok';

// Fake images, as UrlFetchApp hands them over (bytes, signed like Java's).
const signed = (a) => a.map((x) => (x > 127 ? x - 256 : x));
const png = (w, h) =>
  signed([
    0x89,
    0x50,
    0x4e,
    0x47,
    13,
    10,
    26,
    10,
    0,
    0,
    0,
    13,
    73,
    72,
    68,
    82,
    w >>> 24,
    (w >> 16) & 255,
    (w >> 8) & 255,
    w & 255,
    h >>> 24,
    (h >> 16) & 255,
    (h >> 8) & 255,
    h & 255,
    8,
    2,
    0,
    0,
    0,
  ]);
const jpeg = (w, h) =>
  signed([
    0xff,
    0xd8,
    0xff,
    0xe0,
    0,
    16,
    74,
    70,
    73,
    70,
    0,
    1,
    1,
    0,
    0,
    1,
    0,
    1,
    0,
    0,
    0xff,
    0xdb,
    0,
    4,
    0,
    0,
    0xff,
    0xc0,
    0,
    17,
    8,
    h >> 8,
    h & 255,
    w >> 8,
    w & 255,
    3,
    1,
    0x22,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);
const img = (bytes, type = 'image/jpeg') => ({ code: 200, headers: { 'Content-Type': type }, bytes });

const R = makeRuntime();
const { post, get, sheets } = R;
const head = (name, rt = R) => rt.sheets[name]._data()[0];

t('books: before prepareSheet, the same shape scripts/sync.py writes', () => {
  const d = get({ action: 'books' });
  assert.equal(d.books.length, BOOKS.length);
  assert.deepEqual(d.books[0], FIRST);
  assert.equal(d.loans.length, 4);
  assert.ok(d.loans.every((l) => /\d\d\/\d\d\/\d{4}/.test(l.dateLent)));
});

t('prepareSheet: BookIDs, ReadLog, loans by BookID, no formulas, no summary tabs', () => {
  const readsBefore = BOOKS.reduce((n, b) => n + (b.rb || []).length, 0);
  const done = R.prepare();
  assert.ok(done.some((x) => /BookID assegnati/.test(x)));
  const h = head('Books');
  assert.equal(h[0], 'BookID');
  assert.ok(h.includes('Added') && !h.includes('Scanned time'));
  for (const gone of ['Status', 'Active Loans', 'ReadBy']) assert.ok(!h.includes(gone), gone);
  assert.deepEqual(head('ReadLog'), ['BookID', 'Reader', 'Started', 'Finished']);
  assert.equal(sheets.ReadLog.getLastRow() - 1, readsBefore);
  assert.equal(head('Loans')[1], 'BookID');
  assert.ok(!sheets.Stats && !sheets.Authors && !sheets.Wishlist);
  const d = get({ action: 'books' });
  assert.equal(d.books[0].id, 'B0001');
  assert.equal(new Set(d.books.map((b) => b.id)).size, d.books.length, 'every book has its own id');
  const { id, subjects, ...rest } = d.books[0];
  const { subjects: oldSubjects, ...first } = FIRST;
  assert.deepEqual(rest, first, 'nothing else changed');
  assert.equal(oldSubjects, 'Sublime');
  assert.equal(subjects, undefined, 'a heading that maps to no subject goes');
  assert.deepEqual(
    d.books.filter((b) => b.rb).map((b) => b.rb),
    BOOKS.filter((b) => b.rb).map((b) => b.rb),
    'who read what survived',
  );
  const lent = BOOKS.find((b) => b.t === d.loans[0].book);
  assert.ok(d.loans[0].bookId && d.books.find((b) => b.id === d.loans[0].bookId).t === lent.t);
  assert.ok(!R.prepare().some((x) => /BookID|ReadLog|Loans/.test(x)), 'a second run has nothing left to do');
  // Dropdowns for typing by hand, with the app's own values.
  const rule = (sheet, header) => sheets[sheet]._validations[head(sheet).indexOf(header) + 1];
  assert.ok(rule('Books', 'Library').list.includes('Libreria - ingresso'));
  assert.ok(rule('Books', 'Language').list.includes('Italian'));
  assert.deepEqual(
    [...rule('Books', 'Held By').list],
    ['Papà', 'Mamma', 'Marco', 'Giulia', 'Luca', 'Pietro', 'Elena', 'Davide'],
  );
  assert.equal(rule('Books', 'Subjects').list.length, 25);
  assert.ok(rule('Books', 'Added').date);
  assert.ok(rule('ReadLog', 'Reader').list.includes('Marco'));
  assert.ok(rule('ReadLog', 'Finished').date);
  assert.ok(rule('Loans', 'Lent By (family member)').list.includes('Mamma'));
  assert.ok(rule('ToReview', 'ReviewStatus').list.includes('Pronto'));
  assert.ok(rule('Books', 'Library').allowInvalid, 'a value off the list is a warning, not refused');
});

t('writes need the token', () => {
  assert.equal(post({ action: 'setHeldBy', title: 'x' }).error, 'unauthorized');
  assert.equal(post({ action: 'nope', token: T }).error, 'unknown action');
});

t('a book is found by BookID first, then by row + title', () => {
  let r = post({ action: 'setHeldBy', token: T, id: 'B0001', row: 999, title: 'whatever', heldBy: 'Elena' });
  assert.equal(r.book.h, 'Elena');
  assert.equal(r.row, 2);
  r = post({ action: 'setHeldBy', token: T, row: 5, title: FIRST.t, heldBy: '' });
  assert.equal(r.row, 2);
  assert.ok(!r.book.h);
  assert.match(
    post({ action: 'setHeldBy', token: T, row: 2, title: 'Non esiste', heldBy: 'Elena' }).error,
    /book not found/,
  );
});

t('setRead: ReadLog rows with the day finished, family order', () => {
  post({ action: 'setRead', token: T, id: 'B0001', member: 'Marco', date: '2026-03-14' });
  let r = post({ action: 'setRead', token: T, id: 'B0001', member: 'Papà' });
  assert.deepEqual(r.book.rb, ['Papà', 'Marco']);
  assert.equal(r.book.rd.Marco, '2026-03-14');
  assert.match(r.book.rd['Papà'], /^\d{4}-\d\d-\d\d$/);
  r = post({ action: 'setRead', token: T, id: 'B0001', member: 'Marco', date: '2026-05-01' });
  assert.equal(r.book.rd.Marco, '2026-05-01', 'reading it again moves the date');
  r = post({ action: 'setRead', token: T, id: 'B0001', member: 'Papà', read: false });
  assert.deepEqual(r.readBy, ['Marco']);
  assert.equal(get({ action: 'books' }).books[0].rd.Marco, '2026-05-01');
});

t('setCover only takes https', () => {
  assert.match(post({ action: 'setCover', token: T, id: 'B0001', cover: 'http://x/y.jpg' }).error, /https/);
  assert.equal(
    post({ action: 'setCover', token: T, id: 'B0001', cover: 'https://covers.openlibrary.org/b/id/1-L.jpg' }).book
      .cover,
    'https://covers.openlibrary.org/b/id/1-L.jpg',
  );
});

t('uploadCover: the photo goes to a Drive folder, shared by link, and its link into Cover URL', () => {
  const R8 = makeRuntime();
  R8.prepare();
  const jpg = 'data:image/jpeg;base64,' + Buffer.from(jpeg(800, 1200).map((x) => x & 255)).toString('base64');
  assert.match(
    R8.post({ action: 'uploadCover', token: T, id: 'B0001', image: 'data:text/html;base64,PGI+' }).error,
    /immagine/,
  );
  assert.match(
    R8.post({ action: 'uploadCover', token: T, id: 'B0001', image: 'data:image/jpeg;base64,' + 'A'.repeat(5e6) }).error,
    /grande/,
  );
  assert.match(R8.post({ action: 'uploadCover', token: T, id: 'B9999', image: jpg }).error, /not found/);
  assert.equal(Object.keys(R8.drive.files).length, 0, 'nothing saved for a refused photo');

  const r = R8.post({ action: 'uploadCover', token: T, id: 'B0001', image: jpg });
  const files = Object.values(R8.drive.files);
  assert.equal(files.length, 1);
  assert.equal(r.book.cover, 'https://lh3.googleusercontent.com/d/' + files[0].id);
  assert.equal(files[0].sharing, 'ANYONE_WITH_LINK:VIEW');
  assert.equal(files[0].type, 'image/jpeg');
  assert.match(files[0].name, /^B0001 .+\.jpg$/);
  assert.equal(R8.drive.folders[files[0].folder].name, 'Libreria — copertine');
  assert.equal(R8.props.COVER_FOLDER_ID, files[0].folder);

  // A second photo: same folder, the first one goes to the trash.
  const r2 = R8.post({ action: 'uploadCover', token: T, id: 'B0001', image: jpg });
  const [a, b] = Object.values(R8.drive.files);
  assert.equal(b.folder, a.folder);
  assert.ok(a.trashed && !b.trashed);
  assert.equal(r2.book.cover, 'https://lh3.googleusercontent.com/d/' + b.id);
  // A cover from the web instead: the photo goes too.
  R8.post({ action: 'setCover', token: T, id: 'B0001', cover: 'https://x/y.jpg' });
  assert.ok(b.trashed);

  // A photo two books show stays until neither does.
  const r3 = R8.post({ action: 'uploadCover', token: T, id: 'B0001', image: jpg });
  const shared = r3.book.cover,
    sf = R8.drive.files[shared.split('/d/')[1]];
  R8.post({ action: 'setCover', token: T, id: 'B0002', cover: shared });
  R8.post({ action: 'setCover', token: T, id: 'B0001', cover: 'https://x/z.jpg' });
  assert.ok(!sf.trashed, 'still the cover of B0002');
  R8.post({ action: 'setCover', token: T, id: 'B0002', cover: '' });
  assert.ok(sf.trashed);

  // A link to any other file of the owner's is never trashed: the script runs
  // as the owner, and anyone who can write to the sheet can type a cover link.
  R8.drive.folders.Dmine = { id: 'Dmine', name: 'Tesi', trashed: false };
  R8.drive.files.Vthesis = { id: 'Vthesis', name: 'tesi.pdf', folder: 'Dmine', trashed: false };
  R8.drive.files.Vloose = { id: 'Vloose', name: 'foto.jpg', folder: '', trashed: false };
  for (const v of ['Vthesis', 'Vloose']) {
    R8.post({ action: 'setCover', token: T, id: 'B0003', cover: 'https://lh3.googleusercontent.com/d/' + v });
    R8.post({ action: 'setCover', token: T, id: 'B0003', cover: 'https://x/w.jpg' });
    R8.post({ action: 'uploadCover', token: T, id: 'B0003', image: jpg }); // replacing it with a photo, too
    R8.post({ action: 'setCover', token: T, id: 'B0003', cover: 'https://lh3.googleusercontent.com/d/' + v });
    R8.post({ action: 'uploadCover', token: T, id: 'B0003', image: jpg });
    assert.ok(!R8.drive.files[v].trashed, v + ' left alone');
  }

  // The folder deleted by hand: the next photo makes another.
  R8.drive.folders[a.folder].trashed = true;
  R8.post({ action: 'uploadCover', token: T, id: 'B0001', image: jpg });
  assert.notEqual(R8.props.COVER_FOLDER_ID, a.folder);

  // Migliora le copertine never replaces a photo, even one it can't load.
  R8.ctx.upgradeCovers();
  let guard = 0;
  while (R8.props.BACKFILL_CURSOR !== '2' && guard++ < 100) R8.ctx.backfillBooks();
  assert.match(R8.get({ action: 'books' }).books[0].cover, /^https:\/\/lh3\.googleusercontent\.com\/d\//);
});

t('updateBook keeps only subjects from the list', () => {
  const r = post({
    action: 'updateBook',
    token: T,
    id: 'B0001',
    patch: { subjects: ['Storia', 'Inventato', 'Narrativa'] },
  });
  assert.equal(r.book.subjects, 'Narrativa, Storia');
});

t('lend (loan points at the BookID), rename, return to a shelf', () => {
  const l = post({
    action: 'lendBook',
    token: T,
    id: 'B0001',
    title: FIRST.t,
    library: 'Cubotti - soggiorno',
    lentBy: 'Marco',
    borrowedBy: 'Zia',
  });
  assert.equal(l.loan.borrowedBy, 'Zia');
  assert.equal(l.loan.bookId, 'B0001');
  assert.equal(l.loan.lentBy, 'Marco');
  assert.match(l.loanId, /^L0\d\d$/);
  assert.match(post({ action: 'deleteBook', token: T, id: 'B0001', title: FIRST.t }).error, /prestito/);
  const u = post({
    action: 'updateBook',
    token: T,
    id: 'B0001',
    title: FIRST.t,
    patch: { title: 'Titolo rinominato', year: 'circa 2025', seriesOrder: '3', copies: 0 },
  });
  assert.equal(u.book.t, 'Titolo rinominato');
  assert.equal(u.book.year, '2025');
  assert.equal(u.book.so, '3');
  assert.ok(!u.book.copies);
  assert.ok(get({ action: 'books' }).loans.some((x) => x.id === l.loanId && x.book === 'Titolo rinominato'));
  post({ action: 'setHeldBy', token: T, id: 'B0001', heldBy: 'Marco' });
  const r = post({
    action: 'returnBook',
    token: T,
    loanId: l.loanId,
    title: 'Titolo rinominato',
    library: 'Libreria - ingresso',
  });
  assert.equal(r.book.id, 'B0001');
  assert.equal(r.book.l, 'Libreria - ingresso');
  assert.ok(!r.book.h, 'held by is cleared when the book goes back on a shelf');
  assert.ok(!get({ action: 'books' }).loans.some((x) => x.id === l.loanId));
});

t('addBook: a new BookID, every field', () => {
  const before = sheets.Books.getLastRow();
  const r = post({
    action: 'addBook',
    token: T,
    title: 'Libro nuovo',
    author: 'A. Autore',
    shelf: 'Libreria - ingresso',
    language: 'English',
    isbn: '9788806219352',
    year: '2014',
    coverUrl: 'https://x/y.jpg',
    seriesName: 'Serie',
    seriesOrder: '2',
    notes: 'n',
    subjects: 'Storia, Biografie',
  });
  assert.equal(r.row, before + 1);
  assert.equal(r.book.id, 'B' + String(BOOKS.length + 1).padStart(4, '0'));
  assert.equal(r.book.lang, 'English');
  assert.equal(r.book.sn, 'Serie');
  assert.equal(r.book.so, '2');
  assert.equal(r.book.cover, 'https://x/y.jpg');
  assert.equal(r.book.subjects, 'Storia, Biografie');
  assert.ok(r.book.added);
});

t('copies: one row per book, Library lists its shelves, Copies never fewer than them', () => {
  const rows = () => get({ action: 'books' }).books.length;
  const n = rows();
  let r = post({ action: 'addCopyToShelf', token: T, isbn: '9788806219352', library: 'Libreria - ingresso' });
  assert.equal(r.status, 'incremented');
  assert.equal(r.book.copies, 2);
  r = post({ action: 'addCopyToShelf', token: T, isbn: '9788806219352', library: 'Cubotti - soggiorno' });
  assert.equal(r.status, 'shelfAdded');
  assert.equal(r.book.l, 'Libreria - ingresso, Cubotti - soggiorno');
  assert.equal(r.book.copies, 3);
  assert.equal(rows(), n, 'no new row');
  const id = r.book.id;
  // Moving a copy replaces that shelf; moving onto a shelf it's already on merges them.
  r = post({ action: 'setLibrary', token: T, id, from: 'Cubotti - soggiorno', library: 'Mensola - corridoio' });
  assert.equal(r.book.l, 'Libreria - ingresso, Mensola - corridoio');
  assert.equal(r.book.copies, 3);
  // Removing a shelf takes a copy away, never below the shelves; the last shelf stays.
  r = post({ action: 'removeShelf', token: T, id, library: 'Mensola - corridoio' });
  assert.equal(r.book.l, 'Libreria - ingresso');
  assert.equal(r.book.copies, 2);
  // Its only shelf, with 2 copies: one comes off; the last can't.
  r = post({ action: 'removeShelf', token: T, id, library: 'Libreria - ingresso' });
  assert.equal(r.book.l, 'Libreria - ingresso');
  assert.ok(!r.book.copies);
  assert.match(post({ action: 'removeShelf', token: T, id, library: 'Libreria - ingresso' }).error, /unico/);
  post({ action: 'updateBook', token: T, id, patch: { copies: 2 } });
  // Copies is raised to the shelves, whatever is asked.
  r = post({ action: 'updateBook', token: T, id, patch: { library: 'A, B, A, C', copies: 1 } });
  assert.equal(r.book.l, 'A, B, C');
  assert.equal(r.book.copies, 3);
  r = post({ action: 'updateBook', token: T, id, patch: { library: 'Libreria - ingresso', copies: 1 } });
  assert.ok(!r.book.copies);
  // Putting a copy back on another shelf: a spare copy goes there, otherwise the copy moves.
  post({ action: 'updateBook', token: T, id, patch: { copies: 2 } });
  r = post({ action: 'setHeldBy', token: T, id, heldBy: '', library: 'Cubotti - soggiorno' });
  assert.equal(r.book.l, 'Libreria - ingresso, Cubotti - soggiorno');
  r = post({
    action: 'setHeldBy',
    token: T,
    id,
    heldBy: '',
    library: 'Mensola - corridoio',
    from: 'Cubotti - soggiorno',
  });
  assert.equal(r.book.l, 'Libreria - ingresso, Mensola - corridoio');
  r = post({ action: 'setHeldBy', token: T, id, heldBy: '', library: 'Libreria - ingresso' });
  assert.equal(r.book.l, 'Libreria - ingresso, Mensola - corridoio', 'already there: unchanged');
  // Without an ISBN, by its BookID.
  const noIsbn = get({ action: 'books' }).books.find((b) => !b.isbn && b.l && !b.copies);
  r = post({ action: 'addCopyToShelf', token: T, id: noIsbn.id, library: noIsbn.l });
  assert.equal(r.status, 'incremented');
  r = post({ action: 'addCopyToShelf', token: T, id: noIsbn.id, library: 'Mensola - corridoio' });
  assert.equal(r.status, 'shelfAdded');
  assert.equal(r.book.id, noIsbn.id);
  assert.equal(r.book.copies, 3);
  assert.equal(rows(), n);
});

t('deleteBook removes the row and its reads', () => {
  const last = get({ action: 'books' }).books.pop();
  post({ action: 'setRead', token: T, id: last.id, member: 'Davide' });
  const before = get({ action: 'books' }).books.length;
  assert.ok(post({ action: 'deleteBook', token: T, id: last.id }).ok);
  assert.equal(get({ action: 'books' }).books.length, before - 1);
  assert.ok(!sheets.ReadLog._data().some((row) => row[0] === last.id));
});

t('a row typed into the sheet by hand gets a BookID as soon as the sheet changes', () => {
  sheets.Books.appendRow(['', 'Scritto a mano', 'Qualcuno']);
  R.ctx.onSheetChange({ changeType: 'INSERT_ROW' });
  const b = get({ action: 'books' }).books.find((x) => x.t === 'Scritto a mano');
  assert.match(b.id, /^B\d{4}$/);
});

t('enrichment: every 15 minutes and on a change by hand; the old every-minute trigger is replaced once', () => {
  const R2 = makeRuntime();
  R2.prepare();
  const shape = () => R2.triggers.map((x) => `${x.fn}:${x.every || x.on}`).sort();
  // A sheet set up before: the every-minute trigger, and the backfill's, which stays.
  R2.triggers.push({ fn: 'runEnrichmentBatch', every: 1 }, { fn: 'backfillBooks', every: 10 });
  R2.ctx.runEnrichmentBatch();
  assert.deepEqual(shape(), ['backfillBooks:10', 'onSheetChange:change', 'runEnrichmentBatch:15']);
  assert.equal(
    R2.triggers.find((x) => x.on === 'change').id,
    fs.readFileSync(path.join(__dirname, '../apps-script/api.gs'), 'utf8').match(/SPREADSHEET_ID = '([^']+)'/)[1],
    'on changes to the library sheet',
  );
  R2.ctx.runEnrichmentBatch();
  R2.ctx.onSheetChange({});
  assert.deepEqual(
    shape(),
    ['backfillBooks:10', 'onSheetChange:change', 'runEnrichmentBatch:15'],
    'switched once, not again',
  );
  // Installing again doesn't double them; uninstalling removes both, and a later run doesn't bring them back.
  R2.ctx.installEnrichmentTrigger();
  assert.deepEqual(shape(), ['backfillBooks:10', 'onSheetChange:change', 'runEnrichmentBatch:15']);
  R2.ctx.uninstallEnrichmentTrigger();
  R2.ctx.runEnrichmentBatch();
  assert.deepEqual(shape(), ['backfillBooks:10']);
  // A sheet that never had the trigger doesn't get one.
  const R3 = makeRuntime();
  R3.prepare();
  R3.ctx.runEnrichmentBatch();
  assert.deepEqual(R3.triggers, []);
});

t('image sizes: JPEG, PNG, GIF', () => {
  assert.deepEqual({ ...R.ctx.imageSize_(jpeg(536, 758)) }, { w: 536, h: 758 });
  assert.deepEqual({ ...R.ctx.imageSize_(png(128, 170)) }, { w: 128, h: 170 });
  assert.deepEqual(
    { ...R.ctx.imageSize_(signed([71, 73, 70, 56, 57, 97, 1, 0, 1, 0, ...Array(20).fill(0)])) },
    { w: 1, h: 1 },
  );
  assert.equal(R.ctx.imageSize_([1, 2, 3]), null);
});

t('covers by ISBN: the first real cover wins, placeholders are skipped', () => {
  const R2 = makeRuntime({
    fetch: (url) => {
      if (url.includes('ibs.it')) return img(jpeg(536, 536)); // "Copertina in arrivo"
      if (url.includes('books.google.com')) return img(png(128, 170), 'image/png'); // "image not available"
      if (url.includes('amazon')) return img(jpeg(353, 500));
      return { code: 404 };
    },
  });
  assert.match(R2.ctx.findCoverForBook_({ isbn: '9788804709671', title: 'Purgatorio' }), /amazon.*8804709677/);
  const R3 = makeRuntime({ fetch: (url) => (url.includes('ibs.it') ? img(jpeg(536, 758)) : img(jpeg(300, 450))) });
  assert.equal(
    R3.ctx.findCoverForBook_({ isbn: '8804709677' }),
    'https://www.ibs.it/images/9788804709671_0_536_0_75.jpg',
    'ISBN-10 is looked up as 13',
  );
});

t('covers by ISBN: a sharp cover beats an earlier thumbnail; else the largest', () => {
  const R5 = makeRuntime({
    fetch: (url) => {
      if (url.includes('ibs.it')) return img(jpeg(200, 307)); // IBS's small one
      if (url.includes('books.google.com')) return img(jpeg(128, 184));
      if (url.includes('libraccio')) return img(jpeg(1000, 1540));
      return { code: 404 };
    },
  });
  assert.match(R5.ctx.findCoverForBook_({ isbn: '9788804709671' }), /libraccio/);
  const R6 = makeRuntime({
    fetch: (url) =>
      url.includes('ibs.it')
        ? img(jpeg(200, 307))
        : url.includes('books.google.com')
          ? img(jpeg(128, 184))
          : { code: 404 },
  });
  assert.match(R6.ctx.findCoverForBook_({ isbn: '9788804709671' }), /ibs\.it/, 'no sharp one: the largest');
});

t('Migliora le copertine: dead and blurry covers replaced, sharp ones and hand-picked search covers kept', () => {
  const R7 = makeRuntime({
    fetch: (url) => {
      if (url.startsWith('https://dead.example/')) return { code: 404 };
      if (url.startsWith('https://grey.example/')) return img(jpeg(128, 184)); // Google's blank book
      if (url.startsWith('https://square.example/')) return img(jpeg(500, 500)); // a picture book
      if (url.startsWith('https://blurry.example/')) return img(jpeg(150, 230));
      if (url.startsWith('https://sharp.example/')) return img(jpeg(536, 800));
      if (url.includes('libraccio')) return img(jpeg(1000, 1540));
      return { code: 404 };
    },
  });
  R7.prepare();
  const noIsbn2 = R7.get({ action: 'books' }).books.filter((b) => !b.isbn)[1];
  const books = R7.get({ action: 'books' }).books;
  const withIsbn = books.filter((b) => /^97[89]\d{10}$/.test(String(b.isbn).replace(/[^0-9]/g, ''))).slice(0, 3);
  const noIsbn = books.find((b) => !b.isbn);
  const set = (b, cover) => R7.post({ action: 'setCover', token: T, id: b.id, cover });
  set(withIsbn[0], 'https://dead.example/a.jpg');
  set(withIsbn[1], 'https://blurry.example/b.jpg');
  set(withIsbn[2], 'https://sharp.example/c.jpg');
  set(noIsbn, 'https://blurry.example/d.jpg');
  set(noIsbn2, 'https://grey.example/e.jpg');
  const withIsbn3 = books.filter((b) => /^97[89]\d{10}$/.test(String(b.isbn).replace(/[^0-9]/g, '')))[3];
  set(withIsbn3, 'https://square.example/f.jpg');
  R7.ctx.upgradeCovers();
  let guard = 0;
  while (R7.props.BACKFILL_CURSOR !== '2' && guard++ < 100) R7.ctx.backfillBooks();
  assert.equal(R7.props.COVER_UPGRADE, undefined, 'one pass, then back to the usual rhythm');
  const after = Object.fromEntries(R7.get({ action: 'books' }).books.map((b) => [b.id, b.cover]));
  assert.match(after[withIsbn[0].id], /libraccio/, 'dead link replaced');
  assert.match(after[withIsbn[1].id], /libraccio/, 'blurry replaced by the same ISBN');
  assert.equal(after[withIsbn[2].id], 'https://sharp.example/c.jpg', 'sharp kept');
  assert.equal(
    after[noIsbn.id],
    'https://blurry.example/d.jpg',
    'no ISBN: a blurry cover is never swapped for a search guess',
  );
  assert.equal(after[noIsbn2.id], undefined, 'a placeholder with nothing better is cleared');
  assert.equal(after[withIsbn3.id], 'https://square.example/f.jpg', 'a square picture-book cover is kept');
});

t('subjects: from the Dewey number', () => {
  const d = (x) => [...R.ctx.deweySubjects_(x)];
  assert.deepEqual(d('853.92 (21.) NARRATIVA ITALIANA, 2000-'), ['Narrativa']);
  assert.deepEqual(d('851.1 (23.) POESIA ITALIANA'), ['Poesia']);
  assert.deepEqual(d('822.33'), ['Teatro']);
  assert.deepEqual(d('891.73'), ['Narrativa']);
  assert.deepEqual(d('869.3'), ['Narrativa']);
  assert.deepEqual(d('232 (19.) GESU CRISTO'), ['Religione']);
  assert.deepEqual(d('248.4'), ['Spiritualità']);
  assert.deepEqual(d('220.6'), ['Bibbia']);
  assert.deepEqual(d('940.54217092 (20.) STORIA MILITARE'), ['Storia', 'Biografie']);
  assert.deepEqual(d('741.5945'), ['Fumetti']);
  assert.deepEqual(d('745.592'), ['Arte']);
  assert.deepEqual(d('306.85'), ['Educazione e famiglia']);
  assert.deepEqual(d('158.1'), ['Psicologia']);
  assert.deepEqual(d('920.71'), ['Biografie']);
  assert.deepEqual(d(''), []);
});

t('subjects: from headings and categories, Dewey first, at most three', () => {
  const w = (...x) => [...R.ctx.wordSubjects_(x)];
  assert.deepEqual(w('aeroplani - modelli - libri per ragazzi'), ['Ragazzi']);
  assert.deepEqual(w('Juvenile Fiction'), ['Ragazzi', 'Narrativa']);
  assert.deepEqual(w('Juvenile Nonfiction'), ['Ragazzi']);
  assert.deepEqual(w('guerra mondiale 1939-1945 - russia - diari e memorie'), ['Biografie', 'Storia']);
  assert.deepEqual(w("francesco : d'assisi <santo>"), ['Religione']);
  assert.deepEqual(w('spiritualita'), ['Spiritualità']);
  assert.deepEqual(w('Biography & Autobiography', 'Religion'), ['Biografie', 'Religione']);
  assert.deepEqual(
    [...R.ctx.subjectsFor_({ dewey: '853.92', words: ['libri per ragazzi', 'storia', 'fotografia'] })],
    ['Narrativa', 'Ragazzi', 'Arte'],
  );
  assert.equal(R.ctx.formatSubjects_('Storia, boh, Narrativa'), 'Narrativa, Storia');
  assert.ok(R.ctx.isClassified_('Narrativa, Ragazzi'));
  assert.ok(!R.ctx.isClassified_('gesu cristo'));
  assert.ok(!R.ctx.isClassified_(''));
});

// SBN as the catalogue answers: the brief record, then the full one with the Dewey number.
const sbn = (url) => {
  if (url.includes('search.json'))
    return {
      code: 200,
      body: {
        briefRecords: [
          {
            codiceIdentificativo: 'IT\\ICCU\\X\\1',
            titolo: 'Il nome della rosa / Umberto Eco',
            autorePrincipale: 'Eco, Umberto',
            pubblicazione: 'Milano : Bompiani, 1980',
          },
        ],
        facetRecords: [{ facetName: 'soggettof', facetValues: [['medioevo - romanzi', 'x', '1']] }],
      },
    };
  if (url.includes('full.json'))
    return { code: 200, body: { classificazioneDewey: '853.914 (21.) NARRATIVA ITALIANA' } };
  return null;
};

t('cleanSubjects: old headings become subjects from the list, or go', () => {
  const R6 = makeRuntime();
  const books = () => R6.get({ action: 'books' }).books;
  const raw = books().filter((b) => b.subjects);
  assert.ok(raw.length > 100);
  const r = R6.ctx.cleanSubjects();
  assert.equal(r.replaced + r.cleared, raw.filter((b) => !R6.ctx.isClassified_(b.subjects)).length);
  const after = books();
  assert.ok(
    after.every((b) => !b.subjects || R6.ctx.isClassified_(b.subjects)),
    'only names from the list are left',
  );
  const find = (s) => after.find((b) => b.r === raw.find((x) => x.subjects === s).r).subjects;
  assert.equal(find('astronomia - libri per ragazzi, universo - libri per ragazzi'), 'Ragazzi, Scienze');
  assert.equal(find('Sublime'), undefined);
  assert.equal(find('rossi, mario'), undefined);
  assert.deepEqual({ ...R6.ctx.cleanSubjects() }, { replaced: 0, cleared: 0 }, 'nothing left to do the second time');
});

t("subjects without an ISBN: SBN by title and author, then the author's other books", () => {
  // Three editions of Il padrone del mondo: two novels, one theatre programme.
  const editions = {
    A: '823.912 (21.) NARRATIVA INGLESE',
    B: '823.912 (22.) NARRATIVA INGLESE',
    C: '792.0945 (21.) TEATRO',
  };
  const searched = [];
  const R = makeRuntime({
    fetch: (url) => {
      if (url.includes('search.json?any=')) {
        searched.push(decodeURIComponent(url.split('any=')[1]));
        return {
          code: 200,
          body: {
            briefRecords: [
              {
                codiceIdentificativo: 'C',
                titolo: 'Il padrone del mondo : spettacolo / Robert Benson',
                autorePrincipale: 'Benson, Robert Hugh',
              },
              {
                codiceIdentificativo: 'A',
                titolo: 'Il padrone del mondo : romanzo / Robert Benson',
                autorePrincipale: 'Benson, Robert Hugh',
              },
              {
                codiceIdentificativo: 'X',
                titolo: 'Il padrone del mondo / Mario Rossi',
                autorePrincipale: 'Rossi, Mario',
              },
              {
                codiceIdentificativo: 'B',
                titolo: 'Il *padrone del mondo / Robert Hugh Benson',
                autorePrincipale: 'Benson, Robert Hugh',
              },
              {
                codiceIdentificativo: 'D',
                titolo: 'Un altro libro / Robert Benson',
                autorePrincipale: 'Benson, Robert Hugh',
              },
            ],
          },
        };
      }
      const bid = (url.match(/bid=([^&]+)/) || [])[1];
      if (bid)
        return {
          code: 200,
          body:
            bid === 'X' || bid === 'D'
              ? { classificazioneDewey: '200' }
              : editions[bid]
                ? { classificazioneDewey: editions[bid] }
                : {},
        };
      return { code: 404, body: '' };
    },
  });
  const c = R.ctx;
  assert.deepEqual(
    [...c.classifyBook_({ title: 'Il padrone del mondo. Romanzo', author: 'Robert Hugh Benson' })],
    ['Narrativa'],
    'most editions are novels: the theatre one and the other author are left out',
  );
  assert.equal(searched[0], 'Il padrone del mondo benson');
  // Nothing in SBN: what most of the author's books are, with two at least.
  const idx = {
    [c._personKey_('Pinin Carpi')]: [['Ragazzi', 'Narrativa'], ['Ragazzi'], ['Ragazzi', 'Narrativa']],
    [c._personKey_('Solo Uno')]: [['Storia']],
  };
  assert.deepEqual(
    [...c.classifyBook_({ title: 'Cion Cion Blu', author: 'Pinin Carpi' }, idx)],
    ['Ragazzi', 'Narrativa'],
  );
  assert.deepEqual(
    [...c.classifyBook_({ title: 'Qualcosa', author: 'Solo Uno' }, idx)],
    [],
    'one book of theirs is not enough',
  );
  assert.deepEqual(
    [...c.authorSubjects_('Pinin Carpi, Altro Autore', idx)],
    ['Ragazzi', 'Narrativa'],
    'the first author',
  );
});

t('scanIsbn: duplicate, then a found book with cover and subjects', () => {
  assert.equal(post({ action: 'scanIsbn', token: T, isbn: FIRST.isbn, library: 'x' }).status, 'duplicate');
  const R2 = makeRuntime({
    fetch: (url) => sbn(url) || (url.includes('ibs.it') ? img(jpeg(536, 800)) : { code: 404 }),
  });
  const r = R2.post({ action: 'scanIsbn', token: T, isbn: '9788845292613', library: 'Libreria - ingresso' });
  assert.equal(r.status, 'added');
  assert.equal(r.book.t, 'Il nome della rosa');
  assert.equal(r.book.a, 'Umberto Eco');
  assert.equal(r.book.year, '1980');
  assert.equal(r.book.cover, 'https://www.ibs.it/images/9788845292613_0_536_0_75.jpg');
  assert.equal(r.book.subjects, 'Narrativa');
  const lk = R2.get({ action: 'lookup', isbn: '9788845292613', token: T });
  assert.equal(lk.info.title, 'Il nome della rosa');
  assert.equal(lk.info.subjects, 'Narrativa');
  assert.equal(R2.get({ action: 'lookup', isbn: '9788845292613' }, true).error, 'unauthorized');
  // The app asks with a POST, so the key stays out of URLs; it isn't remembered as a write.
  const pk = R2.post({ action: 'lookup', token: T, isbn: '9788845292613', nocover: '1', rid: 'look-1' });
  assert.equal(pk.info.title, 'Il nome della rosa');
  assert.equal(R2.post({ action: 'lookup', isbn: '9788845292613' }).error, 'unauthorized');
  assert.equal(R2.post({ action: 'lookup', token: T, isbn: '12' }).error, 'ISBN non valido');
});

t('scanIsbn: not found goes to ToReview, the app lists it, typing it in clears it', () => {
  const R3 = makeRuntime({
    fetch: (url) =>
      url.includes('opac.sbn.it')
        ? { code: 200, body: { briefRecords: [] } }
        : url.includes('openlibrary.org/api')
          ? { code: 200, body: {} }
          : { code: 404, body: '' },
  });
  let r = R3.post({ action: 'scanIsbn', token: T, isbn: '9791255022077', library: 'Libreria - ingresso' });
  assert.equal(r.status, 'notFound');
  assert.equal(R3.sheets.ToReview.getLastRow(), 2);
  const review = R3.get({ action: 'books' }).review;
  assert.equal(review.length, 1);
  assert.equal(review[0].isbn, '9791255022077');
  assert.equal(review[0].library, 'Libreria - ingresso');
  assert.equal(review[0].status, 'Manca Titolo');
  assert.match(review[0].added, /^\d{4}-\d\d-\d\d$/);
  r = R3.post({
    action: 'addBook',
    token: T,
    title: 'Scritto a mano',
    isbn: '979-12-5502-207-7',
    shelf: 'Libreria - ingresso',
  });
  assert.equal(r.book.t, 'Scritto a mano');
  assert.equal(R3.get({ action: 'books' }).review.length, 0, 'the ISBN left ToReview');
  R3.post({ action: 'scanIsbn', token: T, isbn: '9780000000002', library: '' });
  assert.equal(R3.post({ action: 'dismissReview', token: T, isbn: '9780000000002' }).removed, 1);
  assert.equal(R3.get({ action: 'books' }).review.length, 0);
});

t('backfill: covers and subjects, only the same book by title, resumes, then pauses', () => {
  const R4 = makeRuntime({
    fetch: (url) => {
      const s = sbn(url);
      if (s) return s;
      if (url.includes('googleapis.com/books') && url.includes('intitle'))
        return {
          code: 200,
          body: {
            items: [
              {
                volumeInfo: {
                  title: 'Un altro libro',
                  authors: ['Nessuno'],
                  imageLinks: { thumbnail: 'http://books.google.com/wrong' },
                },
              },
            ],
          },
        };
      if (url.includes('ibs.it')) return img(jpeg(536, 760));
      return { code: 404, body: '' };
    },
  });
  R4.prepare();
  const first = R4.ctx.backfillBooks();
  assert.equal(first.tried, 30);
  assert.ok(first.covers > 0 && first.subjects > 0);
  let guard = 0;
  while (R4.props.BACKFILL_CURSOR !== '2' && guard++ < 100) R4.ctx.backfillBooks();
  assert.ok(Number(R4.props.BACKFILL_NEXT_PASS) > Date.now());
  assert.deepEqual({ ...R4.ctx.backfillBooks() }, { tried: 0, covers: 0, subjects: 0 });
  const books = R4.get({ action: 'books' }).books;
  assert.ok(!books.some((b) => (b.cover || '').includes('wrong')));
  const isbn13 = books.filter((b) => /^97[89]\d{10}$/.test(String(b.isbn).replace(/[^0-9]/g, '')));
  assert.ok(
    isbn13.every((b) => b.cover && R4.ctx.isClassified_(b.subjects)),
    'every ISBN book got the mocked cover and subjects from the list',
  );
  assert.ok(
    isbn13.filter((b) => !BOOKS.find((x) => x.r === b.r).subjects).every((b) => b.subjects === 'Narrativa'),
    'books without headings got their Dewey subject',
  );
  assert.ok(
    books.filter((b) => !b.isbn).every((b) => !b.cover),
    'title-only books never take a non-matching hit',
  );
});

t('review fixes: BookIDs never reused, a gone BookID is not a title, reads before prepareSheet', () => {
  const R7 = makeRuntime();
  // Before prepareSheet: ReadBy, no BookID.
  let r = R7.post({ action: 'setRead', token: T, row: 2, title: FIRST.t, member: 'Elena' });
  assert.deepEqual(r.book.rb, ['Elena']);
  r = R7.post({ action: 'setRead', token: T, row: 2, title: FIRST.t, member: 'Elena', read: false });
  assert.ok(!r.book.rb);
  R7.prepare();
  const a = R7.post({ action: 'addBook', token: T, title: 'Ultimo' }).book.id;
  R7.post({ action: 'deleteBook', token: T, id: a });
  const b = R7.post({ action: 'addBook', token: T, title: 'Dopo' }).book.id;
  assert.notEqual(a, b, 'the deleted BookID is not given again');
  assert.match(
    R7.post({ action: 'deleteBook', token: T, id: a, title: 'Dopo' }).error,
    /book not found/,
    'an id nobody has is never matched by title',
  );
  assert.deepEqual([...R7.ctx.deweySubjects_('945.092')], ['Storia']);
});

t('review fixes: a row deleted during a lookup is never written over', () => {
  let R8;
  const victim = BOOKS.find((b) => b.r === 3);
  R8 = makeRuntime({
    fetch: (url) => {
      // While the trigger is looking the ISBN up, the app deletes a row above it.
      if (url.includes('search.json') && R8.sheets.Books._data()[1][1] === FIRST.t)
        R8.post({ action: 'deleteBook', token: T, row: 2, title: FIRST.t });
      return sbn(url) || { code: 404 };
    },
  });
  R8.prepare();
  R8.sheets.Books.appendRow(['', '', '', '', '', '9788845292613']);
  const isbnCol = R8.sheets.Books._data()[0].indexOf('ISBN');
  const last = R8.sheets.Books._data().length;
  R8.sheets.Books._data()[last - 1][isbnCol] = '9788845292613';
  R8.sheets.Books._data()[last - 1][1] = '';
  R8.ctx.runEnrichmentBatch();
  const books = R8.get({ action: 'books' }).books;
  assert.ok(
    books.some((b) => b.t === victim.t),
    'the book that moved up keeps its title',
  );
  assert.ok(
    books.some((b) => b.t === 'Il nome della rosa' && b.isbn === '9788845292613'),
    'the pending row got the lookup',
  );
});

t('review fixes: one dead host does not lose the other covers', () => {
  const R9 = makeRuntime({
    fetch: (url) => {
      if (url.includes('libraccio')) throw new Error('DNS');
      return url.includes('ibs.it') ? img(jpeg(536, 760)) : { code: 404 };
    },
  });
  assert.match(R9.ctx.findCoverForBook_({ isbn: '9788804709671' }), /ibs\.it/);
});

t('a Cover column renamed by hand ("Cover") still works', () => {
  const R10 = makeRuntime({ fetch: (url) => (url.includes('ibs.it') ? img(jpeg(536, 760)) : { code: 404 }) });
  R10.prepare();
  const h = R10.sheets.Books._data()[0];
  h[h.indexOf('Cover URL')] = 'Cover';
  const covered = BOOKS.filter((b) => b.cover).length;
  assert.equal(R10.get({ action: 'books' }).books.filter((b) => b.cover).length, covered, 'covers are read');
  assert.ok(R10.ctx.backfillBooks().covers > 0, 'the backfill fills it');
  assert.ok(R10.post({ action: 'setCover', token: T, id: 'B0001', cover: 'https://x/y.jpg' }).book.cover);
});

t('connect link carries the token', () => {
  const link = R.ctx.__x.connectLink_();
  assert.ok(link.startsWith('https://tommasoperitoree.github.io/home-library/#connect='));
  const code = link.split('#connect=')[1];
  assert.equal(JSON.parse(Buffer.from(code.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()).t, 'tok');
  R.ctx.rotateWriteToken();
  assert.notEqual(R.props.WRITE_TOKEN, 'tok');
  assert.equal(R.props.WRITE_TOKEN.length, 40);
});

t('iOS Shortcut: secret, a copy on the same shelf, a new book', () => {
  const R5 = makeRuntime({ fetch: (url) => sbn(url) || { code: 404 } });
  const call = (params) => JSON.parse(R5.ctx.doPost({ parameter: params }).s);
  assert.match(call({ secret: 'wrong', isbn: '1' }).message, /secret/);
  const dup = BOOKS.find((b) => b.isbn && b.l && !b.copies);
  let r = call({ secret: 'sec', isbn: dup.isbn, library: dup.l });
  assert.ok(r.ok && r.incrementedCopies && r.copies === 2, r.message);
  r = call({ secret: 'sec', isbn: '9788845292613', library: 'Libreria - ingresso' });
  assert.ok(r.ok && r.movedToBooks);
  assert.match(r.message, /Il nome della rosa/);
  assert.ok(call({ secret: 'sec', action: 'enrich' }).ok);
});

t('Unisci i doppioni: same edition merged into one row, loans and reads follow, doubtful ones listed', () => {
  const R6 = makeRuntime();
  R6.prepare();
  const ss = R6.ctx.SpreadsheetApp.openById();
  const books = () => R6.get({ action: 'books' }).books;
  const before = books();
  const dilexit = before.filter((b) => /^Titolo 288: parte 61/.test(b.t));
  assert.equal(dilexit.length, 3);
  const [keep, other] = dilexit;
  R6.post({ action: 'setRead', token: T, id: other.id, member: 'Elena', date: '2026-03-01' });
  R6.post({
    action: 'lendBook',
    token: T,
    id: other.id,
    title: other.t,
    library: other.l,
    lentBy: 'Marco',
    borrowedBy: 'Luca',
  });
  const plan = R6.ctx.duplicatesPlan_(ss);
  assert.equal(plan.merge.length, 10);
  assert.ok(
    plan.doubtful.some((g) => g.title === 'Titolo 530' && /titoli diversi/.test(g.why)),
    'same ISBN, another book: not merged',
  );
  assert.ok(plan.doubtful.some((g) => g.title === 'Titolo 417' && /senza scaffale/.test(g.why)));
  assert.ok(!plan.merge.some((g) => /^Titolo 325\b/.test(g.title)), 'another edition is another book');
  const r = R6.ctx.mergeDuplicates_(ss);
  assert.deepEqual(r, { merged: 10, removed: 12 });
  const after = books();
  assert.equal(after.length, before.length - 12);
  const d = after.filter((b) => /^Titolo 288: parte 61/.test(b.t));
  assert.equal(d.length, 1);
  assert.equal(d[0].id, keep.id);
  assert.equal(d[0].l, 'Mensola - camera, Cubotti - soggiorno');
  assert.equal(d[0].copies, 4);
  assert.ok(d[0].a, 'a blank author filled from the other rows');
  assert.equal(d[0].rd.Elena, '2026-03-01', 'reads follow the book');
  assert.ok(
    R6.get({ action: 'books' }).loans.some((l) => l.borrowedBy === 'Luca' && l.bookId === keep.id),
    'loans follow the book',
  );
  const barz = after.filter((b) => b.t === 'Titolo 546');
  assert.equal(barz.length, 1);
  assert.equal(barz[0].copies, 3);
  assert.equal(R6.ctx.duplicatesPlan_(ss).merge.length, 0, 'a second run has nothing to merge');
});

t('onEdit: a shelf added by hand raises Copies', () => {
  const R7 = makeRuntime();
  R7.prepare();
  const sh = R7.sheets.Books,
    h = sh._data()[0];
  const lib = h.indexOf('Library') + 1,
    cp = h.indexOf('Copies') + 1;
  sh.getRange(2, lib).setValue('Cubotti - soggiorno, Libreria - ingresso, Mensola - corridoio');
  R7.ctx.onEdit({
    range: { getSheet: () => sh, getRow: () => 2, getColumn: () => lib, getNumRows: () => 1, getNumColumns: () => 1 },
  });
  assert.equal(sh.getRange(2, cp).getValue(), 3);
  sh.getRange(2, cp).setValue(5);
  R7.ctx.onEdit({
    range: { getSheet: () => sh, getRow: () => 2, getColumn: () => cp, getNumRows: () => 1, getNumColumns: () => 1 },
  });
  assert.equal(sh.getRange(2, cp).getValue(), 5, 'more copies than shelves is fine');
});

t('titles: "Titolo : sottotitolo" becomes "Titolo. Sottotitolo", everywhere a title comes in', () => {
  const R8 = makeRuntime();
  R8.prepare();
  const tidy = R8.ctx.tidyTitle_;
  assert.equal(tidy('Il titolo : la sua spiegazione'), 'Il titolo. La sua spiegazione');
  assert.equal(tidy('La lancia di Longino: la storia'), 'La lancia di Longino. La storia');
  assert.equal(tidy("C'è una domanda? : la risposta"), "C'è una domanda? La risposta");
  assert.equal(
    tidy('La crepa e la luce : sulla strada : la mia storia'),
    'La crepa e la luce. Sulla strada. La mia storia',
  );
  assert.equal(tidy('Il sorriso : [il racconto]'), 'Il sorriso. [Il racconto]');
  assert.equal(tidy('Un viaggio : 17 giorni in mare'), 'Un viaggio. 17 giorni in mare');
  assert.equal(tidy('Alle 12:30 : un giorno'), 'Alle 12:30. Un giorno');
  assert.equal(tidy('Titolo :'), 'Titolo');
  assert.equal(tidy('Già a posto. Sottotitolo'), 'Già a posto. Sottotitolo');
  // New rows and edits.
  let r = R8.post({ action: 'addBook', token: T, title: 'Nuovo : un sottotitolo', shelf: 'Libreria - ingresso' });
  assert.equal(r.book.t, 'Nuovo. Un sottotitolo');
  r = R8.post({ action: 'updateBook', token: T, id: r.book.id, patch: { title: 'Altro: ancora' } });
  assert.equal(r.book.t, 'Altro. Ancora');
  // The menu item fixes the rest, and loans by title follow.
  const ss = R8.ctx.SpreadsheetApp.openById();
  const one = R8.get({ action: 'books' }).books.find((b) => / : /.test(b.t));
  R8.post({ action: 'lendBook', token: T, title: one.t, library: one.l, lentBy: 'Marco', borrowedBy: 'Sara' });
  assert.ok(R8.ctx.tidyTitles_(ss) > 200);
  const books = R8.get({ action: 'books' });
  assert.ok(!books.books.some((b) => / :|: /.test(b.t)), 'no colon subtitles left');
  assert.equal(books.loans.find((l) => l.borrowedBy === 'Sara').book, tidy(one.t));
  assert.equal(R8.ctx.titlesToTidy_(ss).length, 0);
});

t('authors: "Nome Cognome", without the catalogue\'s dates, one spelling per person', () => {
  const R8 = makeRuntime();
  R8.prepare();
  const tidy = R8.ctx.tidyAuthor_;
  assert.equal(R8.ctx.formatAuthorName_('Eco, Umberto <1932-2016>'), 'Umberto Eco');
  assert.equal(
    R8.ctx.formatAuthorName_('Rossi, Laura <traduttrice>; Bianchi, Cristina <1964- >'),
    'Laura Rossi, Cristina Bianchi',
  );
  assert.equal(tidy('Maurice <1864-1941> Leblanc'), 'Maurice Leblanc', 'already turned round by an older version');
  assert.equal(tidy('Cristiana <1970 - > Valentini'), 'Cristiana Valentini');
  assert.equal(tidy('J.K. Rowling, John Tiffany'), 'J. K. Rowling, John Tiffany');
  assert.equal(tidy('J.R.R.Tolkien'), 'J. R. R. Tolkien');
  assert.equal(tidy('AA.VV.'), 'AA.VV.');
  assert.equal(tidy('Max Bolliger; Gianni De Conno'), 'Max Bolliger, Gianni De Conno');
  assert.equal(tidy('Mario Rossi, Mario Rossi'), 'Mario Rossi');
  assert.equal(tidy('Luciana Giussani Angela Giussani'), 'Luciana Giussani, Angela Giussani');
  assert.equal(tidy('Zelia e Luigi Martìn'), 'Zelia e Luigi Martìn');
  // Popes: "Papa", the Italian name, Roman numerals.
  assert.equal(tidy('Benedictus 16. papa'), 'Papa Benedetto XVI');
  assert.equal(tidy('Papa Benedictus XVI'), 'Papa Benedetto XVI');
  assert.equal(tidy('Ioannes Paulus 2. papa'), 'Papa Giovanni Paolo II');
  assert.equal(tidy('Austen Ivereigh, papa Francesco'), 'Austen Ivereigh, Papa Francesco');
  assert.equal(tidy('Mary Pope Osborne'), 'Mary Pope Osborne');
  assert.equal(R8.ctx.formatAuthorName_('Benedictus <papa ; 16.>'), 'Papa Benedetto XVI');
  // From SBN, through the scanner.
  const R2 = makeRuntime({
    fetch: (url) =>
      url.includes('search.json')
        ? {
            code: 200,
            body: {
              briefRecords: [
                {
                  titolo: 'Arsenio Lupin',
                  autorePrincipale: 'Leblanc, Maurice <1864-1941>',
                  pubblicazione: 'Milano : Mondadori, 1990',
                },
              ],
            },
          }
        : { code: 404 },
  });
  assert.equal(
    R2.post({ action: 'scanIsbn', token: T, isbn: '9788804000000', library: 'Libreria - ingresso' }).book.a,
    'Maurice Leblanc',
  );
  // New rows and edits.
  let r = R8.post({
    action: 'addBook',
    token: T,
    title: 'Nuovo',
    author: 'Mario <1950-> Rossi',
    shelf: 'Libreria - ingresso',
  });
  assert.equal(r.book.a, 'Mario Rossi');
  r = R8.post({ action: 'updateBook', token: T, id: r.book.id, patch: { author: 'C.S. Lewis' } });
  assert.equal(r.book.a, 'C. S. Lewis');
  // The one-time job: tidied, and a person written two ways takes the spelling most books use.
  const ss = R8.ctx.SpreadsheetApp.openById();
  const add = (author) =>
    R8.post({ action: 'addBook', token: T, title: 'Un libro ' + author, shelf: 'Libreria - ingresso' }).book;
  const rows = ['J. K. Rowling', 'J. K. Rowling', 'Cristina Pérez', 'Cristina Pérez']
    .map(add)
    .concat([add('J.K. Rowling, Jack Thorne'), add('Cristina Perez')]);
  const t = R8.ctx._booksTable_(ss),
    c = t.col('author');
  const raw = [
    'J. K. Rowling',
    'J. K. Rowling',
    'Cristina Pérez',
    'Cristina Pérez',
    'J.K. Rowling; Jack Thorne',
    'Cristina Perez',
    'Lia <1931- > Levi',
    'T. T. Sutherland',
    'T. T. Sutherland',
    'Tui T. Sutherland',
    'J. Smith',
    'John Smith',
    'Jane Smith',
  ];
  while (rows.length < raw.length) rows.push(add('x' + rows.length));
  rows.forEach((b, k) => t.sheet.getRange(b.r, c + 1).setValue(raw[k])); // as typed by hand
  assert.ok(R8.ctx.tidyAuthors_(ss) >= 3);
  const by = (b) => R8.get({ action: 'books' }).books.find((x) => x.id === b.id).a;
  assert.equal(by(rows[4]), 'J. K. Rowling, Jack Thorne');
  assert.equal(by(rows[5]), 'Cristina Pérez');
  assert.equal(by(rows[6]), 'Lia Levi');
  assert.equal(by(rows[9]), 'T. T. Sutherland', 'initials and the full name: one person');
  assert.deepEqual(
    [10, 11, 12].map((k) => by(rows[k])),
    ['J. Smith', 'John Smith', 'Jane Smith'],
    'J. could be either: left alone',
  );
  assert.equal(R8.ctx.authorsToTidy_(ss).length, 0, 'nothing left the second time');
});

t('no author: songbooks, dictionaries, Bibles… get AA.VV., a book by someone never does', () => {
  const R = makeRuntime();
  R.prepare();
  const c = R.ctx;
  [
    'Canti Blu',
    'Liederbuch',
    'Dizionario Garzanti Italiano Francese',
    'Italian Dictionary',
    'La mia prima enciclopedia',
    'Vangeli e Atti degli apostoli',
    'Le patenti A e B',
    'Le mille e una notte - volume I',
    'Triduo pasquale ambrosiano',
  ].forEach((x) => assert.ok(c.isAuthorless_(x), x));
  [
    'Niente di nuovo sul fronte occidentale',
    'Il gigante egoista',
    'Cantare insieme',
    'Canon EOS Digital Rebel XT',
  ].forEach((x) => assert.ok(!c.isAuthorless_(x), x));
  // New rows: only when the author is empty.
  assert.equal(
    R.post({ action: 'addBook', token: T, title: 'Canti 2024', shelf: 'Libreria - ingresso' }).book.a,
    'AA.VV.',
  );
  assert.equal(
    R.post({
      action: 'addBook',
      token: T,
      title: 'Canto di Natale',
      author: 'Charles Dickens',
      shelf: 'Libreria - ingresso',
    }).book.a,
    'Charles Dickens',
  );
  // Rows already there: the backfill and tidyAuthors.
  const ss = c.SpreadsheetApp.openById();
  const t = c._booksTable_(ss),
    ca = t.col('author');
  const songs = R.post({ action: 'addBook', token: T, title: 'Songbook', shelf: 'Libreria - ingresso' }).book;
  const dict = R.post({ action: 'addBook', token: T, title: 'Dizionario Spagnolo', shelf: 'Libreria - ingresso' }).book;
  const novel = R.post({
    action: 'addBook',
    token: T,
    title: 'Un romanzo qualunque',
    shelf: 'Libreria - ingresso',
  }).book;
  [songs, dict, novel].forEach((b) => t.sheet.getRange(b.r, ca + 1).setValue(''));
  assert.ok(c.tidyAuthors_(ss) >= 2);
  const now = (b) => R.get({ action: 'books' }).books.find((x) => x.id === b.id).a;
  assert.equal(now(songs), 'AA.VV.');
  assert.equal(now(dict), 'AA.VV.');
  assert.ok(!now(novel), 'a novel without author stays to be completed');
  t.sheet.getRange(songs.r, ca + 1).setValue('');
  c.PropertiesService.getScriptProperties().deleteProperty('BACKFILL_NEXT_PASS');
  let guard = 0;
  do c.backfillBooks();
  while (R.props.BACKFILL_CURSOR !== '2' && guard++ < 100);
  assert.equal(now(songs), 'AA.VV.', 'the backfill does it too');
});

t('Da leggere: on and off per person, and off once finished', () => {
  const R8 = makeRuntime();
  R8.prepare();
  const [a, b] = R8.get({ action: 'books' }).books;
  let r = R8.post({ action: 'setToRead', token: T, id: a.id, member: 'Marco' });
  assert.ok(r.book.tr && 'Marco' in r.book.tr, "on Marco's list");
  assert.match(r.book.tr.Marco, /^\d{4}-\d{2}-\d{2}$/);
  R8.post({ action: 'setToRead', token: T, id: a.id, member: 'Mamma' });
  R8.post({ action: 'setToRead', token: T, id: b.id, member: 'Marco' });
  assert.deepEqual(head('ToRead', R8), ['BookID', 'Reader', 'Added']);
  r = R8.post({ action: 'setToRead', token: T, id: a.id, member: 'Mamma', on: false });
  assert.deepEqual(Object.keys(r.book.tr), ['Marco']);
  r = R8.post({ action: 'setRead', token: T, id: a.id, member: 'Marco', date: '2026-12-01' });
  assert.equal(r.book.tr, undefined, 'finished: off the list');
  assert.equal(r.book.rd.Marco, '2026-12-01');
  const after = R8.get({ action: 'books' }).books;
  assert.deepEqual(Object.keys(after.find((x) => x.id === b.id).tr), ['Marco']);
  R8.post({ action: 'deleteBook', token: T, id: b.id });
  assert.equal(R8.sheets.ToRead.getLastRow(), 1, 'a deleted book leaves the lists');
});

t('Da leggere order: Priority column, per person, gone when re-added', () => {
  const R = makeRuntime();
  R.prepare();
  const [a, b, c] = R.get({ action: 'books' }).books;
  [a, b, c].forEach((x) => R.post({ action: 'setToRead', token: T, id: x.id, member: 'Marco' }));
  R.post({ action: 'setToRead', token: T, id: a.id, member: 'Mamma' });
  const r = R.post({ action: 'setToReadOrder', token: T, member: 'Marco', ids: [c.id, a.id] });
  assert.deepEqual({ ...r.order }, { [c.id]: 1, [a.id]: 2 });
  assert.deepEqual(head('ToRead', R), ['BookID', 'Reader', 'Added', 'Priority']);
  let books = R.get({ action: 'books' }).books;
  const by = (id) => books.find((x) => x.id === id);
  assert.deepEqual({ ...by(c.id).tp }, { Marco: 1 });
  assert.deepEqual({ ...by(a.id).tp }, { Marco: 2 }, 'Mamma has no order');
  assert.equal(by(b.id).tp, undefined, 'not in the list: no number');
  R.post({ action: 'setToRead', token: T, id: c.id, member: 'Marco', on: false });
  R.post({ action: 'setToRead', token: T, id: c.id, member: 'Marco' });
  books = R.get({ action: 'books' }).books;
  assert.equal(by(c.id).tp, undefined, 'taken off and back: at the end');
});

t('Reading the library needs the token (GET and POST)', () => {
  const R15 = makeRuntime();
  R15.prepare();
  assert.equal(R15.get({ action: 'books' }, true).error, 'unauthorized');
  assert.equal(R15.get({ action: 'books', token: 'wrong' }, true).error, 'unauthorized');
  assert.equal(R15.get({ action: 'stats' }, true).error, 'unauthorized');
  assert.equal(R15.post({ action: 'books' }).error, 'unauthorized');
  const r = R15.post({ action: 'books', token: T });
  assert.ok(r.books.length > 0 && Array.isArray(r.loans));
  assert.ok(R15.get({ action: 'books' }).books.length > 0);
});

t('Sto leggendo lives in ReadLog: Started without Finished; finishing closes the row; re-reads keep history', () => {
  const R14 = makeRuntime();
  R14.prepare();
  const [a, b] = R14.get({ action: 'books' }).books.filter((x) => !x.rb);
  R14.post({ action: 'setToRead', token: T, id: a.id, member: 'Marco' });
  let r = R14.post({ action: 'setReading', token: T, id: a.id, member: 'Marco', date: '2026-11-20' });
  assert.equal(r.book.rn.Marco, '2026-11-20');
  assert.equal(r.book.rb, undefined, 'reading is not read');
  assert.equal(r.book.tr, undefined, 'started: off Da leggere');
  assert.ok(!R14.sheets.Reading, 'no separate Reading tab');
  assert.ok(head('ReadLog', R14).includes('Started'));
  r = R14.post({ action: 'setReading', token: T, id: a.id, member: 'Marco', date: '2026-11-15' });
  assert.equal(r.book.rn.Marco, '2026-11-15', 'the start date can be moved back');
  R14.post({ action: 'setReading', token: T, id: a.id, member: 'Mamma' });
  r = R14.post({ action: 'setReading', token: T, id: a.id, member: 'Mamma', on: false });
  assert.deepEqual(Object.keys(r.book.rn), ['Marco']);
  const rows = () =>
    R14.sheets.ReadLog.getDataRange()
      .getValues()
      .slice(1)
      .filter((x) => x[0] === a.id);
  assert.equal(rows().length, 1, 'stopping removes only that row');
  r = R14.post({ action: 'setRead', token: T, id: a.id, member: 'Marco', date: '2026-12-08' });
  assert.equal(r.book.rn, undefined, 'finished: no longer reading');
  assert.equal(r.book.rd.Marco, '2026-12-08');
  assert.equal(rows().length, 1, 'the open row was closed, not a new one');
  // A re-read: a second row; the first read stays.
  R14.post({ action: 'setReading', token: T, id: a.id, member: 'Marco', date: '2026-12-09' });
  r = R14.get({ action: 'books' }).books.find((x) => x.id === a.id);
  assert.equal(r.rn.Marco, '2026-12-09');
  assert.equal(r.rd.Marco, '2026-12-08', 'still read while re-reading');
  r = R14.post({ action: 'setRead', token: T, id: a.id, member: 'Marco', read: false }).book;
  assert.equal(r.rb, undefined, 'Letto undone');
  assert.equal(r.rn.Marco, '2026-12-09', 'the re-read in progress stays');
  R14.post({ action: 'setReading', token: T, id: b.id, member: 'Marco' });
  R14.post({ action: 'deleteBook', token: T, id: b.id });
  assert.ok(
    !R14.sheets.ReadLog.getDataRange()
      .getValues()
      .some((x) => x[0] === b.id),
    'a deleted book leaves ReadLog',
  );
});

t('Importa letture: reads and Da leggere added once, unknown BookIDs and finished books skipped', () => {
  const R9 = makeRuntime();
  R9.prepare();
  const ids = R9.get({ action: 'books' })
    .books.filter((x) => !x.rb)
    .map((x) => x.id);
  R9.post({ action: 'setRead', token: T, id: ids[2], member: 'Marco', date: '2020-01-01' });
  const items = [
    { id: ids[0], reader: 'Marco', list: 'read', date: '2024-12-14' },
    { id: ids[1], reader: 'Marco', list: 'read', date: '' },
    { id: ids[1], reader: 'Marco', list: 'read', date: '' }, // twice in the export
    { id: ids[2], reader: 'Marco', list: 'read', date: '2021-01-01' }, // already in ReadLog
    { id: ids[3], reader: 'Marco', list: 'toread' },
    { id: ids[0], reader: 'Marco', list: 'toread' }, // read in this same import
    { id: 'B9999', reader: 'Marco', list: 'read' },
  ];
  const ss = R9.ctx.SpreadsheetApp.openById('x');
  const plan = R9.ctx.importPlan_(ss, items);
  assert.equal(plan.add.length, 3);
  assert.equal(plan.already, 1);
  assert.deepEqual([...plan.unknown], ['B9999']);
  assert.deepEqual({ ...R9.ctx.importReadings_(ss, plan) }, { reads: 2, toRead: 1, books: 0, noCover: 0 });
  const books = Object.fromEntries(R9.get({ action: 'books' }).books.map((x) => [x.id, x]));
  assert.equal(books[ids[0]].rd.Marco, '2024-12-14');
  assert.ok(books[ids[1]].rb.includes('Marco') && !(books[ids[1]].rd || {}).Marco, 'read, no date');
  assert.equal(books[ids[2]].rd.Marco, '2020-01-01', 'an existing read is left as it was');
  assert.ok('Marco' in books[ids[3]].tr);
  assert.equal(books[ids[0]].tr, undefined);
  assert.equal(R9.ctx.importPlan_(ss, items).add.length, 0, 'a second run adds nothing');
});

t('digital books: Format column, digital-only rows count no paper copy, formats normalised', () => {
  const R10 = makeRuntime();
  R10.prepare();
  assert.ok(!head('Books', R10).includes('Format'), 'no column until a digital book arrives');
  let r = R10.post({
    action: 'addBook',
    token: T,
    title: 'Il Signore degli Anelli',
    author: 'J. R. R. Tolkien',
    format: 'kindle, epub',
  });
  assert.equal(r.book.f, 'Kindle, eBook');
  assert.equal(r.book.l, undefined, 'no shelf');
  assert.equal(r.book.copies, undefined);
  assert.ok(head('Books', R10).includes('Format'));
  const row = R10.sheets.Books._data()[r.row - 1];
  assert.equal(row[head('Books', R10).indexOf('Copies')], '', 'digital only: Copies stays empty');
  const paper = R10.get({ action: 'books' }).books.find((b) => b.l);
  r = R10.post({ action: 'updateBook', token: T, id: paper.id, patch: { format: 'Apple Books' } });
  assert.equal(r.book.f, 'Apple Books');
  assert.equal(r.book.l, paper.l, 'still on its shelf');
  r = R10.post({ action: 'updateBook', token: T, id: paper.id, patch: { format: '' } });
  assert.equal(r.book.f, undefined);
});

t('books lent to us: Da altri + BorrowedFrom, read like any book, dropped once it is ours', () => {
  const R = makeRuntime();
  R.prepare();
  let r = R.post({
    action: 'addBook',
    token: T,
    title: 'Stoner',
    author: 'John Williams',
    isbn: '9788806226398',
    format: 'da altri',
    borrowedFrom: 'Zia Carla',
  });
  assert.equal(r.book.f, 'Da altri');
  assert.equal(r.book.bf, 'Zia Carla');
  assert.equal(r.book.l, undefined, 'no shelf');
  assert.ok(head('Books', R).includes('BorrowedFrom'));
  assert.equal(R.sheets.Books._data()[r.row - 1][head('Books', R).indexOf('Copies')], '', 'no paper copy of ours');
  const id = r.book.id;
  R.post({ action: 'setRead', token: T, id, title: 'Stoner', member: 'Marco', read: true, date: '2026-11-02' });
  let b = R.get({ action: 'books' }).books.find((x) => x.id === id);
  assert.equal(b.rd.Marco, '2026-11-02');
  // We bought it: a copy on a shelf makes it ours, with one copy (not two).
  r = R.post({
    action: 'addCopyToShelf',
    token: T,
    id,
    title: 'Stoner',
    isbn: '9788806226398',
    library: 'Cubotti - soggiorno',
  });
  assert.equal(r.book.l, 'Cubotti - soggiorno');
  assert.equal(r.book.f, undefined, 'Da altri dropped');
  assert.equal(r.book.bf, undefined, 'who lent it dropped');
  assert.equal(r.book.copies, undefined, 'one copy');
  assert.equal(r.book.rd.Marco, '2026-11-02', 'the read stays');
  // Bought on Kindle instead: Kindle stays, Da altri goes.
  r = R.post({
    action: 'addBook',
    token: T,
    title: 'Il nome della rosa',
    author: 'Umberto Eco',
    format: 'Da altri',
    borrowedFrom: 'Luca',
  });
  r = R.post({ action: 'updateBook', token: T, id: r.book.id, patch: { format: 'Da altri, Kindle' } });
  assert.equal(r.book.f, 'Kindle');
  assert.equal(r.book.bf, undefined);
  // Added straight onto a shelf: never "Da altri".
  r = R.post({
    action: 'addBook',
    token: T,
    title: 'Lessico famigliare',
    author: 'Natalia Ginzburg',
    shelf: 'Cubotti - soggiorno',
    format: 'Da altri',
    borrowedFrom: 'Luca',
  });
  assert.equal(r.book.f, undefined);
  assert.equal(r.book.bf, undefined);
});

t('borrowers: everyone a book was ever lent to, returned loans too, the latest first', () => {
  const R = makeRuntime();
  R.prepare();
  const id = R.get({ action: 'books' }).books[5].id;
  const a = R.post({ action: 'lendBook', token: T, id, title: 'x', borrowedBy: 'Zia Carla', lentBy: 'Marco' });
  R.post({ action: 'returnBook', token: T, loanId: a.loanId, id, title: 'x' });
  R.post({ action: 'lendBook', token: T, id, title: 'x', borrowedBy: 'Luca B.', lentBy: 'Marco' });
  const d = R.get({ action: 'books' });
  assert.ok(!d.loans.some((l) => l.borrowedBy === 'Zia Carla'), 'returned: not an open loan');
  assert.deepEqual(d.borrowers.slice(0, 2), ['Luca B.', 'Zia Carla']);
});

t('Non è più nostro (F1): the row stays with its reads, out of the shelves; a shelf brings it back', () => {
  const R = makeRuntime();
  R.prepare();
  let r = R.post({
    action: 'addBook',
    token: T,
    title: 'Stoner',
    author: 'John Williams',
    isbn: '9788806226398',
    shelf: 'Cubotti - soggiorno',
    copies: 2,
  });
  const id = r.book.id;
  R.post({ action: 'setRead', token: T, id, member: 'Marco', read: true, date: '2026-11-02' });
  R.post({ action: 'setToRead', token: T, id, member: 'Sara', on: true });
  // On loan: refused, like Rimuovi.
  const loan = R.post({
    action: 'lendBook',
    token: T,
    id,
    title: 'Stoner',
    borrowedBy: 'Luca',
    lentBy: 'Marco',
    library: 'Cubotti - soggiorno',
  });
  assert.match(R.post({ action: 'markGone', token: T, id, reason: 'Regalato' }).error, /prestito/);
  R.post({ action: 'returnBook', token: T, loanId: loan.loanId, id, title: 'Stoner' });
  r = R.post({ action: 'markGone', token: T, id, reason: 'Regalato' });
  assert.equal(r.book.g, 'Regalato');
  assert.equal(r.book.l, undefined, 'no shelf');
  assert.equal(r.book.copies, undefined);
  assert.equal(r.book.rd.Marco, '2026-11-02', 'the read stays');
  assert.ok(r.book.tr.Sara, 'Da leggere stays');
  assert.ok(head('Books', R).includes('Gone'));
  assert.ok(
    R.sheets.ReadLog._data().some((row) => row[0] === id),
    'ReadLog untouched',
  );
  // Found again on a shelf: ours, one copy (not three), Gone cleared.
  r = R.post({
    action: 'addCopyToShelf',
    token: T,
    id,
    title: 'Stoner',
    isbn: '9788806226398',
    library: 'Cubotti - soggiorno',
  });
  assert.equal(r.book.g, undefined);
  assert.equal(r.book.l, 'Cubotti - soggiorno');
  assert.equal(r.book.copies, undefined, 'one copy');
  assert.equal(r.book.rd.Marco, '2026-11-02');
});

t('a book lent to us, given back (Restituito): it stays Da altri with its reads; a blank reason undoes it', () => {
  const R = makeRuntime();
  R.prepare();
  let r = R.post({
    action: 'addBook',
    token: T,
    title: 'Stoner',
    author: 'John Williams',
    format: 'Da altri',
    borrowedFrom: 'Zia Carla',
  });
  const id = r.book.id;
  R.post({ action: 'setRead', token: T, id, member: 'Marco', read: true, date: '2026-11-02' });
  r = R.post({ action: 'markGone', token: T, id, reason: 'Restituito' });
  assert.equal(r.book.g, 'Restituito');
  assert.equal(r.book.f, 'Da altri', 'still lent to us');
  assert.equal(r.book.bf, 'Zia Carla', 'who lent it stays');
  assert.equal(r.book.rd.Marco, '2026-11-02');
  r = R.post({ action: 'markGone', token: T, id, reason: '' });
  assert.equal(r.book.g, undefined);
  assert.equal(r.book.f, 'Da altri');
});

t('Rifai i menu a tendina: a dropdown already there (Chip, multiple) is left alone, missing values reported', () => {
  const R = makeRuntime();
  R.prepare();
  R.post({ action: 'addBook', token: T, title: 'Stoner', author: 'John Williams', format: 'Kindle' }); // adds Format
  const ss = R.ctx.SpreadsheetApp.openById();
  const col = (h) => head('Books', R).indexOf(h) + 1;
  const V = R.sheets.Books._validations;
  V[col('Library')] = { ...V[col('Library')], chip: true }; // set by hand in the sheet
  const chips = { list: ['Kindle', 'eBook'], allowInvalid: true, chip: true };
  V[col('Format')] = chips;
  const r = R.ctx.setupDropdowns_(ss);
  assert.equal(V[col('Format')], chips, 'Format untouched');
  assert.ok(V[col('Library')].chip, 'Library keeps its chips');
  assert.deepEqual(
    [...r.missing.find((m) => m.sheet === 'Books' && m.column === 'Format').values],
    ['Apple Books', 'Audiolibro', 'Da altri'],
  );
  assert.ok(!r.missing.some((m) => m.column === 'Library'), 'Library has every shelf');
  assert.equal(r.set, 0, 'every column already had one');
  delete V[col('Held By')];
  assert.equal(R.ctx.setupDropdowns_(ss).set, 1, 'a column with none gets one');
  assert.ok(V[col('Held By')].list.includes('Marco'));
});

t('Importa letture: new digital books once, a Kindle copy added to a paper book, reads follow', () => {
  const R11 = makeRuntime({ fetch: (url) => (url.includes('ibs.it') ? img(jpeg(536, 800)) : { code: 404 }) });
  R11.prepare();
  const paper = R11.get({ action: 'books' }).books.find((b) => !b.rb && b.l);
  const items = [
    { id: paper.id, format: 'Kindle' },
    {
      book: { title: 'A Wrinkle in Time', author: "Madeleine L'Engle", isbn: '' },
      format: 'Kindle',
      reader: 'Marco',
      list: 'read',
      date: '2018-04-23',
    },
    {
      book: { title: 'The Hobbit', author: 'J.R.R. Tolkien', isbn: '9780261102217' },
      format: 'ebook',
      reader: 'Marco',
      list: 'own',
    },
    {
      book: { title: "Christ, God's Companionship with Man", author: 'Luigi Giussani' },
      format: 'Kindle',
      reader: 'Marco',
      list: 'toread',
    },
  ];
  const ss = R11.ctx.SpreadsheetApp.openById('x');
  const plan = R11.ctx.importPlan_(ss, items);
  assert.equal(plan.newBooks.length, 3);
  assert.equal(plan.formats.length, 1);
  assert.deepEqual({ ...R11.ctx.importReadings_(ss, plan) }, { reads: 1, toRead: 1, books: 3, noCover: 2 });
  const books = R11.get({ action: 'books' }).books;
  const wrinkle = books.find((b) => b.t === 'A Wrinkle in Time');
  assert.equal(wrinkle.f, 'Kindle');
  assert.equal(wrinkle.rd.Marco, '2018-04-23');
  assert.equal(books.find((b) => b.t === 'The Hobbit').f, 'eBook');
  assert.match(books.find((b) => b.t === 'The Hobbit').cover, /ibs\.it/, 'a cover is looked for');
  assert.ok('Marco' in books.find((b) => /^Christ/.test(b.t)).tr);
  assert.equal(books.find((b) => b.id === paper.id).f, 'Kindle');
  assert.equal(books.find((b) => b.id === paper.id).l, paper.l);
  const again = R11.ctx.importPlan_(ss, items);
  assert.equal(again.newBooks.length + again.formats.length + again.add.length, 0, 'a second run changes nothing');
});

t('Importa letture: formats for one book add up across items; replace sets them outright', () => {
  const R12 = makeRuntime();
  R12.prepare();
  const [a, b] = R12.get({ action: 'books' })
    .books.filter((x) => x.l)
    .slice(0, 2);
  const ss = R12.ctx.SpreadsheetApp.openById('x');
  R12.ctx.importReadings_(ss, R12.ctx.importPlan_(ss, [{ id: b.id, format: 'eBook' }]));
  const items = [
    { id: a.id, format: 'Apple Books' },
    { id: a.id, format: 'Kindle' },
    { id: b.id, format: 'Apple Books', replace: true },
  ];
  const plan = R12.ctx.importPlan_(ss, items);
  assert.deepEqual(
    plan.formats.map((f) => ({ ...f })),
    [
      { id: a.id, format: 'Kindle, Apple Books' },
      { id: b.id, format: 'Apple Books' },
    ],
  );
  R12.ctx.importReadings_(ss, plan);
  const books = R12.get({ action: 'books' }).books;
  assert.equal(books.find((x) => x.id === a.id).f, 'Kindle, Apple Books');
  assert.equal(books.find((x) => x.id === b.id).f, 'Apple Books');
  assert.equal(R12.ctx.importPlan_(ss, items).formats.length, 0, 'a second run changes nothing');
});

t('Importa letture reads the private Import tab', () => {
  const R13 = makeRuntime();
  R13.prepare();
  const ss = R13.ctx.SpreadsheetApp.openById('x');
  assert.equal(R13.ctx.importItems_(ss), null, 'no Import tab');
  const [a, b] = R13.get({ action: 'books' }).books.filter((x) => !x.rb);
  const sh = ss.insertSheet('Import');
  const rows = [
    [
      'BookID',
      'Reader',
      'List',
      'Date',
      'Format',
      'Replace',
      'Title',
      'Author',
      'ISBN',
      'Publisher',
      'Year',
      'Language',
    ],
    [a.id, 'Marco', 'read', new Date(2025, 2, 14, 12), '', '', '', '', '', '', '', ''],
    [b.id, 'Marco', 'toread', '', '', '', '', '', '', '', '', ''],
    [a.id, '', 'own', '', 'Kindle', 'sì', '', '', '', '', '', ''],
    ['', 'Marco', 'read', '2024-05-01', 'Apple Books', '', 'Project Hail Mary', 'Andy Weir', '', '', '2021', 'English'],
    ['', '', '', '', '', '', '', '', '', '', '', ''],
  ];
  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  const items = R13.ctx.importItems_(ss);
  assert.equal(items.length, 4, 'blank rows skipped');
  assert.deepEqual({ ...items[0] }, { id: a.id, reader: 'Marco', list: 'read', date: '2025-03-14' });
  assert.deepEqual({ ...items[2] }, { id: a.id, format: 'Kindle', replace: true, list: 'own' });
  assert.equal(items[3].book.title, 'Project Hail Mary');
  const plan = R13.ctx.importPlan_(ss, items);
  assert.equal(plan.newBooks.length, 1);
  assert.equal(plan.add.length, 3);
  assert.equal(plan.formats.length, 1);
});

t('Rifai i menu a tendina: an older ReadLog gets Started before Finished, rows kept', () => {
  const R = makeRuntime();
  R.prepare();
  const ss = R.ctx.SpreadsheetApp.openById();
  const log = ss.getSheetByName('ReadLog');
  const before = log.getDataRange().getValues();
  const s = before[0].indexOf('Started');
  log.deleteColumn(s + 1); // the layout before Sto leggendo
  const head = () => log.getDataRange().getValues()[0].filter(Boolean);
  const old = log.getDataRange().getValues();
  assert.deepEqual(head(), ['BookID', 'Reader', 'Finished']);
  R.ctx.setupDropdowns_(ss);
  const now = log.getDataRange().getValues();
  assert.deepEqual(head(), ['BookID', 'Reader', 'Started', 'Finished']);
  assert.deepEqual(
    now.slice(1).map((r) => [r[0], r[1], r[3]]),
    old.slice(1).map((r) => [r[0], r[1], r[2]]),
    'every read keeps its book, reader and date',
  );
  R.ctx.setupDropdowns_(ss);
  assert.deepEqual(head(), ['BookID', 'Reader', 'Started', 'Finished'], 'only once');
});

t('Wishlist: add, no duplicates, change, remove, and off the list once bought', () => {
  const R = makeRuntime();
  R.prepare();
  assert.ok(!R.sheets.Wishlist, 'prepareSheet drops the empty old Wishlist');
  assert.deepEqual(R.get({ action: 'books' }).wish, []);
  let r = R.post({
    action: 'saveWish',
    token: T,
    title: 'Il nome della rosa',
    author: 'Umberto Eco',
    isbn: '8845292614',
    link: 'https://www.amazon.it/Il-nome-della-rosa/dp/8845292614/ref=sr_1_1?crid=X',
    requestedBy: 'Marco',
  });
  assert.deepEqual(head('Wishlist', R), [
    'WishID',
    'Title',
    'Author',
    'ISBN',
    'Cover URL',
    'Link',
    'RequestedBy',
    'Added',
    'Notes',
  ]);
  const w = r.wish;
  assert.equal(w.w, 'W0001');
  assert.equal(w.isbn, '9788845292613', 'ISBN-10 kept as 13');
  assert.equal(w.link, 'https://www.amazon.it/dp/8845292614', 'tracking stripped from the link');
  assert.equal(w.by, 'Marco');
  assert.match(w.added, /^\d{4}-\d{2}-\d{2}$/);
  r = R.post({
    action: 'saveWish',
    token: T,
    title: 'Il nome della rosa',
    isbn: '9788845292613',
    requestedBy: 'Mamma',
  });
  assert.ok(r.duplicate && r.wish.w === 'W0001', 'same ISBN: the one already there');
  const b = R.post({
    action: 'saveWish',
    token: T,
    title: 'Senza ISBN',
    author: 'Qualcuno',
    requestedBy: 'Mamma',
  }).wish;
  assert.equal(b.w, 'W0002');
  assert.ok(
    R.post({ action: 'saveWish', token: T, title: 'senza isbn', author: 'qualcuno' }).duplicate,
    'same title and author',
  );
  r = R.post({
    action: 'saveWish',
    token: T,
    wishId: b.w,
    title: 'Senza ISBN',
    author: 'Qualcuno',
    notes: 'per Natale',
    requestedBy: 'Mamma',
  });
  assert.equal(r.wish.notes, 'per Natale');
  assert.equal(R.get({ action: 'books' }).wish.length, 2);

  // Bought: added to Books with its wishId, or scanned with the same ISBN.
  r = R.post({
    action: 'addBook',
    token: T,
    title: 'Senza ISBN',
    author: 'Qualcuno',
    shelf: 'Libreria - ingresso',
    wishId: b.w,
  });
  assert.deepEqual(r.wishGone, ['W0002']);
  R.ctx.lookupIsbn_ = () => ({ title: 'Il nome della rosa', author: 'Umberto Eco' });
  r = R.post({ action: 'scanIsbn', token: T, isbn: '9788845292613', library: 'Libreria - ingresso' });
  assert.equal(r.status, 'added');
  assert.deepEqual(r.wishGone, ['W0001']);
  assert.deepEqual(R.get({ action: 'books' }).wish, []);

  // Removed by hand; ids never come back.
  const c = R.post({ action: 'saveWish', token: T, title: 'Terzo' }).wish;
  assert.equal(c.w, 'W0003');
  assert.equal(R.post({ action: 'removeWish', token: T, wishId: c.w }).removed, 1);
  assert.equal(R.post({ action: 'removeWish', token: T, wishId: c.w }).removed, 0);
  assert.equal(R.post({ action: 'saveWish', token: T, title: 'Quarto' }).wish.w, 'W0004');
  assert.match(R.post({ action: 'saveWish', token: T, title: ' ' }).error, /titolo/);
});

t('Wishlist: an older sheet keeps its columns, rows without WishID still work', () => {
  const R = makeRuntime();
  const ss = R.ctx.SpreadsheetApp.openById();
  const sh = R.sheets.Wishlist;
  sh.getRange(1, 1, 3, 4).setValues([
    ['Title', 'Author', 'Priority', 'RequestedBy'],
    ['Vecchio', 'A', 1, 'Papà'],
    ['', '', '', ''],
  ]);
  let list = R.ctx.parseWishlist_(ss);
  assert.deepEqual(
    list.map((w) => [w.w, w.t, w.by]),
    [['row:2', 'Vecchio', 'Papà']],
  );
  const r = R.post({
    action: 'saveWish',
    token: T,
    wishId: 'row:2',
    oldTitle: 'Vecchio',
    title: 'Vecchio',
    author: 'A',
    requestedBy: 'Papà',
    notes: 'n',
  });
  assert.equal(r.wish.w, 'W0001', 'gets an id when changed');
  assert.deepEqual(head('Wishlist', R).slice(0, 4), ['Title', 'Author', 'Priority', 'RequestedBy']);
  assert.equal(sh._data()[1][2], 1, 'Priority untouched');
  assert.equal(
    R.post({ action: 'removeWish', token: T, wishId: 'row:2', title: 'Altro' }).removed,
    0,
    'a row id with the wrong title matches nothing',
  );
});

t('Amazon links: ASIN, ISBN, short links followed only to Amazon', () => {
  const pages = {
    'https://amzn.eu/d/abc1234': { code: 301, headers: { Location: 'https://www.amazon.it/dp/8845292614?ref=x' } },
    'https://amzn.eu/d/evil': { code: 301, headers: { Location: 'https://example.com/dp/8845292614' } },
    'https://www.amazon.it/dp/B0CKINDLE1': {
      code: 200,
      body: '<span id="productTitle" class="a"> Un libro : solo Kindle </span>',
    },
  };
  let route = (url) => pages[url] || { code: 404 };
  const R = makeRuntime({ fetch: (url) => route(url) });
  const { ctx } = R;
  assert.equal(ctx.asinOf_('https://www.amazon.it/Nome-della-rosa/dp/8845292614/ref=sr_1_1'), '8845292614');
  assert.equal(ctx.asinOf_('https://www.amazon.com/gp/product/B0CKINDLE1?psc=1'), 'B0CKINDLE1');
  assert.equal(ctx.asinOf_('https://m.amazon.de/gp/aw/d/3462046330'), '3462046330');
  assert.equal(ctx.asinOf_('https://evil.example/dp/8845292614'), '', 'only Amazon hosts');
  assert.equal(ctx.asinOf_('https://www.amazon.it.evil.example/dp/8845292614'), '');
  assert.equal(ctx.isbnFromAsin_('8845292614'), '9788845292613');
  assert.equal(ctx.isbnFromAsin_('8845292615'), '', 'bad check digit');
  assert.equal(ctx.isbnFromAsin_('B0CKINDLE1'), '');

  ctx.lookupIsbn_ = (isbn) =>
    isbn === '9788845292613'
      ? { title: 'Il nome della rosa', author: 'Umberto Eco', coverUrl: 'https://c/x.jpg' }
      : null;
  let r = R.get({ action: 'amazon', url: 'Guarda questo! https://amzn.eu/d/abc1234' });
  assert.equal(r.isbn, '9788845292613');
  assert.equal(r.link, 'https://www.amazon.it/dp/8845292614');
  assert.equal(r.info.title, 'Il nome della rosa');
  // A Kindle edition: its product page is never read; the shared words give the title, or nothing does.
  let before = R.fetched.length;
  r = R.get({ action: 'amazon', url: 'https://www.amazon.it/dp/B0CKINDLE1' });
  assert.equal(r.isbn, '');
  assert.equal(r.info, null);
  r = R.get({
    action: 'amazon',
    url: 'Un libro : Rossi, Mario: Amazon.it: Kindle Store https://www.amazon.it/dp/B0CKINDLE1',
  });
  assert.deepEqual({ ...r.info }, { title: 'Un libro', author: 'Mario Rossi', coverUrl: '' });
  assert.ok(!R.fetched.slice(before).some((u) => u.includes('/dp/')), 'no product page fetched');
  // Only a title in the shared words: the author and the cover come from a search by title.
  pages['https://covers.example/kindle.jpg'] = img(jpeg(600, 900));
  const search = (url) =>
    url.includes('googleapis.com/books')
      ? {
          code: 200,
          body: JSON.stringify({
            items: [{ volumeInfo: { title: 'Un libro di prova', authors: ['Mario Rossi'], imageLinks: {} } }],
          }),
        }
      : url.includes('openlibrary.org/search')
        ? { code: 200, body: JSON.stringify({ docs: [] }) }
        : url.includes('itunes.apple.com')
          ? {
              code: 200,
              body: JSON.stringify({
                results: [
                  {
                    trackName: 'Un libro di prova',
                    artistName: 'Mario Rossi',
                    artworkUrl100: 'https://covers.example/kindle.jpg',
                  },
                ],
              }),
            }
          : null;
  route = (url) => search(url) || pages[url] || { code: 404 };
  r = R.get({ action: 'amazon', url: 'Un libro di prova https://www.amazon.it/dp/B0CKINDLE1' });
  assert.equal(r.info.title, 'Un libro di prova');
  assert.equal(r.info.author, 'Mario Rossi');
  assert.equal(r.info.coverUrl, 'https://covers.example/kindle.jpg');
  route = (url) => pages[url] || { code: 404 };
  before = R.fetched.length;
  assert.match(R.get({ action: 'amazon', url: 'https://amzn.eu/d/evil' }).error, /prodotto/);
  assert.ok(!R.fetched.slice(before).some((u) => u.includes('example.com')), 'never fetched off Amazon');
  assert.match(R.get({ action: 'amazon', url: 'https://example.com/dp/8845292614' }).error, /Amazon/);
  assert.equal(R.get({ action: 'amazon', url: 'https://amzn.eu/d/abc1234' }, true).error, 'unauthorized');
  // The same with a POST, as the app asks now.
  assert.equal(
    R.post({ action: 'amazon', token: T, url: 'https://www.amazon.it/dp/8845292614' }).isbn,
    '9788845292613',
  );
  assert.equal(R.post({ action: 'amazon', url: 'https://www.amazon.it/dp/8845292614' }).error, 'unauthorized');
});

t('iOS Shortcut: Share → Da comprare adds the shared Amazon link', () => {
  const pages = {
    'https://amzn.eu/d/abc1234': { code: 301, headers: { Location: 'https://www.amazon.it/dp/8845292614?ref=x' } },
    'https://www.amazon.it/dp/B0CKINDLE1': { code: 503, body: 'captcha' },
  };
  const R = makeRuntime({ fetch: (url) => pages[url] || { code: 404 } });
  R.prepare();
  R.ctx.lookupIsbn_ = (isbn) =>
    isbn === '9788845292613' ? { title: 'Il nome della rosa', author: 'Umberto Eco' } : null;
  // The Shortcut sends JSON in the body, like the scanning one.
  const call = (body) => JSON.parse(R.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(body) } }).s);
  assert.match(call({ secret: 'wrong', action: 'wish', url: 'https://amzn.eu/d/abc1234' }).message, /secret/);
  let r = call({
    secret: 'sec',
    action: 'wish',
    url: 'Il nome della rosa di Umberto Eco https://amzn.eu/d/abc1234',
    by: 'Giulia',
  });
  assert.ok(r.ok, r.message);
  assert.match(r.message, /Il nome della rosa.*da comprare/);
  assert.deepEqual(
    [r.wish.by, r.wish.isbn, r.wish.link],
    ['Giulia', '9788845292613', 'https://www.amazon.it/dp/8845292614'],
  );
  r = call({ secret: 'sec', action: 'wish', url: 'https://amzn.eu/d/abc1234', by: 'Mamma' });
  assert.ok(r.ok && r.duplicate, 'shared twice: once on the list');
  r = call({ secret: 'sec', action: 'wish', url: 'https://www.amazon.it/dp/B0CKINDLE1', by: 'Qualcuno' });
  assert.ok(r.ok);
  assert.match(r.message, /titolo/);
  const kindle = R.get({ action: 'books' }).wish.find((w) => w.link === 'https://www.amazon.it/dp/B0CKINDLE1');
  assert.equal(kindle.t, 'Da Amazon (B0CKINDLE1)');
  assert.equal(kindle.by, undefined, 'a name outside the family is left out');
  // The page won't answer, but Amazon's share text says which book it is.
  r = call({
    secret: 'sec',
    action: 'wish',
    url: 'Lettere a un giovane poeta eBook : Rilke, Rainer Maria: Amazon.it: Kindle Store https://www.amazon.it/dp/B0CKINDLE1',
    by: 'Marco',
  });
  assert.ok(r.ok && !r.duplicate, r.message);
  assert.match(
    r.message,
    /«Lettere a un giovane poeta»: titolo aggiunto/,
    'shared again with its title: the waiting wish gets it',
  );
  const filled = R.get({ action: 'books' }).wish.filter((w) => w.link === 'https://www.amazon.it/dp/B0CKINDLE1');
  assert.equal(filled.length, 1, 'still one wish for that link');
  assert.deepEqual(
    [filled[0].t, filled[0].a, filled[0].notes],
    ['Lettere a un giovane poeta', 'Rainer Maria Rilke', undefined],
  );
  assert.match(
    call({ secret: 'sec', action: 'wish', url: 'https://www.amazon.it/dp/B0CKINDLE1' }).message,
    /già nella lista/,
    'and now it is a plain duplicate',
  );
  pages['https://www.amazon.it/dp/B0CKINDLE2'] = { code: 503, body: 'captcha' };
  r = call({
    secret: 'sec',
    action: 'wish',
    url: 'Il cuore di un libro eBook : Bianchi, Anna: Amazon.it: Kindle Store https://www.amazon.it/dp/B0CKINDLE2',
    by: 'Marco',
  });
  assert.match(r.message, /«Il cuore di un libro» tra i libri da comprare/);
  assert.deepEqual([r.wish.t, r.wish.a, r.wish.notes], ['Il cuore di un libro', 'Anna Bianchi', undefined]);
  assert.match(call({ secret: 'sec', action: 'wish', url: 'https://example.com/x' }).message, /Amazon/);
  assert.match(call({ secret: 'sec', action: 'wish' }).message, /link/);
});

t('the title in the text Amazon shares', () => {
  const R = makeRuntime();
  R.prepare();
  const f = (x) => {
    const r = R.ctx.titleFromShared_(x);
    return r && [r.title, r.author];
  };
  assert.deepEqual(f('Il nome della rosa : Eco, Umberto: Amazon.it: Libri https://amzn.eu/d/x'), [
    'Il nome della rosa',
    'Umberto Eco',
  ]);
  assert.deepEqual(f('Amazon.it: Il nome della rosa - Eco, Umberto - Libri https://amzn.eu/d/x'), [
    'Il nome della rosa',
    'Umberto Eco',
  ]);
  assert.deepEqual(f('Il nome della rosa di Umberto Eco https://amzn.eu/d/x'), ['Il nome della rosa', 'Umberto Eco']);
  assert.deepEqual(
    f(
      'Mere Christianity (English Edition) eBook : Lewis, C. S.: Amazon.it: Kindle Store\nhttps://www.amazon.it/dp/B0X',
    ),
    ['Mere Christianity', 'C. S. Lewis'],
  );
  assert.deepEqual(f('Il barone rampante https://amzn.eu/d/x'), ['Il barone rampante', '']);
  assert.equal(f("Dai un'occhiata a questo prodotto su Amazon https://amzn.eu/d/x"), null);
  assert.equal(f('Check out this product on Amazon: https://amzn.eu/d/x'), null);
  assert.equal(f('https://amzn.eu/d/x'), null);
});

t('Faces: copied once from the old public files into the Settings tab, then sent only with the library', () => {
  const svg = (n) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>${n}</title></svg>`;
  const R = makeRuntime({
    fetch: (url) => {
      const m = url.match(
        /^https:\/\/raw\.githubusercontent\.com\/tommasoperitoree\/home-library\/[0-9a-f]{40}\/icons\/family\/([a-z0-9]+)\.svg$/,
      );
      if (!m) return { code: 404, body: '' };
      if (m[1] === 'luca') return { code: 200, body: '<!DOCTYPE html><p>not a face</p>' };
      return ['papa', 'marco'].includes(m[1]) ? { code: 200, body: svg(m[1]) } : { code: 404, body: 'Not Found' };
    },
  });
  R.prepare();
  const ss = R.ctx.SpreadsheetApp.openById();
  R.ctx.createSettings_(ss);
  const sh = R.sheets.Settings;
  sh.getRange(1, 6).setValue(''); // like the live tab: a blank column between Family and Subject
  assert.equal(R.get({ action: 'books' }).settings.faces.Papà, undefined);

  R.ctx.runEnrichmentBatch();
  assert.equal(sh._data()[0][5], 'Face', 'in the blank column next to Family');
  const faceOf = (name) => sh._data().find((r) => r[4] === name)[5];
  assert.equal(faceOf('Papà'), svg('papa'), 'Papà → papa.svg');
  assert.equal(faceOf('Marco'), svg('marco'));
  assert.equal(faceOf('Luca'), '', 'an answer that is not an SVG is not a face');
  assert.equal(faceOf('Giulia'), '', 'no file: an initial, as before');
  assert.equal(R.props.FACES_SEEDED, '1');
  const st = R.get({ action: 'books' }).settings;
  assert.deepEqual(Object.keys(st.faces).sort(), ['Marco', 'Papà']);
  assert.equal(st.faces.Marco, svg('marco'));

  // Once: a later run fetches nothing; a face typed by hand that isn't an SVG is ignored.
  const before = R.fetched.length;
  R.ctx.runEnrichmentBatch();
  assert.ok(!R.fetched.slice(before).some((u) => u.includes('/icons/family/')));
  sh.getRange(sh._data().findIndex((r) => r[4] === 'Giulia') + 1, 6).setValue('https://example.com/giulia.png');
  assert.equal(R.get({ action: 'books' }).settings.faces.Giulia, undefined);
});

t('Settings tab: made from the lists in use, then the source for the app and the script', () => {
  const R = makeRuntime();
  R.prepare();
  const ss = R.ctx.SpreadsheetApp.openById();
  assert.equal(R.get({ action: 'books' }).settings, undefined, 'no tab: the app keeps its own lists');
  assert.ok(R.ctx.createSettings_(ss));
  assert.ok(!R.ctx.createSettings_(ss), 'only once');
  const sh = R.sheets.Settings;
  assert.deepEqual(sh._data()[0], ['Shelf', 'Short name', 'Room', '', 'Family', 'Face', 'Subject']);
  let st = R.get({ action: 'books' }).settings;
  assert.deepEqual(st.family, ['Papà', 'Mamma', 'Marco', 'Giulia', 'Luca', 'Pietro', 'Elena', 'Davide']);
  assert.deepEqual({ ...st.shelves[0] }, { k: 'Libreria bianca - soggiorno', s: 'Bianca · Soggiorno', r: 'Soggiorno' });
  assert.equal(st.subjects.length, 25);
  const used = new Set(
    R.get({ action: 'books' })
      .books.flatMap((b) => String(b.l || '').split(/\s*,\s*/))
      .filter(Boolean),
  );
  assert.ok(
    [...used].every((s) => st.shelves.some((x) => x.k === s)),
    'every shelf in Books is on the tab',
  );

  // A new shelf, a new person, a subject taken off: no code changed.
  const data = sh._data();
  const at = (row, col, v) => sh.getRange(row, col).setValue(v);
  const free = (col) => data.findIndex((r, i) => i > 0 && !String(r[col - 1] || '').trim()) + 1 || data.length + 1;
  const shelfRow = free(1);
  at(shelfRow, 1, 'Armadio - ingresso');
  at(shelfRow, 2, 'Armadio · Ingresso');
  at(shelfRow, 3, 'Ingresso');
  at(free(5), 5, 'Nonna');
  const cucina = data.findIndex((r) => r[6] === 'Cucina') + 1;
  at(cucina, 7, '');
  st = R.get({ action: 'books' }).settings;
  assert.ok(st.shelves.some((x) => x.k === 'Armadio - ingresso' && x.s === 'Armadio · Ingresso'));
  assert.equal(st.family[st.family.length - 1], 'Nonna');
  assert.ok(!st.subjects.includes('Cucina'));

  // The script uses them too: reads in family order, subjects kept to the list, dropdowns.
  const b = R.get({ action: 'books' }).books[0];
  R.post({ action: 'setRead', token: T, id: b.id, member: 'Nonna' });
  const r = R.post({ action: 'setRead', token: T, id: b.id, member: 'Papà' });
  assert.equal(r.book.rb[r.book.rb.length - 1], 'Nonna', 'a new person comes last, after the family');
  assert.equal(
    R.post({ action: 'updateBook', token: T, id: b.id, patch: { subjects: 'Cucina, Storia' } }).book.subjects,
    'Storia',
  );
  // Existing dropdowns are kept (chips), and the new values listed to add by hand.
  const dd = R.ctx.setupDropdowns_(ss);
  const missing = (sheet, col) =>
    (dd.missing.find((m) => m.sheet === sheet && m.column === col) || { values: [] }).values;
  assert.ok(missing('Books', 'Library').includes('Armadio - ingresso'));
  const readerRule = R.sheets.ReadLog._validations[1 + head('ReadLog', R).indexOf('Reader')];
  assert.ok(
    missing('ReadLog', 'Reader').includes('Nonna') || readerRule.list.includes('Nonna'),
    'a new dropdown has her, an old one lists her as missing',
  );

  // An emptied column falls back to the code's list.
  for (let i = 2; i <= sh.getLastRow(); i++) at(i, 5, '');
  assert.equal(R.get({ action: 'books' }).settings.family.length, 8);
});

t('A write sent twice with the same rid is done once (a change queued offline, sent again)', () => {
  const R = makeRuntime();
  R.prepare();
  const b = R.get({ action: 'books' }).books.find((x) => x.l && !x.copies);
  const once = R.post({ action: 'addCopyToShelf', token: T, id: b.id, library: b.l, rid: 'r-1' });
  assert.equal(once.copies, 2);
  const again = R.post({ action: 'addCopyToShelf', token: T, id: b.id, library: b.l, rid: 'r-1' });
  assert.deepEqual(again, once, 'the first answer, not a third copy');
  assert.equal(
    R.post({ action: 'addCopyToShelf', token: T, id: b.id, library: b.l, rid: 'r-2' }).copies,
    3,
    'a new rid is a new write',
  );
  // A refused write isn't remembered: it can be tried again once it would work.
  assert.ok(R.post({ action: 'saveWish', token: T, title: '', rid: 'r-3' }).error);
  assert.ok(R.post({ action: 'saveWish', token: T, title: 'Ora sì', rid: 'r-3' }).ok);
});

t('A copy of a write that arrives while the first is still running is told busy, not done twice', () => {
  const R = makeRuntime();
  R.prepare();
  const b = R.get({ action: 'books' }).books.find((x) => x.l && !x.copies);
  // The first try has claimed its rid and is still writing.
  R.cache['rid:r-9'] = '…'; // RID_PENDING_ in api.gs
  assert.deepEqual(R.post({ action: 'addCopyToShelf', token: T, id: b.id, library: b.l, rid: 'r-9' }), {
    error: 'busy',
  });
  assert.ok(!R.get({ action: 'books' }).books.find((x) => x.id === b.id).copies, 'nothing written by the copy');
  // A write that fails gives its rid back: the same change can be tried again.
  assert.ok(R.post({ action: 'addCopies', token: T, id: 'B9999', title: 'Nessuno', delta: 1, rid: 'r-10' }).error);
  assert.equal(R.cache['rid:r-10'], undefined);
});

t('addCopies: a difference, so two + add up; never fewer than one copy per shelf', () => {
  const R = makeRuntime();
  R.prepare();
  const b = R.get({ action: 'books' }).books.find((x) => x.l && !x.l.includes(',') && !x.copies);
  // Two phones each press + on the same book (one of them queued offline): both count.
  assert.equal(R.post({ action: 'addCopies', token: T, id: b.id, delta: 1, rid: 'a' }).copies, 2);
  assert.equal(R.post({ action: 'addCopies', token: T, id: b.id, delta: 1, rid: 'b' }).copies, 3);
  assert.equal(R.post({ action: 'addCopies', token: T, id: b.id, delta: -1, rid: 'c' }).copies, 2);
  assert.equal(
    R.post({ action: 'addCopies', token: T, id: b.id, delta: -5, rid: 'd' }).copies,
    1,
    'one shelf: at least one copy',
  );
  assert.ok(R.post({ action: 'addCopies', token: T, id: b.id, delta: 0 }).error, 'no difference: refused');
  assert.equal(R.get({ action: 'books' }).books.find((x) => x.id === b.id).l, b.l, 'shelves untouched');
});

t('Text written to the sheet stays text: never a formula, never a date', () => {
  const R9 = makeRuntime();
  R9.prepare();
  const formulas = () => Object.values(R9.sheets).flatMap((s) => s._formulas);
  const b = R9.post({
    action: 'addBook',
    token: T,
    title: '=SOMMA(1;2)',
    author: '+39 Rossi',
    shelf: 'Libreria - ingresso',
    seriesName: 'Serie',
    seriesOrder: '1/2',
    notes: '3/4 della pagina',
  }).book;
  assert.equal(b.t, '=SOMMA(1;2)');
  assert.equal(b.a, '+39 Rossi');
  assert.equal(String(b.so), '1/2');
  assert.equal(b.notes, '3/4 della pagina'); // not a date-like whole value: untouched either way
  const e = R9.post({
    action: 'updateBook',
    token: T,
    id: b.id,
    title: b.t,
    patch: { notes: '12/5', title: '-Rumore bianco', author: '@autore' },
  }).book;
  assert.equal(e.notes, '12/5');
  assert.equal(e.t, '-Rumore bianco');
  assert.equal(e.a, '@autore');
  const l = R9.post({
    action: 'lendBook',
    token: T,
    id: b.id,
    title: e.t,
    lentBy: 'Marco',
    borrowedBy: '=HYPERLINK("https://x.example/";"Sara")',
    notes: '=1+1',
  }).loan;
  assert.equal(l.borrowedBy, '=HYPERLINK("https://x.example/";"Sara")');
  assert.equal(l.notes, '=1+1');
  assert.equal(R9.post({ action: 'setHeldBy', token: T, id: b.id, title: e.t, heldBy: '=A1' }).book.h, '=A1');
  const w = R9.post({ action: 'saveWish', token: T, title: '=2+2', author: '1/3', notes: '-' }).wish;
  assert.equal(w.t, '=2+2');
  assert.equal(w.a, '1/3');
  // Read back from the sheet itself, not from the answers.
  const d = R9.get({ action: 'books' });
  assert.ok(d.books.some((x) => x.t === '-Rumore bianco' && x.notes === '12/5' && x.h === '=A1'));
  assert.ok(d.loans.some((x) => x.borrowedBy.startsWith('=HYPERLINK')));
  assert.deepEqual(formulas(), [], 'nothing became a formula');
  // Numbers and dates are written as they are.
  assert.equal(typeof R9.sheets.Books._data().at(-1)[head('Books', R9).indexOf('Copies')], 'number');
});

// B1: a request reads each tab whole at most once (the book it answers with
// is read back as one row), and log rows next to each other go in one call.
t('B1: each request reads each tab once, deletions batched', () => {
  const R = makeRuntime();
  R.prepare();
  const all = R.get({ action: 'books' });
  const [a, b] = all.books.filter((x) => x.l && !x.l.includes(',') && !all.loans.some((l) => l.bookId === x.id));
  for (const m of ['Marco', 'Giulia', 'Papà'])
    R.post({ action: 'setRead', token: T, id: a.id, member: m, date: '2026-01-02' });
  R.post({ action: 'setToRead', token: T, id: a.id, member: 'Luca', on: true });
  const steps = [
    ['books', { action: 'books' }],
    ['setRead', { action: 'setRead', id: b.id, member: 'Marco', date: '2026-11-02' }],
    ['setToRead', { action: 'setToRead', id: b.id, member: 'Giulia', on: true }],
    ['setReading', { action: 'setReading', id: b.id, member: 'Papà', on: true }],
    ['updateBook', { action: 'updateBook', id: b.id, patch: { notes: 'x', year: '1990' } }],
    ['markGone', { action: 'markGone', id: b.id, reason: 'Regalato' }],
    ['deleteBook', { action: 'deleteBook', id: a.id }],
  ];
  for (const [name, body] of steps) {
    R.resetCalls();
    const r = name === 'books' ? R.get(body) : R.post({ token: T, rid: 'b1-' + name, ...body });
    assert.ok(!r.error, name + ': ' + r.error);
    for (const [k, n] of Object.entries(R.calls)) {
      if (k.startsWith('read ')) assert.ok(n <= 1, `${name}: ${k} ×${n}`);
      if (k.startsWith('readRange ')) assert.ok(n <= 1, `${name}: ${k} ×${n}`);
    }
    // The three reads of `a` were added one after another: one deletion.
    if (name === 'deleteBook') assert.equal(R.calls['delete ReadLog'], 1);
  }
  const d = R.get({ action: 'books' });
  assert.ok(!d.books.some((x) => x.id === a.id));
});

// F2: returned loans reach the app, the latest first, with the day they came back.
t('F2: returned loans come with the library, with their return date', () => {
  const R = makeRuntime();
  R.prepare();
  const all = R.get({ action: 'books' });
  const before = all.past.length;
  const free = all.books.filter((x) => x.l && !x.l.includes(',') && !all.loans.some((l) => l.bookId === x.id));
  const lend = (b, who) =>
    R.post({ action: 'lendBook', token: T, id: b.id, title: b.t, borrowedBy: who, lentBy: 'Marco', library: b.l });
  const a = lend(free[0], 'Sara B.'),
    b = lend(free[1], 'Sara B.');
  R.post({ action: 'returnBook', token: T, loanId: a.loanId, id: free[0].id, title: free[0].t, library: free[0].l });
  let d = R.get({ action: 'books' });
  assert.equal(d.past.length, before + 1);
  const p = d.past.find((x) => x.id === a.loanId);
  assert.equal(p.bookId, free[0].id);
  assert.equal(p.borrowedBy, 'Sara B.');
  assert.match(p.dateReturned, /^\d{2}\/\d{2}\/\d{4}$/);
  assert.ok(!d.loans.some((x) => x.id === a.loanId), 'no longer out');
  assert.ok(
    d.loans.some((x) => x.id === b.loanId),
    'the other still out',
  );
  R.post({ action: 'returnBook', token: T, loanId: b.loanId, id: free[1].id, title: free[1].t, library: free[1].l });
  d = R.get({ action: 'books' });
  assert.equal(d.past[0].id, b.loanId, 'the latest first');
});

t('several copies: one each in Held By, the shelf each came from in Held From', () => {
  const RC = makeRuntime();
  RC.prepare();
  const id = 'B0001';
  const cell = (h) => {
    const d = RC.sheets.Books._data(),
      c = d[0].indexOf(h);
    return c < 0 ? undefined : String(d.find((r) => r[0] === id)[c]);
  };
  RC.post({ action: 'updateBook', token: T, id, patch: { library: 'Cubotti - soggiorno, Libreria - ingresso' } });
  // Rifai i menu a tendina (in prepare) made Held From; no shelf known yet, it stays empty.
  let r = RC.post({ action: 'setHeldBy', token: T, id, member: 'Marco', on: true });
  assert.equal(r.book.h, 'Marco');
  assert.equal(cell('Held From'), '');
  r = RC.post({ action: 'setHeldBy', token: T, id, member: 'Mamma', on: true, from: 'Libreria - ingresso' });
  assert.equal(cell('Held By'), 'Marco, Mamma');
  assert.equal(cell('Held From'), ', Libreria - ingresso', "in the same order; Marco's unknown");
  assert.equal(r.book.hf, ', Libreria - ingresso');
  // Taking Mamma's over keeps the shelf it came from; taking again doesn't add a second copy.
  RC.post({ action: 'setHeldBy', token: T, id, member: 'Giulia', on: true, takeFrom: 'Mamma' });
  RC.post({ action: 'setHeldBy', token: T, id, member: 'Giulia', on: true, takeFrom: 'Mamma' });
  assert.equal(cell('Held By'), 'Marco, Giulia');
  assert.equal(cell('Held From'), ', Libreria - ingresso');
  // Back to where it came from: the shelves stay; Marco keeps his.
  r = RC.post({ action: 'setHeldBy', token: T, id, member: 'Giulia', on: false, library: 'Libreria - ingresso' });
  assert.equal(r.book.h, 'Marco');
  assert.ok(!r.book.hf);
  assert.equal(r.book.l, 'Cubotti - soggiorno, Libreria - ingresso');
  // An older app's write still gives the book to one person, or to nobody.
  r = RC.post({ action: 'setHeldBy', token: T, id, heldBy: 'Elena' });
  assert.equal(r.book.h, 'Elena');
  r = RC.post({ action: 'setHeldBy', token: T, id, heldBy: '' });
  assert.ok(!r.book.h);
  // A formula typed as a name stays text.
  r = RC.post({ action: 'setHeldBy', token: T, id, member: '=A1', on: true, from: '=B2' });
  assert.equal(r.book.hf, '=B2', 'kept as text, not run');
});

t('Rifai i menu a tendina: Held From and Copies Per Shelf made; no menu on the free text the app fills', () => {
  const RD = makeRuntime();
  RD.prepare();
  const h = () => RD.sheets.Books._data()[0];
  assert.ok(h().includes('Held From'));
  assert.ok(h().includes('Copies Per Shelf'));
  const v = RD.sheets.Books._validations;
  assert.ok(v[h().indexOf('Held From') + 1]?.list.includes('Libreria - ingresso'), 'Held From: the shelves');
  // A column inserted beside Format got its menu (as Sheets does): it goes.
  RD.post({ action: 'updateBook', token: T, id: 'B0001', patch: { borrowedFrom: 'Zia Carla' } });
  const bf = h().indexOf('BorrowedFrom') + 1;
  v[bf] = { list: ['Kindle', 'Apple Books'] };
  RD.ctx.setupDropdowns_(RD.ctx.SpreadsheetApp.openById());
  assert.equal(v[bf], undefined);
  assert.equal(v[h().indexOf('Copies Per Shelf') + 1], undefined);
});

t('copies per shelf: Copies Per Shelf when Copies alone does not say it; moves, adds, removes, edits', () => {
  const RP = makeRuntime();
  RP.prepare();
  const id = 'B0001',
    A = 'Cubotti - soggiorno',
    B = 'Libreria - ingresso',
    M = 'Mensola - corridoio';
  const post = (a, p) => RP.post({ action: a, token: T, id, ...p }).book;
  const see = (b) => [b.l, b.copies || 1, b.pc || ''];
  post('updateBook', { patch: { library: `${A}, ${B}`, copies: 2 } });
  // One more on the second shelf: 1 and 2.
  assert.deepEqual(see(post('addCopyToShelf', { library: B })), [`${A}, ${B}`, 3, '1, 2']);
  const sh = RP.sheets.Books,
    row = sh._data().findIndex((r) => r[0] === id) + 1,
    col = (h) => sh._data()[0].indexOf(h) + 1;
  assert.equal(String(sh.getRange(row, col('Copies Per Shelf')).getValue()), '1, 2');
  // One moved back: 2 and 1, which Copies says alone.
  assert.deepEqual(see(post('setLibrary', { from: B, library: A })), [`${A}, ${B}`, 3, '']);
  // One fewer on A: 1 and 1; the last on A: the shelf goes.
  assert.deepEqual(see(post('removeShelf', { library: A })), [`${A}, ${B}`, 2, '']);
  assert.deepEqual(see(post('removeShelf', { library: A })), [B, 1, '']);
  // + with no shelf: on the only one. The shelves edited (a new one with a new copy): each keeps its copies.
  post('addCopies', { delta: 1 });
  assert.deepEqual(see(post('updateBook', { patch: { library: `${M}, ${B}`, copies: 3 } })), [`${M}, ${B}`, 3, '1, 2']);
  // Copies edited down: off the first ones with two or more; up: on the first.
  assert.deepEqual(see(post('updateBook', { patch: { copies: 2 } })), [`${M}, ${B}`, 2, '']);
  assert.deepEqual(see(post('updateBook', { patch: { copies: 4 } })), [`${M}, ${B}`, 4, '']);
  // A copy put back on another shelf than the one it left moves there.
  post('setHeldBy', { member: 'Marco', on: true, from: M });
  assert.deepEqual(see(post('setHeldBy', { member: 'Marco', on: false, library: B })), [`${M}, ${B}`, 4, '2, 2']);
  // Typed by hand: Copies Per Shelf sets Copies; Copies typed sets them to add up.
  const edit = (c) =>
    RP.ctx.onEdit({
      range: { getSheet: () => sh, getRow: () => row, getColumn: () => c, getNumRows: () => 1, getNumColumns: () => 1 },
    });
  sh.getRange(row, col('Copies Per Shelf')).setValue('1, 3');
  edit(col('Copies Per Shelf'));
  assert.equal(sh.getRange(row, col('Copies')).getValue(), 4);
  sh.getRange(row, col('Copies')).setValue(6);
  edit(col('Copies'));
  assert.equal(String(sh.getRange(row, col('Copies Per Shelf')).getValue()), '3, 3');
  assert.deepEqual(see(RP.get({ action: 'books' }).books.find((b) => b.id === id)), [`${M}, ${B}`, 6, '3, 3']);
});

// ─────────────────────────────────────────────────────────────────────────
// F8: editions of one book, linked into a work (editions.gs)
// ─────────────────────────────────────────────────────────────────────────

// A fresh library and three free books (Italian, ours, not on loan) plus an English one.
function editionsRuntime(opts) {
  const RE = makeRuntime(opts);
  RE.prepare();
  const start = RE.get({ action: 'books' });
  const free = (b) => !b.f && !b.g && !start.loans.some((l) => l.bookId === b.id);
  const it = start.books.filter((b) => free(b) && !b.lang);
  const en = start.books.find((b) => free(b) && b.lang === 'English');
  const post = (a, p) => RE.post({ action: a, token: T, ...p });
  const book = (id) => RE.get({ action: 'books' }).books.find((b) => b.id === id);
  return { RE, it, en, post, book };
}

t(
  'editions: linked into a work, kept flat, never across languages; a new main after Rimuovi; a Gone edition stays',
  () => {
    const { RE, it, en, post, book } = editionsRuntime();
    const [x, y, z, w] = it.map((b) => b.id);
    assert.ok(!head('Books', RE).includes('Edition Of'), 'no column until it is needed');
    let r = post('linkEditions', { main: x, other: y });
    assert.ok(head('Books', RE).includes('Edition Of'), 'the column, added when first needed');
    assert.deepEqual(
      r.books.map((b) => [b.id, b.eo || '']),
      [
        [x, ''],
        [y, x],
      ],
    );
    // Pointing at a linked edition means its main: the work stays flat.
    r = post('linkEditions', { main: y, other: z });
    assert.equal(book(z).eo, x);
    assert.equal(r.books.length, 3);
    // A work joining another: all of its editions follow.
    post('linkEditions', { main: w, other: it[4].id });
    r = post('linkEditions', { main: x, other: it[4].id });
    assert.deepEqual(r.books.map((b) => b.id).sort(), [x, y, z, w, it[4].id].sort());
    assert.ok(r.books.every((b) => (b.id === x ? !b.eo : b.eo === x)));
    // Refused: itself, a translation, a book lent to us.
    assert.match(post('linkEditions', { main: x, other: x }).error, /sé stesso/);
    assert.match(post('linkEditions', { main: x, other: en.id }).error, /traduzioni/);
    assert.match(
      post('addBook', { title: 'X', language: 'English', isbn: '9780000000001', editionOf: y }).error,
      /traduzioni/,
    );
    const lent = post('addBook', { title: 'Prestato', author: 'Qualcuno', format: 'Da altri' }).book;
    assert.match(post('linkEditions', { main: x, other: lent.id }).error, /prestato da altri/);
    // Added as an edition (pointing at a linked one): its main.
    const added = post('addBook', {
      title: it[0].t,
      author: it[0].a,
      isbn: '9780000099999',
      shelf: 'X',
      editionOf: z,
    }).book;
    assert.equal(added.eo, x);
    // A Gone edition stays linked, with its reads.
    post('setRead', { id: y, member: 'Marco', date: '2026-12-01' });
    post('markGone', { id: y, reason: 'Regalato' });
    assert.equal(book(y).eo, x);
    assert.deepEqual(book(y).rb, ['Marco']);
    // Rimuovi on the main: the lowest BookID left is the main, the others point at it.
    r = post('deleteBook', { id: x });
    const left = [y, z, w, it[4].id, added.id].sort();
    assert.deepEqual(r.books.map((b) => b.id).sort(), left);
    const now = left.map(book);
    assert.equal(now[0].eo, undefined, 'the lowest BookID is the new main');
    assert.ok(now.slice(1).every((b) => b.eo === left[0]));
    // Unlinked: the main leaves, another one takes over; the last one alone is no work.
    r = post('unlinkEdition', { id: left[0] });
    assert.equal(r.book.eo, undefined);
    assert.ok(r.books.every((b) => (b.id === left[1] ? !b.eo : b.eo === left[1])));
    post('unlinkEdition', { id: left[2] });
    post('unlinkEdition', { id: left[3] });
    post('unlinkEdition', { id: left[4] });
    assert.ok(
      left.map(book).every((b) => !b.eo),
      'nothing linked any more',
    );
  },
);

t('editions: reading is per work (Da leggere, Sto leggendo, Letto across editions)', () => {
  const { RE, it, post, book } = editionsRuntime();
  const [x, y, z] = it.map((b) => b.id);
  post('linkEditions', { main: x, other: y });
  post('linkEditions', { main: x, other: z });
  const toRead = () =>
    RE.sheets.ToRead._data()
      .slice(1)
      .filter((r) => r[1] === 'Marco')
      .map((r) => r[0]);
  post('setToRead', { id: y, member: 'Marco' });
  // Another edition already on the list: nothing added.
  let r = post('setToRead', { id: z, member: 'Marco' });
  assert.equal(r.book.tr, undefined);
  assert.deepEqual(toRead(), [y]);
  // Starting one takes the work off the list, whichever edition was on it.
  r = post('setReading', { id: x, member: 'Marco', date: '2026-12-01' });
  assert.deepEqual(toRead(), []);
  assert.ok(
    r.books.some((b) => b.id === y && !b.tr),
    'the other editions come back with the answer',
  );
  // Finishing one: off the list on every edition.
  post('setToRead', { id: y, member: 'Marco' });
  r = post('setRead', { id: x, member: 'Marco', date: '2026-12-10' });
  assert.deepEqual(toRead(), []);
  assert.equal(r.book.rd.Marco, '2026-12-10');
  // Read again in another edition; "Letto" undone on a third takes away every finished read.
  post('setRead', { id: z, member: 'Marco', date: '2026-12-12' });
  post('setReading', { id: y, member: 'Marco', date: '2026-12-13' });
  r = post('setRead', { id: y, member: 'Marco', read: false });
  assert.equal(r.books.length, 2, 'the other editions with the answer');
  assert.ok(
    [x, y, z].map(book).every((b) => !(b.rb || []).includes('Marco')),
    'no finished read left',
  );
  assert.equal(book(y).rn.Marco, '2026-12-13', 'a reading in progress stays');
  // Another person's reads are theirs.
  post('setRead', { id: x, member: 'Mamma', date: '2026-12-02' });
  post('setRead', { id: y, member: 'Marco', read: false });
  assert.deepEqual(book(x).rb, ['Mamma']);
});

t('editions: "Sono libri diversi" is kept in EDITIONS_APART and sent with the library', () => {
  const { RE, it, post } = editionsRuntime();
  const [x, y] = it.map((b) => b.id);
  assert.deepEqual(RE.get({ action: 'books' }).apart, []);
  let r = post('keepApart', { a: y, b: x });
  assert.deepEqual(r.apart, [[x, y].sort()]);
  r = post('keepApart', { a: x, b: y });
  assert.equal(r.apart.length, 1, 'once');
  assert.deepEqual(JSON.parse(RE.props.EDITIONS_APART), [[x, y].sort()]);
  assert.deepEqual(RE.get({ action: 'books' }).apart, [[x, y].sort()]);
  assert.ok(post('keepApart', { a: x, b: x }).error);
});

t('editions: the same-work key on the library: another edition yes, another volume or a translation never', () => {
  const { RE } = editionsRuntime();
  const all = RE.get({ action: 'books' }).books;
  const named = (t) => all.filter((b) => b.t === t || b.t.startsWith(t + '. '));
  const [a, b] = named('Titolo 25');
  assert.equal(RE.ctx.sameWork_(a, b), true, 'the same title and author, two ISBNs');
  const vols = named('Titolo 63');
  assert.ok(vols.length >= 2 && vols.every((v) => v.so));
  assert.equal(RE.ctx.sameWork_(vols[0], vols[1]), false, 'two volumes of a series');
  assert.equal(RE.ctx.sameWork_(a, { ...b, lang: 'English' }), false, 'a translation');
});

t("scanIsbn: another edition of a book we have is asked about ('otherEdition'), nothing written", () => {
  const { RE, post } = editionsRuntime({ fetch: (url) => sbn(url) || { code: 404 } });
  const have = post('addBook', {
    title: 'Il nome della rosa',
    author: 'Umberto Eco',
    isbn: '9788804000001',
    shelf: 'Libreria - ingresso',
  }).book;
  const rows = RE.sheets.Books.getLastRow();
  let r = post('scanIsbn', { isbn: '9788845292613', library: 'Cubotti - soggiorno', editions: true });
  assert.equal(r.status, 'otherEdition');
  assert.equal(r.work.id, have.id);
  assert.equal(r.found.title, 'Il nome della rosa');
  assert.equal(RE.sheets.Books.getLastRow(), rows, 'nothing written');
  // "Sì, aggiungila come edizione": addBook with the found fields.
  r = post('addBook', { title: r.found.title, author: r.found.author, isbn: '9788845292613', editionOf: have.id });
  assert.equal(r.book.eo, have.id);
  // An ISBN we have is still a duplicate, for that edition.
  assert.equal(post('scanIsbn', { isbn: '9788845292613', editions: true }).status, 'duplicate');
  // The iOS Shortcut (and an app that doesn't ask): a book of its own, as before.
  const { post: post2 } = editionsRuntime({ fetch: (url) => sbn(url) || { code: 404 } });
  post2('addBook', { title: 'Il nome della rosa', author: 'Umberto Eco', isbn: '9788804000001', shelf: 'A' });
  assert.equal(post2('scanIsbn', { isbn: '9788845292613', library: 'B' }).status, 'added');
  // A translation is never proposed.
  const { post: post3 } = editionsRuntime({ fetch: (url) => sbn(url) || { code: 404 } });
  post3('addBook', { title: 'Il nome della rosa', author: 'Umberto Eco', isbn: '9780156001311', language: 'English' });
  assert.equal(post3('scanIsbn', { isbn: '9788845292613', library: 'B', editions: true }).status, 'added');
});
