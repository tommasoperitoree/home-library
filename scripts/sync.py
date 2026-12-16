#!/usr/bin/env python3
"""Copy the family library spreadsheet into books.json, loans.json and wishlist.json (default: backup/,
which git ignores: the library is private and never goes into the public repository).

Downloads the Google Sheets file (exported as .xlsx) from Google Drive using a
service account, parses the "Books", "ReadLog", "ToRead", "Loans" and "Wishlist" sheets, and writes
the compact JSON formats consumed by the PWA.

Requirements:
    pip install openpyxl requests google-auth google-api-python-client

Authentication:
    Set GOOGLE_SERVICE_ACCOUNT_JSON to the path of a service account key file
    (or GOOGLE_SERVICE_ACCOUNT_JSON_CONTENT to the raw JSON content, used by
    the GitHub Action where the key is stored as a secret). The service
    account must have at least read access to the spreadsheet.

Usage:
    python3 scripts/sync.py [--file-id FILE_ID] [--out-dir backup]
    python3 scripts/sync.py --xlsx export.xlsx     # from a file you exported by hand
"""

import argparse
import io
import json
import os
import re
import sys
import tempfile

import openpyxl

DEFAULT_FILE_ID = '1HoeEFx_-alYJg6KtL9UUmmDZQZsMwSTY_biIoeSZoUw'
SCOPES = ['https://www.googleapis.com/auth/drive.readonly']

LANGUAGE_MAP = {
    'italiano': None, 'italian': None, 'it': None, 'ita': None,  # Italian is the default, omitted
    'inglese': 'English', 'english': 'English', 'en': 'English', 'eng': 'English',
    'spagnolo': 'Spanish', 'spanish': 'Spanish', 'es': 'Spanish', 'spa': 'Spanish',
    'tedesco': 'German', 'german': 'German', 'de': 'German', 'ger': 'German', 'deu': 'German',
    'francese': 'French', 'french': 'French', 'fr': 'French', 'fre': 'French', 'fra': 'French',
}


def get_credentials():
    from google.oauth2 import service_account

    key_path = os.environ.get('GOOGLE_SERVICE_ACCOUNT_JSON')
    key_content = os.environ.get('GOOGLE_SERVICE_ACCOUNT_JSON_CONTENT')

    if key_content:
        with tempfile.NamedTemporaryFile(mode='w', suffix='.json', delete=False) as f:
            f.write(key_content)
            key_path = f.name

    if not key_path:
        sys.exit(
            'Missing credentials: set GOOGLE_SERVICE_ACCOUNT_JSON (path) or '
            'GOOGLE_SERVICE_ACCOUNT_JSON_CONTENT (raw JSON) in the environment.'
        )

    return service_account.Credentials.from_service_account_file(key_path, scopes=SCOPES)


def download_xlsx(file_id):
    from googleapiclient.discovery import build
    from googleapiclient.http import MediaIoBaseDownload

    creds = get_credentials()
    service = build('drive', 'v3', credentials=creds)

    request = service.files().export_media(
        fileId=file_id,
        mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    )
    buffer = io.BytesIO()
    downloader = MediaIoBaseDownload(buffer, request)
    done = False
    while not done:
        _, done = downloader.next_chunk()
    buffer.seek(0)
    return buffer


def normalize_language(raw):
    if not raw:
        return None
    return LANGUAGE_MAP.get(raw.strip().lower(), raw.strip())


# Other names a column may be given by hand (same as HEADER_ALIASES in api.gs).
HEADER_ALIASES = {'cover': 'coverurl', 'coverimage': 'coverurl', 'copertina': 'coverurl'}


def normalize_header_key(cell):
    # Strips spaces/punctuation so header variants like "Library/Shelf",
    # "Library" or "Lent By (family member)" all normalize predictably.
    key = re.sub(r'[^a-z0-9]', '', str(cell).strip().lower())
    return HEADER_ALIASES.get(key, key)


