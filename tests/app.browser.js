// The app itself, in a real (headless) browser. Run with: npm run test:app
// (once: npm install && npx playwright install chromium).
//
//   1. ?demo: open a book, lend it, return it, mark it read: the screens
//      people use most, on the bundled demo library.
//   2. The real script code (apps-script/*.gs, run by tests/harness.js) as
//      the server, reached through the browser's network: changes made
//      offline wait on the device and reach the sheet once the connection
//      is back, a book added offline included.
const test = require('node:test');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { makeRuntime } = require('./harness');

const { ROOT, serve, close } = require('./serve');

let browser, base;

test.before(async () => {
  const { chromium } = require('playwright');
  // The bundled Chromium (CI), or the Chrome already on this computer.
  browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
  base = await serve();
});
test.after(async () => {
  await browser?.close();
  close();
});

// A phone-sized page as Marco, on the given tab. Fails the test on any page error.
async function phone(ctx, tab = 'libreria') {
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Anything the Content Security Policy (index.html) blocks fails the test too.
  page.on('console', (m) => {
    if (m.type() === 'error' && /^CSP /.test(m.text())) errors.push(m.text());
  });
  await page.addInitScript(() =>
    document.addEventListener('securitypolicyviolation', (e) =>
      console.error(`CSP ${e.violatedDirective} ${e.blockedURI}`),
    ),
  );
  await page.addInitScript((t) => {
    localStorage.setItem('hl.me', '"Marco"');
    localStorage.setItem('hl.tab', JSON.stringify(t));
  }, tab);
  return { page, errors };
}
const phoneCtx = (opts) => browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...opts });
const toast = (page, text) => page.locator('#toast', { hasText: text }).waitFor({ timeout: 15000 });

async function openBook(page, title) {
  await page.locator('[data-tab="libreria"]').click();
  await page.fill('#q', title);
  // That book (the search filters a moment after typing), not the "da completare" row.
  await page.locator('#v-libreria [data-id]', { hasText: title }).first().click();
  await page.locator('#dInfo [data-act="read"]').waitFor();
}
async function closeBook(page) {
  await page.locator('#dClose').click();
  await page.locator('#detail').waitFor({ state: 'hidden' });
}

test('Annulla in the toast takes a change back: Letto, Da leggere, Non è più nostro', { timeout: 90000 }, async () => {
  const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/books.json'), 'utf8'));
  const loans = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/loans.json'), 'utf8'));
  // A book at home, not lent, Marco hasn't read, isn't reading and hasn't on Da leggere, with a title no other book contains.
  const b = books.find(
    (x) =>
      x.l &&
      !x.eo &&
      !x.h &&
      !loans.some((l) => l.book === x.t) &&
      !(x.rb || []).includes('Marco') &&
      !(x.rn && 'Marco' in x.rn) &&
      !(x.tr && 'Marco' in x.tr) &&
      books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
  );
  assert.ok(b, 'a demo book to work with');
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx);
  await page.goto(base + '/?demo');
  await page.locator('#v-libreria .cell').first().waitFor();
  const undo = async (text) => {
    await toast(page, text);
    await page.locator('#toast button', { hasText: 'Annulla' }).click();
    await toast(page, 'Annullato');
  };

  await openBook(page, b.t);
  const read = page.locator('#dInfo [data-act="read"]');
  await read.click();
  await page.locator('#readF .fill').click();
  await undo('Segnato come letto');
  await page.locator('#dInfo [data-act="read"][aria-pressed="false"]').waitFor();

  await page.locator('#dInfo [data-act="toread"]').click();
  await undo('Aggiunto a Da leggere');
  await page.locator('#dInfo [data-act="toread"][aria-pressed="false"]').waitFor();

  // No longer ours, and back: on its shelf again, so it can be lent.
  await page.locator('#dInfo [data-act="gone"]').click();
  await page.locator('#dInfo [data-act="goneAs"][data-reason="Regalato"]').click();
  await undo('Regalato: resta tra le letture');
  await page.locator('#dInfo [data-act="lend"]').waitFor();
  await closeBook(page);

  assert.deepEqual(errors, []);
  await ctx.close();
});

