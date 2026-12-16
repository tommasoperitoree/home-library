// Subjects: a short, fixed list the app offers as chips and as a filter,
// instead of the free-text subject headings the catalogues return.
//
// The list follows the Dewey Decimal Classification, the scheme Italian
// libraries use (SBN gives every record it has classified a Dewey number,
// e.g. "853.92 NARRATIVA ITALIANA, 2000-"), cut down to what makes sense on
// a family's shelves: literature split into its forms (fiction, poetry,
// drama), religion split into Bible / spirituality / the rest, and two
// subjects Dewey doesn't have as classes but every library shelves apart,
// Ragazzi and Fumetti (graphic novels are 741.5).
//
// Where a book comes from, in order of trust:
//   1. its Dewey number (SBN, or Open Library's dewey_decimal_class)
//   2. words in its subject headings (SBN "soggetti"), in Open Library's
//      subjects or in Google Books' categories ("Juvenile Fiction", "Religion")
//   3. no ISBN, or nothing for this edition: SBN searched by title and author,
//      the Dewey number most of the other editions carry
//   4. still nothing: what most of the same author's books in the sheet are
//      (two of them at least)
// At most three per book. The list in use is the Settings tab's Subject column
// (settings.gs); this one is for a sheet without it. A subject added there
// is offered in the app and kept on books, but only those below are ever
// guessed from a Dewey number or a heading.

const SUBJECTS = [
  'Narrativa',
  'Poesia',
  'Teatro',
  'Letteratura',
  'Ragazzi',
  'Fumetti',
  'Bibbia',
  'Spiritualità',
  'Religione',
  'Filosofia',
  'Psicologia',
  'Società e politica',
  'Educazione e famiglia',
  'Lingue',
  'Scienze',
  'Medicina e salute',
  'Cucina',
  'Tecnica',
  'Arte',
  'Musica e spettacolo',
  'Sport e giochi',
  'Storia',
  'Geografia e viaggi',
  'Biografie',
  'Opere generali',
];
const SUBJECTS_MAX = 3;

/** Subjects for a Dewey number such as "853.92 (21.) NARRATIVA ITALIANA" or "940.54217092". */
function deweySubjects_(raw) {
  const m = String(raw || '')
    .trim()
    .match(/^(\d{3})(?:\.(\d+))?/);
  if (!m) return [];
  const n = Number(m[1]),
    dec = m[2] || '',
    full = m[1] + (dec ? '.' + dec : '');
  const out = [];
  if (n < 100) out.push('Opere generali');
  else if (n < 200) out.push(n >= 150 && n < 160 ? 'Psicologia' : 'Filosofia');
  else if (n < 300) out.push(n >= 220 && n < 230 ? 'Bibbia' : n >= 240 && n < 250 ? 'Spiritualità' : 'Religione');
  else if (n < 400)
    out.push((n >= 370 && n < 380) || /^306\.8/.test(full) ? 'Educazione e famiglia' : 'Società e politica');
  else if (n < 500) out.push('Lingue');
  else if (n < 600) out.push('Scienze');
  else if (n < 700)
    out.push(
      n >= 610 && n < 620
        ? 'Medicina e salute'
        : n === 641
          ? 'Cucina'
          : n === 649
            ? 'Educazione e famiglia'
            : 'Tecnica',
    );
  else if (n < 800)
    out.push(/^741\.5/.test(full) ? 'Fumetti' : n < 780 ? 'Arte' : n < 793 ? 'Musica e spettacolo' : 'Sport e giochi');
  else if (n < 900) {
    // 8[lang][form]: 853 = Italian fiction. Languages with a decimal
    // subdivision carry the form after it: 891.73 Russian fiction, 869.3 Portuguese.
    let form = n % 10;
    if (n < 810) form = -1;
    else if (n >= 890 || n === 839) form = Number(dec[1]);
    else if (n % 10 === 9) form = Number(dec[0]);
    out.push({ 1: 'Poesia', 2: 'Teatro', 3: 'Narrativa' }[form] || 'Letteratura');
  } else out.push(n >= 920 && n < 930 ? 'Biografie' : n >= 910 && n < 920 ? 'Geografia e viaggi' : 'Storia');
  // "092" is Dewey's standard subdivision for persons: biographies of a saint,
  // a soldier… In 900-999 a decimal starting "09" is a period instead (945.092
  // is Italy from 1945), so there it counts only further along (940.54217092).
  const persons = n >= 900 ? /^\d+092/.test(dec) && !/^09/.test(dec) : /092/.test(dec);
  if (n >= 100 && persons && out.indexOf('Biografie') < 0) out.push('Biografie');
  return out;
}

