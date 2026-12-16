<img src="icons/icon.svg" width="88" align="right" alt="">

# Libreria di casa

The family's books, on the phone, like Apple Books: every book with its cover, where it lives, who has it, who lent it to whom and who has read it. The data stays in our Google Sheet; the app is a static page on GitHub Pages that you add to the home screen. The interface is in Italian.

**App:** https://tommasoperitoree.github.io/home-library/ · **Try it without touching the sheet:** https://tommasoperitoree.github.io/home-library/?demo

![The library, a book's page and I miei libri on a phone](docs/phone.png)

## What it does

**Libreria** shows the whole catalogue as a grid of covers or as a list. Search by title, author, series, ISBN or shelf; filter by shelf, language, subject, and whether a book is at home or out of place; sort by title, author, date added or shelf, with an A–Z index along the edge.

**Every book has a page**, opened with the cover flying out of the grid. It says where the book lives and who has it, and from there you can take it, put it back (the app suggests its shelf), lend it with a return date, mark it read on the day you finished it, move it to another shelf, count copies, add a copy on another shelf or take one away, tag its subjects, change the cover, edit its details or remove it. Below are the other volumes of its series and other books by the same author.

**I miei libri** (the Io tab) is your own shelf. On top, what you're **reading now**: a card per book with its cover, how long you've been at it, where it is, and **Finito** / **Smetto**; when you're reading nothing, the head of your Da leggere list with **Inizio a leggerlo**. Then **your year**: how many books you finished, month by month, and how many in all. Then your **Da leggere** list (oldest first, with where to find each), **In giro** (what you lent, the late ones first, and what's in your hands), **Letti** (this year as a wall of covers, or every year with "Sempre"), the latest arrivals and the series we own. On a book's page three buttons say where it stands for you: **Da leggere**, **Sto leggendo**, **Letto** (tap again to undo). Starting a book takes it off Da leggere, finishing it (with the date) ends Sto leggendo; a book you've read can be on Sto leggendo again for a re-read. Tap your face next to the title to switch person. **Prestiti** lists every book that is out of the house, overdue ones first. **Famiglia** shows what each of us has, lent and read, plus totals and the books on each shelf.

**Adding books** takes a few seconds. Pick the shelf, then hold barcodes up to the camera one after another, or photograph the back cover, type the ISBN, or read it out loud. Title, author, publisher, year and language come from SBN (the Italian union catalogue), Open Library or Google Books, and the cover from the web. A book without an ISBN is typed in by hand, and the app still finds its cover by title and author. Scanning a book we already have shows every shelf it's on, with a counter for copies. Titles are written "Titolo. Sottotitolo" and authors "Nome Cognome" (without the catalogue's dates, "J. K." with a space, popes as "Papa Benedetto XVI"), whatever form the catalogue uses. An ISBN no catalogue knows waits at the top of Libreria, under "libri da completare", for someone to type in its title and author.

**Da comprare** is the family's wishlist: books we'd like to buy, each with who asked for it. Paste a link from Amazon (in the Amazon app: Share → Copy), type an ISBN, or search by title and author: title, author and cover are filled in, and the book opens on Amazon from its page. It shows in I miei libri (yours first), in Famiglia and on each person's page. When it arrives, "L'abbiamo comprato" puts it on a shelf and off the list; scanning its ISBN onto a shelf does the same.

