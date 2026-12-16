#!/usr/bin/env python3
"""Write the invented library that `?demo` runs on: data/demo/books.json and
data/demo/loans.json, in the compact format the Apps Script serves.

The real library is private (the web app needs the connection link to read
it), so the demo shows well-known books on the family's shelves instead, with
made-up reads, loans and borrowers. Dates are relative to the day it runs:
run it again now and then so "Letti nel <anno>" isn't empty.

    python3 scripts/make_demo.py
"""
import datetime as dt
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'data' / 'demo'
TODAY = dt.date.today()


def ago(days):
    return (TODAY - dt.timedelta(days=days)).isoformat()


def in_year(month, day=12):
    """A day of this year's `month`, or of last year's when that's still ahead."""
    d = dt.date(TODAY.year, month, day)
    return (d if d <= TODAY else d.replace(year=TODAY.year - 1)).isoformat()


BIANCA, LEGNO, CUBOTTI = 'Libreria bianca - soggiorno', 'Libreria legno - soggiorno', 'Cubotti - soggiorno'
PICCOLI, CUB_PICCOLI = 'Libreria bianca - studio', 'Cubotti - studio'
GRANDI, MENSOLA, ALE, SCALA = 'Cubotti - camera', 'Mensola - camera', 'Mensola - corridoio', 'Libreria - ingresso'

