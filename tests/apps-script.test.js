// Run with: node --test tests/
// Exercises the Apps Script web app (apps-script/*.gs) on a copy of the
// library rebuilt from data/*.json, with the network mocked.
const test = require('node:test');
const { makeRuntime, assert } = require('./harness');
const t = (name, fn) => test(name, fn);
const FIRST = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '../data/books.json'), 'utf8'))[0];

const R = makeRuntime();
const { post, get, sheets, props } = R;
const T = 'tok';

t('books: compact format with row and added date', () => {
  const d = get({ action: 'books' });
  assert.equal(d.books.length, require('../data/books.json').length);
  const b = d.books[0];
  assert.equal(b.r, 2);
  assert.deepEqual(b, FIRST, 'the script and scripts/sync.py produce the same shape');
  assert.equal(d.loans.length, 4);
  assert.ok(d.loans.every((l) => /\d\d\/\d\d\/\d{4}/.test(l.dateLent)));
});

t('writes need the token', () => {
  assert.equal(post({ action: 'setHeldBy', title: 'x' }).error, 'unauthorized');
  assert.equal(post({ action: 'nope', token: T }).error, 'unknown action');
});

t('setHeldBy by row + title returns the book', () => {
  const r = post({ action: 'setHeldBy', token: T, row: 2, title: "L'origine del sublime", heldBy: 'Gio' });
  assert.equal(r.book.h, 'Gio');
  assert.equal(r.row, 2);
  assert.ok(sheets.Books._formulas['2,10'].includes('Con '));
});

t('stale row falls back to the title', () => {
  const r = post({ action: 'setHeldBy', token: T, row: 5, title: "L'origine del sublime", heldBy: '' });
  assert.equal(r.row, 2);
  assert.ok(!r.book.h);
  assert.match(post({ action: 'setHeldBy', token: T, row: 2, title: 'Non esiste', heldBy: 'Gio' }).error, /book not found/);
});

t('setRead toggles in family order', () => {
  let r = post({ action: 'setRead', token: T, row: 2, title: "L'origine del sublime", member: 'Tommi', read: true });
  r = post({ action: 'setRead', token: T, row: 2, title: "L'origine del sublime", member: 'Papà', read: true });
  assert.deepEqual(r.book.rb, ['Papà', 'Tommi']);
  r = post({ action: 'setRead', token: T, row: 2, title: "L'origine del sublime", member: 'Papà', read: false });
  assert.deepEqual(r.readBy, ['Tommi']);
});

t('setCover only takes https', () => {
  assert.match(post({ action: 'setCover', token: T, row: 2, title: "L'origine del sublime", cover: 'http://x/y.jpg' }).error, /https/);
  const r = post({ action: 'setCover', token: T, row: 2, title: "L'origine del sublime", cover: 'https://covers.openlibrary.org/b/id/1-L.jpg' });
  assert.equal(r.book.cover, 'https://covers.openlibrary.org/b/id/1-L.jpg');
});

t('lend, rename (loans follow), return to a shelf', () => {
  const l = post({ action: 'lendBook', token: T, title: "L'origine del sublime", library: 'Cubotti - mansarda', lentBy: 'Tommi', borrowedBy: 'Zia' });
  assert.equal(l.loan.borrowedBy, 'Zia');
  assert.match(l.loanId, /^L0\d\d$/);
  assert.ok(get({ action: 'books' }).loans.some((x) => x.id === l.loanId));
  assert.match(post({ action: 'deleteBook', token: T, row: 2, title: "L'origine del sublime" }).error, /prestito/);
  const u = post({ action: 'updateBook', token: T, row: 2, title: "L'origine del sublime", patch: { title: 'Origine del sublime', year: 'circa 2025', seriesOrder: '3', copies: 0 } });
  assert.equal(u.book.t, 'Origine del sublime');
  assert.equal(u.book.year, '2025');
  assert.equal(u.book.so, '3');
  assert.ok(!u.book.copies);
  assert.ok(get({ action: 'books' }).loans.some((x) => x.id === l.loanId && x.book === 'Origine del sublime'));
  post({ action: 'setHeldBy', token: T, row: 2, title: 'Origine del sublime', heldBy: 'Tommi' });
  const r = post({ action: 'returnBook', token: T, loanId: l.loanId, title: 'Origine del sublime', row: 2, library: 'Libreria - scala' });
  assert.equal(r.book.l, 'Libreria - scala');
  assert.ok(!r.book.h, 'held by is cleared when the book goes back on a shelf');
  assert.ok(!get({ action: 'books' }).loans.some((x) => x.id === l.loanId));
});

t('addBook returns the new row with all fields', () => {
  const before = sheets.Books.getLastRow();
  const r = post({ action: 'addBook', token: T, title: 'Libro nuovo', author: 'A. Autore', shelf: 'Libreria - scala', language: 'English', isbn: '9788806219352', year: '2014', coverUrl: 'https://x/y.jpg', seriesName: 'Serie', seriesOrder: '2', notes: 'n' });
  assert.equal(r.row, before + 1);
  assert.equal(r.book.lang, 'English');
  assert.equal(r.book.sn, 'Serie');
  assert.equal(r.book.so, '2');
  assert.equal(r.book.cover, 'https://x/y.jpg');
  assert.ok(r.book.added);
});