test('the page does not zoom with a pinch: bigger text comes from the text-size setting', async () => {
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx);
  await page.goto(base + '/?demo');
  await page.locator('#v-libreria .cell').first().waitFor();
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).touchAction), 'pan-x pan-y');
  // Safari's pinch events are cancelled (where touch-action alone isn't enough).
  const cancelled = await page.evaluate(() => {
    const e = new Event('gesturestart', { cancelable: true, bubbles: true });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  });
  assert.equal(cancelled, true);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('no tab is wider than the phone: nothing to pan sideways', { timeout: 60000 }, async () => {
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx, 'io');
  await page.goto(base + '/?demo');
  await page.locator('#v-io .strip .cell').first().waitFor();
  for (const tab of ['io', 'libreria', 'prestiti', 'famiglia']) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await page.waitForTimeout(400);
    const [w, sw] = await page.evaluate(() => [
      document.documentElement.clientWidth,
      document.documentElement.scrollWidth,
    ]);
    assert.equal(sw, w, `${tab}: the page is ${sw}px wide on a ${w}px screen`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('Famiglia: Da comprare is a tile among the numbers, with its count', { timeout: 60000 }, async () => {
  const wishes = 2; // the demo's
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx, 'famiglia');
  await page.goto(base + '/?demo');
  const tile = page.locator('#v-famiglia .stats #wishList');
  await tile.waitFor();
  await page.waitForTimeout(800); // the library loads and Famiglia is drawn again
  assert.equal(Number(await tile.locator('b').innerText()), wishes);
  assert.equal(await page.locator('#v-famiglia h2', { hasText: 'Da comprare' }).count(), 0, 'no heading of its own');
  assert.equal(await page.locator('#v-famiglia [data-list="shelves"]').count(), 0, 'Scaffali is in the menu');
  await tile.click();
  await page.locator('#mBody [data-wish]').first().waitFor();
  assert.equal(await page.locator('#mBody [data-wish]').count(), wishes);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test('demo: open a book, lend it, return it, mark it read', { timeout: 90000 }, async () => {
  const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/books.json'), 'utf8'));
  const loans = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/loans.json'), 'utf8'));
  // A book at home on one shelf, not lent, not read by Marco, with a title no other book contains.
  const b = books.find(
    (x) =>
      x.l &&
      !x.l.includes(',') &&
      !x.h &&
      !x.f &&
      !(x.rb || []).includes('Marco') &&
      !loans.some((l) => l.book === x.t) &&
      books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
  );
  assert.ok(b, 'a demo book to work with');

  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx);
  await page.goto(base + '/?demo');
  await page.locator('#v-libreria .cell').first().waitFor();

  await openBook(page, b.t);
  await page.locator('#dInfo [data-act="lend"]').click();
  await page.fill('#lendWho', 'Sara');
  await page.locator('#lendF .fill').click();
  await toast(page, 'Prestato a Sara');
  await closeBook(page);

  await page.locator('[data-tab="prestiti"]').click();
  const row = page.locator('#v-prestiti .brow', { hasText: b.t });
  await assert.doesNotReject(row.waitFor(), 'the loan is in Prestiti');
  assert.match(await row.innerText(), /Sara/);
  await row.click();
  await page.locator('#dInfo [data-act="return"]').click();
  await page.locator('#dInfo [data-act="confirmShelf"]').click();
  await page.locator('#dInfo [data-act="lend"]').waitFor(); // on its shelf again: it can be lent
  await closeBook(page);
  assert.equal(await page.locator('#v-prestiti .brow', { hasText: b.t }).count(), 0, 'returned: out of Prestiti');
  // …and in its history (F2): the book's Prestiti passati, Sara among who had our books.
  await page.locator('#v-prestiti #borrowers').click();
  await page.locator('#mBody [data-borrower="Sara"]').waitFor();
  await page.locator('#mLeft').click(); // Chiudi
  await page.locator('#modal').waitFor({ state: 'hidden' });
  await openBook(page, b.t);
  await page.locator('#dInfo [data-borrower="Sara"]').waitFor();
  await closeBook(page);

  await openBook(page, b.t);
  await page.locator('#dInfo [data-act="read"]').click();
  await page.locator('#readF .fill').click();
  await toast(page, 'Segnato come letto');
  await closeBook(page);
  await page.locator('[data-tab="io"]').click();
  await assert.doesNotReject(
    page.locator('#v-io .cell', { hasText: b.t }).first().waitFor(),
    'in Io, among the books read',
  );

  assert.deepEqual(errors, []);
  await ctx.close();
});

test(
  'covers report through the page, not inline handlers: a loaded one sets its shape, a missing one gives way to the drawn cover',
  { timeout: 60000 },
  async () => {
    const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/books.json'), 'utf8'));
    // The first two books in title order get a cover: one that loads (300×450), one that answers 404.
    const [a, b] = books.slice().sort((x, y) => x.t.localeCompare(y.t));
    a.cover = 'https://covers.test/ok.svg';
    b.cover = 'https://covers.test/gone.svg';
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.route('**/data/demo/books.json', (r) =>
      r.fulfill({ contentType: 'application/json', body: JSON.stringify(books) }),
    );
    await page.route('https://covers.test/ok.svg', (r) =>
      r.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"><rect width="300" height="450" fill="#456"/></svg>',
      }),
    );
    await page.route('https://covers.test/gone.svg', (r) => r.fulfill({ status: 404, body: '' }));
    await page.goto(base + '/?demo');
    await page.locator('#v-libreria .cell').first().waitFor();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('#v-libreria img[data-cov]')].some(
        (i) => i.getAttribute('src').endsWith('ok.svg') && i.parentNode.style.getPropertyValue('--r'),
      ),
    );
    assert.equal(
      await page.evaluate(() =>
        document.querySelector('#v-libreria img[src$="ok.svg"]').parentNode.style.getPropertyValue('--r'),
      ),
      '0.667',
    );
    await page.waitForFunction(() => !document.querySelector('#v-libreria img[src$="gone.svg"]'));
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  "demo: loan history (F2): who had our books, each person's page, a book's past loans",
  { timeout: 90000 },
  async () => {
    const past = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/past.json'), 'utf8'));
    const loans = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/loans.json'), 'utf8'));
    const sara = (l) => l.borrowedBy === 'Sara B.';
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx, 'prestiti');
    await page.goto(base + '/?demo');
    // Prestiti has one row for them, not the list itself.
    const people = new Set([...loans, ...past].map((l) => l.borrowedBy)).size;
    const entry = page.locator('#v-prestiti #borrowers');
    await entry.waitFor();
    assert.match(await entry.innerText(), new RegExp(`${people} persone`));
    assert.equal(await page.locator('#v-prestiti [data-borrower]').count(), 0, 'no list on Prestiti');
    await entry.click();
    const who = page.locator('#mBody [data-borrower="Sara B."]');
    await who.waitFor();
    const all = loans.filter(sara).length + past.filter(sara).length;
    assert.match(await who.innerText(), new RegExp(`${all} prestiti in tutto`));
    await who.click();
    await page.locator('#mBody .hello', { hasText: 'Sara B.' }).waitFor();
    assert.equal(await page.locator('#mBody .brow').count(), all, 'now and before');
    // The latest she gave back, first under "Cosa ha avuto"; opened, it says who had it, and closing comes back here.
    const latest = past.find(sara);
    const rows = await page.locator('#mBody .brow').allInnerTexts();
    assert.ok(rows[loans.filter(sara).length].includes(latest.book), 'the latest first: ' + rows);
    await page.locator('#mBody .brow', { hasText: latest.book }).click();
    await page.locator('#dInfo [data-borrower="Sara B."]').waitFor();
    await page.locator('#dClose').click();
    await page.locator('#mBody .hello', { hasText: 'Sara B.' }).waitFor();
    // Indietro: back to the list of people.
    await page.locator('#mLeft', { hasText: 'Indietro' }).click();
    await page.locator('#mBody [data-borrower="Sara B."]').waitFor();
    await page.locator('#mLeft').click(); // Chiudi
    // From a book's past loans to the person.
    await page.locator('[data-tab="libreria"]').click();
    await openBook(page, latest.book);
    await page.locator('#dInfo [data-borrower="Sara B."]').click();
    await page.locator('#mBody .hello', { hasText: 'Sara B.' }).waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'demo: Non è più nostro keeps the reads, takes it out of Libreria, and È tornato puts it back',
  { timeout: 90000 },
  async () => {
    const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/books.json'), 'utf8'));
    const loans = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/loans.json'), 'utf8'));
    // A book of ours on one shelf, read by Marco, not lent, with a title no other book contains.
    const b = books.find(
      (x) =>
        x.l &&
        !x.l.includes(',') &&
        !x.h &&
        !x.f &&
        (x.rb || []).includes('Marco') &&
        !loans.some((l) => l.book === x.t) &&
        books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
    );
    assert.ok(b, 'a demo book to work with');

    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.goto(base + '/?demo');
    await page.locator('#v-libreria .cell').first().waitFor();

    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="gone"]').click();
    await page.locator('#dInfo [data-act="goneAs"][data-reason="Regalato"]').click();
    await toast(page, 'Regalato: resta tra le letture');
    await page.locator('#dInfo .status', { hasText: 'Non più in casa' }).waitFor();
    assert.equal(await page.locator('#dInfo [data-act="lend"]').count(), 0, 'not ours to lend');
    await closeBook(page);

    // Out of Libreria (found only by searching it), still among Marco's reads.
    await page.fill('#q', '');
    await page.locator('#v-libreria .cell').nth(4).waitFor(); // the whole library again, not the search
    assert.equal(await page.locator('#v-libreria [data-id]', { hasText: b.t }).count(), 0, 'not in Libreria');
    await page.locator('[data-tab="io"]').click();
    await assert.doesNotReject(
      page.locator('#v-io [data-id]', { hasText: b.t }).first().waitFor(),
      'still read, in Io',
    );

    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="copy"]', { hasText: 'È tornato' }).click();
    await page.locator('#dInfo [data-shelf]').first().click();
    await toast(page, 'È tornato');
    await page.locator('#dInfo [data-act="lend"]').waitFor(); // ours again
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'demo: Famiglia → Autori and Serie: A–Z lists with a search, each opening its page and back',
  { timeout: 60000 },
  async () => {
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx, 'famiglia');
    await page.goto(base + '/?demo');
    await page.locator('[data-list="authors"]').waitFor();
    await page.waitForTimeout(800); // the library loads and Famiglia is drawn again
    const n = Number(await page.locator('[data-list="authors"] b').innerText());
    await page.locator('[data-list="authors"]').click();
    await page.locator('#ixList [data-author]').first().waitFor();
    assert.equal(await page.locator('#ixList [data-author]').count(), n, 'the count is the list');
    // Più libri: grouped by how many books, the most first; remembered next time.
    await page.locator('#ixBy [data-v="n"]').click();
    const heads = (await page.locator('#ixList .gh').allInnerTexts()).map((t) => parseInt(t, 10));
    assert.ok(heads.length > 1 && heads.every((x, i) => i === 0 || x < heads[i - 1]), 'counts, most first: ' + heads);
    assert.equal(await page.locator('#ixList [data-author]').count(), n, 'the same authors');
    await page.locator('#ixBy [data-v="az"]').click();
    await page
      .locator('#ixList .gh')
      .first()
      .filter({ hasText: /^[A-Z#]$/ })
      .waitFor();
    await page.fill('#ixQ', 'calvino');
    await page.locator('#ixList [data-author]', { hasText: 'Italo Calvino' }).click();
    await page.locator('#mBody .hello', { hasText: 'Italo Calvino' }).waitFor();
    await page.locator('#mLeft', { hasText: 'Indietro' }).click();
    await page.locator('#ixQ').waitFor();
    await page.locator('#mLeft').click(); // Chiudi
    await page.locator('[data-list="series"]').click();
    await page.locator('#ixList [data-series]', { hasText: 'I nostri antenati' }).click();
    await page.locator('#mTitle', { hasText: 'I nostri antenati' }).waitFor();
    await page.locator('#mLeft').click();
    await page.locator('#ixList [data-series]').first().waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  "demo: an author's page, the library's spelling of a name, a book without author to complete",
  { timeout: 90000 },
  async () => {
    const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/books.json'), 'utf8'));
    const theirs = books.filter((x) => x.a === 'Italo Calvino');
    assert.ok(theirs.length >= 2, 'demo books by Calvino');
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.goto(base + '/?demo');
    await page.locator('#v-libreria .cell').first().waitFor();

    // The author under the title opens their page, with every book of theirs.
    await openBook(page, theirs[0].t);
    await page.locator('#dInfo .dau [data-author="Italo Calvino"]').click();
    await page.locator('#mBody .hello', { hasText: 'Italo Calvino' }).waitFor();
    assert.equal(await page.locator('#mBody .brow[data-id]').count(), theirs.length);
    // Each book says where it stands for you (Marco).
    const tagged = async (t) => page.locator('#mBody .badge', { hasText: new RegExp('^' + t + '$') }).count();
    assert.equal(await tagged('Letto'), theirs.filter((x) => (x.rb || []).includes('Marco')).length);
    assert.equal(await tagged('Da leggere'), theirs.filter((x) => x.tr && 'Marco' in x.tr).length);
    // A book opened from the author's page goes back to it when closed: ✕, or a swipe down.
    await page.locator('#mBody .brow[data-id]', { hasText: theirs[1].t }).click();
    await page.locator('#dInfo [data-act="read"]').waitFor();
    await page.locator('#dClose').click();
    await page.locator('#mBody .hello', { hasText: 'Italo Calvino' }).waitFor();
    await page.locator('#detail').waitFor({ state: 'hidden' });
    await page.locator('#mBody .brow[data-id]', { hasText: theirs[1].t }).click();
    await page.locator('#dInfo [data-act="read"]').waitFor();

    // A name typed another way: "Nella libreria è scritto …", one tap to use it.
    await page.locator('#dInfo [data-act="edit"]').click();
    const author = page.locator('#edF input[name="author"]');
    await author.fill('Italo Calvno');
    const hint = page.locator('#edF [data-ahint]');
    await hint.locator('b', { hasText: 'Italo Calvino' }).waitFor();
    await hint.locator('button').click();
    assert.equal(await author.inputValue(), 'Italo Calvino');
    await hint.waitFor({ state: 'hidden' });

    // No author: on the "da completare" list until it gets one, or "Nessun autore".
    await author.fill('');
    await page.locator('#edF .bt.fill').click();
    await toast(page, 'Modifiche salvate');
    await page.locator('[data-tab="libreria"]').click();
    await page.fill('#q', '');
    const before = await page.locator('#revTip b').innerText();
    await page.locator('#revTip').click();
    await page.locator('#mBody .brow[data-id]', { hasText: theirs[1].t }).waitFor();
    await page.locator('#mBody [data-noauthor]').click();
    await toast(page, 'AA.VV.');
    await page.locator('#mBody [data-rv]').first().waitFor(); // the list again, with the scanned ISBNs only
    assert.equal(await page.locator('#mBody [data-noauthor]').count(), 0, 'no book without author left');
    assert.equal(
      Number(before.match(/\d+/)[0]) - 1,
      Number((await page.locator('#revTip b').innerText()).match(/\d+/)[0]),
    );

    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'a script newer than the app: the app says so once, and reloads the next time it comes back to the screen',
  { timeout: 60000 },
  async () => {
    const R = makeRuntime();
    R.prepare();
    const ctx = await phoneCtx();
    // This copy of the app is version 40; the script answers as version 41.
    await ctx.route('**/js/version.js', (r) =>
      r.fulfill({ contentType: 'text/javascript', body: 'export const VERSION = 40;' }),
    );
    await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
      const out = JSON.parse(
        R.ctx.doPost({ parameter: {}, postData: { contents: route.request().postData() || '{}' } }).s,
      );
      if ('v' in out) out.v = 41;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(out),
      });
    });
    const { page, errors } = await phone(ctx);
    const code = Buffer.from(JSON.stringify({ t: 'tok' }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await page.goto(base + '/#connect=' + code);
    // Said on the tab, where it stays (a toast can be replaced by the next one).
    await page.locator('#libNotice .warn', { hasText: 'versione nuova' }).waitFor({ timeout: 30000 });
    // Away and back: the app reloads itself.
    const reloaded = page.waitForEvent('load');
    await page.evaluate(() => {
      for (const v of ['hidden', 'visible']) {
        Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }
    });
    await reloaded;
    await page.locator('#v-libreria .cell').first().waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'offline: changes wait on the phone and reach the sheet when the connection is back',
  { timeout: 120000 },
  async () => {
    const R = makeRuntime();
    R.prepare();
    const ss = R.ctx.SpreadsheetApp.openById();
    // The script, behind the web app's address, as the phone reaches it.
    const ctx = await phoneCtx();
    await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const out =
        req.method() === 'POST'
          ? R.ctx.doPost({ parameter: {}, postData: { contents: req.postData() || '{}' } })
          : R.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: out.s,
      });
    });
    const all = R.get({ action: 'books' });
    const b = all.books.find(
      (x) =>
        x.l &&
        !x.h &&
        !x.f &&
        !(x.rb || []).includes('Marco') &&
        !all.loans.some((l) => l.bookId === x.id) &&
        all.books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
    );
    assert.ok(b, 'a book to work with');

    const { page, errors } = await phone(ctx);
    const code = Buffer.from(JSON.stringify({ t: 'tok' }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await page.goto(base + '/#connect=' + code);
    await page.locator('#v-libreria .cell').first().waitFor();

    await ctx.setOffline(true);
    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="read"]').click();
    await page.locator('#readF .fill').click();
    await toast(page, 'salvato sul telefono');
    assert.ok(await page.locator('#dInfo [data-act="read"][aria-pressed="true"]').count(), 'shown as read at once');
    await page.locator('#dInfo [data-act="lend"]').click();
    await page.fill('#lendWho', 'Sara');
    await page.locator('#lendF .fill').click();
    await toast(page, 'salvato sul telefono');
    await closeBook(page);
    await assert.doesNotReject(
      page.locator('.warn', { hasText: '2 modifiche salvate' }).first().waitFor(),
      'the count of changes waiting',
    );

    // A book typed in offline, then read: the second write needs the first one's real BookID.
    await page.evaluate(async () => {
      const api = await import('/js/api.js');
      const state = { books: [], loans: [], review: [], wish: [] };
      const r = await api.write(
        'addBook',
        { title: 'Scritto senza rete', author: 'Qualcuno', shelf: 'Libreria - ingresso' },
        state,
      );
      if (!r.queued || !r.book.id.startsWith('tmp:')) throw new Error('not queued: ' + JSON.stringify(r));
      await api.write(
        'setRead',
        { id: r.book.bookId, title: r.book.title, member: 'Marco', read: true },
        { ...state, books: [r.book] },
      );
    });
    const logRows = () =>
      ss
        .getSheetByName('ReadLog')
        .getDataRange()
        .getValues()
        .filter((r) => r[1] === 'Marco');
    const before = logRows().length;
    assert.equal(
      R.get({ action: 'books' }).loans.some((l) => l.borrowedBy === 'Sara'),
      false,
      'nothing reached the sheet yet',
    );

    await ctx.setOffline(false); // the 'online' event: the app sends what's waiting
    await page.locator('.warn', { hasText: 'modifiche salvate' }).waitFor({ state: 'detached', timeout: 30000 });
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 0);

    const now = R.get({ action: 'books' });
    assert.ok(now.books.find((x) => x.id === b.id).rb.includes('Marco'), 'read, in the sheet');
    assert.ok(
      now.loans.some((l) => l.borrowedBy === 'Sara' && l.bookId === b.id),
      'lent, in the sheet',
    );
    const typed = now.books.find((x) => x.t === 'Scritto senza rete');
    assert.ok(typed && /^B\d+$/.test(typed.id), 'the offline book got a real BookID');
    assert.ok(typed.rb && typed.rb.includes('Marco'), 'and its read points at it');
    assert.equal(logRows().length, before + 2);
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'a new link: changes waiting on the phone survive the old key and go with the new one',
  { timeout: 120000 },
  async () => {
    const R = makeRuntime();
    R.prepare();
    const ctx = await phoneCtx();
    await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      // The key never travels in a URL.
      assert.ok(!url.searchParams.has('token'), 'no key in ' + req.url());
      const out =
        req.method() === 'POST'
          ? R.ctx.doPost({ parameter: {}, postData: { contents: req.postData() || '{}' } })
          : R.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: out.s,
      });
    });
    const all = R.get({ action: 'books' });
    const b = all.books.find(
      (x) =>
        x.l &&
        !x.h &&
        !x.f &&
        !(x.rb || []).includes('Marco') &&
        !all.loans.some((l) => l.bookId === x.id) &&
        all.books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
    );
    const link = (t) =>
      Buffer.from(JSON.stringify({ t })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    const { page, errors } = await phone(ctx);
    await page.goto(base + '/#connect=' + link('tok'));
    await page.locator('#v-libreria .cell').first().waitFor();
    await ctx.setOffline(true);
    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="read"]').click();
    await page.locator('#readF .fill').click();
    await toast(page, 'salvato sul telefono');
    await closeBook(page);

    // Meanwhile the key is replaced (rotateWriteToken): this phone's no longer works.
    R.props.WRITE_TOKEN = 'nuovo';
    await ctx.setOffline(false);
    await page
      .locator('.locked', { hasText: '1 modifica fatta su questo telefono aspetta' })
      .waitFor({ timeout: 30000 });
    assert.equal(
      await page.evaluate(async () => (await import('/js/api.js')).pending()),
      1,
      'the change is still on the phone',
    );
    for (const sel of ['.dock', '#addBtn', '#moreBtn'])
      assert.ok(!(await page.locator(sel).isVisible()), `${sel} hidden on the lock screen`);
    assert.equal(await page.evaluate(() => localStorage.getItem('hl.cache')), null, 'the library is not');
    assert.ok(
      !R.get({ action: 'books', token: 'nuovo' })
        .books.find((x) => x.id === b.id)
        .rb?.includes('Marco'),
      'nothing reached the sheet',
    );

    // The new link: the change goes.
    await page.goto(base + '/?di-nuovo#connect=' + link('nuovo'));
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 0, null, { timeout: 30000 });
    await page.locator('#v-libreria .cell').first().waitFor();
    assert.ok(
      R.get({ action: 'books', token: 'nuovo' })
        .books.find((x) => x.id === b.id)
        .rb.includes('Marco'),
      'read, in the sheet',
    );

    // Disconnecting by choice still deletes everything, waiting changes included.
    await ctx.setOffline(true);
    await page.evaluate(async () => {
      const api = await import('/js/api.js');
      await api.write('setToRead', { id: 'B0001', title: 'x', member: 'Marco', on: true }, null, { simulate: false });
      if (api.pending() !== 1) throw new Error('not queued');
      api.disconnect();
    });
    assert.equal(await page.evaluate(async () => (await import('/js/api.js')).pending()), 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'copies: + and − send a difference; a change the sheet is still writing waits and goes later; Rimuovi says whose reads go',
  { timeout: 120000 },
  async () => {
    const R = makeRuntime();
    R.prepare();
    const ctx = await phoneCtx();
    const sent = [];
    let busyOnce = true,
      oldScriptOnce = true;
    await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
      const req = route.request();
      const body = req.method() === 'POST' ? JSON.parse(req.postData() || '{}') : {};
      // Copy changes only: the background cover search may save a cover meanwhile.
      if (/^(addCopies|updateBook|setCopies)$/.test(body.action || ''))
        sent.push(body.action + (body.delta ? ':' + body.delta : ''));
      // The first + reaches the sheet while an earlier try of it is still writing.
      if (body.action === 'addCopies' && busyOnce) {
        busyOnce = false;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: '{"error":"busy"}',
        });
      }
      // The −: the app is already new, the script not yet (they deploy a minute apart).
      if (body.delta === -1 && oldScriptOnce) {
        oldScriptOnce = false;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: '{"error":"unknown action"}',
        });
      }
      const out =
        req.method() === 'POST'
          ? R.ctx.doPost({ parameter: {}, postData: { contents: req.postData() || '{}' } })
          : R.ctx.doGet({ parameter: Object.fromEntries(new URL(req.url()).searchParams) });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: out.s,
      });
    });
    const all = R.get({ action: 'books' });
    const unique = (x) => all.books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1;
    const b = all.books.find((x) => x.l && !x.l.includes(',') && !x.copies && !x.f && unique(x));
    const read = all.books.find((x) => (x.rb || []).length && !all.loans.some((l) => l.bookId === x.id) && unique(x));
    assert.ok(b && read);
    const copies = () => R.get({ action: 'books' }).books.find((x) => x.id === b.id).copies || 1;

    const { page, errors } = await phone(ctx);
    const code = Buffer.from(JSON.stringify({ t: 'tok' }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await page.goto(base + '/#connect=' + code);
    await page.locator('#v-libreria .cell').first().waitFor();
    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="plus"]').click();
    await page.locator('#dInfo .stepper output', { hasText: '2' }).waitFor();
    // Told busy: still on the phone, not dropped and not reported as refused.
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 1, null, { timeout: 15000 });
    assert.equal(copies(), 1, 'not written yet');
    await page.evaluate(async () => (await import('/js/api.js')).flush());
    assert.equal(copies(), 2, 'sent once, later');
    await page.locator('#dInfo [data-act="plus"]').click();
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 0);
    await page.locator('#dInfo [data-act="minus"]').click();
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 1, null, { timeout: 15000 });
    assert.equal(copies(), 3, 'an older script: kept, not dropped');
    await page.evaluate(async () => (await import('/js/api.js')).flush());
    assert.equal(copies(), 2);
    assert.deepEqual(
      sent,
      ['addCopies:1', 'addCopies:1', 'addCopies:1', 'addCopies:-1', 'addCopies:-1'],
      'differences, never a number',
    );
    await closeBook(page);

    // Rimuovi, first tap: it says whose reads would go with the book.
    await openBook(page, read.t);
    const del = page.locator('#dInfo [data-act="del"]');
    await del.click();
    for (const who of read.rb) await page.locator('#dInfo [data-act="del"]', { hasText: who }).waitFor();
    assert.match(await del.textContent(), /^Tocca di nuovo: si perdono anche le letture/);
    assert.ok(
      R.get({ action: 'books' }).books.some((x) => x.id === read.id),
      'not removed on the first tap',
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test('faces come from the sheet, with the library: none from the public site', { timeout: 120000 }, async () => {
  const R = makeRuntime();
  R.prepare();
  const ss = R.ctx.SpreadsheetApp.openById();
  R.ctx.createSettings_(ss);
  const sh = R.sheets.Settings;
  const row = (name) => sh._data().findIndex((r) => r[4] === name) + 1;
  sh.getRange(row('Marco'), 6).setValue(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#c33"/></svg>',
  );
  const ctx = await phoneCtx();
  const asked = [];
  ctx.on('request', (req) => asked.push(req.url()));
  await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
    const req = route.request();
    const out =
      req.method() === 'POST'
        ? R.ctx.doPost({ parameter: {}, postData: { contents: req.postData() || '{}' } })
        : R.ctx.doGet({ parameter: Object.fromEntries(new URL(req.url()).searchParams) });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: out.s,
    });
  });
  const { page, errors } = await phone(ctx);
  const code = Buffer.from(JSON.stringify({ t: 'tok' }))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  await page.goto(base + '/#connect=' + code);
  await page.locator('#v-libreria .cell').first().waitFor();
  await page.locator('[data-tab="famiglia"]').click();
  const marco = page.locator('#v-famiglia .person[data-m="Marco"] img.av');
  await marco.waitFor();
  assert.match(await marco.getAttribute('src'), /^data:image\/svg\+xml/);
  assert.ok(await marco.evaluate((im) => im.decode().then(() => im.naturalWidth > 0)), 'it draws');
  assert.equal(await page.locator('#v-famiglia .person[data-m="Giulia"] img').count(), 0, 'no face: an initial');
  await page.locator('#v-famiglia .person[data-m="Giulia"] .av').waitFor();
  assert.ok(!asked.some((u) => u.includes('/icons/family/')), 'nothing asked from the public site');
  assert.deepEqual(errors, []);
  await ctx.close();
});