def header_index(header_row):
    return {normalize_header_key(cell): i for i, cell in enumerate(header_row) if cell}


def text(value):
    """Cell value as the app expects it: no trailing .0 on numbers read as floats."""
    if value is None:
        return ''
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def iso_date(value):
    if hasattr(value, 'strftime'):
        return value.strftime('%Y-%m-%d')
    return text(value)


def dmy_date(value):
    if hasattr(value, 'strftime'):
        return value.strftime('%d/%m/%Y')
    return text(value)


# The family's order: the Settings tab's Family column when the sheet has one
# (load_family below), otherwise this, like FAMILY_MEMBERS in apps-script/api.gs.
FAMILY = ['Papà', 'Mamma', 'Marco', 'Giulia', 'Luca', 'Pietro', 'Elena', 'Davide']


def load_family(workbook):
    """Puts the Settings tab's Family column (top to bottom) into FAMILY, as settings.gs does."""
    if 'Settings' not in workbook.sheetnames:
        return
    rows = list(workbook['Settings'].iter_rows(values_only=True))
    if not rows:
        return
    i = header_index(rows[0]).get('family')
    if i is None:
        return
    names = []
    for row in rows[1:]:
        name = text(row[i]) if i < len(row) else ''
        if name and name not in names:
            names.append(name)
    if names:
        FAMILY[:] = names


def family_order(names):
    rank = lambda n: (FAMILY.index(n) if n in FAMILY else len(FAMILY), n)
    return sorted(set(names), key=rank)


FORMATS = ['Kindle', 'Apple Books', 'eBook', 'Audiolibro']
FORMAT_ALIASES = {'kindle': 'Kindle', 'kindleedition': 'Kindle', 'amazonkindle': 'Kindle', 'applebooks': 'Apple Books',
                  'ibooks': 'Apple Books', 'apple': 'Apple Books', 'ebook': 'eBook', 'epub': 'eBook', 'pdf': 'eBook',
                  'digitale': 'eBook', 'audiolibro': 'Audiolibro', 'audiobook': 'Audiolibro', 'audible': 'Audiolibro',
                  'daaltri': 'Da altri', 'prestatodaaltri': 'Da altri', 'nonnostro': 'Da altri', 'borrowed': 'Da altri'}
# A book lent to us to read, not ours: always last.
NOT_OURS = 'Da altri'


def normalize_formats(value):
    out = []
    for x in value.split(','):
        x = x.strip()
        if x:
            out.append(FORMAT_ALIASES.get(re.sub(r'[^a-z]', '', x.lower()), x))
    out = list(dict.fromkeys(out))
    return sorted(out, key=lambda f: FORMATS.index(f) if f in FORMATS else len(FORMATS) + (f == NOT_OURS))


def _day(value):
    return value.strftime('%Y-%m-%d') if hasattr(value, 'strftime') else ''


def _has(value):
    return hasattr(value, 'strftime') or str(value if value is not None else '').strip() != ''


def parse_reads(workbook, sheet='ReadLog', date_col='finished', reading=False):
    """{BookID: {reader: 'yyyy-mm-dd' or ''}} from ReadLog (or ToRead with date_col 'added'),
    like readsByBook_() / toReadByBook_() in api.gs. In ReadLog a row with Started and no
    Finished is a book being read now: left out of the reads, and the only rows kept with
    reading=True (dated by Started), like readingByBook_()."""
    if sheet not in workbook.sheetnames:
        return {}
    rows = list(workbook[sheet].iter_rows(values_only=True))
    if not rows:
        return {}
    idx = header_index(rows[0])
    reads = {}
    for row in rows[1:]:
        def cell(name):
            i = idx.get(name)
            return row[i] if i is not None and i < len(row) else None
        book_id, reader = text(cell('bookid')), text(cell('reader'))
        if not book_id or not reader:
            continue
        is_open = sheet == 'ReadLog' and _has(cell('started')) and not _has(cell('finished'))
        if is_open != reading:
            continue
        day = _day(cell('started' if reading else date_col))
        per_book = reads.setdefault(book_id, {})
        if reader not in per_book or day > per_book[reader]:
            per_book[reader] = day
    return reads