// Words in subject headings or categories (Italian or English, accents removed).
const SUBJECT_WORDS = [
  [/per ragazzi|per bambini|juvenile|children|young adult|infanzia/, 'Ragazzi'],
  [/fumett|comics|graphic novel|manga/, 'Fumetti'],
  [/biogra(f|ph)|memorie|diari\b|diario|memoir|testimonianz/, 'Biografie'],
  [/\b(romanz|narrativa|racconti|fiction|novels?\b|fantasy|gialli|thriller)/, 'Narrativa'],
  [/poesi|poetry|poems/, 'Poesia'],
  [/\bteatro\b|\bdrama\b/, 'Teatro'],
  [/critica letteraria|literary criticism|literary collections/, 'Letteratura'],
  [/bibbia|\bbibles?\b|vangel|gospel|\bsalmi\b/, 'Bibbia'],
  [/spiritualita|vita cristiana|preghier|prayer|spiritual life|esercizi spirituali/, 'Spiritualità'],
  [
    /religion|cristianes|christian|\bchiesa\b|church|teologi|theolog|cattolic|catholic|<santo>|<santa>|\bsanti\b|\bpapa\b|\bpope\b|\bfede\b|vocazione|gesu cristo/,
    'Religione',
  ],
  [/filosof|philosoph/, 'Filosofia'],
  [/psicolog|psycholog|self-help/, 'Psicologia'],
  [
    /famiglia|family|genitori|parenting|educazione|education|\bscuola\b|matrimonio|marriage|adolescen/,
    'Educazione e famiglia',
  ],
  [
    /politic|societa|sociolog|social science|econom|business|diritto|\blaw\b|mafia|terroris|immigra/,
    'Società e politica',
  ],
  [/grammatic|dizionar|dictionar|foreign language|language arts|linguistica/, 'Lingue'],
  [
    /scienz|science|\bnature\b|animali|animals|astronom|universo|matematic|mathemat|\bfisica\b|physics|biolog|chimica/,
    'Scienze',
  ],
  [/medicin|medical|salute|health|malati|malattia|\bcoma\b/, 'Medicina e salute'],
  [/cucina|cooking|ricett|recipes/, 'Cucina'],
  [/tecnolog|technology|engineering|informatica|computer/, 'Tecnica'],
  [
    /\barte\b|\bart\b|pittur|painting|fotograf|photograph|architett|architecture|scultur|presepi|crafts|hobbies/,
    'Arte',
  ],
  [/music|canzon|cinema|\bfilm|performing arts/, 'Musica e spettacolo'],
  [/\bsport|calcio|soccer|basket|pallacanestro|\bgames\b|giochi|recreation/, 'Sport e giochi'],
  [
    /\bstoria\b|\bhistory\b|guerra mondiale|world war|resistenza|risorgimento|antifascis|campi di concentramento|holocaust/,
    'Storia',
  ],
  [/viagg|travel|geograf/, 'Geografia e viaggi'],
  [/enciclopedi|encyclopedi/, 'Opere generali'],
];