test(
  'Cambia copertina: a photo from the phone, cut along the cover’s corners and straightened, goes to Drive, its link to the sheet, and shows on the book',
  { timeout: 120000 },
  async () => {
    const R = makeRuntime();
    R.prepare();
    const ctx = await phoneCtx();
    await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
      const req = route.request();
      const out =
        req.method() === 'POST'
          ? R.ctx.doPost({ parameter: {}, postData: { contents: req.postData() || '{}' } })
          : R.ctx.doGet({ parameter: Object.fromEntries(new URL(req.url()).searchParams) });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: out.s,
      });
    });
    // Drive, serving the photo back (the real one would be the JPEG the app made).
    const pic = fs.readFileSync(path.join(ROOT, 'icons/icon-180.png'));
    await ctx.route(/^https:\/\/lh3\.googleusercontent\.com\//, (route) =>
      route.fulfill({ status: 200, contentType: 'image/png', body: pic }),
    );
    const all = R.get({ action: 'books' });
    const b = all.books.find(
      (x) => x.l && !x.cover && all.books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
    );
    assert.ok(b, 'a book without a cover');

    const { page, errors } = await phone(ctx);
    const code = Buffer.from(JSON.stringify({ t: 'tok' }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await page.goto(base + '/#connect=' + code);
    await page.locator('#v-libreria .cell').first().waitFor();
    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="cover"]').click();
    await page.waitForFunction(() => !document.querySelector('#modal .card').getAnimations().length); // the sheet has finished coming up
    // A photo taken at an angle: a red cover, skewed, on a blue table, a green mark in its top-left corner.
    const Q = [
        [0.22, 0.14],
        [0.86, 0.08],
        [0.8, 0.9],
        [0.14, 0.84],
      ],
      PW = 600,
      PH = 900;
    const photo = Buffer.from(
      await page.evaluate(
        ([Q, W, H]) => {
          const c = Object.assign(document.createElement('canvas'), { width: W, height: H }),
            g = c.getContext('2d');
          g.fillStyle = '#0000ff';
          g.fillRect(0, 0, W, H);
          const poly = (pts, col) => {
            g.beginPath();
            pts.forEach(([x, y]) => g.lineTo(x * W, y * H));
            g.closePath();
            g.fillStyle = col;
            g.fill();
          };
          poly(Q, '#ff0000');
          const along = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
          poly([Q[0], along(Q[0], Q[1], 0.25), along(Q[0], Q[3], 0.25)], '#00ff00');
          return c.toDataURL('image/png').split(',')[1];
        },
        [Q, PW, PH],
      ),
      'base64',
    );
    await page.locator('#cpPhoto input').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: photo });
    // Ritaglia: drag each corner onto the cover's, then Fatto.
    await page.locator('.crop .knob').first().waitFor();
    const stage = await page.locator('.crop').boundingBox();
    for (let i = 0; i < 4; i++) {
      const at = await page.locator(`.crop .knob[data-k="${i}"]`).boundingBox();
      await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      await page.mouse.down();
      await page.mouse.move(stage.x + Q[i][0] * stage.width, stage.y + Q[i][1] * stage.height, { steps: 5 });
      if (i === 0) assert.ok(await page.locator('.crop .loupe').isVisible(), 'a magnifier while a corner is dragged');
      await page.mouse.up();
    }
    assert.ok(await page.locator('.crop .loupe').isHidden(), 'and gone after');
    await page.locator('#mRight', { hasText: 'Fatto' }).click();
    const shot = page.locator('#cpPrev img[src^="data:image/jpeg"]');
    await shot.waitFor();
    // Straightened: red to its edges, the green mark top-left, as wide and tall as the cover's edges on average.
    const out = await shot.evaluate(async (im) => {
      await im.decode();
      const W = im.naturalWidth,
        H = im.naturalHeight,
        c = Object.assign(document.createElement('canvas'), { width: W, height: H }),
        g = c.getContext('2d');
      g.drawImage(im, 0, 0);
      const at = (x, y) => {
        const d = g.getImageData(Math.round(x * (W - 1)), Math.round(y * (H - 1)), 1, 1).data;
        return d[0] > 150 && d[1] < 100 && d[2] < 100
          ? 'red'
          : d[1] > 150 && d[0] < 100
            ? 'green'
            : d[2] > 150 && d[0] < 100
              ? 'blue'
              : `rgb(${d[0]},${d[1]},${d[2]})`;
      };
      return {
        W,
        H,
        tl: at(0.03, 0.03),
        tr: at(0.97, 0.03),
        br: at(0.97, 0.97),
        bl: at(0.03, 0.97),
        top: at(0.5, 0.02),
        right: at(0.98, 0.5),
        bottom: at(0.5, 0.98),
        left: at(0.02, 0.5),
        mid: at(0.5, 0.5),
      };
    });
    assert.deepEqual(
      { ...out, W: 0, H: 0 },
      {
        W: 0,
        H: 0,
        tl: 'green',
        tr: 'red',
        br: 'red',
        bl: 'red',
        top: 'red',
        right: 'red',
        bottom: 'red',
        left: 'red',
        mid: 'red',
      },
      'straightened to the cover',
    );
    const len = (a, b) => Math.hypot((Q[a][0] - Q[b][0]) * PW, (Q[a][1] - Q[b][1]) * PH);
    const ew = (len(0, 1) + len(3, 2)) / 2,
      eh = (len(0, 3) + len(1, 2)) / 2;
    assert.ok(
      Math.abs(out.W - ew) <= 6 && Math.abs(out.H - eh) <= 6,
      `its size from the edges: ${out.W}×${out.H}, expected ${Math.round(ew)}×${Math.round(eh)}`,
    );
    await page.locator('#mRight:not([disabled])', { hasText: 'Usa' }).click();
    await toast(page, 'Copertina aggiornata');

    const files = Object.values(R.drive.files);
    assert.equal(files.length, 1, 'one photo in Drive');
    assert.equal(files[0].type, 'image/jpeg', 'sent as a JPEG, whatever the camera made');
    const url = 'https://lh3.googleusercontent.com/d/' + files[0].id;
    assert.equal(R.get({ action: 'books' }).books.find((x) => x.id === b.id).cover, url, 'its link in the sheet');
    await page.locator(`#detail img[src="${url}"]`).first().waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'shelf check: scan a shelf, fix what is found there, see what is missing, and finish',
  { timeout: 120000 },
  async () => {
    const R = makeRuntime();
    R.prepare();
    const ctx = await phoneCtx();
    await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const out =
        req.method() === 'POST'
          ? R.ctx.doPost({ parameter: {}, postData: { contents: req.postData() || '{}' } })
          : R.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: out.s,
      });
    });
    const isbn13 = (x) => /^97[89]\d{10}$/.test(String(x.isbn || '')) && x.isbn;
    const got = R.get({ action: 'books' });
    const lentNow = new Set(got.loans.map((l) => l.bookId));
    const all = got.books.filter((x) => isbn13(x) && x.l && !x.l.includes(',') && !x.h && !lentNow.has(x.id));
    const shelf = 'Libreria - ingresso';
    const mine = all.filter((x) => x.l === shelf && all.filter((y) => y.isbn === x.isbn).length === 1);
    const others = all.filter((x) => x.l !== shelf && all.filter((y) => y.isbn === x.isbn).length === 1);
    const [other, other2, other3] = others;
    assert.ok(mine.length >= 4 && other3, 'books to scan');
    // One of this shelf's books is lent out: scanned here, it's back.
    const lent = mine[3];
    R.post({
      action: 'lendBook',
      token: 'tok',
      id: lent.id,
      title: lent.t,
      library: shelf,
      lentBy: 'Marco',
      borrowedBy: 'Sara',
    });
    const onShelf = R.get({ action: 'books' }).books.filter((x) => (x.l || '').split(', ').includes(shelf)).length;

    const { page, errors } = await phone(ctx);
    const code = Buffer.from(JSON.stringify({ t: 'tok' }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await page.goto(base + '/#connect=' + code);
    await page.locator('#v-libreria .cell').first().waitFor();

    await page.locator('#moreBtn').click();
    await page.locator('[role="menuitem"], .menu button', { hasText: 'Scaffali' }).first().click();
    await page.locator('#mBody [data-ckpick]').click();
    await page.locator('#mBody [data-s]', { hasText: shelf }).click();
    await page.locator('#scanShelfName', { hasText: 'Controllo' }).waitFor();
    // No camera here: the codes go in as the camera would hand them over.
    for (const x of [mine[0], mine[1], other])
      await page.evaluate(async (i) => (await import('/js/scanner.js')).rescan(i), x.isbn);
    await page.evaluate(async () => (await import('/js/scanner.js')).rescan('9780306406157'));
    await page.locator('.slog.dup', { hasText: other.t }).waitFor();
    await page.locator('.slog.nf', { hasText: '9780306406157' }).waitFor();
    await page.locator('#scanShelfName', { hasText: `2/${onShelf}` }).waitFor(); // the count as it goes
    // From another shelf: one tap puts it here, without leaving the scanner.
    await page.evaluate(async (i) => (await import('/js/scanner.js')).rescan(i), other2.isbn);
    await page.locator('.slog.dup', { hasText: other2.t }).locator('.tb', { hasText: 'Spostalo qui' }).click();
    await page.locator('.slog.ok', { hasText: 'Ora è in' }).waitFor();
    await page.locator('#scanShelfName', { hasText: `3/${onShelf + 1}` }).waitFor();
    // A tap on a line opens the book's page above the scanner, to fix it; closed, scanning goes on.
    await page.locator('.slog.ok', { hasText: mine[0].t }).click();
    await page.locator('#detail:not([hidden])').waitFor();
    assert.ok(await page.locator('#scan').isHidden(), 'the scanner waits behind the page');
    await page.locator('#dInfo [data-act="edit"]').click();
    await page.locator('#edF').waitFor();
    await page.fill('#edF [name="title"]', 'Un titolo corretto');
    await page.locator('#edF button.wide').click();
    await page.locator('#scan:not([hidden])').waitFor();
    await page.locator('.slog.ok', { hasText: 'Un titolo corretto' }).waitFor(); // the line says the new title
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 0);
    assert.equal(R.get({ action: 'books' }).books.find((x) => x.id === mine[0].id).t, 'Un titolo corretto');
    await page.evaluate(async (i) => (await import('/js/scanner.js')).rescan(i), mine[1].isbn);
    await page.locator('.slog.ok', { hasText: '2 copie' }).waitFor(); // still scanning
    await page.locator('#scanClose').click();

    const report = page.locator('#mBody');
    await report
      .locator('.hello', {
        hasText: `3 di ${onShelf + 1} visti`,
      })
      .waitFor();
    assert.ok(await report.locator('.brow', { hasText: mine[2].t }).count(), 'a book not scanned is missing');
    // A missing book whose barcode won't read: ticked by eye.
    await report.locator('.brow', { hasText: mine[2].t }).locator('[data-ckhere]').click();
    await report.locator('.hello', { hasText: '4 di' }).waitFor();
    await report.locator('[data-ckmove]').click();
    await toast(page, 'Spostato in');
    await report.locator('.hello', { hasText: '5 di' }).waitFor();
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 0);
    assert.equal(R.get({ action: 'books' }).books.find((x) => x.id === other.id).l, shelf, 'moved, in the sheet');
    assert.ok(
      await report.locator('[data-ckadd="9780306406157"]').count(),
      'the unknown code can be checked in the form',
    );
    // Or added at once from the catalogues (here they don't answer: it comes later, or waits among the books to complete).
    await report.locator('[data-ckquick="9780306406157"]').click();
    await page.locator('#toast', { hasText: /libri da completare|appena possibile/ }).waitFor();
    await report.locator('.hello', { hasText: '5 di' }).waitFor();
    assert.equal(await report.locator('[data-ckquick]').count(), 0);

    // Stopped and picked up again: the check is kept on the phone.
    await page.reload();
    await page.locator('#v-libreria .cell').first().waitFor();
    await page.locator('#moreBtn').click();
    await page.locator('[role="menuitem"], .menu button', { hasText: 'Scaffali' }).first().click();
    await page.locator('#mBody [data-ckgo]', { hasText: '5 libri visti' }).click();
    await page.locator('#mBody [data-ckscan]', { hasText: 'Continua' }).click();
    await page.locator('#scanShelfName', { hasText: 'Controllo' }).waitFor();
    // The lent book, back on the shelf: one tap closes the loan.
    await page.evaluate(async (i) => (await import('/js/scanner.js')).rescan(i), lent.isbn);
    await page.locator('.slog.dup', { hasText: 'Sara' }).locator('.tb', { hasText: 'Restituito' }).click();
    await page.locator('.slog.ok', { hasText: 'Restituito · in' }).waitFor();
    await page.waitForFunction(async () => (await import('/js/api.js')).pending() === 0);
    assert.ok(!R.get({ action: 'books' }).loans.some((l) => l.bookId === lent.id), 'the loan is closed, in the sheet');
    // One from another shelf, left where it is: Finito says so first.
    await page.evaluate(async (i) => (await import('/js/scanner.js')).rescan(i), other3.isbn);
    await page.locator('.slog.dup', { hasText: other3.t }).waitFor();
    await page.locator('#scanClose').click();
    await report.locator('.hello', { hasText: '6 di' }).waitFor();
    await page.locator('#mBody [data-ckend]').click();
    await page.locator('#ckLeft', { hasText: '1 libro di un altro scaffale' }).waitFor();
    await page.locator('#mBody [data-ckend]', { hasText: 'Tocca di nuovo' }).click();
    await toast(page, 'finito');
    assert.equal(await page.evaluate(() => localStorage.getItem('hl.check')), 'null');
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'a slow sheet does not hold the screen: changes show at once and reach it in the background, in order',
  { timeout: 120000 },
  async () => {
    const R = makeRuntime();
    R.prepare();
    const ctx = await phoneCtx();
    const seen = [];
    await ctx.route(/^https:\/\/script\.google(usercontent)?\.com\//, async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const body = JSON.parse(req.postData() || '{}');
      if (body.action && body.action !== 'books') {
        seen.push(body.action);
        await new Promise((r) => setTimeout(r, 2500));
      } // Apps Script, on a bad day
      const out =
        req.method() === 'POST'
          ? R.ctx.doPost({ parameter: {}, postData: { contents: req.postData() || '{}' } })
          : R.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: out.s,
      });
    });
    const all = R.get({ action: 'books' });
    const b = all.books.find(
      (x) =>
        x.l &&
        !x.h &&
        !x.f &&
        !(x.rb || []).includes('Marco') &&
        !all.loans.some((l) => l.bookId === x.id) &&
        all.books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
    );
    const { page, errors } = await phone(ctx);
    const code = Buffer.from(JSON.stringify({ t: 'tok' }))
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    await page.goto(base + '/#connect=' + code);
    await page.locator('#v-libreria .cell').first().waitFor();

    // An edit: the form closes and the book shows it well before the sheet could answer.
    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="edit"]').click();
    await page.locator('#edF input[name="author"]').fill('Autrice Veloce');
    const t0 = Date.now();
    await page.locator('#edF .bt.fill').click();
    await toast(page, 'Modifiche salvate');
    await page.locator('#modal').waitFor({ state: 'hidden' });
    assert.ok(Date.now() - t0 < 2000, `closed in ${Date.now() - t0} ms, not after the sheet's 2.5 s`);
    await openBook(page, b.t);
    assert.match(await page.locator('#dInfo .dau').innerText(), /Autrice Veloce/);
    // Read, then lent, straight away: they queue behind the edit.
    await page.locator('#dInfo [data-act="read"]').click();
    await page.locator('#readF .fill').click();
    await toast(page, 'Segnato come letto');
    await page.locator('#dInfo [data-act="lend"]').click();
    await page.fill('#lendWho', 'Sara');
    await page.locator('#lendF .fill').click();
    await toast(page, 'Prestato a Sara');
    assert.ok(Date.now() - t0 < 6000, 'three changes in less time than the sheet takes for two');
    assert.equal(
      await page.locator('.warn', { hasText: 'modific' }).count(),
      0,
      'no "saved on the phone" notice while online',
    );

    // A book added, then read at once: the second change waits for the first one's real BookID.
    await page.evaluate(async () => {
      const api = await import('/js/api.js');
      const state = { books: [], loans: [], review: [], wish: [] };
      const r = await api.write(
        'addBook',
        { title: 'Aggiunto di corsa', author: 'Qualcuno', shelf: 'Libreria - ingresso' },
        state,
        { background: true },
      );
      if (!r.book.id.startsWith('tmp:')) throw new Error('not shown at once: ' + JSON.stringify(r.book));
      await api.write(
        'setRead',
        { id: r.book.bookId, title: r.book.title, member: 'Marco', read: true },
        { ...state, books: [r.book] },
        { background: true },
      );
    });
    await page.waitForFunction(
      async () => {
        const api = await import('/js/api.js');
        await api.flush();
        return api.pending() === 0;
      },
      null,
      { timeout: 60000 },
    );
    const now = R.get({ action: 'books' });
    const done = now.books.find((x) => x.id === b.id);
    assert.equal(done.a, 'Autrice Veloce');
    assert.ok(done.rb.includes('Marco'), 'read, in the sheet');
    assert.ok(
      now.loans.some((l) => l.borrowedBy === 'Sara' && l.bookId === b.id),
      'lent, in the sheet',
    );
    const typed = now.books.find((x) => x.t === 'Aggiunto di corsa');
    assert.ok(
      typed && /^B\d+$/.test(typed.id) && (typed.rb || []).includes('Marco'),
      'added with a real BookID, and read',
    );
    assert.deepEqual(
      seen.filter((a) => a !== 'setCover').slice(0, 3),
      ['updateBook', 'setRead', 'lendBook'],
      'in the order they were made (covers found meanwhile go on their own)',
    );
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'demo: a change redraws only the book it touches; the other covers stay as they are',
  { timeout: 60000 },
  async () => {
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.goto(base + '/?demo');
    await page.locator('#v-libreria .cell').first().waitFor();
    assert.equal(await page.locator('#libBody .sk').count(), 0, 'the loading placeholders are gone');
    await page.evaluate(() => {
      window.__cells = [...document.querySelectorAll('#libBody .cell')];
    });
    const n = await page.evaluate(() => window.__cells.length);
    // A book not read by Marco: marking it read changes its frame in the grid.
    const k = await page.evaluate(() => window.__cells.findIndex((c) => !c.className.includes('fr-')));
    await page.locator('#libBody .cell').nth(k).click();
    await page.locator('#dInfo [data-act="read"]').click();
    await page.locator('#readF .fill').click();
    await toast(page, 'Segnato come letto');
    await closeBook(page);
    const r = await page.evaluate((k) => {
      const now = [...document.querySelectorAll('#libBody .cell')];
      return {
        same: window.__cells.filter((c, i) => i !== k && now.includes(c)).length,
        touched: now.includes(window.__cells[k]),
        count: now.length,
      };
    }, k);
    assert.equal(r.count, n);
    assert.equal(r.same, n - 1, 'every other book kept its element (and its loaded cover)');
    assert.equal(r.touched, false, 'the book read was redrawn, with its new frame');
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'demo: Libreria toolbar — covers or list, filters folded into one button on a phone, Azzera, the purple dot on digital-only books',
  { timeout: 60000 },
  async () => {
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.goto(base + '/?demo');
    await page.locator('#v-libreria .cell').first().waitFor();
    const all = await page.locator('#libBody .cell').count();
    // every digital-only book, and only those, has the dot
    const dots = await page.evaluate(() =>
      [...document.querySelectorAll('#libBody .cell')]
        .filter((c) => c.querySelector('.dig'))
        .map((c) => c.querySelector('.cs')?.className || ''),
    );
    assert.ok(dots.length > 0, 'the demo has digital-only books');
    assert.ok(
      dots.every((k) => k.includes('digital')),
      'the dot only on books whose status is digital',
    );
    await page.locator('#viewSeg [data-v="list"]').click();
    await page.locator('#libBody .brow').first().waitFor();
    assert.equal(await page.locator('#viewSeg [data-v="list"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.locator('#libBody .brow .dig').count(), dots.length, 'the list shows the dot too');
    await page.locator('#viewSeg [data-v="grid"]').click();
    await page.locator('#libBody .cell').first().waitFor();
    assert.equal(await page.locator('#clearF').isHidden(), true, 'no filter: nothing to clear');
    assert.equal(await page.locator('#availPd').isHidden(), true, 'on a phone the filters fold into one button');
    await page.locator('#fToggle').click();
    assert.equal(await page.locator('#fToggle').getAttribute('aria-expanded'), 'true');
    await page.locator('#availPd').click();
    await page.locator('#menu button', { hasText: 'Fuori posto' }).click();
    const out = await page.locator('#libBody .cell').count();
    assert.ok(out > 0 && out < all);
    assert.match(await page.locator('#availPd').textContent(), /Fuori posto/);
    assert.match(await page.locator('#fToggle').textContent(), /Filtri · 1/, 'the button counts the filters on');
    await page.locator('#clearF').click();
    assert.equal(await page.locator('#libBody .cell').count(), all, 'Azzera brings every book back');
    assert.equal(await page.locator('#clearF').isHidden(), true);
    await page.locator('#sortPd').click();
    await page.locator('#menu button', { hasText: 'Autore' }).click();
    assert.match(await page.locator('#sortPd').textContent(), /Autore/);
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'demo: the A–Z index stays still in its own gutter: the search, the filters (open too) and the tab bar keep clear of it',
  { timeout: 60000 },
  async () => {
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 320, height: 568 },
      { width: 820, height: 1180 },
    ]) {
      const ctx = await phoneCtx({ viewport });
      const { page, errors } = await phone(ctx);
      await page.goto(base + '/?demo');
      await page.locator('#v-libreria .cell').first().waitFor();
      await page.locator('#index:not([hidden])').waitFor();
      const look = () =>
        page.evaluate(() => {
          const r = (el) => el.getBoundingClientRect();
          const ix = r(document.querySelector('#index'));
          const things = [
            ...document.querySelectorAll(
              '.libbar, #libFilters .pd:not([hidden]), #libFilters .fgroup.open, #libNotice .group',
            ),
          ].filter((el) => r(el).width);
          // a pill scrolled out of the filter row is clipped by it, not under the index
          const row = r(document.querySelector('#libFilters')).right;
          const right = (el) => (el.closest('#libFilters') ? Math.min(r(el).right, row) : r(el).right);
          const far = things.reduce((a, el) => (right(el) > right(a) ? el : a));
          return {
            ix: { top: ix.top, bottom: ix.bottom, left: ix.left },
            rightmost: right(far),
            what: far.id || far.className,
            bar: r(document.querySelector('#bar')).bottom,
            dock: r(document.querySelector('.dock .tabbar')).top,
            sizes: [
              ...new Set(
                [...document.querySelectorAll('#index span')].map((x) => x.getBoundingClientRect().height.toFixed(1)),
              ),
            ],
          };
        });
      const at = `${viewport.width}×${viewport.height}`;
      const shut = await look();
      assert.ok(
        shut.rightmost <= shut.ix.left,
        `${at}: nothing under the index (${shut.what} ends at ${shut.rightmost} > ${shut.ix.left})`,
      );
      const wide = viewport.width >= 700;
      assert.equal(await page.locator('#fToggle').isVisible(), !wide, `${at}: the Filtri button only on a phone`);
      assert.equal(
        await page.locator('#availPd').isVisible(),
        wide,
        `${at}: on a wider screen the filters are in the row`,
      );
      assert.ok(shut.ix.top >= shut.bar && shut.ix.bottom <= shut.dock, `${at}: between the top bar and the tab bar`);
      assert.equal(shut.sizes.length, 1, `${at}: every letter the same height`);
      if (await page.locator('#fToggle').isVisible()) {
        await page.locator('#fToggle').click();
        // the biggest shelf, so its name goes on the pill and the index still shows
        await page.locator('#shelfPd').click();
        const labels = await page.locator('#menu button').allTextContents();
        const n = (t) => +(t.match(/· (\d+)/) || [0, 0])[1];
        await page
          .locator('#menu button')
          .nth(labels.reduce((best, t, i) => (n(t) > n(labels[best]) ? i : best), 0))
          .click();
        await page.locator('#index:not([hidden])').waitFor();
        const open = await look();
        assert.ok(
          open.rightmost <= open.ix.left,
          `${at}: the open filters keep clear too (${open.what} ends at ${open.rightmost} > ${open.ix.left})`,
        );
        await page.locator('#clearF').click();
      }
      // it doesn't move with the page
      const before = await look();
      for (let y = 0; y <= 1800; y += 120) {
        await page.evaluate((v) => scrollTo(0, v), y);
        await page.waitForTimeout(16);
      }
      const after = await look();
      assert.deepEqual(after.ix, before.ix, `${at}: the index stays where it is while scrolling`);
      assert.deepEqual(errors, []);
      await ctx.close();
    }
  },
);

