# Review of home-library: what to fix and build next

A code and product review of this repository (December 2026), written as a
brief for Claude (Claude Code) to work through. It covers security, the Apps Script backend,
maintainability, UI/UX and missing features, ordered by priority inside each
section. Every finding names the file and line it is about; line numbers are
as of commit `8236672` (PR #43) and will drift.

How the review was done: every file of `js/`, `apps-script/`, `sw.js` and the
workflows was read; `node --test` (54 tests) and `npm run test:app` (10
browser tests) both pass; the `?demo` build was screenshotted in headless
Chrome at 390×844, 320×640 and 1366×860, light and dark, and audited with
axe-core. Not seen: the real sheet and real latency. The Apps Script
execution log was read afterwards for B2.

The open items are also the roadmap in [FEATURES.md](../FEATURES.md#roadmap),
one line each; this file keeps the detail. When an item is done, it says
**Done in #N** here and leaves the roadmap.

## Done so far

- **#44** (review fixes): S1, S2, S3 step 1, S4, and the `node_modules` part of S7.
- **#45**: perspective correction for cover photos (see section 6: the owner
  wants it, so it is no longer on the drop list).
- **#46**: B2, enrichment every 15 minutes and on a change by hand.

Next, in this order: S5, B5, U3 and U4, then F1, F2 and F3.

---

## How to work on this

- One pull request per item or small group of related items, on a branch
  (`fix/…`, `feat/…`), as the repository already does. **Never push to
  `main`: a merge to `main` deploys `apps-script/` to the family's live sheet**
  (`.github/workflows/deploy.yml`).
- Every fix comes with a test: Apps Script behaviour in
  `tests/apps-script.test.js` (through `tests/harness.js`), app behaviour in
  `tests/app.browser.js`. Run `node --test` and `npm run test:app` before
  pushing.
- Keep README.md and FEATURES.md in step with what changed, in their current
  voice (plain sentences, the app's Italian labels in bold).
- Keep `js/api.js`'s `localScript` in step with any write rule changed in
  `apps-script/*.gs` (see M2).
- When an item is done, mark it **Done in #N** here and take its line out of
  the roadmap in FEATURES.md.

Priority labels: **P0** fix now (security or data loss), **P1** soon,
**P2** when convenient. Size as in FEATURES.md: [S] an evening, [M] a few,
[L] bigger.

---

## 1. Security

### S1 — P0 [S] Changing a cover can trash any file in the owner's Drive

**Done in #44.**

`trashPhoto_` (`apps-script/covers.gs:397`) trashes whatever Drive file ID
follows `https://lh3.googleusercontent.com/d/` in a book's old cover link. It
is called by `handleSetCover` (`api.gs:611`) and `handleUploadCover`
(`covers.gs:431`). Nothing checks that the file is one of the script's cover
photos. The web app executes as the owner with full Drive scope (`DriveApp`),
so anyone with the key (or anyone who can edit the sheet) can set a book's
cover to any file ID the owner can trash, set another cover, and that file
goes to the owner's trash. A photo shared by two books is also trashed when
one of them changes cover, breaking the other.

**Done when:** a file is trashed only if its parent folder is the cover folder
(`COVER_FOLDER_ID`) and no other Books row still uses the same link. Tests
cover: a file outside the folder is left alone; a photo still used by another
book is left alone; the normal case still trashes.

### S2 — P0 [S] Text written to the sheet can become a formula or a date

**Done in #44.**

Rows are written with raw `appendRow` / `setValue` (`api.gs:1258`
`_appendBooksRow_`, `handleUpdateBook` around `api.gs:503`, loans, wishlist,
ToReview). In Google Sheets a string starting with `=` becomes a live formula,
and strings like `3/4` or `1-2` become dates. A title, a note, a borrower's
name or a series number typed that way corrupts the row (and a formula can
pull data from elsewhere). The `.replace(/\.0$/, '')` on ISBNs in
`js/api.js:99` is a symptom of the same coercion.

**Done when:** every free-text value written by the script goes through one
helper that keeps it literal (a leading `'`, which Sheets stores as "this is
text" and does not return from `getValue`), for values starting with
`= + - @` or that look like a date or fraction. Numbers (Copies, Year) and
Date objects are untouched. The harness emulates Sheets' handling of `'` and
`=` so tests can check that a title `=HYPERLINK(...)` is stored as text.

### S3 — P1 [M] One shared key for everything

The whole security model is one `WRITE_TOKEN`:
- no way to cut off one device; rotating disconnects every device;
- any connected device can mint the link again (⋯ → Collegamento,
  `js/app.js` `openConnect`), and the link lives forever in WhatsApp history
  and backups;
- the key is in the URL for `lookup` and `amazon` (`js/api.js:199`, `:207`),
  although `js/api.js:183` says the key never goes in a URL; URLs end up in
  logs;
- it sits in localStorage on a page with no Content Security Policy, which
  loads ZXing from jsDelivr without Subresource Integrity
  (`js/scanner.js:36`); inline `onload`/`onerror` attributes
  (`js/covers.js:129`) prevent a strict CSP.

**Done when (in steps):**
1. [S] **Done in #44.** `lookup` and `amazon` are POST actions; the app never puts the key in
   a URL. (GET stays answered for a while, for copies of the app still
   cached on phones.)
2. [S] ZXing is loaded with an `integrity` attribute (or vendored), and a
   CSP `<meta>` is added once the inline handlers become listeners.
   **`integrity` done in #48**; the CSP is still open (it needs the inline
   `onload`/`onerror` in `js/covers.js` turned into listeners first).
3. [M] *Not needed for now: only the family's own phones have the link (owner, Dec 2026).* Per-device keys: a **Devices** tab (name, key hash, created, last
   seen); the sheet menu makes a one-time pairing link; each device gets its
   own key; one row deleted = one device cut off. `WRITE_TOKEN` keeps working
   during the switch.

### S4 — P0 [S] A new key silently deletes changes saved offline

**Done in #44.**

When the sheet answers `unauthorized`, `refresh()` (`js/app.js:241-246`) calls
`api.disconnect()`, which empties the outbox (`js/api.js:60-65`). Every change
made offline is lost without a word when the key is rotated.

**Done when:** an `unauthorized` answer drops the key and the saved copy of
the library but keeps the outbox, the app says how many changes are waiting,
and opening the new link sends them. "Scollega questo dispositivo" (the
person's own choice) still deletes everything.

### S5 — P1 [S] The duplicate-write guard has a race

**Done in #49**, more simply than a Writes tab: the rid is claimed in the cache under the lock before the write starts, and a copy arriving meanwhile is told `busy` (the app keeps it and gets the first answer later). A failed write gives its rid back. The cache's early eviction stays a theoretical gap: a resend comes within minutes, not hours. F5's change log will need its own tab.

`doPost` (`api.gs:147-151`) checks the `rid` cache before any lock, and
`CacheService` may evict entries before the 6 hours are up. A resend that
arrives while the first attempt is still running is done twice (a second book
or loan).

**Done when:** the check and the store happen under the script lock, in a
durable place: a hidden **Writes** tab (`rid | action | BookID | who | when`),
trimmed to the last few weeks. That tab is also the change log (F5).

### S6 — P1 [S] Deploy credentials

**Done in #48** for what the repository can do: actions pinned to commits, and the README says plainly why a separate Google account matters and how to move to one. The owner deploys with their main account (Dec 2026): moving is theirs to do.

`CLASPRC_JSON` (`deploy.yml`) is the OAuth token of the account that ran
`clasp login`, most likely the owner's personal Google account. Anyone who can
push to `main` runs code as that account, with its Drive scope.

**Done when:** the README recommends, as the default, a separate Google
account that owns only the sheet and the script.

### S7 — P2 [S] Housekeeping

- ~~`node_modules/` (188 files, 19 MB of Playwright) was committed in `6f0e44d`
  despite `.gitignore`~~ **Done in #44.**
- ~~The family's first names, drawn faces and room names are public~~
  **Done in #50:** faces in the Settings tab's Face column, sent only with
  the library; invented names and shelves in the code, demo, tests and
  screenshots. The git history keeps the old ones (no rewrite, owner's choice).
- ~~The iOS Shortcut's `WEBAPP_SECRET` travels inside the Shortcut: say so in
  `docs/shortcut-da-comprare.md`~~: it already did ("The secret travels with
  it, so send it only to family").

**Done well already (keep it):** the Amazon fetch allows only Amazon's hosts
and checks every redirect hop (`wishlist.gs:214-262`); every value put into
HTML goes through `esc`; cover links must be `https:`; uploads are checked for
type and size (`covers.gs:406-408`).

---

## 2. Backend and data

### B1 — P1 [M] Every write re-reads the whole spreadsheet

`_bookResponse_` → `_bookAt_` (`api.gs:356-367`) calls `readsByBook_`,
`toReadByBook_`, `readingByBook_` and `toReadOrder_`: ReadLog read twice and
ToRead read twice, in full, for every write, on top of the Books sheet and the
Settings tab (`openLibrary_`). `handleUpdateBook` writes one cell per call;
`_deleteFromLog_` deletes one row per call. This is why the script takes
seconds, and why the app needed a second implementation of the rules to look
instant (M2).

**Done when:** each request reads each tab at most once (pass the read
values down), patches write a row with one `setValues`, log deletions are
batched. Measure before/after with the harness or the Executions page.

### B2 — P0 [S] Check the daily trigger quota

**Done in #46.**

Consumer (gmail.com) accounts get **90 minutes a day of total trigger
runtime**. `runEnrichmentBatch` runs every minute (`enrich.gs:34`), 1,440
times a day, opening the spreadsheet and reading Books and ToReview each time;
`backfillBooks` runs every 10 minutes for up to 4 minutes while it has work
(`covers.gs:302`). Past the quota every trigger stops for the rest of the day,
silently.

**Done when:** the owner has checked Apps Script → Executions for
"Service using too much computer time"; enrichment runs every 15 minutes plus
an installable `onChange` trigger for rows typed by hand (the app's own writes
already enrich inline); the README states the quota.

**What the Executions page showed (Dec 15):** runs every minute averaging
5.3 s, about 128 minutes a day, but no "too much computer time" error in
7 days (the owner's account may have a higher limit). About 40 runs failed
in 7 days, almost all after hanging ~480 s with "We're sorry, a server error
occurred", 4–6 a day; each holds the lock while it hangs. `tidyAuthors`, run
from the editor on Dec 14, timed out at 6 minutes and may have stopped
partway: run it again. UrlFetchApp has no timeout option, so a hang can't
be cut short; running less often makes them rarer.

### B3 — P1 [S] Removing a book erases everyone's reading history

**Partly done in #49:** the second tap of Rimuovi says whose reads and Da leggere would go. Archiving instead (F1) is next on the roadmap.

`handleDeleteBook` (`api.gs:528-546`) also deletes every ReadLog and ToRead
row of that BookID. Giving a book away deletes the record that people read
it. There is no undo.

**Done when:** see F1 (archive instead of delete). Delete stays for real
mistakes (a wrong scan) and asks with the number of reads it would erase.

### B4 — P1 [S] Loan history is hidden

Returned loans stay in the Loans sheet, but `parseLoans` (`api.gs:283-293`)
drops them; the borrower suggestions (`js/app.js` lend form, `known`) only
know people with an open loan. See F2.

### B5 — P2 [S] Smaller bugs

- ~~The copies stepper sends an absolute value: two people pressing + at once
  lose one~~ **Done in #49** (`addCopies` with a delta).
- ~~`handleReturnBook` appends a new Books row with only a title when the
  loan's book can't be found~~: intended and documented (a lent title never
  catalogued gets a row on return), and the app refuses to remove a book on
  loan. Left as is.
- `localScript` doesn't apply `tidyTitle_` / `tidyAuthor_`, so a title shows
  untidy until the sheet answers, then changes. Cosmetic; it belongs with M2
  (one source for the rules) rather than a third copy of them.
- ~~`waitingFor` matches by title~~ **Done in #49:** by BookID, by title only
  for a book added offline.
- Found on the way, **done in #49:** a change the script doesn't know yet
  (the app deployed a minute before the script) was dropped as refused; it
  now waits on the phone. Part of M3's mismatch problem.

---

## 3. Maintainability

### M1 — P1 [M] `js/app.js` is too dense to review

2,489 lines; 212 lines over 160 characters, 41 over 300, the longest 793;
module-level mutable state (`S`, `D`); screens built as long template strings.
No linter, formatter or type checking.

**Done when:** Prettier (print width 120) and ESLint with a small config run
in CI; `app.js` is split by screen (`libreria.js`, `io.js`, `prestiti.js`,
`famiglia.js`, `detail.js`, `add.js`, `check.js`) behind the same state
module; JSDoc types on the compact book format in `api.js`. One mechanical PR
for formatting, then separate PRs for the split, so the diffs stay reviewable.

### M2 — P1 [M] The same rules live in two or three places

- Every write rule in `api.gs` has a copy in `localScript` (`js/api.js:374-556`),
  used for the demo and for the instant preview.
- The cover pipeline exists in `js/covers.js` and `apps-script/covers.gs`.
- The family list is in `js/family.js`, `api.gs:622` (`FAMILY_MEMBERS`),
  `sw.js` (`SHELL`), the iOS Shortcut and the README; SUBJECTS and FORMATS
  are in two places each.

**Done when:** a parity test runs every action of `localScript` and of the
real `.gs` code (through the harness) on the same library and compares the
resulting books; the family/shelf/subject defaults have one source; `sw.js`
caches whatever faces the Settings tab lists instead of a fixed list.

### M3 — P2 [S] "Nothing to build" now costs

The service worker cache name is bumped by hand (`sw.js` `libreria-v32`) and
its file list is hand-kept. The network-first fallback works per file, so a
phone can run a new `app.js` with an old `api.js`. GitHub Pages and the Apps
Script deploy separately, with nothing checking they match.

**Done when:** a tiny script (run in CI before Pages publishes, or a
pre-commit hook) stamps a version into `sw.js` and the files list; the app
sends its version with each request and the script answers `upgrade` if it is
too old.

### M4 — P2 [S] Docs by audience

README (31 KB) and FEATURES (25 KB) mix family instructions, admin setup and
developer notes. Split into `docs/famiglia.md` (Italian, how to use it),
`docs/setup.md` (owner), and a short README.

### M5 — P2 [S] Tests for the app's own logic

Client logic has no unit tests: sorting (`titleKey`, `surname`), search,
`knownAuthor` / `editDistance`, `statusOf`, the shelf check. Add
`tests/app-logic.test.js` importing the pure functions (they need moving out
of `app.js`, see M1).

---

## 4. UI and UX

Screenshots: `?demo` at 390×844 unless stated.

- **U1 — P1 [S]** On Libreria the first book starts halfway down the screen
  (73% on a 320×640 phone): large title, count, search, view switch, sort,
  Filtri, notice and the "libri da completare" card all come first. Move
  "da completare" into a badge on ⋯ (or a small row under the grid's first
  line), and tighten the toolbar.
- **U2 — P1 [S]** Accessibility (axe-core): secondary text `#86868a` on white
  is 3.62:1 and `#818187` on `#f2f2f7` is 3.47:1, below the 4.5:1 minimum
  (about 70 elements on Libreria). Every font size is in `px`, so the
  iPhone's text-size setting does nothing: use `rem` and
  `font: -apple-system-body` as the root. 62 book cells have an `aria-label`
  that doesn't contain their visible text.
- **U3 — P2 [S]** A book's status card says "Cubotti · Soggiorno" while the
  Scaffale row below says "Cubotti - soggiorno" (`infoHTML` uses the raw key).
  Use `shelfShort` in both.
- **U4 — P2 [S]** The lock screen shows the tab bar, + and ⋯ (every tab shows
  the same lock page), and a stray small "I miei libri" title above
  "Libreria di casa": `renderLocked` returns before the title observer runs.
  Hide the chrome while locked and clear the bar title.
- **U5 — P2 [S]** Famiglia: a person with no activity reads
  "Nessun libro fuori posto". Say "Ancora niente" or similar.
- **U6 — P2 [M]** On a computer the layout is a stretched phone: the floating
  tab bar covers the grid, the A–Z index sits at the window's edge far from
  the books, the book sheet's left half is mostly empty. A sidebar for the
  tabs above ~1000 px, the index next to the grid.
- **U7 — P1 [M]** No undo anywhere; destructive actions use "tap again". Every
  write already shows at once, so an **Annulla** toast that sends the inverse
  change is cheap. See F4.
- **U8 — P2 [S]** Eight seconds after opening, every phone searches for up to
  60 missing covers, 5 image probes each, over mobile data
  (`backgroundCovers`, `js/covers.js` `searchMissing`), repeating the
  server's backfill. Skip it on `navigator.connection.saveData` or cellular,
  or drop it and rely on the backfill.

---

## 5. Features to build next (value first)

- **F1 — [S] "Non è più nostro"** (regalato, venduto, perso) instead of
  deleting: the row stays, out of Libreria and the counts, with its reads.
  Filter "Non più in casa" to see them.
- **F2 — [S] Loan history and borrower pages**: send returned loans
  (`parseLoans`), show "Prestiti passati" on a book's page and a page per
  borrower ("Cosa ha avuto Sara B."); suggestions from every past borrower.
- **F3 — [S] Reminders**: a weekly email (MailApp, 100 recipients/day on a
  consumer account) or Telegram message with overdue loans; a **Sollecita**
  button on an overdue loan that opens WhatsApp (`https://wa.me/?text=…`)
  with a ready-made message.
- **F4 — [M] Undo** for every change (U7).
- **F5 — [S] Change log**: who changed what, from the Writes tab (S5); a
  "Modifiche recenti" list in ⋯.
- **F6 — [M] Per-device keys** (S3 step 3).
- **F7 — [S] A rating or a one-line note** with "Letto"; **Consiglia a…** puts
  a book on another person's Da leggere with who suggested it.
- **F8 — [S] Missing volumes** in a series ("hai 1, 2 e 4: manca il 3"), and
  "ce l'abbiamo in un'altra edizione" when scanning or adding a wish (same
  work, different ISBN).
- **F9 — [S] A real backup**: a weekly JSON copy into a Drive folder by a
  trigger. Version history doesn't help if the sheet or the account is lost.

## 6. Stop or drop

- Shared-element tab transitions: polish while F1–F3 are missing. It stays
  at the bottom of Later in the roadmap, after everything here.
- ~~Perspective correction for cover photos~~: kept. The owner wants
  photos of skewed covers to come out straight. **Done in #45.**
- `icons/proposals/` (designs not chosen): move to a branch or delete.
- Reading Amazon product pages with a browser User-Agent
  (`wishlist.gs:271`): fragile, against Amazon's terms. Keep ASIN parsing and
  the shared-text title; drop the page fetch.
- The browser-side cover search (U8), once the backfill is reliable.

## Status

| Item | Status |
|---|---|
| S1 Drive trash | Done in #44 |
| S2 formulas and dates | Done in #44 |
| S3 step 1, key out of URLs | Done in #44 |
| S4 waiting changes survive a new key | Done in #44 |
| S7 `node_modules` | Done in #44 |
| B2 trigger quota | Done in #46 (checked on the Executions page; see B2) |
| Perspective correction for cover photos | Done in #45 (kept, not dropped) |
| S6 deploy account, S3 step 2 `integrity` | Done in #48 (moving accounts: the owner's) |
| S5 duplicate-write race, B5 copies and waiting mark | Done in #49 |
| B3 removing erases reads | Warning in #49; F1 next |
| S7 family names and faces public | Done in #50 (history not rewritten) |
| Everything else | Open: see the roadmap in FEATURES.md |