def parse_order(workbook):
    """{BookID: {reader: n}} from ToRead's Priority column, like toReadOrder_() in api.gs."""
    if 'ToRead' not in workbook.sheetnames:
        return {}
    rows = list(workbook['ToRead'].iter_rows(values_only=True))
    if not rows:
        return {}
    idx = header_index(rows[0])
    if 'priority' not in idx:
        return {}
    order = {}
    for row in rows[1:]:
        def cell(name):
            i = idx.get(name)
            return row[i] if i is not None and i < len(row) else None
        book_id, reader = text(cell('bookid')), text(cell('reader'))
        try:
            n = float(cell('priority'))
        except (TypeError, ValueError):
            continue
        if book_id and reader and n > 0:
            order.setdefault(book_id, {})[reader] = int(n) if n == int(n) else n
    return order


def parse_books(workbook):
    """Same compact shape as parseBooks() in apps-script/api.gs."""
    if 'Books' not in workbook.sheetnames:
        return []
    reads = parse_reads(workbook)
    to_read = parse_reads(workbook, 'ToRead', 'added')
    order = parse_order(workbook)
    reading = parse_reads(workbook, reading=True)
    rows = list(workbook['Books'].iter_rows(values_only=True))
    if not rows:
        return []
    idx = header_index(rows[0])

    books = []
    for row_number, row in enumerate(rows[1:], start=2):
        def cell(name):
            i = idx.get(name)
            return row[i] if i is not None and i < len(row) else None

        title = text(cell('title'))
        if not title:
            continue

        book = {'r': row_number, 't': title, 'a': text(cell('author'))}
        # Library lists the book's shelves, comma-separated (no repeats).
        shelves = list(dict.fromkeys(x.strip() for x in text(cell('library')).split(',') if x.strip()))
        optional = {
            'id': text(cell('bookid')),
            'l': ', '.join(shelves),
            'lang': normalize_language(text(cell('language'))),
            'h': text(cell('heldby')),
            'hf': text(cell('heldfrom')),
            'sn': text(cell('seriesname')),
            'so': text(cell('seriesorder')),
            'isbn': text(cell('isbn')),
            'pub': text(cell('publisher')),
            'year': text(cell('year')),
            'cover': text(cell('coverurl')),
            'subjects': text(cell('subjects')),
            'notes': text(cell('notes')),
            'bf': text(cell('borrowedfrom')),
            'g': text(cell('gone')),  # no longer in the house: Regalato, Venduto, Perso, Restituito
            'eo': text(cell('editionof')),  # the main edition of its work (F8)
            # "Added" was called "Scanned time" before prepareSheet.
            'added': iso_date(cell('added') if 'added' in idx else cell('scannedtime')),
        }
        book.update({k: v for k, v in optional.items() if v})

        # Copies is never fewer than the shelves.
        copies = cell('copies')
        copies = max(int(copies) if isinstance(copies, (int, float)) else 1, len(shelves), 1)
        if copies > 1:
            book['copies'] = copies
        # The copies on each shelf, as typed (the app makes them add up: shelfCounts in js/rules.js).
        per_shelf = text(cell('copiespershelf'))
        if per_shelf and len(shelves) > 1:
            book['pc'] = per_shelf

        # Digital copies we own (Kindle, Apple Books…), like normalizeFormats_() in api.gs.
        formats = normalize_formats(text(cell('format')))
        if formats:
            book['f'] = ', '.join(formats)

        # Who read it: ReadLog, plus the old ReadBy column until prepareSheet folds it in.
        when = dict(reads.get(book.get('id'), {}))
        for name in re.split(r'[,;]', text(cell('readby'))):
            if name.strip():
                when.setdefault(name.strip(), '')
        if when:
            book['rb'] = family_order(when)
            dated = {n: when[n] for n in book['rb'] if when[n]}
            if dated:
                book['rd'] = dated

        # Each person's Da leggere.
        if to_read.get(book.get('id')):
            book['tr'] = dict(to_read[book['id']])
        if order.get(book.get('id')):
            book['tp'] = dict(order[book['id']])

        # What each person is reading now.
        if reading.get(book.get('id')):
            book['rn'] = dict(reading[book['id']])

        books.append(book)
    return books


