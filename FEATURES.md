# Features and decisions

What the app does today, the rules it follows, and what could come next.
The README explains how to set things up; this file is the backlog.

## Shipped

### The app (redesign, Apple Books style)

- Four tabs (Io, Libreria, Prestiti, Famiglia) in a floating Liquid Glass tab bar, plus a search button; ⋯ and + as glass toolbar buttons; light and dark; respects Reduce Motion, Reduce Transparency and Increase Contrast.
- Libreria: grid of covers or list; search across title, author, series, ISBN, publisher, subjects, shelf, notes; segmented filter Tutti / In casa / Fuori posto; pull-downs for shelf and language; sort by title (articles ignored), author (surname, then series order), date added, or shelf (with sections); A–Z index for title and author sorts.
- Book page: shared-element cover animation, blurred-cover backdrop, drag down to close on phones; status card (loan > held > on the shelf); take / put back (asks the shelf) / lend (borrower, return date, notes) / return (asks the shelf) / read; copies stepper; move shelf; copy on another shelf; change cover; edit; remove (refused while on loan); strips with the rest of the series and other books by the author.
- Io: greeting, counters, strips for books in hand, lent, read, recently added, and the series in the house (tap a series for its volumes in order).
- Prestiti: every open loan, overdue first with "in ritardo di N giorni", filter by lender, notes; Nuovo prestito picks a book and opens its lend form.
- Famiglia: each person's counts and a sheet with their books; totals (titles, copies, authors, series); books per shelf, tapping through to Libreria.
- Adding: shelf first, then continuous camera scanning (BarcodeDetector or ZXing), a photo of the back cover, a typed or dictated ISBN (catalogue lookup → review form), or a manual form with live cover preview and cover picker. Duplicates show every shelf with a copies stepper and "una copia anche qui".
- Covers everywhere: real covers when known (bottom-aligned at their own aspect ratio), cloth-bound drawn covers otherwise; background search from the browser, saved to the sheet.
- Connection link (`#connect=`) instead of a token in the source; read-only until a device is connected.
- Offline: last copy in localStorage, then the nightly `data/*.json`; network-first service worker.
- Home-screen icon in the iOS 26 Liquid Glass style; Android shortcuts Aggiungi / Cerca; `?demo` mode on the bundled data.

### The script

- Every write is addressed by row **and** title: the row the app saw is used if its title still matches, otherwise the first row with that title. Writes answer with the updated book, so the app never guesses.
- New actions: `updateBook` (a new title is carried over to Loans), `deleteBook`, `setCover`; `addBook` takes series and notes; `addCopyToShelf` works without an ISBN; `lookup` (GET, token-gated) for the typed-ISBN flow.
- `covers.gs`: one cover search for every path (scanner, enrichment, iOS Shortcut, lookup) and an hourly backfill that walks the sheet, then pauses a week.
- `parseBooks` and `scripts/sync.py` produce the same format (row number and date added included); `tests/` checks both against each other.
- `showConnectLink` (sheet menu) and `rotateWriteToken`.
- Kept as is: the iOS Shortcut route, the enrichment trigger and the ToReview sweep, Status / Active Loans formulas, `migrateBooksSheet_oneOff`.

## Rules we settled on

- **Library is the home shelf.** Lending or holding never changes it; only moving the book or putting it back somewhere else does. Returning a loan to a shelf also clears Held By.
- **Copies:** same ISBN on the same shelf = one row with Copies > 1; on another shelf = its own row. Same for books without an ISBN, by title.
- **Loan beats hand:** a book on loan shows as lent even if someone at home is marked as holding it (same order as the sheet's Status formula).
- **ToReview** only holds scanned ISBNs no catalogue knows. Found books go straight to Books; a confirmed miss is retried at most once a day.
- **ReadBy** is "Papà, Tommi" (comma + space), in family order: Papà, Mamma, Tommi, Vitto, Checco, Giachi, Gio, Ale. The same order drives every list in the app (`js/family.js`, `FAMILY_MEMBERS` in `api.gs`).
- **The write key is not a secret from the family**, only from the public: it travels in the connection link and lives on each device.

## Ideas

| Idea | Notes |
|---|---|
| Stable book IDs | Row + title verification covers today's cases; a real ID column would make renames and duplicate titles bulletproof. |
| Wishlist tab | The sheet already has a Wishlist sheet (Title, Author, Priority, RequestedBy…); a fifth tab or a section in Io. |
| Subjects as filters | `subjects` is searched but not offered as chips. |
| Returned loans history | The API only sends open loans; a "Restituiti di recente" list needs `parseLoans` to include the last few returned. |
| Reading dates | ReadBy has no dates; a ReadLog sheet would allow "letti quest'anno". |
| Series gaps | The Series Tracker sheet knows which volumes are missing; show them in the series sheet. |
| Shared-element transition between tabs | Currently a fade; View Transitions API where supported. |