# title, author, year, subjects, shelves ('' for digital only), extra fields
BOOKS = [
    ('I promessi sposi', 'Alessandro Manzoni', '1840', 'Narrativa', SCALA, {'copies': 2}),
    ('Il nome della rosa', 'Umberto Eco', '1980', 'Narrativa', LEGNO, {}),
    ('Il visconte dimezzato', 'Italo Calvino', '1952', 'Narrativa', BIANCA, {'sn': 'I nostri antenati', 'so': '1'}),
    ('Il barone rampante', 'Italo Calvino', '1957', 'Narrativa', BIANCA, {'sn': 'I nostri antenati', 'so': '2'}),
    ('Il cavaliere inesistente', 'Italo Calvino', '1959', 'Narrativa', BIANCA, {'sn': 'I nostri antenati', 'so': '3'}),
    ('Il sentiero dei nidi di ragno', 'Italo Calvino', '1947', 'Narrativa', BIANCA, {}),
    ('La coscienza di Zeno', 'Italo Svevo', '1923', 'Narrativa', LEGNO, {}),
    ('Il fu Mattia Pascal', 'Luigi Pirandello', '1904', 'Narrativa', LEGNO, {'isbn': '9788807142819', 'pub': 'Feltrinelli'}),
    ('Uno, nessuno e centomila', 'Luigi Pirandello', '1926', 'Narrativa', LEGNO, {}),
    ('I Malavoglia', 'Giovanni Verga', '1881', 'Narrativa', SCALA, {}),
    ('Il Gattopardo', 'Giuseppe Tomasi di Lampedusa', '1958', 'Narrativa', LEGNO, {}),
    ('La luna e i falò', 'Cesare Pavese', '1950', 'Narrativa', LEGNO, {}),
    ('Se questo è un uomo', 'Primo Levi', '1947', 'Storia, Biografie', BIANCA, {'f': 'Kindle'}),
    ('La tregua', 'Primo Levi', '1963', 'Storia, Biografie', BIANCA, {}),
    ('Diario', 'Anne Frank', '1947', 'Storia, Biografie', GRANDI, {}),
    ('Orgoglio e pregiudizio', 'Jane Austen', '1813', 'Narrativa', MENSOLA, {}),
    ('Delitto e castigo', 'Fëdor Dostoevskij', '1866', 'Narrativa', CUBOTTI, {}),
    ('I fratelli Karamazov', 'Fëdor Dostoevskij', '1880', 'Narrativa', CUBOTTI, {}),
    ('Anna Karenina', 'Lev Tolstoj', '1877', 'Narrativa', CUBOTTI, {}),
    ('Guerra e pace', 'Lev Tolstoj', '1869', 'Narrativa', CUBOTTI, {}),
    ('Moby Dick', 'Herman Melville', '1851', 'Narrativa', LEGNO, {'isbn': '9788804203216', 'pub': 'Mondadori'}),
    ('Il grande Gatsby', 'Francis Scott Fitzgerald', '1925', 'Narrativa', MENSOLA, {}),
    ('1984', 'George Orwell', '1949', 'Narrativa', BIANCA, {'f': 'Kindle'}),
    ('La fattoria degli animali', 'George Orwell', '1945', 'Narrativa', BIANCA, {}),
    ('Il vecchio e il mare', 'Ernest Hemingway', '1952', 'Narrativa', MENSOLA, {}),
    ('Cent\'anni di solitudine', 'Gabriel García Márquez', '1967', 'Narrativa', LEGNO, {}),
    ('Il piccolo principe', 'Antoine de Saint-Exupéry', '1943', 'Ragazzi', f'{PICCOLI}, {GRANDI}', {}),
    ('Lo Hobbit', 'J. R. R. Tolkien', '1937', 'Narrativa, Ragazzi', GRANDI, {}),
    ('Il Signore degli Anelli', 'J. R. R. Tolkien', '1954', 'Narrativa', GRANDI, {}),
    ('Harry Potter e la pietra filosofale', 'J. K. Rowling', '1997', 'Ragazzi', ALE, {'sn': 'Harry Potter', 'so': '1'}),
    ('Harry Potter e la camera dei segreti', 'J. K. Rowling', '1998', 'Ragazzi', ALE, {'sn': 'Harry Potter', 'so': '2'}),
    ('Harry Potter e il prigioniero di Azkaban', 'J. K. Rowling', '1999', 'Ragazzi', ALE, {'sn': 'Harry Potter', 'so': '3'}),
    ('Il leone, la strega e l\'armadio', 'C. S. Lewis', '1950', 'Ragazzi', CUB_PICCOLI, {'sn': 'Le cronache di Narnia', 'so': '2'}),
    ('Il nipote del mago', 'C. S. Lewis', '1955', 'Ragazzi', CUB_PICCOLI, {'sn': 'Le cronache di Narnia', 'so': '1'}),
    ('Le avventure di Pinocchio', 'Carlo Collodi', '1883', 'Ragazzi', PICCOLI, {}),
    ('Cuore', 'Edmondo De Amicis', '1886', 'Ragazzi', PICCOLI, {}),
    ('Piccole donne', 'Louisa May Alcott', '1868', 'Ragazzi', GRANDI, {}),
    ('L\'isola del tesoro', 'Robert Louis Stevenson', '1883', 'Ragazzi', GRANDI, {}),
    ('Ventimila leghe sotto i mari', 'Jules Verne', '1870', 'Ragazzi', GRANDI, {}),
    ('Il giro del mondo in 80 giorni', 'Jules Verne', '1873', 'Ragazzi', GRANDI, {}),
    ('Robinson Crusoe', 'Daniel Defoe', '1719', 'Narrativa', LEGNO, {}),
    ('Don Chisciotte della Mancia', 'Miguel de Cervantes', '1605', 'Narrativa', LEGNO, {}),
    ('To Kill a Mockingbird', 'Harper Lee', '1960', 'Narrativa', MENSOLA, {'lang': 'English'}),
    ('The Catcher in the Rye', 'J. D. Salinger', '1951', 'Narrativa', MENSOLA, {'lang': 'English'}),
    ('La Divina Commedia', 'Dante Alighieri', '1321', 'Poesia', SCALA, {'copies': 3}),
    ('Canti', 'Giacomo Leopardi', '1835', 'Poesia', SCALA, {}),
    ('Ossi di seppia', 'Eugenio Montale', '1925', 'Poesia', SCALA, {}),
    ('Iliade', 'Omero', '', 'Poesia, Letteratura', SCALA, {}),
    ('Odissea', 'Omero', '', 'Poesia, Letteratura', SCALA, {}),
    ('Amleto', 'William Shakespeare', '1603', 'Teatro', CUBOTTI, {}),
    ('Sei personaggi in cerca d\'autore', 'Luigi Pirandello', '1921', 'Teatro', CUBOTTI, {}),
    ('Confessioni', 'Agostino d\'Ippona', '400', 'Spiritualità', SCALA, {}),
    ('Fioretti di San Francesco', 'Anonimo', '1390', 'Spiritualità', SCALA, {}),
    ('Pensieri', 'Blaise Pascal', '1670', 'Filosofia', SCALA, {}),
    ('La Repubblica', 'Platone', '', 'Filosofia', SCALA, {}),
    ('Il Principe', 'Niccolò Machiavelli', '1532', 'Società e politica', SCALA, {}),
    ('L\'origine delle specie', 'Charles Darwin', '1859', 'Scienze', CUBOTTI, {}),
    ('La scienza in cucina e l\'arte di mangiar bene', 'Pellegrino Artusi', '1891', 'Cucina', SCALA, {}),
    ('Le vite', 'Giorgio Vasari', '1550', 'Arte, Biografie', SCALA, {}),
    ('Frankenstein', 'Mary Shelley', '1818', 'Narrativa', '', {'f': 'Kindle', 'lang': 'English'}),
    ('Dracula', 'Bram Stoker', '1897', 'Narrativa', '', {'f': 'Apple Books'}),
    ('Il ritratto di Dorian Gray', 'Oscar Wilde', '1890', 'Narrativa', '', {'f': 'eBook'}),
    # Editions (F8), added at the end so the BookIDs above stay as they are. Another Italian
    # edition of a book we have, not linked yet: Libreria proposes the pair ("forse in più
    # edizioni"). A translation, in its own series: never proposed, series are per language.
    ('Il fu Mattia Pascal', 'Luigi Pirandello', '1993', 'Narrativa', f'{SCALA}, {PICCOLI}',
     {'isbn': '9788804439127', 'pub': 'Mondadori', 'copies': 3, 'pc': '2, 1', 'key': 'Il fu Mattia Pascal (Mondadori)'}),
    ('Moby Dick', 'Herman Melville', '2012', 'Narrativa', MENSOLA,
     {'isbn': '9780141198002', 'pub': 'Penguin', 'lang': 'English', 'sn': 'Penguin English Library', 'so': '1',
      'key': 'Moby Dick (English)'}),
]

