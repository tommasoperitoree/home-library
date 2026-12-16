// How titles and authors are written, copied word for word from
// apps-script/tidy.gs: the sheet tidies what it's given, and so does the app's
// guess (rules.js), so a book doesn't change on screen when the sheet
// answers. tests/parity.test.js checks the text is still the same, which is
// why Prettier leaves this file alone (.prettierignore): change tidy.gs, then
// copy the block here again.

// Titles are written "Titolo. Sottotitolo": the catalogues' "Titolo : sottotitolo"
// (and "Titolo: sottotitolo") become a full stop and a capital. A title that
// already ends in ? ! . … keeps its own mark. "12:30" stays as it is.
function tidyTitle_(raw) {
  const s = String(raw === null || raw === undefined ? '' : raw)
    .replace(/\s+/g, ' ')
    .trim();
  const re = /\s*:\s*/g;
  let out = '',
    at = 0,
    m;
  while ((m = re.exec(s))) {
    if (m.index < at) continue;
    const before = s[m.index - 1] || '',
      after = s[m.index + m[0].length] || '';
    if (m[0] === ':' && /\d/.test(before) && /\d/.test(after)) continue;
    out += s.slice(at, m.index);
    at = m.index + m[0].length;
    if (!after) break; // a colon at the end: dropped
    if (!/[.?!…]$/.test(out)) out += '.';
    out += ' ';
    // The subtitle's first letter, past any opening quote or bracket (not "17 giorni").
    const k = s.slice(at).search(/[\p{L}\p{N}]/u);
    if (k >= 0 && /\p{L}/u.test(s[at + k]) && !/:/.test(s.slice(at, at + k))) {
      out += s.slice(at, at + k) + s[at + k].toLocaleUpperCase('it');
      at += k + 1;
      re.lastIndex = at;
    }
  }
  return out + s.slice(at);
}

// Authors are written "Nome Cognome, Nome Cognome": the catalogues' dates and
// roles in angle brackets ("Umberto <1932-2016> Eco", "Laura <traduttrice>
// Russo") go, initials get a space ("J.K. Rowling" → "J. K. Rowling", not
// "AA.VV."), "; " between names becomes ", ", a name given twice is kept once,
// two people run together ("Luciana Giussani Angela Giussani") are split, and
// a pope is "Papa Benedetto XVI" (see popeName_).
function tidyAuthor_(raw) {
  const s = dropAuthorBrackets_(raw);
  const out = [],
    seen = {};
  for (let name of s.split(/\s*[;,]\s*/)) {
    name = name
      .replace(/(?<!\p{L})(\p{Lu})\.\s*(?=\p{Lu})/gu, '$1. ')
      .replace(/\s+/g, ' ')
      .trim();
    name = popeName_(name);
    const two = name.match(/^(\S+) (\S+) (\S+) \2$/); // "Luciana Giussani Angela Giussani"
    for (const one of two ? [two[1] + ' ' + two[2], two[3] + ' ' + two[2]] : [name]) {
      const key = one
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '');
      if (!key || seen[key]) continue;
      seen[key] = true;
      out.push(one);
    }
  }
  return out.join(', ');
}

// Books that have no author of their own: songbooks, dictionaries,
// encyclopedias, Bibles and Gospels, liturgy, the driving-licence manuals,
// Le mille e una notte. Written "AA.VV." when the author is empty (never over
// an author someone wrote: "Canto di Natale", "La prima Bibbia" by Franceschini).
const NO_AUTHOR = 'AA.VV.';
function isAuthorless_(title) {
  const t = String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  return /\b(canti|canto|cancionero|canzoniere|liederbuch|songbook|book of hours|dizionari[oe]?|dictionar(y|ies)|enciclopedia|encyclopedia|atlante|bibbia|vangel[oi]|atti degli apostoli|triduo|liturgi[ae]|messale|patenti|mille e una notte)\b/.test(
    t,
  );
}

// Angle brackets out: dates and roles go, but SBN's "Benedictus <papa ; 16.>"
// keeps "papa 16." (without the ";" that would split it in two).
function dropAuthorBrackets_(raw) {
  return String(raw === null || raw === undefined ? '' : raw).replace(/<([^>]*)>/g, (m, inside) =>
    /\bpapa\b/i.test(inside) ? ' ' + inside.replace(/[;,]/g, ' ') + ' ' : ' ',
  );
}

// "Benedictus 16. papa", "Papa Benedictus XVI", "papa Francesco" →
// "Papa Benedetto XVI", "Papa Francesco": "Papa", the Italian name, the
// number in Roman numerals. Only with the word "papa" ("Mary Pope Osborne"
// and "Joseph Ratzinger" stay as they are).
const POPE_NAMES_ = {
  benedictus: 'Benedetto',
  franciscus: 'Francesco',
  ioannes: 'Giovanni',
  johannes: 'Giovanni',
  iohannes: 'Giovanni',
  paulus: 'Paolo',
  pius: 'Pio',
  leo: 'Leone',
  gregorius: 'Gregorio',
  clemens: 'Clemente',
  innocentius: 'Innocenzo',
  urbanus: 'Urbano',
  bonifatius: 'Bonifacio',
  sixtus: 'Sisto',
  alexander: 'Alessandro',
};
function popeName_(name) {
  if (!/(^|\s)papa(\s|$)/i.test(name)) return name;
  let n = '';
  const words = name
    .split(/\s+/)
    .filter((w) => {
      if (/^papa$/i.test(w)) return false;
      const arabic = w.match(/^(\d+)\.?$/);
      if (arabic) {
        n = romanNumeral_(Number(arabic[1]));
        return false;
      }
      if (/^[IVXL]+\.?$/.test(w)) {
        n = w.replace('.', '');
        return false;
      }
      return true;
    })
    .map((w) => POPE_NAMES_[w.toLowerCase()] || w);
  if (!words.length) return name;
  return ['Papa'].concat(words, n ? [n] : []).join(' ');
}

function romanNumeral_(n) {
  let out = '';
  [
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ].forEach(([v, r]) => {
    while (n >= v) {
      out += r;
      n -= v;
    }
  });
  return out;
}

export { tidyTitle_, tidyAuthor_, isAuthorless_, NO_AUTHOR };
