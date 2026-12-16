# Development

For whoever changes the code. Setting up the sheet and the script is in [setup.md](setup.md); how changes are made (branches, tests, the roadmap) is in [FEATURES.md](../FEATURES.md#how-changes-are-made).

## The files

```
index.html               the page
css/style.css            the look: iOS 26 style, Liquid Glass controls, light and dark
js/app.js                the entry: loads every screen and starts the app
js/state.js              the state (S), sorting keys, what every screen reads from a book (status, shelves, authors)
js/sync.js               loading from the sheet, the changes on their way (act), covers found on the way
js/chrome.js             building blocks shared by the screens, the tabs
js/libreria.js           the Libreria tab: search, filters, sorting, the A–Z index, books to complete
js/io.js                 the Io tab; an author's and a series' page; the Autori and Serie lists
js/prestiti.js           the Prestiti tab
js/famiglia.js           the Famiglia tab
js/wishlist.js           Da comprare
js/book.js               a book's page
js/add.js                adding books: shelf, ISBN search, the form, duplicates
js/add-scan.js           adding by voice and with the camera
js/menu.js               the ⋯ menu
js/check.js              the shelf check
js/api.js                talking to the sheet, the offline copy and queue, demo mode
js/rules.js              the script's write rules in the browser (the guess shown at once, the demo's "server")
js/tidy.js               how titles and authors are written: a word-for-word copy from api.gs, not formatted
js/version.js            the app's version (0 here, stamped at deploy)
js/covers.js             drawn covers, and finding real ones on the web
js/cover-rules.js        the cover search's rules, the same as apps-script/covers.gs's (tests/cover-parity.test.js)
js/scanner.js            barcodes from the camera or a photo
js/family.js             the languages, and invented shelves, family and subjects for the demo and a sheet without a Settings tab
js/ui.js                 helpers: menus, sheets, toasts, icons
sw.js, manifest.json     offline start and installation
icons/                   app icon (scripts/make_icon.py draws it)
apps-script/             the Apps Script project: api.gs routes every request (its header lists the files)
scripts/sync.py          a copy of the sheet as JSON, by hand (into backup/, ignored by git)
scripts/make_demo.py     the invented library the demo runs on (data/demo/)
scripts/make_icon.py     draws the app icon
scripts/stamp.mjs        builds the published site and stamps its version
tests/                   node --test: the script, the app's rules against it, the build; app.browser.js: the app in a browser
```

## Running it

There is nothing to build, and the app has no dependencies. Serve the folder with any web server and open the demo:

```bash
python3 -m http.server 8000      # then http://localhost:8000/?demo
node --test                      # tests for the Apps Script code
npm install && npx playwright install chromium   # once, for the browser test
npm run test:app                 # the app in a headless browser
npm run lint                     # ESLint and Prettier (npm run format fixes the layout)
```

`npm run test:app` (`tests/app.browser.js`) opens the app on a phone-sized page and uses it like a person would: on `?demo`, open a book, lend it, return it and mark it read; then against the real script code (run by `tests/harness.js`) it goes offline, reads and lends a book and adds one, and checks that everything reaches the sheet once the connection is back. Without the downloaded Chromium it uses the Chrome installed on the computer. CI runs both on every pull request.

`?demo` runs the app on the invented library in `data/demo/` (`python3 scripts/make_demo.py` rewrites it, with dates relative to today) with an in-memory stand-in for the script: every action works and nothing is saved. Barcode reading uses the browser's `BarcodeDetector` where there is one and [ZXing](https://github.com/zxing-js/library) otherwise, loaded from jsDelivr only when needed and checked against the hash of the published 0.21.3 (`integrity`), so a changed file is refused; dictation uses the Web Speech API in Italian.

The look follows Apple's Human Interface Guidelines for iOS 26: system font and colours, inset grouped lists, large titles, sheets, a floating tab bar, and Liquid Glass only on controls that float over content. The design and the cover approach are adapted from [filmauri/libreria](https://github.com/filmauri/libreria). Book data comes from [SBN](https://opac.sbn.it), [Open Library](https://openlibrary.org) and [Google Books](https://books.google.com).

## Publishing

`.github/workflows/pages.yml` runs on every merge to `main`: it runs the script tests, builds the site with `scripts/stamp.mjs` (only the app's own files: the page, `js/`, `css/`, `icons/` and the demo library; not the script, tests or docs) and publishes it to GitHub Pages. Its version is the number of commits on `main`: it goes into the offline cache's name and file list in `sw.js` and into `js/version.js`, so nothing is bumped by hand. The script is stamped with the same number (`SCRIPT_VERSION`, by `deploy.yml`) and says it in every answer: an app older than the script shows "C'è una versione nuova dell'app" and reloads itself the next time it comes back to the screen. The repository's own copies say `libreria-dev` and `0`, for a local server and the tests.

Setup, once: Settings → Pages → Build and deployment → Source: **GitHub Actions**.

The script is deployed by `.github/workflows/deploy.yml` (clasp) when a merge changes `apps-script/`: see [setup.md → Automatic deploys](setup.md#automatic-deploys).

## Two copies of the write rules

Every write the app makes is shown at once, from its own copy of the script's rules (`js/rules.js`), and then replaced by the sheet's answer. The demo runs on that copy alone. `tests/parity.test.js` runs the same changes through both on the same library and names the book and field that differ; a rule changed in `apps-script/*.gs` is changed in `js/rules.js` too. The tidy rules for titles and authors are a word-for-word copy of `api.gs`'s, and the test checks they stay so. The starting lists (family, shelves, subjects, languages, formats) live in several files and the same test checks they match; the sheet's Settings tab is what's used.

## Two cover searches

The cover search runs in the browser (`js/covers.js`) and in the script (`apps-script/covers.gs`), which serves the Shortcut, the enrichment trigger and the backfill, where there is no browser. Loading an image differs (an `<img>` in the app, `UrlFetchApp` in the script); the rules don't. The app's are in `js/cover-rules.js`, and `tests/cover-parity.test.js` gives both the same inputs: the addresses for an ISBN, a grid of image sizes, 2,000 random sets of candidates, a table of same-book cases and canned catalogue answers. A rule changed in one is changed in the other.
