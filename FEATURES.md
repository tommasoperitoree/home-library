# Features and decisions

What's left to do, what the app does today and how it got there, and the rules it follows.
[docs/setup.md](docs/setup.md) explains how to set things up and [docs/uso.md](docs/uso.md) how to use the app; this file is the roadmap and the record.
Each feature links to the pull requests that built it.

- [What's left, by topic](#whats-left-by-topic)
- [Timeline](#timeline)
- [At a glance](#at-a-glance)
- [Features](#features)
- [Rules we settled on](#rules-we-settled-on)
- [Decisions](#decisions)
- [How changes are made](#how-changes-are-made)

## What's left, by topic

Nothing here is in order: each item gets picked and decided one at a time.
Size: [S] an evening, [M] a few, [L] bigger. Codes (F1, U3, M2…) come from the December 2026 review (`docs/review.md`, removed in #51 and still in the git history). They're kept so older pull requests still make sense.
A new idea goes under its topic. A finished one leaves this list and becomes a line under [Features](#features).

### Books and reading

- **F7 A rating or a note with Letto; Consiglia a…** [S]. A one-line note or stars when finishing a book; **Consiglia a…** puts it on another person's Da leggere, saying who suggested it.
- **F8 Missing volumes** [S]. "Hai 1, 2 e 4: manca il 3" on a series. (Its other half, other editions, is done: [#81].)

### Loans

- **F3 Reminders for overdue loans** [S]. A weekly email (MailApp) or message listing the overdue loans, and a **Sollecita** button on an overdue loan that opens WhatsApp with a ready message.

### Undo and history

- **F5 Change log** [S]. Who changed what: a "Modifiche recenti" list in ⋯. Needs its own log tab; the duplicate-write guard (#49) uses the cache, not a tab.

### Screens and looks

- **U1 Books higher up on Libreria** [S]. On a 320×640 phone the first book starts 73% down the screen. "Libri da completare" could become a badge on ⋯, and the toolbar tighter.
- **U6 A computer layout** [M]. On a computer it's a stretched phone: a sidebar for the tabs above ~1000 px, the A–Z index next to the grid, a fuller book sheet.
- **Shared-element transitions between tabs**. A fade today; View Transitions where supported. Polish: after the rest.

### Security and data safety

- **S3 step 3 / F6 Per-device keys** [M]. Parked: only the family's phones have the link. If that changes: a Devices tab, a one-time pairing link per device, one row deleted = one device cut off.

### Speed of the script


### Code health

Nothing left from the December 2026 review.

## Timeline

- **27 Nov 2026, the first version** (#1–#8): the app writes to the sheet (add a book), lends, holds and returns, shows a book's details, scans with a shelf picked first, moves unknown ISBNs to ToReview, and has the Prestiti tab.
- **9 Dec, the redesign** (#9–#26): an Apple Books look with covers everywhere and glass controls; covers from IBS and the other catalogues; Dewey subjects, permanent BookIDs and the reading log; the sheet as a plain database with its dropdowns kept; several shelves per book; the app icon; Da leggere and Sto leggendo in a new Io tab; digital books and the Kindle / Apple Books imports; the private library behind the connection link, and automatic Apps Script deploys.
- **10 Dec** (#27–#31): Fraunces for titles and numbers, frames for books you have and have read; Letti by year; Da leggere in your own order; books lent to us.
- **11 Dec** (#32–#37): Da comprare, the family's wishlist, with the iOS Shortcut; the Settings tab for shelves, family and subjects; changes made offline wait on the phone; the first browser test.
- **14 Dec** (#38–#41): authors spelled one way, author pages, subjects by title, Controlla uno scaffale, AA.VV. for authorless books; changes shown at once while the sheet catches up, a faster Libreria, the new toolbar.
- **16 Dec** (#81): editions of one book linked into a work: one tile in Libreria, the editions on the book's page, reading counted per work, the scanner and the add form asking.
- **15 Dec** (#42–#50): the Filtri button and the A–Z gutter; cover photos from the phone, cropped by four corners and straightened; the review and its fixes: Drive trash, text kept as text in the sheet, the key out of URLs, waiting changes kept on a new key, enrichment every 15 minutes, ZXing checked by hash, writes done exactly once, copies that add up, and the family's names and faces out of the public code.
- **17 Dec** (#84–#86): a book's buttons as one group of tiles with icons, and its other actions as icon rows in three groups, two side by side on a wide sheet; buttons where words pointed somewhere, icons on the app's other actions.

## At a glance

| Topic | What it does | Built in |
|---|---|---|
| [Libreria](#libreria-browsing-and-search) | Grid or list, search, sorts, filters, A–Z index, books to complete | #9 #27 #41 #42 |
| [A book's page](#a-books-page) | Where it is, take / put back / lend / return / read, copies, series and author strips | #2 #3 #6 #9 #49 |
| [Adding books](#adding-books) | Shelf first, then scan, type, or a form; duplicates; checking a whole shelf | #1 #7 #15 #39 |
| [Reading](#reading-io-sto-leggendo-da-leggere-letti) | Io, Sto leggendo, Da leggere in your order, Letti by year, imports | #19 #23 #26 #28 |
| [Loans](#loans-prestiti) | Every open loan, overdue first; new loan | #2 #8 |
| [Famiglia](#famiglia) | Each person's counts and books; faces from the sheet | #4 #35 #50 |
| [Authors](#authors) | One spelling per person, author pages, suggestions while typing | #38 #39 #40 |
| [Digital and lent to us](#digital-books-and-books-lent-to-us) | Kindle, Apple Books, eBooks, audiobooks; books borrowed to read | #20 #21 #29 |
| [Da comprare](#da-comprare-the-wishlist) | The family's wishlist, from Amazon links, a search or the Share sheet | #32 #33 #37 |
| [Covers](#covers) | Real covers from five sources, drawn ones otherwise, photos from the phone | #9 #18 #43 #45 |
| [Subjects](#subjects) | 25 Dewey-based subjects, guessed from catalogues and titles | #10 #39 |
| [Speed, offline and sync](#speed-offline-and-sync) | Changes shown at once, sent in the background, kept offline | #36 #41 |
| [Privacy and connection](#privacy-and-connection) | Private library behind a connection link; demo on invented data | #24 #44 #48 #50 |
| [Look and feel](#look-and-feel) | Liquid Glass tab bar, light and dark, Fraunces, the icon | #9 #16 #27 |
| [The sheet and the script](#the-sheet-and-the-script) | Writes by BookID, done once; enrichment and backfill; Settings tab | #10 #35 #46 #49 |
| [Tests and deploys](#tests-and-deploys) | Script and browser tests; deploys on merge | #9 #24 #36 |

## Features

- [Libreria: browsing and search](#libreria-browsing-and-search)
- [A book's page](#a-books-page)
- [Adding books](#adding-books)
- [Reading: Io, Sto leggendo, Da leggere, Letti](#reading-io-sto-leggendo-da-leggere-letti)
- [Loans: Prestiti](#loans-prestiti)
- [Famiglia](#famiglia)
- [Authors](#authors)
- [Digital books and books lent to us](#digital-books-and-books-lent-to-us)
- [Da comprare: the wishlist](#da-comprare-the-wishlist)
- [Covers](#covers)
- [Subjects](#subjects)
- [Speed, offline and sync](#speed-offline-and-sync)
- [Privacy and connection](#privacy-and-connection)
- [Look and feel](#look-and-feel)
- [The sheet and the script](#the-sheet-and-the-script)
- [Tests and deploys](#tests-and-deploys)

### Libreria: browsing and search

- No text field is under 16px, whatever the text size in Settings: Safari on iPhone zooms in on one that is, and with pinching off there was no way back out. `maximum-scale=1` too. [#80]
- **🔍 finds anything**: one field, its results by kind. Libri first (title matches before author ones, 5 then "Vedi tutti i N in Libreria"), then Autori, Serie, Famiglia, Prestiti (who had our books), Da comprare and Argomenti (opens Libreria on it). A result goes back to the search with Indietro; an ISBN goes to its book, or offers to add it or put it in Da comprare; with nothing typed, the recent searches (Cancella forgets them). [#76]
- Grid of covers or list (the two-icon switch beside the field). **Filtra la libreria** narrows the grid by title, author, series, ISBN, publisher, subjects, shelf, notes. [#9] [#41] [#76]
- Sort by title (articles ignored), author (surname, then series order), date added, or shelf (with sections); the sort button shows the current order. [#9] [#41]
- Filters: Dove (Ovunque / In casa / Fuori posto), Scaffale, Lingua, Argomento (with "Da classificare"), and Azzera when any is on. On a computer they sit in one row after the sort; on a phone they fold into one **Filtri** button (with a count when some are on) that opens them on a row below. [#9] [#10] [#41] [#42]
- A–Z index for title and author sorts: tap or slide a finger along it. It stays still, between the top bar and the tab bar, in a right-hand gutter nothing else reaches (the search, the filters, open or not); on a short screen its letters shrink to fit. [#9] [#42]
- A grey frame around the cover instead of "Ce l'hai tu": dark for books you have, light for books you've read (grid and list). [#27]
- "Libri da completare": the ToReview rows (scanned ISBNs no catalogue knows) open the manual form with ISBN and shelf filled in; adding the book removes the row, "togli dalla lista" drops a wrong scan (`dismissReview`). Our books without an author are listed too: tap one to write it, or "Nessun autore" (canzonieri, Bibbie, dizionari) writes AA.VV. and takes it off. [#5] [#7] [#10] [#40]
- Hovering a cover (on a computer) makes it slightly bigger from its centre, frames included; scrolling strips leave 10px above and below for it. [#34]
- A drawn cover whose title has a word too long for one line (Frankenstein) gets a smaller title instead of a broken word. [#41]

### A book's page

- Shared-element cover animation, blurred-cover backdrop, drag down to close on phones. [#9]
- Status card (loan > held > on the shelf); take / put back (asks the shelf) / lend (borrower, return date, notes) / return (asks the shelf) / read. [#2] [#3] [#6] [#9]
- Copies stepper (it sends +1/−1, so two people pressing at once add up [#49]); move shelf; copy on another shelf; change cover; edit; remove (refused while on loan; the second tap says whose reads and Da leggere go with it [#49]). [#6] [#9] [#15]
- Da leggere / Sto leggendo / Letto toggles with a line saying since when. [#19] [#23]
- One group of tiles with icons: Da leggere / Sto leggendo / Letto (pressed when so), then the copy's Lo prendo io or Rimetti a posto ("di Mamma" for someone else's), Presta, Segna restituito, two or one to a row. Below the details, icon rows in three groups: Modifica i dati and the cover; Cambia scaffale and Nuova copia altrove; Non è più nostro… and Rimuovi. Each group two side by side when the sheet is wide enough (480 px, a container query). [#84]
- Strips with the rest of the series and other books by the author ("Altri di …" per person, with Vedi tutti). [#9] [#39]
- **Editions of one book (F8)**: each edition keeps its own row and BookID (ISBN, cover, publisher, year, shelves, copies, loans, holders); editions in the same language a person linked are one work (Books column **Edition Of**, `eo`: the main edition's BookID). Libreria shows a work once ("2 edizioni", " · 1 in prestito"; the main's cover; a filter or a search matches if any edition does; Titoli counts works, Copie every copy), and so do search, series, author pages and the Nuovo prestito picker. The book's page lists **Edizioni in casa** (cover, publisher, year, ISBN, shelves with copies, who has it or its loan, "Questa"); tapping one switches to it, and every action acts on that edition. Reading is per work: Letto, Sto leggendo and Da leggere show for the whole work, starting or finishing one takes the work off your Da leggere, undoing Letto takes away the reads of every edition, and Io, Famiglia and author pages count a work once. Linked by a person only: Libreria's "N libri forse in più edizioni" (Stessa opera: collegale / Sono libri diversi, kept in `EDITIONS_APART`), a scan ("Un'altra edizione di «…»?", `scanIsbn` status `otherEdition`), the add form, or Modifica → Altra edizione di… (Scollega da questa opera undoes it). A wish for a book we own says "Ce l'abbiamo già". Actions `linkEditions`, `unlinkEdition`, `keepApart`; the script keeps a work flat, refuses translations and books lent to us, and Rimuovi on the main makes the lowest BookID left the new one. [#81]

### Adding books

- Shelf first, then continuous camera scanning (BarcodeDetector or ZXing) with feedback on every scan, a photo of the back cover, a typed or dictated ISBN (catalogue lookup → review form), or a manual form with live cover preview and cover picker. [#1] [#7] [#9]
- Duplicates show every shelf with a copies stepper and "una copia anche qui". [#7] [#15]
- A new book arrives with its cover and, when the catalogues know it, its subjects. [#10]
- **A cover photo whatever the way in**: the add form has **Fotografala** beside Scegli la copertina (the same crop as Cambia copertina; the photo is sent once the book is on the sheet, and no web cover is searched for), and each book the continuous scanner adds has a **Copertina** button that opens the picker above the scanner. The crop step is one function for both (`cropInto`).
- **🔍 scans an ISBN**: a barcode button in the search field; a book of ours opens straight away, one we don't have shows Aggiungilo / Mettilo in Da comprare.
- A toast arriving while the last one fades out is no longer hidden by that fade.
- **Every book has a place**: the add form isn't sent without a shelf, a digital format, Da altri or **Ce l'ha qualcuno di casa?** (one family member, who then has it as with Lo prendo io: from the first shelf picked, or with none). The continuous scanner needs a shelf first (no more "Nessuno scaffale"). The "aggiunto" toast opens the book when tapped; a book with no shelf gets a shelf button beside it that opens its page on "In quale scaffale lo mettiamo?".
- Shelf check: ⋯ → Scaffali → Controlla uno scaffale. Pick a shelf and scan what's on it; then a report: Di un altro scaffale (Spostalo qui, or Mettilo qui for a digital-only book), Non in libreria (Aggiungilo qui opens the add form on that shelf), Mancano, Senza codice a barre (tick C'è by eye), Fuori casa o in mano a qualcuno. Kept on the device (`hl.check`) until Finito, so a long shelf can be done in several goes. [#39]
- **A quicker shelf check**: while scanning, a book from another shelf has **Spostalo qui** and an unknown code **Aggiungilo qui** (from the catalogues, at once, as the add scanner does; one no catalogue knows goes to Libri da completare with this shelf, a possible other edition is left for the form), so nothing waits for the end. The pill counts as it goes ("12/40"). The report has **Sposta tutti qui** and **Aggiungi tutti qui**, **Aggiungi** or **Controlla** (the form) per code, and **C'è** on a missing book whose barcode won't read. ⋯ → Scaffali counts the books ticked by hand too. A lent book (or one in a family member's hands) scanned on the shelf has **Restituito** (**Rimesso qui**): the loan closes, the copy goes on this shelf. Three sounds: one tone at its place, two rising tones for one to fix (another shelf, out and back), a low one for a code not in the library. **Finito** with misplaced or unknown books left says so first and finishes on a second tap.
- The shelf check (and 🔍's scan) also reads a code that isn't an ISBN when a book of ours carries it in its ISBN field (old books, magazines, a shop's code): it's matched by its digits, and the scanner then reads EAN-8, UPC, Code 128 and Code 39 too. A book with such a code counts as one with a barcode in the report.
- **Fix a book without leaving the scanner**: while adding or checking a shelf, a tap on a line about one of our books (added, already in the library, at its place, from another shelf…) opens its page; scanning waits, and picks up again once the page and any form it opened (Modifica i dati) are closed. The log's lines then show the books' new titles and covers.

### Reading: Io, Sto leggendo, Da leggere, Letti

- Io ("I miei libri"): the counts (in lettura, da leggere, con te, prestati) in one strip of equal columns, each jumping to its section; Sto leggendo cards (cover, "da N giorni", where it is, Finito / Smetto) or, when none, the next of Da leggere with "Inizio a leggerlo"; the year card (books finished this year, a bar per month, all-time count); Da leggere strip; In giro strip (lent, late first, then in hand); recently added. The series strip moved to Famiglia → Serie [#54]. [#23] [#26] [#34]
- **Copies per shelf**: the shelves say their copies ("Ingresso (2), Studio"); + and − ask which shelf when the book is on more than one (− says how many each has), and a copy put back on another shelf than the one it left moves there. Taking a copy, the shelf check and "Da dove lo prendi?" use the real counts. 📚 Libreria → Rifai i menu a tendina adds Held From and Copies Per Shelf when missing, and clears any menu Sheets copied onto the free text the app fills (BorrowedFrom, Copies Per Shelf). [#79]
- **Several copies, one each** (Held By "Mamma, Marco", Held From the shelf each came from). "Lo prendo io" asks *Da dove lo prendi?* when more than one shelf has a copy (or, with none left, takes one over from whoever has it); the book says "Mamma ha una copia" while another is on a shelf, "Ce l'avete tu e Mamma" when none is; "Rimetti a posto" offers the shelf it came from, and anyone's copy can be put back. The shelf check expects a copy only where one is left. [#78]
- **Starting a book asks which copy** when there's a choice: paper from which shelf, or Kindle (any digital format). Paper takes it (Ce l'hai tu, under Con te, Rimetti a posto when done); a copy on one shelf only is taken without asking; a book lent out or with someone else isn't. Io's next-up card opens the question on the book's page. On an author's or a series' list a book you're reading is tagged Stai leggendo, not also Ce l'hai tu. [#77] [#78]
- Letti: Ultimi 12 mesi / Sempre (grouped by year, each year's heading staying at the left while its books pass). [#23] [#26] [#28]
- Sto leggendo = ReadLog rows with Started and no Finished (`setReading` with a start date, which can be moved back; `on: false` removes that row). Starting removes the book from that person's ToRead; `setRead` closes the open row with the finish date (else adds a Finished-only row); undoing Letto removes the finished rows and keeps a re-read in progress. JSON `rn`. [#23] [#25]
- ReadLog sheet (BookID, Reader, Started, Finished): "Sto leggendo" asks the day you started, "Letto" the day you finished; Famiglia counts this year's reads. [#10] [#23]
- ToRead sheet (BookID, Reader, Added): "Aggiungi a Da leggere" on a book's page; marking it read takes it off (`setToRead`, `setRead`). [#19]
- Da leggere in your own order: hold a cover (drag with the mouse) and move it along the strip. Saved as ToRead's **Priority** column (1 first, per person; `setToReadOrder`, JSON `tp`); books without a number come after, oldest first, and a book taken off and put back goes to the end. "Il prossimo della tua lista" follows the order. [#28] [#31]
- "Importa letture" brings reads, Da leggere and digital books from the sheet's private **Import** tab (a CSV of Goodreads/Bookshelf/Kindle/Apple Books exports matched to BookIDs). [#19] [#21]

### Loans: Prestiti

- Every open loan, overdue first with "in ritardo di N giorni", filter by lender, notes; Nuovo prestito picks a book and opens its lend form. [#2] [#8] [#9]
- Loans store the BookID. [#10]
- **Segna restituito** ends on a shelf or in a family member's hands ("Non sullo scaffale: ce l'ha qualcuno di casa"): the loan closes, the copy is counted home, and that person has it.
- The lend form suggests everyone a book was ever lent to (`borrowers`, returned loans included, the latest first), not only people with a loan open now. [#55]

### Famiglia

- Each person's counts and a sheet with their books; totals (titles, copies, authors, series); books per shelf, tapping through to Libreria. [#4] [#9]
- **Autori ›** and **Serie ›** open A–Z lists with a search field: every author of a book of ours by surname (AA.VV. aside) with how many books and how many you've read, every series with its first cover, volumes and author. Each row opens the author's or the series' page, and **Indietro** goes back to the list. The author count is the list's (one person, however spelled). [#54] Autori can also be sorted by **Più libri** (grouped by how many books, the most first); the choice is remembered. [#64]
- Shelves, family and subjects in one place: the sheet's **Settings** tab (see [The sheet and the script](#the-sheet-and-the-script)). A new person gets an initial for a face. [#35]
- The family's names, drawn faces and shelves are private: faces in the Settings tab's Face column (SVG), sent only to connected devices with the library and shown as images; the code, demo, tests and screenshots use invented ones. The script copied the old public face files into the tab once (`seedFaces_`). [#50]

### Authors

- Authors are "Nome Cognome, Nome Cognome" (`tidyAuthor_`): SBN's dates and roles in angle brackets go before the name is turned round ("Eco, Umberto <1932-2016>" was "Umberto <1932-2016> Eco"), initials get a space ("J. K. Rowling"), popes are "Papa Benedetto XVI", two people run together are split. Applied to new rows, edits, lookups and wishes; `tidyAuthors` (from the editor, and in `prepareSheet`) fixed the old ones and gives each person the spelling most of their books use, initials and a full name included ("Tui T." → "T. T. Sutherland") when no other full name shares them. [#38]
- Author page: the names under a book's title, one button each, open the author's page: every book of theirs (co-written ones too, "con …"), who has read how many, Da comprare by them, who they wrote with, and a search in Libreria. One person = the same letters, accents, dots and spaces aside. [#39]
- The author field (add, edit, Da comprare) suggests the names in the library as you type, and under it "Nella libreria è scritto **J. K. Rowling**. Usa questo" for a name written another way: the same letters, initials of a full name, or a typo in a long enough name ("Italo Calvno"). [#39]
- The obvious authorless books get AA.VV. by themselves (`isAuthorless_`: songbooks, dictionaries, encyclopedias, Bibles and Gospels, liturgy, driving-licence manuals, Le mille e una notte), only when the author is empty: new rows, lookups, `tidyAuthors` and the backfill. [#40]

### Digital books and books lent to us

- Digital books: Books column Format (Kindle, Apple Books, eBook, Audiolibro; `f` in the JSON). Digital only = a format and no shelf: status "Su Kindle" and a purple dot on its cover (grid, list, strips), no take/lend/copies, "In casa" leaves it out, Copie counts paper only; Scaffale filter, sort by shelf and Famiglia have a group per format. Add with Scaffale → Digitale in the + sheet (the scanner is off for it); a known ISBN gets the format added instead of a paper copy. [#20] [#21] [#41]
- **Non è più nostro…** on a book's page (Regalato, Venduto, Perso): the row stays with everyone's reads and Da leggere, loses its shelves, copies and who holds it, and a **Gone** column says why (`g` in the JSON, `markGone`). Out of Libreria and the counts like a book lent to us; Scaffale → **Non più in casa** (also in Famiglia and on author pages) or a search finds it. **È tornato** (or scanning it onto a shelf, or putting it there during Controlla uno scaffale) brings it back with one copy. Refused while on loan. **Rimuovi** is now "aggiunto per sbaglio", and its second tap points to Non è più nostro. [#52]
- Books lent to us (read, not ours): Format **Da altri** and no shelf, who lent it in a **BorrowedFrom** column (`bf` in the JSON, added the first time one arrives). Add with + → Scaffale → Da altri (scan one barcode, type the ISBN or by hand: the scanner reads one code and opens the form, as it now does for Kindle, Apple Books…), then "Prestato da" and, for you, Letto (with the day) / Sto leggendo / Da leggere; an ISBN we already have only gets the reading. They count as reads (Io, Famiglia, the year card) but not in the library: hidden in Libreria unless the Scaffale filter picks Da altri or you search, out of Titoli, Copie, In casa, Aggiunti di recente and the Nuovo prestito picker; no take or lend. **L'abbiamo restituito** marks it given back (Gone = Restituito; status "Restituito a …"), keeping it and its reads; **Ce l'abbiamo ancora** undoes that. [#52] "L'abbiamo comprato" on its page (or scanning its ISBN onto a shelf, or ticking a digital format) makes it ours: Da altri and BorrowedFrom go, with one paper copy (also fixed for digital books: their first shelf used to count two). [#29]

### Da comprare: the wishlist

- A **Wishlist** sheet (WishID, Title, Author, ISBN, Cover URL, Link, RequestedBy, Added, Notes), one shared list where each book says who asked for it. Add from + → "Un libro che vorremmo": paste an Amazon link (amzn.eu short links too; pasting one in the ISBN field works as well), type an ISBN, or search by title and author (Google Books and Open Library). Amazon has no free API, so the script reads the link's ASIN (for a printed book, its ISBN-10) and the usual catalogues fill in the rest; a Kindle-only ASIN takes the title from the words Amazon shares, then the author (when missing) and the cover from a search by that title (`_completeByTitle_`), or opens the form with the link kept; product pages are never read (against Amazon's terms) [#53] [#54] (`amazon` lookup, `saveWish`, `removeWish`). [#32]
- Shown as a strip in Io (yours first), in Famiglia (Da comprare, grouped by person) and on each person's page (Vorrebbe). A wish opens on Amazon (or an Amazon search when there's no link), and "L'abbiamo comprato" opens the add form: once the book is in Books, by that form or by scanning its ISBN onto a shelf, it leaves the list. [#32]
- Share → Da comprare: an iOS Shortcut in the share sheet sends the shared Amazon link and who wants it to the script (`action: 'wish'` with the Shortcut's secret), which adds the wish as the app would and answers with a notification. Recipe in [docs/setup.md](docs/setup.md#share--da-comprare). [#33] [#34]
- For a Kindle edition, the title and author come from the words Amazon shares before the link (`titleFromShared_`, also for a link pasted in the app); with none, "Da Amazon (ASIN)" with the link kept, and sharing the same link again with a title fills that row in. [#37]

### Covers

- Covers everywhere: real covers when known (bottom-aligned at their own aspect ratio), cloth-bound drawn covers otherwise; the sheet's backfill finds missing ones, and ⋯ → Cerca le copertine searches from the phone by hand, saved to the sheet. Phones no longer search on their own after opening (it spent mobile data repeating the backfill). [#9] [#53]
- Sources: IBS/laFeltrinelli first (Italian ISBNs), then Open Library, Google Books, Amazon, Libraccio; every image measured, placeholders rejected (square "Copertina in arrivo", 1×1, Google's 128×170). Same sources in the script and the browser (`covers.gs`: one cover search for every path: scanner, enrichment, iOS Shortcut, lookup). [#9] [#10] [#18]
- Sharp-first (≥ 300 px wide beats an earlier thumbnail); Apple Books search for books without ISBN; `upgradeCovers` (one-time, from the editor) replaces dead and blurry ones in one pass (blurry only by the same ISBN). [#18]
- Copertine → Cerca le copertine mancanti takes over the automatic search instead of finding nothing. [#14]
- Kept by the service worker once loaded (Open Library through archive.org, Apple Books, Amazon); each cover's shape is remembered so frames don't jump; a cover link that answers 404 is replaced (or cleared for the backfill); the automatic search waits until the screen's covers have loaded. A cover the page has already shown is decoded at once wherever it's drawn again. [#17] [#41]
- Cover photos: Cambia copertina → Fotografa la copertina takes a photo (or one from the library), lets you mark the cover's four corners (each drags freely, with a magnifier under the finger; the inside moves them all; tap the preview to do it again) and straightens it, so a cover photographed at an angle comes out flat, shrinks it on the phone and sends it to the script, which saves it in a Drive folder ("Libreria — copertine"), shares it by link and writes that link into the sheet. A new photo or another cover trashes the old one (only a file in the photo folder that no other book shows); neither search ever replaces a photo. For the ~190 books with no cover online. [#43] [#44] [#45]
- Header aliases: the cover column may be named Cover URL, Cover, Cover image or Copertina. [#12] [#13]

### Subjects

- 25 Dewey-based subjects (the Settings tab; `subjects.gs` for the guessing), from SBN's Dewey number, then subject headings / Open Library / Google categories; chips on the book page and in the forms, an Argomento filter with "Da classificare". [#10]
- For books the catalogues had nothing for, ISBN or not: SBN searched by title and author's surname, the Dewey class most of the other editions with the same title and author carry (a film or theatre programme of the same name is outvoted); still nothing, the subjects most of the author's books in the sheet have (two at least). The backfill tries every unclassified book. On a sample of 40 unclassified books: 21 found. [#39]

### Speed, offline and sync

- Changes never wait for the sheet: every write (`act`) is applied at once with the same guess used offline (`localScript`) and queued; the queue is sent in the background, in order (`api.write(…, { background: true })`, `syncInBackground`). The sheet's answer gives a new book, loan or wish its real id and replaces the guess unless a later change to the same book is still on its way (`api.onAnswer`, `api.waitingFor`); an answer equal to the guess redraws nothing. "Saved on the phone" is shown only when the sheet doesn't answer. Scans still wait for the catalogues. An ISBN lookup from the app skips the script's own cover search (`nocover=1`). Saving an edit went from the script's few seconds to about half a second. [#41]
- **Annulla** (U7): the toast after a change has an Annulla button (6 s), which sends the inverse change through `act` like any other write, so it's shown at once and goes after the change it takes back, offline too. Each inverse is built from the book as it was (`undo…` in `js/sync.js`): Letto (not after an earlier read of the work, and Tolto dai letti not during a re-read, since one would erase or finish the other), Sto leggendo with its day, Da leggere, a copy taken or put back on its own shelf, Cambia scaffale, a copy added or taken off a shelf, Modifica, Argomenti, AA.VV., the cover, Non è più nostro / Restituito (shelves, copies and formats come back; who had it in hand doesn't), È tornato, linking and unlinking editions, removing a wish (it comes back with a new id). Unlinking an edition and removing a wish no longer ask to tap again. No Annulla where the inverse wouldn't be exact: lending, returning, + and −, adding a book, putting a copy back on another shelf. Rimuovi keeps its tap again. [#82]
- Changes made offline: a write that gets no answer is kept on the device (`hl.outbox`) and shown at once; scans wait without a guess. They're sent in order when the connection is back, the app comes to the front, or every 30 s; a refresh sends them first. A book, wish or loan made offline has a `tmp:` id until the sheet gives the real one. Every write has a `rid`, and the script answers one it has already done (6 h, CacheService) with the same answer, so a resend never adds a second copy or loan. Refused ones are dropped and named in a toast. [#36]
- Libreria redraws only what changed (`patchBooks`): each book's element is kept, with its loaded cover, unless that book looks different; the count, filters, notice and A–Z index are rewritten only when their content changes. A redraw after a change: ~150 ms → ~12 ms on a slow phone (4× CPU throttle). [#41]
- I miei libri, Prestiti and Famiglia aren't rewritten when what they'd show is the same (`setHTML`). A tab that fails to draw shows "Questa pagina non si è aperta" with Riprova, and the rest of the app keeps working. [#41]
- Offline: last copy in localStorage (connected devices only); network-first service worker that falls back to the saved files after 2.5 s on a slow connection. A refresh that brings nothing new doesn't redraw. [#9] [#17]

### Privacy and connection

- Connection link (`#connect=`) instead of a token in the source. The library is private: reading needs the token too (POST `books`; GET `books`/`stats` refuse without it); a device without it sees only "Collega questo dispositivo" and the demo, keeps no copy, and disconnecting deletes its copy. [#9] [#24]
- The lock screen stands alone: no tab bar, +, ⋯ or tab title until the device is connected. [#55]
- A Content Security Policy (`index.html`): scripts only from the app itself and ZXing's pinned file, no inline scripts or `onload`/`onerror` attributes (cover images report through listeners on the document); images and catalogue requests to any https address, since covers come from many sites. Every browser test fails on a blocked request. [#55]
- `showConnectLink` (sheet menu) and `rotateWriteToken`. [#9] The key never goes in a URL: every request is a POST. A replaced key drops the device's copy of the library but not the changes waiting to be sent: the lock screen says how many, and the new link sends them; Scollega deletes them too.
- Demo on an invented library (`data/demo/`, `scripts/make_demo.py`), with no library data in the repo; `?demo` mode on the bundled data. [#24]
- ZXing, the only code loaded from another site, is checked against the published file's hash (`integrity`); the workflows' actions are pinned to commits; docs/setup.md explains what the deploy account can reach and how to move to one made only for the library. [#48]

### Look and feel

- Accessibility (WCAG AA, checked with axe on every tab, light and dark: no violations): grey and coloured text at 4.5:1 or more; text in rem from a root that follows the iPhone's text size (`-apple-system-body`), except the tab bar, the A–Z index and the drawn covers; a cover's screen-reader name is the text it shows, the drawn cover's own text silent. [#56]
- Four tabs (Io, Libreria, Prestiti, Famiglia) in a floating Liquid Glass tab bar, plus a search button; ⋯ and + as glass toolbar buttons; your face beside them on every tab; light and dark; respects Reduce Motion, Reduce Transparency and Increase Contrast. [#9] [#26] [#41]
- Words that point somewhere are buttons, actions have icons. Empty states with a way out: Io → **Apri la Libreria**, an empty Libreria → **Aggiungi un libro**, no results → **Azzera i filtri** / **Cerca ovunque**, nothing found in Da comprare → **Inseriscilo a mano**; the offline notice has **Riprova ora**. On a book's page each shelf opens Libreria on it, a reader's or holder's face opens their page, a loan's status card its borrower, Prestato da the books lent to us; an author's readers open theirs; a wish we already have lists our copies, each opening its book (the wish form comes back with what was typed). Icons (the book page's rows, #84) on the wish page, the + sheet, Non è più nostro's reasons (gift, coin, question mark), Collegamento, Sono …, recent searches (a clock), and on the buttons that confirm a tile's action (Presta, Segna letto, Inizio a leggerlo, Sì, lì, Finito, Aggiungi alla libreria, the edition links). [#86]
- Fraunces (Google Fonts, kept offline by the service worker) for titles, authors, section headings and big numbers; buttons, menus and descriptions stay in the system font. [#27]
- Home-screen icon in the iOS 26 Liquid Glass style, "Elle + ramo": a glass book on a lit glass shelf with the branch from the stairs leaning over it, on the wall's terracotta. The other designs considered were in `icons/proposals/`, removed in #55 (still in the git history). Android shortcuts Aggiungi / Cerca. [#16]

### The sheet and the script

- A write is done once: its id (rid) is claimed under the lock before it starts, so a copy sent while the first is still running gets `busy` and waits on the phone for the first answer. A change the script doesn't know yet (the app deployed a minute earlier) waits too instead of being dropped. [#49]
- Every write is addressed by BookID first, then by row **and** title: the row the app saw is used if its title still matches, otherwise the first row with that title. Writes answer with the updated book, so the app never guesses. [#9] [#10]
- Actions: `updateBook` (a new title is carried over to Loans), `deleteBook`, `setCover`; `addBook` takes series and notes; `addCopyToShelf` works without an ISBN; `lookup` and `amazon` (POST, token-gated; GET still answered for older copies of the app) for the typed-ISBN and wishlist flows. [#1] [#6] [#9]
- BookID column, permanent and never reused (`BOOKID_MAX`); a gone BookID never matches by title. [#10]
- Enrichment every 15 minutes and on any change made by hand in the sheet (`onSheetChange`), instead of every minute, which came to about two hours a day of trigger time against a free account's 90 minutes; the old trigger is replaced by the first run after the deploy. [#46]
- One backfill every 10 minutes for covers, subjects and BookIDs; enrichment re-finds rows by ISBN under the script lock before writing; `fetchAll` falls back per URL. The ToReview sweep is kept as is. [#5] [#10]
- `prepareSheet`: the sheet becomes a database only (no formulas, colours, summary tabs). HomeLibrary_v2.gs, EnrichISBNBooks_v2.gs, Code_v2.gs replaced by `sheet.gs`; the iOS Shortcut runs the app's scan path. [#10]
- Sheet dropdowns kept for manual entry (`setupDropdowns`, menu Rifai i menu a tendina): shelves, languages, family, subjects, review status, date pickers; off-list values only warn. It only adds dropdowns where a column has none: an existing one (Chip, multiple selections) is left as it is, and values it lacks are listed to add by hand (Apps Script can't set the Chip style). [#11] [#25] [#29] [#30]
- The sheet menu keeps five everyday items; the one-time ones (`upgradeCovers`, `cleanSubjects`, `tidyTitles`, `prepareSheet`) run from the editor. [#22]
- One place for shelves, family and subjects: the sheet's **Settings** tab (`Shelf | Short name | Room`, `Family`, `Subject`), made from the old lists by 📚 Libreria → Impostazioni. The script loads it at every entry point (`openLibrary_`, `settings.gs`), and the app gets it with the library (`settings`, `applySettings` in `js/family.js`). No tab, or an empty column: the lists in the code. `sync.py` orders readers by it too. [#35]
- `parseBooks` and `scripts/sync.py` produce the same format (row number and date added included). [#9]

### Tests and deploys

- `tests/` checks the script's and `sync.py`'s output against each other, and the script's rules. [#9]
- A test for the app itself: `tests/app.browser.js` (Playwright, `npm run test:app`, its own CI job). On `?demo`: open a book, lend it, return it, mark it read; the toolbar; the A–Z index's place at three screen sizes. Against the real `.gs` code through the harness: offline read + lend + a book added and read, then back online, everything in the sheet with real BookIDs. [#36] [#41] [#42]
- Io could be panned sideways on iPhone: a hidden label on each cover (read aloud, not shown) escaped its strip and made the page 2,000px wide; a test now holds every tab to the screen's width. Famiglia: Da comprare is a tile in La biblioteca, a present by its count, beside Autori and Serie (#74, #75); the shelves are in the … menu. Prestiti: "Chi ha avuto i nostri libri · 7 persone ›". [#73]
- The page no longer zooms with a pinch (it zoomed but stayed cut off); text grows with the phone's text size. Io's cards are as wide as the headings and books under them at every window width. [#71]
- F2, loan history: returned loans reach the app (the script sent only open ones). A book shows its Prestiti passati; Prestiti opens a page of everyone who has had our books (#72), and each has a page: what they have now, what they gave back, who lent it, when. [#70]
- A book opened from an author's page (or a series, a person, Da comprare, the shelf check) goes back to that page when closed with ✕, a swipe down or Esc; an author's and a series' books are tagged Letto, Stai leggendo or Da leggere for you. [#69]
- B1, the script quicker: a request reads each tab once (ReadLog and ToRead were read 2–3 times, Books 3); a book's edit writes each run of neighbouring cells in one call; log rows next to each other are deleted in one call. Calls to the sheet per write, measured in the tests: 8–13 → 5–9 (e.g. Letto 11 → 6, loading the library 7 → 4). Checked: 400 random requests give the same answers and leave the same sheet as before. [#68]
- The script cleaned up: `api.gs` (1,700 lines) split by concern into `books.gs`, `readlog.gs`, `shelves.gs`, `loans.gs`, `scanner.gs`, `rows.gs` and `tidy.gs`, with `api.gs` keeping the routing, the app link and the Shortcut; the script formatted and linted like the app. Checked: every statement moved unchanged, the formatting changed no code, nothing at load time uses another file's constants, no dead code. [#67]
- The cover search's two copies checked against each other: the browser needs its own (the demo, the form before saving, the cover picker) and so does the script (the Shortcut, the trigger, the backfill), so the app's rules moved to `js/cover-rules.js` and `tests/cover-parity.test.js` gives both the same ISBNs, image sizes, candidate lists, same-book cases and catalogue answers. They already agreed. [#66]
- The app's own logic tested directly (`tests/logic.browser.js`, in the browser on the demo, with a small library of its own): sorting by title, author and date, search (accents, word order, ISBN with dashes or as ISBN-10), the filters, a book's status, author matching (spellings, initials, typos) and the shelf check, now plain functions (`checkScan`, `checkReport`). They found a bug: a fully checked shelf never said "Tutto a posto" (the report tested a function's length since F1). [#65]
- One set of rules, checked: the app's guess of a change (`js/rules.js`, out of `api.js` so Node can run it) and the script are run through the same 28 changes on the same library, and every book, loan and wish compared after each; new titles and authors are now tidied in the app too, so a book no longer changes on screen when the sheet answers; the starting lists (family, shelves, subjects, languages, formats, why a book left) are checked equal in all their copies. [#59]
- Docs by audience: a short README, [docs/uso.md](docs/uso.md) for the family (in Italian), [docs/setup.md](docs/setup.md) for whoever runs the sheet and the script, [docs/development.md](docs/development.md) for the code. [#60]
- `app.js` split by screen: `state.js`, `sync.js`, `chrome.js`, one file per tab, `book.js`, `add.js`, `add-scan.js`, `menu.js`, `check.js`, with `app.js` only starting them. Done by a script from the parser's scope analysis (imports and exports worked out, not typed), checked token by token against the old file; Prettier and ESLint (`npm run lint`, in CI) first. [#61] [#62]
- The app published by `.github/workflows/pages.yml`: `scripts/stamp.mjs` builds the site from the app's own files only and stamps its version (the number of commits on `main`) into the offline cache's name, its file list (every file under `js/` and `css/`) and `js/version.js`; the script is stamped the same way and sends `v` with every answer, so an app older than the script says so once and reloads the next time it comes back to the screen. [#57]
- Apps Script deployed by `.github/workflows/deploy.yml` (clasp) on merge, one at a time: a deploy still waiting is replaced by the next merge's, which carries the same code and more. No backup yet beyond the sheet's version history (F9). [#24]
- The December 2026 review (code, security, UX), its fixes and this roadmap. [#44] [#47] [#48] [#49] [#50] [#51]

## Rules we settled on

- **One row per book, several shelves, copies counted per shelf.** Library lists the book's shelves ("A, B"); Copies is the total and never fewer than the shelves (the script, the app and `onEdit` all raise it); **Copies Per Shelf** ("1, 2", in Library's order) says how many are on each, and is left empty when Copies alone says it (one each, the extras on the first). The script and the app share one rule (shelfCounts / fitCounts): they always add up to Copies, more going on the first shelf and fewer coming off the first ones with two or more; typing Copies Per Shelf by hand sets Copies. Lending or holding never changes Library; moving one copy ("Cambia scaffale"), putting one back on another shelf than it left (it moves there), + and − (which ask the shelf when there are more) do. [#79] Returning a loan to a shelf also clears Held By, when the book has one copy. [#15] [#78]
- **Same book** = same ISBN, or no ISBN and the same title and author. Another edition is another book, with its own row and BookID; editions in the same language can be linked into a work (Edition Of), never translations. "Unisci i doppioni" merges the old one-row-per-shelf duplicates and lists the doubtful ones. [#15] [#81]
- **Same work** (proposed, never linked by itself) = the same language, the same authors (one person however spelled), the same main title (before the first ". ", accents and a leading article aside) and two different ISBNs; never a book lent to us or one no longer in the house, never two different volume numbers of a series. `workKey_` / `sameWork_` in `editions.gs` and `workKey` / `sameWork` in `js/rules.js`, checked against each other. A work stays flat: Edition Of always names the main edition. A Gone edition stays linked (its reads count); with the main gone, the first edition still in the house is the one shown. [#81]
- **Titles** are "Titolo. Sottotitolo" (`tidyTitle_`): applied to new rows, edits and catalogue lookups; `tidyTitles` (one-time) fixed the old ones. [#15]
- **Loan beats hand:** a book on loan shows as lent even if someone at home is marked as holding it. [#8]
- **ToReview** only holds scanned ISBNs no catalogue knows. Found books go straight to Books; a confirmed miss is retried at most once a day, and the app lists it as "da completare" until someone types it in. [#5] [#7] [#10]
- **Reading** lives in ReadLog, one row per reading (a re-read is a second row; the app shows the latest). Names are shown in family order (the Settings tab's Family column). [#10] [#23] [#35]
- **BookID** is permanent and never reused; a copy on another shelf is the same BookID. [#10]
- **Subjects**: at most three, only from the list; old free-text headings stay until the backfill or someone replaces them. [#10]
- **The write key is not a secret from the family**, only from the public: it travels in the connection link and lives on each device. [#24]

## Decisions

Things weighed and settled, so they aren't reopened by accident.

- **Deploys run as the owner's main Google account**, with two-step verification on it and on GitHub (Dec 2026). [docs/setup.md](docs/setup.md)'s "Which account" explains the alternative. [#48]
- **The git history was not rewritten** when the family's names and faces left the code: older commits still show them. [#50]
- **One shared key** for the family's phones; per-device keys only if the link ever goes beyond them. [#24] [#48]
- **Returning a loan whose book isn't in Books adds a row** with its title: a lent title never catalogued gets catalogued on return. [#49]
- **No separate backup (F9 dropped)**: the sheet's own version history is enough for the family (Dec 2026).
- **Books no longer ours stay in Books** (Gone), so the reading history outlives the book; Rimuovi is only for mistakes. A book lent to us and given back is Gone = Restituito, not removed.
- **Cover photos are straightened**, not just cropped: covers photographed at an angle are the usual case. [#45]
- **Editions are linked, not merged** (Dec 2026): each edition keeps its own Books row and BookID (its ISBN, cover, publisher, year, shelves, copies, loans, holders). Editions of one book in the same language are linked into a work; translations are never linked (the script refuses: series and the Lingua filter are per language). Nothing is linked unless a person confirms it; a pair said to be different books isn't proposed again on any phone. Linking writes only Edition Of: every read stays on its edition, and unlinking gives back the old counts. It doesn't touch Da leggere either: a person who read one edition and had the other on the list still sees it there, and clears it by hand (it may be a wish to read it again). [#81]
- **Kept from the review as done well:** the Amazon fetch allows only Amazon's hosts and checks every redirect; every value put into HTML is escaped; cover links must be `https:`; uploads are checked for type and size.

## How changes are made

- One pull request per topic, on a branch (`fix/…`, `feat/…`, `docs/…`). **Never push to `main`:** a merge to `main` deploys `apps-script/` to the family's live sheet. Stacked pull requests: move the next one onto `main` before deleting the branch below it, or GitHub closes it.
- Every fix comes with a test: the script's behaviour in `tests/apps-script.test.js` (through `tests/harness.js`), the app's in `tests/app.browser.js`. Run `node --test` and `npm run test:app` first.
- A write rule changed in `apps-script/*.gs` is changed in `js/rules.js` too: `tests/parity.test.js` runs the same changes through both and says which book and field differ. The tidy rules there are a word-for-word copy of `api.gs`'s, and the test checks they still are.
- `npm run lint` before a pull request (ESLint for mistakes, Prettier for layout; `npm run format` fixes the layout). CI runs it, on the app, the tests and the script (`apps-script/`, read as one script: every file sees the others' names). `js/tidy.js` isn't formatted: it's a word-for-word copy of `apps-script/tidy.gs`.
- No real family names, faces or rooms in the code, tests, docs or screenshots: use the invented ones in `js/family.js`.
- When something is done: its line leaves [What's left](#whats-left-by-topic), a line goes under its topic in [Features](#features), and the timeline gets the date.

[#1]: https://github.com/tommasoperitoree/home-library/pull/1
[#2]: https://github.com/tommasoperitoree/home-library/pull/2
[#3]: https://github.com/tommasoperitoree/home-library/pull/3
[#4]: https://github.com/tommasoperitoree/home-library/pull/4
[#5]: https://github.com/tommasoperitoree/home-library/pull/5
[#6]: https://github.com/tommasoperitoree/home-library/pull/6
[#7]: https://github.com/tommasoperitoree/home-library/pull/7
[#8]: https://github.com/tommasoperitoree/home-library/pull/8
[#9]: https://github.com/tommasoperitoree/home-library/pull/9
[#10]: https://github.com/tommasoperitoree/home-library/pull/10
[#11]: https://github.com/tommasoperitoree/home-library/pull/11
[#12]: https://github.com/tommasoperitoree/home-library/pull/12
[#13]: https://github.com/tommasoperitoree/home-library/pull/13
[#14]: https://github.com/tommasoperitoree/home-library/pull/14
[#15]: https://github.com/tommasoperitoree/home-library/pull/15
[#16]: https://github.com/tommasoperitoree/home-library/pull/16
[#17]: https://github.com/tommasoperitoree/home-library/pull/17
[#18]: https://github.com/tommasoperitoree/home-library/pull/18
[#19]: https://github.com/tommasoperitoree/home-library/pull/19
[#20]: https://github.com/tommasoperitoree/home-library/pull/20
[#21]: https://github.com/tommasoperitoree/home-library/pull/21
[#22]: https://github.com/tommasoperitoree/home-library/pull/22
[#23]: https://github.com/tommasoperitoree/home-library/pull/23
[#24]: https://github.com/tommasoperitoree/home-library/pull/24
[#25]: https://github.com/tommasoperitoree/home-library/pull/25
[#26]: https://github.com/tommasoperitoree/home-library/pull/26
[#27]: https://github.com/tommasoperitoree/home-library/pull/27
[#28]: https://github.com/tommasoperitoree/home-library/pull/28
[#29]: https://github.com/tommasoperitoree/home-library/pull/29
[#30]: https://github.com/tommasoperitoree/home-library/pull/30
[#31]: https://github.com/tommasoperitoree/home-library/pull/31
[#32]: https://github.com/tommasoperitoree/home-library/pull/32
[#33]: https://github.com/tommasoperitoree/home-library/pull/33
[#34]: https://github.com/tommasoperitoree/home-library/pull/34
[#35]: https://github.com/tommasoperitoree/home-library/pull/35
[#36]: https://github.com/tommasoperitoree/home-library/pull/36
[#37]: https://github.com/tommasoperitoree/home-library/pull/37
[#38]: https://github.com/tommasoperitoree/home-library/pull/38
[#39]: https://github.com/tommasoperitoree/home-library/pull/39
[#40]: https://github.com/tommasoperitoree/home-library/pull/40
[#41]: https://github.com/tommasoperitoree/home-library/pull/41
[#42]: https://github.com/tommasoperitoree/home-library/pull/42
[#43]: https://github.com/tommasoperitoree/home-library/pull/43
[#44]: https://github.com/tommasoperitoree/home-library/pull/44
[#45]: https://github.com/tommasoperitoree/home-library/pull/45
[#46]: https://github.com/tommasoperitoree/home-library/pull/46
[#47]: https://github.com/tommasoperitoree/home-library/pull/47
[#48]: https://github.com/tommasoperitoree/home-library/pull/48
[#49]: https://github.com/tommasoperitoree/home-library/pull/49
[#50]: https://github.com/tommasoperitoree/home-library/pull/50
[#51]: https://github.com/tommasoperitoree/home-library/pull/51
[#52]: https://github.com/tommasoperitoree/home-library/pull/52
[#53]: https://github.com/tommasoperitoree/home-library/pull/53
[#54]: https://github.com/tommasoperitoree/home-library/pull/54
[#55]: https://github.com/tommasoperitoree/home-library/pull/55
[#56]: https://github.com/tommasoperitoree/home-library/pull/56
[#57]: https://github.com/tommasoperitoree/home-library/pull/57
[#59]: https://github.com/tommasoperitoree/home-library/pull/59
[#60]: https://github.com/tommasoperitoree/home-library/pull/60
[#61]: https://github.com/tommasoperitoree/home-library/pull/61
[#62]: https://github.com/tommasoperitoree/home-library/pull/62
[#64]: https://github.com/tommasoperitoree/home-library/pull/64
[#65]: https://github.com/tommasoperitoree/home-library/pull/65
[#66]: https://github.com/tommasoperitoree/home-library/pull/66
[#69]: https://github.com/tommasoperitoree/home-library/pull/69
[#67]: https://github.com/tommasoperitoree/home-library/pull/67
[#68]: https://github.com/tommasoperitoree/home-library/pull/68
[#70]: https://github.com/tommasoperitoree/home-library/pull/70
[#71]: https://github.com/tommasoperitoree/home-library/pull/71
[#72]: https://github.com/tommasoperitoree/home-library/pull/72
[#73]: https://github.com/tommasoperitoree/home-library/pull/73
[#74]: https://github.com/tommasoperitoree/home-library/pull/74
[#75]: https://github.com/tommasoperitoree/home-library/pull/75
[#76]: https://github.com/tommasoperitoree/home-library/pull/76
[#77]: https://github.com/tommasoperitoree/home-library/pull/77
[#78]: https://github.com/tommasoperitoree/home-library/pull/78
[#79]: https://github.com/tommasoperitoree/home-library/pull/79
[#80]: https://github.com/tommasoperitoree/home-library/pull/80
[#81]: https://github.com/tommasoperitoree/home-library/pull/81
[#84]: https://github.com/tommasoperitoree/home-library/pull/84
[#86]: https://github.com/tommasoperitoree/home-library/pull/86