test(
  'demo: every tab draws, at phone and desktop sizes, without errors; a tab drawn again is left as it is',
  { timeout: 60000 },
  async () => {
    for (const viewport of [
      { width: 320, height: 640 },
      { width: 1280, height: 800 },
    ]) {
      const ctx = await phoneCtx();
      const { page, errors } = await phone(ctx);
      await page.setViewportSize(viewport);
      await page.goto(base + '/?demo');
      await page.locator('#v-libreria .cell').first().waitFor();
      const want = { io: 'I miei libri', libreria: 'Libreria', prestiti: 'Prestiti', famiglia: 'Famiglia' };
      for (const [tab, title] of Object.entries(want)) {
        await page.locator(`[data-tab="${tab}"]`).click();
        await page.locator(`#v-${tab}.on h1`).waitFor();
        assert.equal(await page.locator(`#v-${tab} h1`).textContent(), title);
        assert.doesNotMatch(
          await page.locator(`#v-${tab}`).textContent(),
          /setHTML|undefined|NaN|\[object/,
          `${tab}: no code or broken values on screen`,
        );
      }
      assert.match(await page.locator('#v-prestiti .sub').textContent(), /fuori casa/);
      assert.ok((await page.locator('#v-famiglia [data-m]').count()) >= 2);
      // drawn again with nothing changed: the same elements stay
      await page.evaluate(() => {
        window.__fam = document.querySelector('#v-famiglia .group');
      });
      await page.locator('[data-tab="io"]').click();
      await page.locator('[data-tab="famiglia"]').click();
      assert.equal(await page.evaluate(() => document.querySelector('#v-famiglia .group') === window.__fam), true);
      await page.locator('#v-famiglia [data-m]').first().click();
      await page.locator('#mBody .hello').waitFor();
      assert.deepEqual(errors, [], `no errors at ${viewport.width}px`);
      await ctx.close();
    }
  },
);

test('🔍 finds anything, by kind; a result goes back to the search', { timeout: 60000 }, async () => {
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx, 'io');
  await page.goto(base + '/?demo');
  await page.locator('#v-io .cell, #v-io .row').first().waitFor();
  await page.waitForTimeout(800);
  await page.locator('#searchTab').click();
  await page.locator('#gq').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'gq', 'the field has the keyboard');
  await page.locator('#gq').fill('calvino');
  const heads = await page.locator('#gRes .gh').allTextContents();
  assert.deepEqual(heads.slice(0, 2), ['Libri', 'Autori'], 'books first: ' + heads);
  // An author opens, and Indietro comes back to the same search.
  await page.locator('#gRes [data-r="author"]').first().click();
  await page.locator('#mBody', { hasText: 'Italo Calvino' }).locator('[data-asearch]').waitFor(); // the author's page
  await page.locator('#mLeft').click();
  await page.locator('#gq').waitFor();
  assert.equal(await page.locator('#gq').inputValue(), 'calvino');
  // A person who borrowed from us.
  await page.locator('#gq').fill('sara');
  await page.locator('#gRes [data-r="person"]').first().waitFor();
  // A subject opens Libreria on it.
  await page.locator('#gq').fill('poesia');
  await page.locator('#gRes [data-r="subject"]').first().click();
  await page.locator('#v-libreria.on').waitFor();
  await page.waitForTimeout(500);
  const n = await page.locator('#v-libreria .cell[data-id]').count();
  assert.equal(n, 5, 'the 5 poetry books');
  // Empty again: the searches made.
  await page.locator('#searchTab').click();
  await page.locator('#gRes [data-r="recent"]').first().waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});