# Who read what, and when: (title, reader, finished)
READS = [
    ('Il nome della rosa', 'Papà', in_year(2)), ('Il Gattopardo', 'Papà', in_year(5)), ('Moby Dick', 'Papà', '2024-08-20'),
    ('Orgoglio e pregiudizio', 'Mamma', in_year(1)), ('Piccole donne', 'Mamma', '2023-07-02'), ('Anna Karenina', 'Mamma', in_year(9)),
    ('1984', 'Marco', in_year(1, 20)), ('La fattoria degli animali', 'Marco', in_year(3)), ('Il visconte dimezzato', 'Marco', in_year(4)),
    ('Il barone rampante', 'Marco', in_year(6)), ('Se questo è un uomo', 'Marco', in_year(9, 3)), ('Delitto e castigo', 'Marco', in_year(10)),
    ('Lo Hobbit', 'Marco', '2019-06-15'), ('Il Signore degli Anelli', 'Marco', '2020-01-30'), ('Frankenstein', 'Marco', '2024-11-02'),
    ('Harry Potter e la pietra filosofale', 'Giulia', in_year(3)), ('Harry Potter e la camera dei segreti', 'Giulia', in_year(7)),
    ('Il piccolo principe', 'Luca', in_year(4)), ('Le avventure di Pinocchio', 'Elena', in_year(2)), ('Cuore', 'Pietro', '2025-03-10'),
    ('Il fu Mattia Pascal (Mondadori)', 'Mamma', in_year(8)),
]
READING = [('Il nome della rosa', 'Marco', ago(12)), ('I fratelli Karamazov', 'Mamma', ago(30)), ('Harry Potter e il prigioniero di Azkaban', 'Giulia', ago(5))]
TO_READ = [('Il cavaliere inesistente', 'Marco', ago(90)), ('Cent\'anni di solitudine', 'Marco', ago(40)), ('Dracula', 'Marco', ago(10)),
           ('Guerra e pace', 'Papà', ago(60))]
HELD = {'Il nome della rosa': 'Marco', 'Il sentiero dei nidi di ragno': 'Marco', 'Harry Potter e il prigioniero di Azkaban': 'Giulia',
        'I fratelli Karamazov': 'Mamma'}
# title, lent by, borrowed by (invented), lent days ago, due in days (negative: late)
LOANS = [('La coscienza di Zeno', 'Marco', 'Sara B.', 75, -15), ('Il vecchio e il mare', 'Mamma', 'Luca R.', 20, 40),
         ('Ventimila leghe sotto i mari', 'Papà', 'famiglia Rossi', 9, None)]


def it_date(iso):
    y, m, d = iso.split('-')
    return f'{d}/{m}/{y}'


def main():
    by_title, books = {}, []
    for i, (title, author, year, subjects, shelves, extra) in enumerate(BOOKS):
        b = {'r': i + 2, 'id': f'B{i + 1:04d}', 't': title, 'a': author}
        if shelves:
            b['l'] = shelves
        if year:
            b['year'] = year
        b['subjects'] = subjects
        key = extra.pop('key', title)  # a second edition of a title has a name of its own here
        b.update(extra)
        b['added'] = ago(400 - i * 6)
        books.append(b)
        by_title[key] = b
    for title, who, day in READS:
        b = by_title[title]
        b.setdefault('rb', []).append(who)
        b.setdefault('rd', {})[who] = day
    for title, who, day in READING:
        by_title[title].setdefault('rn', {})[who] = day
    for title, who, day in TO_READ:
        by_title[title].setdefault('tr', {})[who] = day
    for title, who in HELD.items():
        by_title[title]['h'] = who
    order = ['Papà', 'Mamma', 'Marco', 'Giulia', 'Luca', 'Pietro', 'Elena', 'Davide']
    for b in books:
        if 'rb' in b:
            b['rb'].sort(key=order.index)
    loans = []
    for k, (title, lent_by, to, days, due) in enumerate(LOANS):
        b = by_title[title]
        loans.append({'id': f'L{k + 1:03d}', 'bookId': b['id'], 'book': title, 'library': b.get('l', '').split(', ')[0],
                      'lentBy': lent_by, 'borrowedBy': to, 'dateLent': it_date(ago(days)),
                      'expectedReturn': it_date(ago(-due)) if due is not None else '', 'notes': ''})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'books.json').write_text(json.dumps(books, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    (OUT / 'loans.json').write_text(json.dumps(loans, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'{len(books)} books, {len(loans)} loans → {OUT.relative_to(ROOT)}')


if __name__ == '__main__':
    main()
