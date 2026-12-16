<img src="icons/icon.svg" width="88" align="right" alt="">

# Libreria di casa

The family's books, on the phone: every book with its cover, where it lives, who has it, who lent it to whom and who has read it. The data stays in our Google Sheet; the app is a static page on GitHub Pages that you add to the home screen. The interface is in Italian.

**App:** https://tommasoperitoree.github.io/home-library/ · **Try it without touching the sheet:** https://tommasoperitoree.github.io/home-library/?demo

![The library, a book's page and I miei libri on a phone](docs/phone.png)

- **Libreria:** the whole catalogue as covers or a list, with search, filters by shelf, language and subject, and an A–Z index.
- **A page for every book:** where it lives and who has it; take it, put it back, lend it, mark it read, move it, count copies, change the cover.
- **Io:** what you're reading, your Da leggere list, your year in books, what you lent.
- **Prestiti** and **Famiglia:** every book out of the house, and what each of us has, lent and read, with every author and series.
- **Adding books:** scan barcodes one after another; title, author and cover come from the catalogues.
- **Da comprare:** the family's wishlist, from an Amazon link or a title.
- **Offline:** changes are shown at once and reach the sheet when the connection is back.

## Docs

| For | Read |
| --- | --- |
| The family: how to use the app (in Italian) | [docs/uso.md](docs/uso.md) |
| Whoever looks after the sheet and the script: setup, the sheet, covers, imports, deploys | [docs/setup.md](docs/setup.md) |
| Whoever changes the code: the files, running and testing it, publishing | [docs/development.md](docs/development.md) |
| What's done, what's next, and how changes are made | [FEATURES.md](FEATURES.md) |

## How it works

```
Google Sheet ──► Apps Script web app (apps-script/) ──► the app (index.html, js/, css/)
                     ▲ deployed by GitHub Actions on merge     on GitHub Pages, published on merge
```

This repository is public; the library isn't. What the family owns, who read what and the loans live only in the Google Sheet, shared with the family alone, and reach only the devices connected with the family's key. The names, shelves and books in the code, the demo and the tests are invented. More in [docs/setup.md → Privacy](docs/setup.md#privacy).

![I miei libri on a computer, in dark mode](docs/desktop.png)

The look follows Apple's Human Interface Guidelines for iOS 26. The design and the cover approach are adapted from [filmauri/libreria](https://github.com/filmauri/libreria). Book data comes from [SBN](https://opac.sbn.it), [Open Library](https://openlibrary.org) and [Google Books](https://books.google.com).