**Changes never wait for the sheet.** Editing a book, adding one, changing its cover, lending, marking it read: the app shows it at once and sends it to the sheet in the background, in order (the sheet's script takes a few seconds to answer). If the sheet then says something different, the app takes its word.

**Offline**, changes aren't lost: marking a book read, lending it, adding one, reordering Da leggere, a scan… are shown at once and kept on the phone, with a note saying how many are waiting, and sent to the sheet in order as soon as the connection is back (or the next time the app opens). A book added offline gets its real BookID then, and the changes made to it after it follow. Each change carries an id, so one that reached the sheet just before the connection dropped is never done twice. If the sheet refuses one (the book was deleted meanwhile), the app says which.

**Controlla uno scaffale** (⋯ → Scaffali): scan the books on a shelf one after another, and the app says which of its books it didn't see, which ones belong on another shelf (one tap moves them here) and which codes aren't in the library at all (one tap adds them). A check can stop and go on later.

Tapping an **author** opens their page: every book of theirs we have, who has read them, the ones on Da comprare. When you type an author the app suggests the names already in the library, and tells you if the library writes that person another way ("Nella libreria è scritto J. K. Rowling").

**Covers and subjects** for the books already in the sheet are filled in automatically (see [Covers](#covers) and [Subjects](#subjects)). A book with no cover anywhere gets a cloth-bound one drawn from its title and author.

It works offline from the last copy it downloaded, follows light and dark mode, and installs like an app with its own icon.

![I miei libri on a computer, in dark mode](docs/desktop.png)

## How it works

```
Google Sheet ──► Apps Script web app (apps-script/) ──► the app (index.html, js/, css/)
                     ▲ deployed by GitHub Actions on merge     on GitHub Pages
```

The sheet is only the app's database: tabs **Books**, **Loans**, **ReadLog**, **ToRead**, **ToReview** and **Wishlist**, no formulas, colours or summary tabs (the app shows all of that). An Apps Script bound to the sheet answers the app: it reads the catalogue, writes changes, looks ISBNs up in the catalogues and finds covers and subjects. It also keeps serving the family's iOS Shortcut for scanning.

## Privacy

This repository is public; the library isn't. What the family owns, who has which book, who read what and the loans (with the names of people outside the family) live only in the Google Sheet, which is shared with the family alone.

- **Reading and writing both need a key** (`WRITE_TOKEN`), which never appears here: each device receives it once through a connection link (see step 3) and keeps it, with its last copy of the library. A device without it shows only "Collega questo dispositivo" and a link to the demo; disconnecting it deletes its copy.
- **The demo** (`?demo`) runs on an invented library, `data/demo/`, written by `scripts/make_demo.py`: well-known books on the family's shelves, made-up reads, loans and borrowers.
- **Imports** of reading history go into the sheet as an **Import** tab (see **Reads from other apps** below), never into a file here.
- `.gitignore` keeps `backup/`, `data/books.json`, `data/loans.json`, `imports/` and `Import*.csv` out of commits.

What is public: the code, the web app's URL (useless without the key) and the sheet's ID (it opens nothing: the sheet isn't shared publicly).

The family's names, faces and shelves are not: they live in the sheet's Settings tab (the faces in its Face column) and reach only connected devices, with the library. The names and shelves in the code, the demo and the tests are invented. (Older commits of this repository still show the real ones, and the faces: they were public until December 2026.)

```
index.html               the page
css/style.css            the look: iOS 26 style, Liquid Glass controls, light and dark
js/app.js                state and every screen
js/api.js                talking to the sheet, offline copy, demo mode
js/covers.js             drawn covers, and finding real ones on the web
js/scanner.js            barcodes from the camera or a photo
js/family.js             the languages, and invented shelves, family and subjects for the demo and a sheet without a Settings tab
js/ui.js                 helpers: menus, sheets, toasts, icons
sw.js, manifest.json     offline start and installation
icons/                   app icon (scripts/make_icon.py draws it)
apps-script/             the Apps Script project, one file per file
scripts/sync.py          a copy of the sheet as JSON, by hand (into backup/, ignored by git)
scripts/make_demo.py     the invented library the demo runs on (data/demo/)
scripts/make_icon.py     draws the app icon and the other designs
tests/                   tests for the Apps Script code (node --test)
```

## Setup

Done once, on a computer. The labels are those of Google's English interface; the sheet's menu is in Italian.

### 1. The script

Open the sheet → Extensions → Apps Script. The project needs one script file for each `.gs` file in [`apps-script/`](apps-script): `api.gs`, `covers.gs`, `subjects.gs`, `enrich.gs`, `sheet.gs`, `wishlist.gs`, `settings.gs`. Create any that are missing (+ → Script, same name) and paste the contents of each, replacing what's there. **Delete every other file** (⋮ next to its name → Delete): older versions had `HomeLibrary_v2.gs`, `EnrichISBNBooks_v2.gs`, `Code_v2.gs` and `one_off_series_mapping.gs`, and two files defining `onOpen` or `onEdit` would clash.

Then, from the function picker in the toolbar, run once:

- `rotateWriteToken`: creates the write key (`WRITE_TOKEN`). Google asks for authorisation the first time: "Advanced" → "Go to … (unsafe)" → "Allow"; the warning only means the script is ours and hasn't been reviewed by Google. (Skip it if the phones are already connected: it would disconnect them.)
- `prepareSheet`: turns the sheet into the app's database (see [The sheet](#the-sheet)). Safe to run again; undo with File → Version history.
- `installEnrichmentTrigger`: as soon as someone changes the sheet by hand, and every 15 minutes, books added with just an ISBN get their title, author and the rest, and rows typed by hand get a BookID. Books added from the app are filled in as they're added. A sheet set up with the old every-minute trigger is switched over by itself after the deploy. Why not every minute: on a free Google account all the triggers together get 90 minutes a day, and each run takes about 5 seconds just to open the spreadsheet, so every minute came to about two hours a day. To see how the triggers are doing: Apps Script → Executions.
- `authorizeCoverPhotos`: lets the script save cover photos taken with the app in a Drive folder of its own, "Libreria — copertine" (see [Covers](#covers)). Google asks for access to Drive. Run it again whenever Google asks for authorisation again.
- `installBackfill`: every 10 minutes, about 30 books without a cover or subjects get them (see [Covers](#covers)). It replaces the hourly `backfillCovers` trigger of the previous version, which it removes.

Optional, in Project Settings → Script Properties: `GOOGLE_BOOKS_API_KEY` (a free Books API key from the Google Cloud Console: Google Books refuses anonymous requests from Apps Script, and it's one of the sources for covers and subjects), and `WEBAPP_SECRET`, the value the iOS Shortcut sends.

### 2. Publish it as a web app

Deploy → New deployment → type "Web app", "Execute as: Me", "Who has access: Anyone". If a deployment already exists, use Deploy → Manage deployments → pencil → Version: "New version" instead, so the URL stays the same. The URL ends in `/exec` and is written in `js/api.js` (`DEFAULT_URL`).

"Anyone" means the URL answers without a Google sign-in, which would get in the way on the phones. Without the key it answers nothing but "unauthorized" (the iOS Shortcut has its own `WEBAPP_SECRET`).

From then on, merges to `main` deploy by themselves: see [Automatic deploys](#automatic-deploys).

### 3. Connect the phones

The sheet's menu, 📚 Libreria, has: Link per collegare l'app, Cerca copertine e argomenti mancanti, Rifai i menu a tendina, Unisci i doppioni, Importa letture. The one-time jobs (`prepareSheet`, `tidyTitles`, `tidyAuthors`, `upgradeCovers`, `cleanSubjects`) are no longer in the menu: run them from the Apps Script editor (select the function, ▶ Esegui) if ever needed.

Reload the sheet and choose 📚 Libreria → **Link per collegare l'app**. Open that link on every phone and computer in the house: the app connects itself and remembers it. On a phone that is already connected the same link is in ⋯ → Collegamento. The link holds the key, so send it only to people who live here. If it ever leaks, run `rotateWriteToken` again and send the new link: devices with the old one lose access (and their saved copy) until they open the new one; changes they had waiting to send stay on the phone and go as soon as the new link is opened.

To install the app: on an iPhone, open it in Safari → Share → Add to Home Screen. On Android, open it in Chrome → ⋮ → Install app (long-press the icon for "Aggiungi libri" and "Cerca"). On first use the app asks who you are; tap your face.

## Covers

Every way a book arrives looks for its cover straight away: the app's scanner and ISBN search, the manual form (from the browser, before saving), the enrichment trigger and the iOS Shortcut. A new book shows up with its cover, no waiting.

Sources by ISBN, best first: **IBS / laFeltrinelli** (the largest Italian catalogue, which has almost every Italian ISBN), Open Library, Google Books, Amazon and Libraccio. Without an ISBN, or with no hit: Google Books, Open Library and Apple Books searched by title and author, accepting a result only when title and author match. Every image is measured: a cover is book-shaped, which throws out the shops' square "Copertina in arrivo", Amazon's 1×1 pixel and Google's 128×170 "image not available"; and a sharp one (300 px wide or more) wins over a thumbnail from a source earlier in the list.

For the books already in the sheet two things fill the gaps:

- **The script**, every 10 minutes, walks the Books sheet and fills the cover column (and Subjects) for about 30 books at a time. When it has tried them all it waits a week before trying the misses again. 📚 Libreria → Cerca copertine e argomenti mancanti runs a batch right away. `upgradeCovers` (run from the editor; it was a one-time menu item) makes one pass that also checks the covers already there: a dead link is searched again, a blurry one (under 300 px wide) is swapped for a sharper cover of the same ISBN; a sharp cover, or a blurry one on a book without ISBN, is left alone.
- **The app**, a few seconds after it opens, searches from the browser for up to 60 books and saves what it finds. ⋯ → Copertine shows how many are missing and searches more at once.

If a wrong cover slips through, open the book → Cambia copertina, pick another or choose "Disegnata". You can also paste any image link into the cover column. It may be called **Cover URL** or **Cover** (also "Cover image" or "Copertina"): the script and `scripts/sync.py` accept all of them.

About 190 books have no cover anywhere online: songbooks, parish and association booklets, magazines, self-published books. For those, open the book → Cambia copertina → **Fotografa la copertina**: take a photo (or pick one from the library), drag the four corners onto the cover's corners (a magnifier shows what's under your finger), Fatto, then Usa. The app straightens it, so a cover photographed at an angle comes out flat, and shrinks it to about 1200 px on its long side and sends it to the script, which saves it in the Drive folder "Libreria — copertine", shares it as "anyone with the link can view" and writes its link (`https://lh3.googleusercontent.com/d/…`) into the cover column. A new photo, or another cover chosen for the book, moves the old photo to Drive's trash, unless another book still shows it. Only files in that folder are ever trashed: a cover link to any other Drive file is left alone. A photo is the cover for good: neither the app nor `upgradeCovers` ever searches over it. The photo needs a connection: it isn't kept on the phone to send later.

## Subjects

Every book can have up to three subjects from a fixed list of 25: Narrativa, Poesia, Teatro, Letteratura, Ragazzi, Fumetti, Bibbia, Spiritualità, Religione, Filosofia, Psicologia, Società e politica, Educazione e famiglia, Lingue, Scienze, Medicina e salute, Cucina, Tecnica, Arte, Musica e spettacolo, Sport e giochi, Storia, Geografia e viaggi, Biografie, Opere generali.

The list follows the **Dewey Decimal Classification**, the scheme Italian libraries use, cut down to what makes sense on a family's shelves: SBN (the national catalogue) gives each book it has classified a Dewey number, and `853.92 NARRATIVA ITALIANA` becomes Narrativa, `248.4` Spiritualità, `940.54…092` Storia and Biografie. Books SBN hasn't classified get theirs from words in their subject headings or in Open Library's subjects and Google Books' categories ("libri per ragazzi", "Juvenile Fiction"). Books the catalogues know nothing about by ISBN, or that have no ISBN, are searched in SBN by title and author: the class most of the other editions carry. Still nothing: the subjects most of the same author's books have, when there are two of them at least. The rest are tagged by hand: open the book → Argomenti → Aggiungi, or Libreria → Argomento → Da classificare to see them all. `cleanSubjects` (run from the editor) replaces any free text in the Subjects column (old catalogue headings, an author's name) with subjects from the list, or clears it when nothing matches; the backfill then classifies the cleared books. The list in use is the Settings tab's Subject column (see [The sheet](#the-sheet)); a subject added there can be picked in the app, but only the 25 above are ever guessed from a Dewey number or a heading.

## The sheet

`prepareSheet` (run once from the editor) makes the spreadsheet a plain database, once:

- **Books** gets a **BookID** column (`B0001`…): every book's permanent code, which loans and reads point at. Status, Active Loans and ReadBy go; "Scanned time" becomes **Added**.
- **ReadLog** (new): one row per reading, `BookID | Reader | Started | Finished`. A row with Started and no Finished is a book being read now (**Sto leggendo**); finishing it fills in Finished on the same row; a row with Finished only is a read whose start isn't known (the old ones, and imports). A re-read is a second row. Older ReadLogs get the Started column the first time someone starts a book. The names that were in ReadBy move here, without a date.
- **Settings** (📚 Libreria → Impostazioni makes it, once, from the lists the app used until then): three lists side by side, `Shelf | Short name | Room`, `Family | Face` and `Subject`. They are the lists the app and the scripts use: add a row for a new shelf (its short name is what the app shows; without one, "Armadio - ingresso" shows as "Armadio · Ingresso"), a new person (with their drawn face in Face as SVG markup, or a coloured initial without one; the faces that used to be files of the app were copied there once by the script) instead of a drawn face) or a subject; the order of the rows is the order in the app. The app picks them up at its next refresh. Renaming a shelf or a subject doesn't change the books that already have it: change those in Books too. Then Rifai i menu a tendina lists the values to add to the existing dropdowns. Without the tab, or with a column left empty, the lists in the code are used. The Share → Da comprare Shortcut has its own list of names: add a new person there too.
- **ToRead**: each person's Da leggere, `BookID | Reader | Added`. Created by the app the first time someone adds a book.
- **Loans** gets a BookID column, filled in by title.
- Colours, highlighting, hidden columns and banding go; the dropdowns are made again with the app's own lists (see below). The summary tabs (Authors, Libraries, Series Tracker, Stats, FamilyMembers, Books_BACKUP) are deleted, and Wishlist too if it's empty.

The sheet can still be edited by hand. Columns are found by their header, so they can be moved. Dropdowns help: Library (the shelves), Language, Held By and Reader (the family), Subjects (the 25 subjects), ReviewStatus, and date pickers on Added, Finished and the loan dates. A value off the list only gets a warning. 📚 Libreria → Rifai i menu a tendina adds them to columns that have none and leaves the existing ones alone, so chips and multiple selections stay; if an existing list lacks a value the app now uses (a new shelf, person or subject in the Settings tab, Da altri in Format), it tells you which, to add by hand in that rule. For more than one shelf or subject per book, open the Library rule and the Subjects rule once (Data → Data validation), set Display style to **Chip** and tick "Allow multiple selections": the option only works with chips, and Apps Script can't set either. Things worth knowing:

- **BookID** is given by the app and the scripts; a row typed by hand gets one as soon as the change is saved (within 15 minutes at the latest). Never change or reuse one.
- **One row per book** (per edition: a different ISBN is a different book). **Library** lists every shelf it's on, comma-separated (`Cubotti - soggiorno, Libreria - ingresso`); **Copies** is the total, and is never fewer than the shelves: adding a shelf, in the app or by hand in the sheet, raises it. Extra copies are on one of the shelves, no matter which. Lending or taking a book never changes Library; moving a copy, putting it back on another shelf or taking a copy away does. Shelf names, their short labels and rooms live in the Settings tab.
- **Duplicates** from before (a copy on another shelf used to be its own row, and some books were typed in twice): 📚 Libreria → **Unisci i doppioni** lists what it would do, then merges rows with the same ISBN (or no ISBN and the same title and author) into one, with their shelves and copies added up; loans and reads follow to the BookID that stays. Rows that only look alike (different titles under one ISBN, a row with no shelf, two people holding them) are listed for you to check by hand and left alone.
- **Text stays text.** What the app and the scripts write (titles, authors, notes, names, series numbers) is stored as typed: a value starting with `=` doesn't become a formula, and "3/4" doesn't become a date (the script writes it with Sheets' leading apostrophe).
- **Titles** are "Titolo. Sottotitolo". New books and edits are written that way; `tidyTitles` (run once from the editor) rewrote the old "Titolo : sottotitolo" ones, and loans follow.
- **Held By** is who has the book in hand at home; **Loans** is for books that left the house. A loan is open while **Date Returned** is empty.
- **Subjects** holds up to three names from the list, separated by commas.
- **Wishlist**: the books to buy, `WishID | Title | Author | ISBN | Cover URL | Link | RequestedBy | Added | Notes`, made by the app with the first wish (an older Wishlist keeps its columns and gets the missing ones). A row typed by hand needs only a Title. A book leaves the list when it reaches Books with its ISBN or from "L'abbiamo comprato".
- **ToReview** only holds scanned ISBNs no catalogue knows. The app shows them at the top of Libreria ("N libri da completare"): tap one, type title and author, and it moves to Books (or "togli dalla lista" for a wrong scan). In the sheet, filling in the title and setting ReviewStatus to "Pronto" does the same on the next run.

## The iOS Shortcut

The family's Shortcut (scan → POST with `secret`) keeps working unchanged: requests carrying `secret` go to `_routeShortcut` in `api.gs`, which now runs the same lookup as the app's scanner, so found books arrive with their cover and subjects. It still answers `{ ok, message }`; a book already in Books counts one more copy, on that shelf (added to its shelves if it wasn't there).

### Share → Da comprare

A second Shortcut puts a book on the wishlist straight from Amazon's share sheet, without opening the app. Build it once on each iPhone, in the Shortcuts app. The same steps in more detail, with what each error message means: [docs/shortcut-da-comprare.md](docs/shortcut-da-comprare.md). Duplicating the scanning Shortcut is quickest, since it already has the web app's address and the secret:

1. **Details (ⓘ):** turn on *Show in Share Sheet*, and accept only *URLs* and *Text*. Name it **Da comprare**.
2. **Input:** at the top, *Receive URLs and Text from Share Sheet*; *If there's no input:* **Get Clipboard**, so it also works from the Shortcuts widget after copying a link.
3. **Who:** a **List** with the names in the Settings tab's Family column, then `Per tutti`, then **Choose from List** with the prompt "Chi lo vorrebbe?". On a phone used by one person only, put a **Text** action with their name instead and skip the question.
4. **Get Contents of URL:** the web app's `/exec` address (the one the scanning Shortcut uses). Method **POST**, Request Body **JSON** with four Text fields:
   - `secret`: the same secret as the scanning Shortcut (WEBAPP_SECRET)
   - `action`: `wish`
   - `url`: *Shortcut Input*
   - `by`: *Chosen Item* (or the Text from step 3)
5. **Get Dictionary Value** `message` from *Contents of URL*, then **Show Notification** with it.

Then in the Amazon app: Share → Da comprare. The script reads the link and asks the catalogues. The notification says "✓ «Titolo» tra i libri da comprare", or that the book is already on the list or already in the library. Amazon's shared text (the title and then the link) is fine, because the script takes the link out of it. For a Kindle-only book whose page Amazon won't show the script, the title comes from that shared text ("Titolo eBook : Cognome, Nome: Amazon.it: Kindle Store"); with no title there either, the row is saved with its link as "Da Amazon (B0…)": fix it in the app (Da comprare → Modifica), or share the book again with its title, which fills it in. "Per tutti", or a name outside the family, leaves RequestedBy empty.

## Digital books and imports

**Digital books** (Kindle, Apple Books, eBook, Audiolibro) live in the same catalogue, in the Books column **Format**, which the script adds the first time one arrives. A book can be on a shelf and on Kindle at once; with a format and no shelf it is digital only: it shows "Su Kindle" instead of a shelf, has no paper copies to count and can't be taken or lent, but can be read and put on Da leggere. To add one: + → Scaffale → Digitale · Kindle (or Apple Books…), then type the ISBN or insert it by hand; or tick the format in a book's Modifica. The Scaffale filter and Famiglia list the digital ones per format. In the sheet, Format is a dropdown like Library; for several formats in one cell set its Display style to Chip with "Allow multiple selections" (Data → Data validation), as for Library.

**Books lent to us** (read, not ours) are rows with Format **Da altri** and no shelf; the **BorrowedFrom** column says who lent it. Add one with + → Scaffale → Da altri: scan its barcode, type the ISBN or insert it by hand, say who lent it and whether you've read it (and when), are reading it or want to. They count among each person's reads but not among the library's books: Libreria shows them only with Scaffale → Da altri or when you search. If we buy it, "L'abbiamo comprato" on its page (or scanning it onto a shelf) makes it ours. When you give it back, "L'abbiamo restituito" keeps it and its reads; nothing needs removing.

**Books no longer in the house** (given away, sold, lost): "Non è più nostro…" on a book's page writes the reason in a **Gone** column (added the first time) and takes away its shelves and copies. The row stays with everyone's reads and Da leggere; Libreria shows it only with Scaffale → Non più in casa or when you search. If it comes back, "È tornato" (or scanning it onto a shelf) puts it on a shelf again. "Rimuovi" is only for a book added by mistake: it also deletes its reads. Run **Rifai i menu a tendina** once to get a dropdown on Gone.

**Reads from other apps** (Goodreads, Bookshelf, StoryGraph, Kindle, Apple Books…): their exports are matched to the library's BookIDs once (by ISBN, then title and author, with the doubtful ones checked by hand) into a CSV with the columns `BookID, Reader, List, Date, Format, Replace, Title, Author, ISBN, Publisher, Year, Language`. One row is a read (`List` read, `Date` finished) or a Da leggere (`toread`), a house book we also own digitally (`BookID` and `Format`; `Replace` yes sets the formats outright), or a digital book not yet in the catalogue (`Title`, `Author`… and `Format`: added once, with its cover). The CSV goes into the sheet as a tab named **Import** (File → Import → Upload → "Insert new sheet(s)", then rename the tab), so it is as private as the rest of the sheet. 📚 Libreria → **Importa letture** reads that tab, shows what it would add (what's already there is skipped, so running it twice is harmless) and adds it; then the tab can be deleted. Covers for new books are searched for up to 2½ minutes; the rest come from "Cerca copertine e argomenti mancanti". The files used so far are kept outside the repository.

## Exporting a copy

The sheet keeps its own history (File → Version history), so there is no nightly copy. For a copy outside Google: `python3 scripts/sync.py --xlsx export.xlsx` on a file you downloaded (File → Download → Microsoft Excel) writes `backup/books.json`, `backup/loans.json` and `backup/wishlist.json`, in the format the script serves; `backup/` is ignored by git. Without `--xlsx` it downloads the sheet itself with a Google Cloud service account (`GOOGLE_SERVICE_ACCOUNT_JSON`).

## Updating

The app updates itself as soon as GitHub Pages publishes it. The script too, once automatic deploys are set up.

### Publishing the app

`.github/workflows/pages.yml` runs on every merge to `main`: it runs the script tests, builds the site with `scripts/stamp.mjs` (only the app's own files: the page, `js/`, `css/`, `icons/` and the demo library; not the script, tests or docs) and publishes it to GitHub Pages. Its version is the number of commits on `main`: it goes into the offline cache's name and file list in `sw.js` and into `js/version.js`, so nothing is bumped by hand. The script is stamped with the same number (`SCRIPT_VERSION`, by `deploy.yml`) and says it in every answer: an app older than the script shows "C'è una versione nuova dell'app" and reloads itself the next time it comes back to the screen. The repository's own copies say `libreria-dev` and `0`, for a local server and the tests.

Setup, once: Settings → Pages → Build and deployment → Source: **GitHub Actions**.

### Automatic deploys

`.github/workflows/deploy.yml` runs on every merge to `main` that changes `apps-script/` (and by hand from the Actions tab): it runs the tests, uploads the `.gs` files to the sheet's Apps Script project with [clasp](https://github.com/google/clasp), makes a new version and points the existing web app deployment at it, so the URL never changes. The menu and the triggers use the new code at once; the app, as soon as the deployment moves. It keeps the project's own settings file (`appsscript.json`) as it is in the editor, and stops without changing anything if the project holds a script file that isn't in `apps-script/` (an upload replaces the whole project).

Setup, once:

1. Turn on "Google Apps Script API" at <https://script.google.com/home/usersettings>.
2. On a computer: `npx @google/clasp@3.4.1 login`, signing in with a Google account (see **Which account** below). It writes `~/.clasprc.json`.
3. In this repository, Settings → Secrets and variables → Actions: the secret `CLASPRC_JSON` with the contents of that file; the variables `SCRIPT_ID` (Apps Script → Project Settings → Script ID) and `DEPLOYMENT_ID` (Deploy → Manage deployments → the web app's Deployment ID).

**Which account.** `CLASPRC_JSON` is a sign-in that can change the script, and the script runs as the sheet's owner with access to all of that account's Drive. So whoever gets hold of it (a leak of this GitHub account, or of the secret) can read and delete what is in that Drive. With your main Google account that means your mail attachments, photos and documents too. Safer, in order:

- **Best:** a Google account made only for the library, which owns the sheet, the script and the cover photo folder and nothing else. Moving there: share the sheet with the new account as editor, make it the owner (Share → the account → Transfer ownership), then sign in as it, run `installEnrichmentTrigger` and `installBackfill` (triggers belong to whoever installs them: remove the old ones from your main account with `uninstallEnrichmentTrigger` and `uninstallBackfill` first), deploy a new version of the web app as it (its URL stays the same), `clasp login` as it and replace the secret. The cover photos already taken stay in your Drive, where their links keep working.
- **At least:** keep two-step verification on both the GitHub and the Google account, and replace the secret (log in again) if this repository's settings or the secret could have been seen by anyone else.

The workflows use GitHub's actions pinned to a fixed commit (a tag can be moved to other code) and clasp at a fixed version. clasp's own dependencies still come from npm at deploy time, which is why the account behind the secret matters more than anything the workflow can do.

To go back to an earlier version: Deploy → Manage deployments → pencil → pick it; or revert the merge. Without the setup, paste the files into the editor and deploy a new version of the existing deployment (step 2), as before. If clasp's sign-in expires (a changed Google password, months without deploys), the job fails saying so: log in again and update the secret.

## Development

There is nothing to build, and the app has no dependencies. Serve the folder with any web server and open the demo:

```bash
python3 -m http.server 8000      # then http://localhost:8000/?demo
node --test                      # tests for the Apps Script code
npm install && npx playwright install chromium   # once, for the browser test
npm run test:app                 # the app in a headless browser
```

`npm run test:app` (`tests/app.browser.js`) opens the app on a phone-sized page and uses it like a person would: on `?demo`, open a book, lend it, return it and mark it read; then against the real script code (run by `tests/harness.js`) it goes offline, reads and lends a book and adds one, and checks that everything reaches the sheet once the connection is back. Without the downloaded Chromium it uses the Chrome installed on the computer. CI runs both on every pull request.

`?demo` runs the app on the invented library in `data/demo/` (`python3 scripts/make_demo.py` rewrites it, with dates relative to today) with an in-memory stand-in for the script: every action works and nothing is saved. Barcode reading uses the browser's `BarcodeDetector` where there is one and [ZXing](https://github.com/zxing-js/library) otherwise, loaded from jsDelivr only when needed and checked against the hash of the published 0.21.3 (`integrity`), so a changed file is refused; dictation uses the Web Speech API in Italian.

The look follows Apple's Human Interface Guidelines for iOS 26: system font and colours, inset grouped lists, large titles, sheets, a floating tab bar, and Liquid Glass only on controls that float over content. The design and the cover approach are adapted from [filmauri/libreria](https://github.com/filmauri/libreria). Book data comes from [SBN](https://opac.sbn.it), [Open Library](https://openlibrary.org) and [Google Books](https://books.google.com).