function wordSubjects_(texts) {
  const s = (texts || [])
    .filter(Boolean)
    .join(' ; ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/non-?fiction/g, ' ');
  if (!s.trim()) return [];
  return SUBJECT_WORDS.filter(([re]) => re.test(s)).map(([, subject]) => subject);
}

/** { dewey, words: [strings] } → up to SUBJECTS_MAX subjects, Dewey first. */
function subjectsFor_(src) {
  const out = [];
  [].concat(deweySubjects_(src.dewey), wordSubjects_(src.words)).forEach((x) => {
    if (out.indexOf(x) < 0) out.push(x);
  });
  return out.slice(0, SUBJECTS_MAX);
}

function parseSubjects_(value) {
  return String(value || '')
    .split(/\s*,\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}
/** True when the cell already holds only subjects from the list (and at least one). */
function isClassified_(value) {
  const list = parseSubjects_(value);
  return list.length > 0 && list.every((s) => SUBJECTS.indexOf(s) >= 0);
}
/** Keeps known subjects, in list order, at most SUBJECTS_MAX. */
function formatSubjects_(list) {
  const known = (Array.isArray(list) ? list : parseSubjects_(list)).filter((s) => SUBJECTS.indexOf(s) >= 0);
  return SUBJECTS.filter((s) => known.indexOf(s) >= 0)
    .slice(0, SUBJECTS_MAX)
    .join(', ');
}

/**
 * Looks a book up in the catalogues just for its subjects (the backfill).
 * `book.subjects` may hold the old free-text headings: they count as words.
 * `byAuthor` (authorSubjectsIndex_) is the last resort. Returns a list,
 * empty when nothing matched.
 */
function classifyBook_(book, byAuthor) {
  const words = [book.subjects];
  let dewey = '';
  const isbn = isbnKey_(book.isbn); // api.gs
  if (isbn.length === 13) {
    const sbn = sbnRecord_(isbn); // enrich.gs
    if (sbn) {
      dewey = sbn.dewey;
      words.push(sbn.soggetti);
    }
    if (!dewey) {
      const ol = openLibraryRecord_(isbn); // enrich.gs
      if (ol) {
        dewey = ol.dewey;
        words.push(ol.subjects);
      }
    }
    if (!dewey) words.push(googleCategories_(isbn)); // covers.gs
  }
  let found = subjectsFor_({ dewey, words });
  if (!dewey) {
    const other = sbnDeweyByTitle_(book);
    if (other) found = subjectsFor_({ dewey: other, words });
  }
  if (!found.length && byAuthor) found = authorSubjects_(book.author, byAuthor);
  return found;
}

// Other editions in SBN, by title and the first author's surname: records
// whose title starts like ours and that name the author. Of the first few
// with a Dewey number, the class most of them share (a film or a theatre
// programme with the same title is outvoted). '' when none.
const SBN_EDITIONS_MAX = 8;
function sbnDeweyByTitle_(book) {
  const title = String(book.title || '')
    .split(/\. |: /)[0]
    .trim();
  const fold = (s) => _foldKey_(String(s || '').replace(/\*/g, '')); // sheet.gs
  const want = fold(title).slice(0, 25);
  if (want.length < 3) return '';
  const first = String(book.author || '')
    .split(/\s*[,;]\s*/)[0]
    .trim();
  const surname = first && first !== 'AA.VV.' ? fold(first.split(/\s+/).pop()) : '';
  const data = fetchJson_(
    'https://opac.sbn.it/opacmobilegw/search.json?any=' + encodeURIComponent((title + ' ' + surname).trim()),
  ); // enrich.gs
  const recs = ((data && data.briefRecords) || [])
    .filter(
      (r) =>
        r.codiceIdentificativo &&
        fold(r.titolo).indexOf(want) === 0 &&
        (!surname || fold((r.autorePrincipale || '') + ' ' + (r.titolo || '')).indexOf(surname) >= 0),
    )
    .slice(0, SBN_EDITIONS_MAX);
  if (!recs.length) return '';
  const res = fetchAllSafe_(
    recs.map((r) => ({
      url: 'https://opac.sbn.it/opacmobilegw/full.json?bid=' + encodeURIComponent(r.codiceIdentificativo),
      muteHttpExceptions: true,
    })),
  ); // covers.gs
  const votes = {},
    example = {};
  res.forEach((resp) => {
    if (!resp || resp.getResponseCode() !== 200) return;
    let full;
    try {
      full = JSON.parse(resp.getContentText());
    } catch (e) {
      return;
    }
    const d = String((full && full.classificazioneDewey) || '').trim();
    const cls = (d.match(/^\d{3}/) || [])[0];
    if (!cls) return;
    votes[cls] = (votes[cls] || 0) + 1;
    if (!example[cls]) example[cls] = d;
  });
  const best = Object.keys(votes).sort((a, b) => votes[b] - votes[a])[0];
  return best ? example[best] : '';
}

// The sheet's classified books by person: { personKey: [[subjects]…] }.
function _personKey_(name) {
  return _foldKey_(name).replace(/ /g, '');
} // sheet.gs
function authorSubjectsIndex_(t) {
  const ca = t.col('author'),
    cs = t.col('subjects'),
    out = {};
  if (ca < 0 || cs < 0) return out;
  for (let i = 1; i < t.values.length; i++) {
    const subs = String(t.values[i][cs] || '').trim();
    if (!isClassified_(subs)) continue;
    String(t.values[i][ca] || '')
      .split(/\s*[,;]\s*/)
      .forEach((n) => {
        const k = _personKey_(n);
        if (k && k !== 'aavv') (out[k] = out[k] || []).push(parseSubjects_(subs));
      });
  }
  return out;
}

// The subjects more than half of the first author's books have, when there
// are two books of theirs at least.
function authorSubjects_(author, byAuthor) {
  const first = String(author || '').split(/\s*[,;]\s*/)[0];
  const theirs = byAuthor[_personKey_(first)] || [];
  if (theirs.length < 2) return [];
  const n = {};
  theirs.forEach((list) =>
    list.forEach((s) => {
      n[s] = (n[s] || 0) + 1;
    }),
  );
  return Object.keys(n)
    .filter((s) => n[s] * 2 > theirs.length)
    .sort((a, b) => n[b] - n[a])
    .slice(0, SUBJECTS_MAX);
}

/**
 * Replaces every Subjects cell that isn't purely from the list: with the
 * subjects its words map to ("libri per ragazzi" → Ragazzi), or with nothing
 * when none do (an author's name, "Sublime"…). No network, the whole sheet
 * at once; the backfill then fills the empty ones that have an ISBN from
 * their Dewey number. Returns { replaced, cleared }.
 * Menu 📚 Libreria → Riordina gli argomenti, or run it from the editor.
 */
function cleanSubjects() {
  const guard = LockService.getDocumentLock(); // not while the backfill is writing
  if (guard) guard.waitLock(60000);
  try {
    const r = withLock_(() => cleanSubjects_(openLibrary_()), 30000); // api.gs
    const msg = `${plural_(r.replaced, 'sostituito', 'sostituiti')}, ${plural_(r.cleared, 'svuotato', 'svuotati')}`;
    Logger.log(`Argomenti: ${msg}`);
    try {
      SpreadsheetApp.getActive().toast(msg, 'Argomenti', 6);
    } catch (e) {
      /* from the editor */
    }
    return r;
  } finally {
    if (guard) guard.releaseLock();
  }
}

function cleanSubjects_(ss) {
  const t = _booksTable_(ss); // api.gs
  const c = t.col('subjects');
  let replaced = 0,
    cleared = 0;
  if (c < 0 || t.values.length < 2) return { replaced, cleared };
  const out = t.values.slice(1).map((row) => {
    const raw = String(row[c] || '').trim();
    if (!raw || isClassified_(raw)) return [row[c]];
    const next = formatSubjects_(subjectsFor_({ words: [raw] }).concat(parseSubjects_(raw)));
    if (next) replaced++;
    else cleared++;
    return [next];
  });
  if (replaced || cleared) t.sheet.getRange(2, c + 1, out.length, 1).setValues(out);
  return { replaced, cleared };
}