def parse_loans(workbook):
    """Active (unreturned) loans, same shape as parseLoans() in apps-script/api.gs."""
    if 'Loans' not in workbook.sheetnames:
        return []
    rows = list(workbook['Loans'].iter_rows(values_only=True))
    if not rows:
        return []
    idx = header_index(rows[0])

    loans = []
    for row in rows[1:]:
        def cell(name):
            i = idx.get(name)
            return row[i] if i is not None and i < len(row) else None

        book = text(cell('booktitle'))
        if not book or cell('datereturned'):
            continue
        loans.append({
            'id': text(cell('loanid')),
            'bookId': text(cell('bookid')),
            'book': book,
            'library': text(cell('library')),
            'lentBy': text(cell('lentbyfamilymember')),
            'borrowedBy': text(cell('borrowedbyexternal')),
            'dateLent': dmy_date(cell('datelent')),
            'expectedReturn': dmy_date(cell('expectedreturn')),
            'notes': text(cell('notes')),
        })
    return loans


def parse_wishlist(workbook):
    """The books to buy, same shape as parseWishlist_() in apps-script/wishlist.gs:
    {w, t, a, isbn, cover, link, by, added, notes}, empty fields left out."""
    if 'Wishlist' not in workbook.sheetnames:
        return []
    rows = list(workbook['Wishlist'].iter_rows(values_only=True))
    if not rows:
        return []
    idx = header_index(rows[0])

    wishes = []
    for n, row in enumerate(rows[1:], start=2):
        def cell(name):
            i = idx.get(name)
            return row[i] if i is not None and i < len(row) else None

        title = text(cell('title'))
        if not title:
            continue
        added = cell('added')
        wish = {'w': text(cell('wishid')) or f'row:{n}', 't': title}
        for key, value in (('a', text(cell('author'))), ('isbn', text(cell('isbn'))), ('cover', text(cell('coverurl'))),
                           ('link', text(cell('link'))), ('by', text(cell('requestedby'))),
                           ('added', added.strftime('%Y-%m-%d') if hasattr(added, 'strftime') else ''), ('notes', text(cell('notes')))):
            if value:
                wish[key] = value
        wishes.append(wish)
    return wishes


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--file-id', default=os.environ.get('LIBRARY_FILE_ID', DEFAULT_FILE_ID))
    parser.add_argument('--xlsx', help='read this exported .xlsx instead of downloading the sheet')
    parser.add_argument('--out-dir', default='backup')
    args = parser.parse_args()

    if args.xlsx:
        source = args.xlsx
    else:
        print(f'Downloading spreadsheet {args.file_id}…')
        source = download_xlsx(args.file_id)
    workbook = openpyxl.load_workbook(source, data_only=True, read_only=True)

    load_family(workbook)
    books = parse_books(workbook)
    loans = parse_loans(workbook)
    wishes = parse_wishlist(workbook)

    os.makedirs(args.out_dir, exist_ok=True)
    for name, data in (('books.json', books), ('loans.json', loans), ('wishlist.json', wishes)):
        with open(os.path.join(args.out_dir, name), 'w', encoding='utf-8') as f:
            # One book per line: small diffs, still readable.
            f.write('[\n' + ',\n'.join(json.dumps(x, ensure_ascii=False) for x in data) + '\n]\n')

    print(f'Wrote {len(books)} books, {len(loans)} active loans and {len(wishes)} wishes to {args.out_dir}/')


if __name__ == '__main__':
    main()