test(
  "the book you're reading: Stai leggendo, not also Ce l'hai tu; starting a shelf book takes it",
  { timeout: 90000 },
  async () => {
    // In the demo Marco is reading Il nome della rosa (B0002), which he also took.
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx, 'io');
    await page.goto(base + '/?demo');
    await page.locator('#v-io .now-k').waitFor();
    await page.waitForTimeout(800);
    // Con te: off its shelf like the others, it goes back too.
    assert.ok(await page.locator('#s-held [data-id="B0002"]').count(), 'under Con te');
    assert.equal(await page.locator('.ipill[data-go="s-held"] b').innerText(), '2');
    await page.locator('#searchTab').click();
    await page.locator('#gq').fill('eco');
    await page.locator('#gRes [data-r="author"]').first().click();
    const row = page.locator('#mBody [data-id="B0002"]');
    await row.waitFor();
    assert.deepEqual(await row.locator('.badge').allTextContents(), ['Stai leggendo']);
    await page.locator('#mLeft').click();
    // Starting a book on its shelf (I promessi sposi) takes it; one also on the Kindle (Se questo è un uomo) doesn't.
    const start = async (q, id, copy) => {
      await page.locator('#gq').fill(q);
      await page.locator(`#gRes [data-id="${id}"]`).click();
      await page.locator('[data-act="reading"]').click();
      const asked = await page.locator('#startF [name="copy"]').count();
      if (copy) await page.locator(`#startF [name="copy"][value="${copy}"]`).check();
      await page.locator('#startF .fill').click();
      await page.locator('[data-act="reading"][aria-pressed="true"]').waitFor();
      const held = await page.evaluate(
        async (i) => (await import('/js/state.js')).S.byId.get(i).held.map((x) => x.by + '@' + x.from),
        id,
      );
      await page.keyboard.press('Escape'); // back to the search
      await page.locator('#gq').waitFor();
      return { asked, held };
    };
    // On one shelf only: taken from it, nothing asked.
    assert.deepEqual(await start('promessi', 'B0001'), { asked: 0, held: ['Marco@Libreria - ingresso'] });
    // On a shelf and on the Kindle: asked; read on the Kindle, it stays where it is.
    assert.deepEqual(await start('se questo', 'B0013', 'fmt:Kindle'), { asked: 2, held: [] });
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test('several copies: pick the shelf, one each, put back where it came from', { timeout: 90000 }, async () => {
  // In the demo Il piccolo principe (B0027) is on two shelves, one copy each.
  const A = 'Libreria bianca - studio',
    B = 'Cubotti - camera';
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx, 'libreria');
  await page.goto(base + '/?demo');
  await page.locator('#v-libreria .cell').first().waitFor();
  await page.waitForTimeout(800);
  const held = () =>
    page.evaluate(async () => (await import('/js/state.js')).S.byId.get('B0027').held.map((x) => x.by + '@' + x.from));
  const status = () => page.locator('#dInfo .status b').innerText();
  await page.locator('#searchTab').click();
  await page.locator('#gq').fill('piccolo principe');
  await page.locator('#gRes [data-id="B0027"]').click();
  // Two shelves with a copy: which one?
  await page.locator('[data-act="take"]').click();
  await page.locator('[data-act="takeFrom"]', { hasText: B }).click();
  await page.locator('[data-act="putback"]').waitFor();
  assert.deepEqual(await held(), ['Marco@' + B]);
  assert.match(await status(), /Hai una copia/);
  // Mamma takes the other one (from her phone).
  await page.evaluate(async (from) => {
    const { act } = await import('/js/sync.js');
    const { S } = await import('/js/state.js');
    const b = S.byId.get('B0027');
    await act('setHeldBy', { id: b.bookId, row: b.row, title: b.title, member: 'Mamma', on: true, from, __id: b.id });
  }, A);
  assert.deepEqual(await held(), ['Marco@' + B, 'Mamma@' + A]);
  assert.equal(await status(), "Ce l'avete tu e Mamma");
  assert.equal(await page.locator('[data-act="take"]').count(), 0, 'none left to take');
  // Yours goes back where it came from.
  await page.locator('[data-act="putback"]:not([data-who])').click();
  await page.locator('#dInfo', { hasText: `Rimetterlo in ${B}` }).waitFor();
  await page.locator('[data-act="confirmShelf"]').click();
  await page.locator('[data-act="take"]').waitFor();
  assert.deepEqual(await held(), ['Mamma@' + A]);
  assert.match(await status(), /Mamma ha una copia/);
  assert.ok(await page.locator('[data-act="putback"][data-who="Mamma"]').count(), "Mamma's can be put back too");
  // One shelf with a copy left: taken from it, nothing asked.
  await page.locator('[data-act="take"]').click();
  await page.locator('[data-act="putback"]:not([data-who])').waitFor();
  assert.deepEqual(await held(), ['Mamma@' + A, 'Marco@' + B]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('copies per shelf: + and − ask which shelf; the shelves say their copies', { timeout: 90000 }, async () => {
  // Il piccolo principe (B0027): one copy on each of two shelves.
  const B = 'Cubotti - camera';
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx, 'libreria');
  await page.goto(base + '/?demo');
  await page.locator('#v-libreria .cell').first().waitFor();
  await page.waitForTimeout(800);
  const per = () =>
    page.evaluate(async () => {
      const b = (await import('/js/state.js')).S.byId.get('B0027');
      return [b.copies, ...b.perShelf];
    });
  await page.locator('#searchTab').click();
  await page.locator('#gq').fill('piccolo principe');
  await page.locator('#gRes [data-id="B0027"]').click();
  await page.locator('[data-act="plus"]').click();
  await page.locator('#dInfo', { hasText: 'In quale scaffale va la nuova copia?' }).waitFor();
  await page.locator('#dInfo [data-shelf="' + B + '"]').click();
  await page.locator('[data-act="plus"]').waitFor();
  assert.deepEqual(await per(), [3, 1, 2]);
  assert.match(await page.locator('#dInfo').innerText(), /Camera \(2\)/);
  // − asks too, and says what each shelf has.
  await page.locator('[data-act="minus"]').click();
  const row = page.locator('#dInfo [data-shelf="' + B + '"]');
  await row.waitFor();
  assert.match(await row.innerText(), /2 copie/);
  await row.click();
  await page.locator('[data-act="minus"]').waitFor();
  assert.deepEqual(await per(), [2, 1, 1]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('no field under 16px, even with a smaller text size: Safari would zoom in on it', { timeout: 60000 }, async () => {
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx, 'libreria');
  await page.goto(base + '/?demo');
  await page.locator('#q').waitFor();
  // A smaller text size in Settings (the page follows it): 14px instead of 17.
  await page.addStyleTag({ content: 'html { font: 14px sans-serif !important; }' });
  const small = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('input:not([type=radio]):not([type=checkbox]), select, textarea')]
        .filter((e) => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16)
        .map((e) => e.id || e.name || e.outerHTML.slice(0, 60)),
    );
  assert.deepEqual(await small(), []);
  await page.locator('#searchTab').click();
  await page.locator('#gq').waitFor();
  assert.deepEqual(await small(), [], 'the 🔍 field too');
  assert.match(await page.getAttribute('meta[name=viewport]', 'content'), /maximum-scale=1/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test(
  'editions (F8): link a pair from the tip; one tile; the editions with their copies; switch, take, read',
  { timeout: 90000 },
  async () => {
    const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/books.json'), 'utf8'));
    const [main, other] = books.filter((b) => b.t === 'Il fu Mattia Pascal').map((b) => b.id);
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.goto(base + '/?demo');
    const tiles = page.locator('#libBody .cell', { hasText: 'Il fu Mattia Pascal' });
    await tiles.first().waitFor();
    assert.equal(await tiles.count(), 2, 'two books until someone links them');
    // The tip: the same title and author, two ISBNs. The English Moby Dick (a translation) is never proposed.
    const tip = page.locator('#edTip');
    await tip.waitFor();
    assert.match(await tip.innerText(), /1 libro forse in più edizioni/);
    await tip.click();
    await page.locator('#mBody .edpair').first().waitFor();
    assert.equal(await page.locator('#mBody .edpair').count(), 1);
    assert.doesNotMatch(await page.locator('#mBody').innerText(), /Moby Dick/);
    await page.locator('#mBody [data-link="0"]').click();
    await toast(page, '2 edizioni');
    await page.locator('#modal').waitFor({ state: 'hidden' });
    // One tile for the work, "2 edizioni" under it; the tip is gone.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll('#libBody .cell')].filter((c) => /Il fu Mattia Pascal/.test(c.textContent))
          .length === 1,
    );
    assert.equal(await tiles.locator('.cs').innerText(), '2 edizioni');
    assert.equal(await tip.count(), 0);
    // Titoli counts works, not editions.
    await page.locator('[data-tab="famiglia"]').click();
    await page.locator('#v-famiglia .stats').waitFor();
    assert.equal(
      Number(await page.locator('#v-famiglia .stat', { hasText: 'Titoli' }).locator('b').innerText()),
      books.length - 1,
    );
    // The work's page: its editions, each with its shelves and copies; "Questa" on the one shown.
    await page.locator('[data-tab="libreria"]').click();
    await tiles.first().click();
    const eds = page.locator('#dInfo .editions [data-edition]');
    await eds.first().waitFor();
    assert.equal(await eds.count(), 2);
    assert.equal(await page.locator('#dInfo .editions .this').getAttribute('data-edition'), main);
    assert.match(
      await page.locator(`#dInfo [data-edition="${other}"]`).innerText(),
      /Libreria · Ingresso \(2\), Bianca · Studio/,
    );
    // Another edition: the page switches to it, and taking a copy takes one of that edition.
    await page.locator(`#dInfo [data-edition="${other}"]`).click();
    await page.locator(`#dInfo .editions .this[data-edition="${other}"]`).waitFor();
    await page.locator('#dInfo [data-act="take"]').click();
    await page.locator('#dInfo [data-act="takeFrom"]').first().click();
    await toast(page, "Ce l'hai tu");
    await page.locator(`#dInfo [data-edition="${other}"]`, { hasText: 'con Marco' }).waitFor();
    assert.doesNotMatch(await page.locator(`#dInfo [data-edition="${main}"]`).innerText(), /Marco/);
    // Read in this edition: the work is read, whichever edition is open.
    await page.locator('#dInfo [data-act="read"]').click();
    await page.locator('#readF .fill').click();
    await toast(page, 'Segnato come letto');
    await page.locator(`#dInfo [data-edition="${main}"]`).click();
    await page.locator(`#dInfo .editions .this[data-edition="${main}"]`).waitFor();
    assert.equal(await page.locator('#dInfo [data-act="read"]').getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('#dInfo .rnote').innerText(), /Letto da te \(Mondadori 1993\)/);
    await closeBook(page);
    // The tile: yours to hold (the frame says so).
    assert.match(await tiles.first().getAttribute('class'), /fr-held/);
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'editions (F8): the add form asks "Un\'altra edizione di…?"; a wish for a book we own says so',
  { timeout: 90000 },
  async () => {
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.goto(base + '/?demo');
    await page.locator('#libBody .cell').first().waitFor();
    // By hand: the same title and author as a book we have, another ISBN. Asked before anything is added.
    await page.locator('#addBtn').click();
    await page.locator('#goManual').click();
    await page.fill('#revF [name="title"]', 'Il fu Mattia Pascal');
    await page.fill('#revF [name="author"]', 'Luigi Pirandello');
    await page.fill('#revF [name="isbn"]', '9788806222000');
    await page.locator('#revF [data-fsh]').first().click(); // every book has a place
    await page.locator('#revF button.fill').click();
    const ask = page.locator('#edAsk', { hasText: "Un'altra edizione di «Il fu Mattia Pascal»?" });
    await ask.waitFor();
    await page.locator('#edAsk .bt.fill').click();
    await page.locator('#edAsk', { hasText: "un'altra edizione" }).waitFor();
    await page.locator('#revF button.fill').click();
    await toast(page, "un'altra edizione");
    await page.locator('#modal [data-act], #goScan').first().waitFor(); // back to Aggiungi libri
    await page.locator('#mLeft').click();
    await page.fill('#q', 'Mattia');
    await page.locator('#libBody .cell .cs', { hasText: '2 edizioni' }).waitFor();
    // Da comprare: a book we have (here the Italian Moby Dick) is said, then added if asked.
    await page.locator('#addBtn').click();
    await page.locator('#goWish').click();
    await page.locator('#wishManual').click();
    await page.fill('#wishForm [name="title"]', 'Moby Dick');
    await page.fill('#wishForm [name="author"]', 'Herman Melville');
    await page.locator('#wishForm button.fill').click();
    await page.locator('#wishFErr', { hasText: "Ce l'abbiamo già: «Moby Dick»" }).waitFor();
    await page.locator('#wishAnyway').click();
    await toast(page, 'tra i libri da comprare');
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test(
  'every added or returned book has a place: a shelf, or someone who has it; the toast opens the book',
  { timeout: 90000 },
  async () => {
    const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/books.json'), 'utf8'));
    const loans = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/demo/loans.json'), 'utf8'));
    const ctx = await phoneCtx();
    const { page, errors } = await phone(ctx);
    await page.goto(base + '/?demo');
    await page.locator('#libBody .cell').first().waitFor();
    // The scanner needs a shelf first.
    await page.locator('#addBtn').click();
    await page.locator('#goScan').click();
    await toast(page, 'Scegli prima lo scaffale');
    // By hand, with no shelf and nobody: not added until a place is picked.
    await page.locator('#goManual').click();
    await page.fill('#revF [name="title"]', 'Un libro senza posto');
    await page.fill('#revF [name="author"]', 'Nessuno Qui');
    await page.locator('#revF button.fill').click();
    await page.locator('#revErr', { hasText: 'Scegli uno scaffale' }).waitFor();
    // In Giulia's hands, no shelf: the toast offers one.
    await page.locator('#revF [data-fho="Giulia"]').click();
    await page.locator('#revF button.fill').click();
    await toast(page, "ce l'ha Giulia");
    await page.locator('#toast .tic').click();
    await page.locator('#dInfo', { hasText: 'In quale scaffale lo mettiamo?' }).waitFor();
    await page.locator('#dInfo [data-shelf]').first().click();
    await toast(page, 'Messo in');
    await page.locator('#dTitle', { hasText: 'Un libro senza posto' }).waitFor();
    await closeBook(page);
    // On a shelf: the toast opens the book, with no shelf button.
    await page.locator('#addBtn').click();
    await page.locator('#goManual').click();
    await page.fill('#revF [name="title"]', 'Un libro con il suo posto');
    await page.fill('#revF [name="author"]', 'Qualcuno Altro');
    await page.locator('#revF [data-fsh]').first().click();
    await page.locator('#revF button.fill').click();
    await toast(page, 'aggiunto');
    assert.equal(await page.locator('#toast .tic').count(), 0);
    await page.locator('#toast .tmsg').click();
    await page.locator('#dTitle', { hasText: 'Un libro con il suo posto' }).waitFor();
    await closeBook(page);
    // Back from a loan, into Elena's hands.
    const b = books.find(
      (x) =>
        x.l &&
        !x.l.includes(',') &&
        !x.h &&
        !x.f &&
        !loans.some((l) => l.book === x.t) &&
        books.filter((y) => y.t.toLowerCase().includes(x.t.toLowerCase())).length === 1,
    );
    await openBook(page, b.t);
    await page.locator('#dInfo [data-act="lend"]').click();
    await page.fill('#lendWho', 'Sara');
    await page.locator('#lendF .fill').click();
    await toast(page, 'Prestato a Sara');
    await page.locator('#dInfo [data-act="return"]').click();
    await page.locator('#dInfo [data-act="returnWho"]').click();
    await page.locator('#dInfo [data-act="returnTo"][data-who="Elena"]').click();
    await toast(page, "ce l'ha Elena");
    await page.locator('#dInfo [data-member="Elena"]').waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  },
);

test('a cover photo can be taken while adding a book; 🔍 scans an ISBN', { timeout: 90000 }, async () => {
  const ctx = await phoneCtx();
  const { page, errors } = await phone(ctx);
  await page.goto(base + '/?demo');
  await page.locator('#libBody .cell').first().waitFor();
  await page.locator('#addBtn').click();
  await page.locator('#goManual').click();
  await page.fill('#revF [name="title"]', 'Un libro con la foto');
  await page.fill('#revF [name="author"]', 'Fotografo Bravo');
  await page.locator('#revF [data-fsh]').first().click();
  // The photo, then its corners: Fatto straightens it and the form comes back with it as the cover.
  await page.setInputFiles('#fPhoto input', path.join(ROOT, 'icons/icon-180.png'));
  await page.locator('#revCrop .crop').waitFor();
  assert.equal(await page.locator('#revMain').isHidden(), true);
  await page.locator('#mRight').click(); // Fatto
  await page.locator('#revMain').waitFor();
  await page.locator('#fCov .cv img').waitFor();
  assert.equal(await page.locator('#mRight').innerText(), 'Aggiungi');
  await page.locator('#revF button.fill').click();
  await toast(page, 'aggiunto');
  // The demo keeps no photos: it says so, after the book is added.
  await toast(page, 'Nella prova le foto non si salvano');
  await page.locator('#mLeft').click();
  await page.locator('#modal').waitFor({ state: 'hidden' });
  // 🔍 has a barcode button: it opens the scanner, Fine goes back to the search.
  await page.locator('#searchTab').click();
  await page.locator('#gScan').click();
  await page.locator('#scan').waitFor();
  await page.locator('#scanClose').click();
  await page.locator('#scan').waitFor({ state: 'hidden' });
  await page.locator('#gq').waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});
