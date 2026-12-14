# Features and decisions

What the app does today, the rules it follows, and what could come next.
The README explains how to set things up; this file is the backlog.

## Shipped

### The app (redesign, Apple Books style)

- Four tabs (Io, Libreria, Prestiti, Famiglia) in a floating Liquid Glass tab bar, plus a search button; ⋯ and + as glass toolbar buttons; light and dark; respects Reduce Motion, Reduce Transparency and Increase Contrast.
- Libreria: grid of covers or list; search across title, author, series, ISBN, publisher, subjects, shelf, notes; segmented filter Tutti / In casa / Fuori posto; pull-downs for shelf and language; sort by title (articles ignored), author (surname, then series order), date added, or shelf (with sections); A–Z index for title and author sorts.
- Book page: shared-element cover animation, blurred-cover backdrop, drag down to close on phones; status card (loan > held > on the shelf); take / put back (asks the shelf) / lend (borrower, return date, notes) / return (asks the shelf) / read; copies stepper; move shelf; copy on another shelf; change cover; edit; remove (refused while on loan); strips with the rest of the series and other books by the author.
- Io ("I miei libri"): pills (in lettura, da leggere, con te, prestati); Sto leggendo cards (cover, "da N giorni", where it is, Finito / Smetto) or, when none, the next of Da leggere with "Inizio a leggerlo"; the year card (books finished this year, a bar per month, all-time count); Da leggere strip; In giro strip (lent, late first, then in hand); Letti with a 2026 / Sempre switch (grouped by year); recently added; series (tap for the volumes in order).
- Book page: Da leggere / Sto leggendo / Letto toggles with a line saying since when.
- Sto leggendo = ReadLog rows with Started and no Finished (`setReading` with a start date, which can be moved back; `on: false` removes that row). Starting removes the book from that person's ToRead; `setRead` closes the open row with the finish date (else adds a Finished-only row); undoing Letto removes the finished rows and keeps a re-read in progress. JSON `rn`.
- Prestiti: every open loan, overdue first with "in ritardo di N giorni", filter by lender, notes; Nuovo prestito picks a book and opens its lend form.
- Famiglia: each person's counts and a sheet with their books; totals (titles, copies, authors, series); books per shelf, tapping through to Libreria.
- Adding: shelf first, then continuous camera scanning (BarcodeDetector or ZXing), a photo of the back cover, a typed or dictated ISBN (catalogue lookup → review form), or a manual form with live cover preview and cover picker. Duplicates show every shelf with a copies stepper and "una copia anche qui".
- Covers everywhere: real covers when known (bottom-aligned at their own aspect ratio), cloth-bound drawn covers otherwise; background search from the browser, saved to the sheet.
- Connection link (`#connect=`) instead of a token in the source. The library is private: reading needs the token too (POST `books`; GET `books`/`stats` refuse without it); a device without it sees only "Collega questo dispositivo" and the demo, keeps no copy, and disconnecting deletes its copy.
- Offline: last copy in localStorage (connected devices only); network-first service worker that falls back to the saved files after 2.5 s on a slow connection.
- Demo on an invented library (`data/demo/`, `scripts/make_demo.py`). No nightly copy (the sheet's version history is the backup). Apps Script deployed by `.github/workflows/deploy.yml` (clasp) on merge.
- Covers: sharp-first (≥ 300 px wide beats an earlier thumbnail); Apple Books search for books without ISBN; `upgradeCovers` (one-time, from the editor) replaces dead and blurry ones in one pass (blurry only by the same ISBN).
- Speed: Open Library covers (≈2 s each through archive.org) are kept by the service worker after the first load; each cover's shape is remembered so frames don't jump; a refresh that brings nothing new doesn't redraw; a cover link that answers 404 is replaced (or cleared for the backfill); the automatic cover search waits until the screen's covers have loaded.
- Home-screen icon in the iOS 26 Liquid Glass style, "Elle + ramo": a glass book on a lit glass shelf with the branch from the stairs leaning over it, on the wall's terracotta. The other designs considered are in `icons/proposals/`. Android shortcuts Aggiungi / Cerca; `?demo` mode on the bundled data.

### The script

- Every write is addressed by row **and** title: the row the app saw is used if its title still matches, otherwise the first row with that title. Writes answer with the updated book, so the app never guesses.
- New actions: `updateBook` (a new title is carried over to Loans), `deleteBook`, `setCover`; `addBook` takes series and notes; `addCopyToShelf` works without an ISBN; `lookup` (GET, token-gated) for the typed-ISBN flow.
- `covers.gs`: one cover search for every path (scanner, enrichment, iOS Shortcut, lookup) and a backfill that walks the sheet, then pauses a week (now every 10 minutes, covers and subjects, see below).
- `parseBooks` and `scripts/sync.py` produce the same format (row number and date added included); `tests/` checks both against each other.
- `showConnectLink` (sheet menu) and `rotateWriteToken`.
- Kept as is: the enrichment trigger and the ToReview sweep.

### Covers, subjects, BookIDs, reading log

- Covers from IBS/laFeltrinelli first (Italian ISBNs), then Open Library, Google Books, Amazon, Libraccio; every image measured, placeholders rejected (square "Copertina in arrivo", 1×1, Google's 128×170). Same sources in the script and the browser; a new book arrives with its cover.
- Subjects: 25 Dewey-based subjects (the Settings tab; `subjects.gs` for the guessing), from SBN's Dewey number, then subject headings / Open Library / Google categories; chips on the book page and in the forms, an Argomento filter with "Da classificare".
- BookID column; writes find a book by BookID first; loans store the BookID.
- ReadLog sheet (BookID, Reader, Started, Finished): "Sto leggendo" asks the day you started, "Letto" the day you finished; Io shows "Letti nel 2026" and the rest; Famiglia counts this year's reads.
- Digital books: Books column Format (Kindle, Apple Books, eBook, Audiolibro; `f` in the JSON). Digital only = a format and no shelf: status "Su Kindle", no take/lend/copies, "In casa" leaves it out, Copie counts paper only; Scaffale filter, sort by shelf and Famiglia have a group per format. Add with Scaffale → Digitale in the + sheet (the scanner is off for it); a known ISBN gets the format added instead of a paper copy.
- ToRead sheet (BookID, Reader, Added): "Aggiungi a Da leggere" on a book's page; marking it read takes it off (`setToRead`, `setRead`). "Importa letture" brings reads, Da leggere and digital books from the sheet's private **Import** tab (a CSV of Goodreads/Bookshelf/Kindle/Apple Books exports matched to BookIDs).
- One backfill every 10 minutes for covers, subjects and BookIDs.
- `prepareSheet`: the sheet becomes a database only (no formulas, colours, summary tabs). HomeLibrary_v2.gs, EnrichISBNBooks_v2.gs, Code_v2.gs replaced by `sheet.gs`; the iOS Shortcut runs the app's scan path.
- Io: one face, beside the title "I miei libri"; no face in the top bar.
- "Libri da completare" in Libreria: the ToReview rows (scanned ISBNs no catalogue knows) open the manual form with ISBN and shelf filled in; adding the book removes the row, "togli dalla lista" drops a wrong scan (`dismissReview`).

- Sheet dropdowns kept for manual entry (`setupDropdowns`, menu Rifai i menu a tendina): shelves, languages, family, subjects, review status, date pickers; off-list values only warn. Rifai i menu a tendina only adds dropdowns where a column has none: an existing one (Chip, multiple selections) is left as it is, and values it lacks are listed to add by hand (Apps Script can't set the Chip style). Multiple subjects need the Chip display style, set by hand.
- Fraunces (Google Fonts, kept offline by the service worker) for titles, authors, section headings and big numbers; buttons, menus and descriptions stay in the system font.
- Io › Letti: Ultimi 12 mesi / Sempre (was this year / Sempre).
- Da leggere in your own order: hold a cover (drag with the mouse) and move it along the strip. Saved as ToRead's **Priority** column (1 first, per person; `setToReadOrder`, JSON `tp`); books without a number come after, oldest first, and a book taken off and put back goes to the end. "Il prossimo della tua lista" follows the order.
- Libreria: a grey frame around the cover instead of "Ce l'hai tu": dark for books you have, light for books you've read (grid and list).
- Header aliases: the cover column may be named Cover URL, Cover, Cover image or Copertina.
- Books lent to us (read, not ours): Format **Da altri** and no shelf, who lent it in a **BorrowedFrom** column (`bf` in the JSON, added the first time one arrives). Add with + → Scaffale → Da altri (scan one barcode, type the ISBN or by hand: the scanner reads one code and opens the form, as it now does for Kindle, Apple Books…), then "Prestato da" and, for you, Letto (with the day) / Sto leggendo / Da leggere; an ISBN we already have only gets the reading. They count as reads (Io, Famiglia, the year card) but not in the library: hidden in Libreria unless the Scaffale filter picks Da altri or you search, out of Titoli, Copie, In casa, Aggiunti di recente and the Nuovo prestito picker; no take or lend. "L'abbiamo comprato" on its page (or scanning its ISBN onto a shelf, or ticking a digital format) makes it ours: Da altri and BorrowedFrom go, with one paper copy (also fixed for digital books: their first shelf used to count two).
- Review fixes: enrichment re-finds rows by ISBN under the script lock before writing; BookIDs never reused (`BOOKID_MAX`); a gone BookID never matches by title; `fetchAll` falls back per URL.
- Da comprare, the family's wishlist: a **Wishlist** sheet (WishID, Title, Author, ISBN, Cover URL, Link, RequestedBy, Added, Notes), one shared list where each book says who asked for it. Add from + → "Un libro che vorremmo": paste an Amazon link (amzn.eu short links too; pasting one in the ISBN field works as well), type an ISBN, or search by title and author (Google Books and Open Library). Amazon has no free API, so the script reads the link's ASIN (for a printed book, its ISBN-10) and the usual catalogues fill in the rest; a Kindle-only ASIN tries the product page and otherwise opens the form with the link kept (`amazon` lookup, `saveWish`, `removeWish`). Shown as a strip in Io (yours first), in Famiglia (Da comprare, grouped by person) and on each person's page (Vorrebbe). A wish opens on Amazon (or an Amazon search when there's no link), and "L'abbiamo comprato" opens the add form: once the book is in Books, by that form or by scanning its ISBN onto a shelf, it leaves the list.
- Share → Da comprare: an iOS Shortcut in the share sheet sends the shared Amazon link and who wants it to the script (`action: 'wish'` with the Shortcut's secret), which adds the wish as the app would and answers with a notification. When the product page won't answer, the title and author come from the words Amazon shares before the link (`titleFromShared_`, also for a link pasted in the app); with none, "Da Amazon (ASIN)" with the link kept, and sharing the same link again with a title fills that row in. Recipe in the README.
- Io: the counts under "I miei libri" (in lettura, da leggere, con te, prestati) are one strip of equal columns, number over label, instead of pills that wrapped onto a second line on phones. Each still jumps to its section.
- Hovering a cover (on a computer) makes it slightly bigger from its centre, frames included, instead of lifting it 3px. In a scrolling strip, which clips vertically too, the lift cut off the top; strips now also leave 10px above and below for it.
- One place for shelves, family and subjects: the sheet's **Settings** tab (`Shelf | Short name | Room`, `Family`, `Subject`), made from the old lists by 📚 Libreria → Impostazioni. The script loads it at every entry point (`openLibrary_`, `settings.gs`) into the same arrays it always used, and the app gets it with the library (`settings`, `applySettings` in `js/family.js`). No tab, or an empty column: the lists in the code. `sync.py` orders readers by it too. A new person gets an initial for a face.
- Changes made offline: a write that gets no answer (no network, or the script too slow) is kept on the device (`hl.outbox`) and shown at once, as `localScript()` in `js/api.js` (the demo's stand-in for the script, now shared) says the script would do it; scans wait without a guess. They're sent in order when the connection is back, the app comes to the front, or every 30 s; a refresh sends them first so the fresh copy has them. A book, wish or loan made offline has a `tmp:` id until the sheet gives the real one, which the queued writes after it get. Every write has a `rid`, and the script answers one it has already done (6 h, CacheService) with the same answer, so a resend never adds a second copy or loan. Refused ones are dropped and named in a toast.
- A test for the app itself: `tests/app.browser.js` (Playwright, `npm run test:app`, its own CI job). On `?demo`: open a book, lend it, return it, mark it read. Against the real `.gs` code through the harness: offline read + lend + a book added and read, then back online, everything in the sheet with real BookIDs.

- Authors are "Nome Cognome, Nome Cognome" (`tidyAuthor_`): SBN's dates and roles in angle brackets go before the name is turned round ("Eco, Umberto <1932-2016>" was "Umberto <1932-2016> Eco"), initials get a space ("J. K. Rowling"), popes are "Papa Benedetto XVI", two people run together are split. Applied to new rows, edits, lookups and wishes; `tidyAuthors` (from the editor, and in `prepareSheet`) fixed the old ones and gives each person the spelling most of their books use, initials and a full name included ("Tui T." → "T. T. Sutherland") when no other full name shares them.
- Author page: the names under a book's title, one button each, open the author's page: every book of theirs (co-written ones too, "con …"), who has read how many, Da comprare by them, who they wrote with, and a search in Libreria. "Altri di …" on a book's page is per person (each of the first two authors), with Vedi tutti. One person = the same letters, accents, dots and spaces aside.
- The author field (add, edit, Da comprare) suggests the names in the library as you type, and under it "Nella libreria è scritto **J. K. Rowling**. Usa questo" for a name written another way: the same letters, initials of a full name, or a typo in a long enough name ("Italo Calvno").
- Libri da completare also lists our books without an author: tap one to write it, or "Nessun autore" (canzonieri, Bibbie, dizionari) writes AA.VV. and takes it off.
- Subjects for books the catalogues had nothing for, ISBN or not: SBN searched by title and author's surname, the Dewey class most of the other editions with the same title and author carry (a film or theatre programme of the same name is outvoted); still nothing, the subjects most of the author's books in the sheet have (two at least). The backfill now tries every unclassified book, ISBN or not. On a sample of 40 unclassified books: 21 found.
- Shelf check: ⋯ → Scaffali → Controlla uno scaffale. Pick a shelf and scan what's on it; then a report: Di un altro scaffale (Spostalo qui, or Mettilo qui for a digital-only book), Non in libreria (Aggiungilo qui opens the add form on that shelf), Mancano, Senza codice a barre (tick C'è by eye), Fuori casa o in mano a qualcuno. Kept on the device (`hl.check`) until Finito, so a long shelf can be done in several goes.

## Rules we settled on

- **One row per book, several shelves.** Library lists the book's shelves ("A, B"); Copies is the total and never fewer than the shelves (the script, the app and `onEdit` all raise it). Lending or holding never changes Library; moving a copy, putting it back elsewhere (a spare copy goes there, otherwise the copy from the loan's shelf or the first shelf moves) or "Togli la copia da uno scaffale" does. Returning a loan to a shelf also clears Held By.
- **Same book** = same ISBN, or no ISBN and the same title and author. Another edition is another book. "Unisci i doppioni" merges the old one-row-per-shelf duplicates and lists the doubtful ones.
- **Titles** are "Titolo. Sottotitolo" (`tidyTitle_`): applied to new rows, edits and catalogue lookups; `tidyTitles` (one-time) fixed the old ones.
- **Loan beats hand:** a book on loan shows as lent even if someone at home is marked as holding it.
- **ToReview** only holds scanned ISBNs no catalogue knows. Found books go straight to Books; a confirmed miss is retried at most once a day, and the app lists it as "da completare" until someone types it in.
- **Reading** lives in ReadLog, one row per reading (a re-read is a second row; the app shows the latest). Names are shown in family order: Papà, Mamma, Tommi, Vitto, Checco, Giachi, Gio, Ale (the Settings tab's Family column).
- **BookID** is permanent and never reused; a copy on another shelf is the same BookID.
- **Subjects**: at most three, only from the list; old free-text headings stay until the backfill or someone replaces them.
- **The write key is not a secret from the family**, only from the public: it travels in the connection link and lives on each device.

## Ideas

New ideas go here. Size: [S] an evening, [M] a few, [L] bigger.

| Idea | Notes |
|---|---|
| Cover photo from the phone [M] | Take a photo in Cambia copertina; Apps Script saves it to a Drive folder and writes its public link into the sheet. Fixes the ~190 books with no cover online. Later. |
| Shared-element transition between tabs | Currently a fade; View Transitions API where supported. Later. |