t('copies: by ISBN on the same shelf, by title without ISBN', () => {
  let r = post({ action: 'addCopyToShelf', token: T, isbn: '9788806219352', library: 'Libreria - scala' });
  assert.equal(r.status, 'incremented');
  assert.equal(r.book.copies, 2);
  r = post({ action: 'addCopyToShelf', token: T, isbn: '9788806219352', library: 'Cubotti - mansarda' });
  assert.equal(r.status, 'added');
  assert.equal(r.book.l, 'Cubotti - mansarda');
  const noIsbn = get({ action: 'books' }).books.find((b) => !b.isbn && b.l);
  r = post({ action: 'addCopyToShelf', token: T, row: noIsbn.r, title: noIsbn.t, library: noIsbn.l });
  assert.equal(r.status, 'incremented');
  r = post({ action: 'addCopyToShelf', token: T, row: noIsbn.r, title: noIsbn.t, library: 'Mensola - letto Ale' });
  assert.equal(r.status, 'added');
  assert.equal(r.book.t, noIsbn.t);
});

t('deleteBook removes the row', () => {
  const before = get({ action: 'books' }).books.length;
  const last = get({ action: 'books' }).books.pop();
  assert.ok(post({ action: 'deleteBook', token: T, row: last.r, title: last.t }).ok);
  assert.equal(get({ action: 'books' }).books.length, before - 1);
});

t('scanIsbn: duplicate, then a found book with cover', () => {
  assert.equal(post({ action: 'scanIsbn', token: T, isbn: '9788806219352', library: 'x' }).status, 'duplicate');
  const R2 = makeRuntime({
    fetch: (url) => {
      if (url.includes('opac.sbn.it')) return { code: 200, body: { briefRecords: [{ titolo: 'Il nome della rosa / Umberto Eco', autorePrincipale: 'Eco, Umberto', pubblicazione: 'Milano : Bompiani, 1980' }], facetRecords: [] } };
      if (url.includes('googleapis.com/books')) return { code: 200, body: { items: [{ volumeInfo: { title: 'Il nome della rosa', authors: ['Umberto Eco'], imageLinks: { thumbnail: 'http://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=1&edge=curl&source=gbs_api' } } }] } };
      return { code: 404, body: '' };
    },
  });
  const r = R2.post({ action: 'scanIsbn', token: T, isbn: '9788845292613', library: 'Libreria - scala' });
  assert.equal(r.status, 'added');
  assert.equal(r.book.t, 'Il nome della rosa');
  assert.equal(r.book.a, 'Umberto Eco');
  assert.equal(r.book.year, '1980');
  assert.equal(r.book.cover, 'https://books.google.com/books/content?id=abc&printsec=frontcover&img=1&zoom=1&source=gbs_api&fife=w600');
  const lk = R2.get({ action: 'lookup', isbn: '9788845292613', token: T });
  assert.equal(lk.info.title, 'Il nome della rosa');
  assert.equal(R2.get({ action: 'lookup', isbn: '9788845292613' }).error, 'unauthorized');
});

t('scanIsbn: not found goes to ToReview', () => {
  const R3 = makeRuntime({ fetch: (url) => (url.includes('opac.sbn.it') ? { code: 200, body: { briefRecords: [] } } : url.includes('openlibrary.org/api') ? { code: 200, body: {} } : { code: 404, body: '' }) });
  const r = R3.post({ action: 'scanIsbn', token: T, isbn: '9791255022077', library: 'Libreria - scala' });
  assert.equal(r.status, 'notFound');
  assert.equal(R3.sheets.ToReview.getLastRow(), 2);
});

t('cover backfill: title search accepts only the same book, resumes, then pauses', () => {
  const R4 = makeRuntime({
    fetch: (url) => {
      if (url.includes('googleapis.com/books') && url.includes('intitle')) return { code: 200, body: { items: [{ volumeInfo: { title: 'Un altro libro', authors: ['Nessuno'], imageLinks: { thumbnail: 'http://books.google.com/wrong' } } }] } };
      if (url.includes('googleapis.com/books')) return { code: 200, body: { items: [{ volumeInfo: { title: 'x', imageLinks: { thumbnail: 'http://books.google.com/books/content?id=ok&zoom=1' } } }] } };
      return { code: 404, body: '' };
    },
  });
  const first = R4.ctx.__x.backfillCovers();
  assert.equal(first.tried, 40);
  assert.ok(first.found > 0);
  assert.ok(Number(R4.props.COVER_CURSOR) > 2);
  let guard = 0;
  while (R4.props.COVER_CURSOR !== '2' && guard++ < 100) R4.ctx.__x.backfillCovers();
  assert.ok(Number(R4.props.COVER_NEXT_PASS) > Date.now());
  assert.deepEqual(R4.ctx.__x.backfillCovers(), { tried: 0, found: 0 });
  const books = R4.get({ action: 'books' }).books;
  assert.ok(!books.some((b) => (b.cover || '').includes('wrong')));
  const withIsbn = books.filter((b) => /^97[89]\d{10}$/.test(String(b.isbn).replace(/[^0-9]/g, '')) && String(b.isbn).replace(/[^0-9]/g, '').length === 13);
  assert.ok(withIsbn.every((b) => b.cover), 'every ISBN book got the mocked Google cover');
  assert.ok(books.filter((b) => !b.isbn).every((b) => !b.cover || !b.cover.includes('books.google')), 'title-only books never take a non-matching hit');
});

t('connect link carries the token', () => {
  const link = R.ctx.__x.connectLink_();
  assert.ok(link.startsWith('https://tommasoperitoree.github.io/home-library/#connect='));
  const code = link.split('#connect=')[1];
  assert.equal(JSON.parse(Buffer.from(code.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()).t, 'tok');
  R.ctx.rotateWriteToken();
  assert.notEqual(props.WRITE_TOKEN, 'tok');
  assert.equal(props.WRITE_TOKEN.length, 40);
});

t('iOS Shortcut route still answers', () => {
  const r = JSON.parse(R.ctx.doPost({ parameter: { secret: 'wrong', isbn: '1' } }).s);
  assert.equal(r.ok, false);
  assert.match(r.message, /secret/);
});

