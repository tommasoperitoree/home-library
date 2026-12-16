// Who lives in the house and where the books live.
//
// The lists come from the sheet's Settings tab (apps-script/settings.gs),
// sent with the library: applySettings() puts them into these same arrays,
// so a new shelf, person or subject needs no change here. The lists below
// are only for a sheet without that tab, and for the first start offline.
//
// MEMBERS order is the order every list in the app uses. SHELVES `key` is
// the exact value of the Library column in the sheet; a shelf that appears
// in the sheet but not here still works, it just shows its full name
// everywhere. A drawn face comes from the sheet, per name; anyone else gets an initial.

// The family. The real one is in the sheet's Settings tab (Family, and each
// person's drawn face in the Face column, sent only to connected devices):
// this repository is public, so the names here are invented, for the demo
// and for a sheet without that tab. Anyone without a face gets an initial.
export const MEMBERS = ['Papà', 'Mamma', 'Marco', 'Giulia', 'Luca', 'Pietro', 'Elena', 'Davide'].map((name) => ({
  name,
  face: '',
}));

export const SHELVES = [
  { key: 'Libreria bianca - soggiorno', short: 'Bianca · Soggiorno', room: 'Soggiorno' },
  { key: 'Libreria legno - soggiorno', short: 'Legno · Soggiorno', room: 'Soggiorno' },
  { key: 'Cubotti - soggiorno', short: 'Cubotti · Soggiorno', room: 'Soggiorno' },
  { key: 'Libreria bianca - studio', short: 'Bianca · Studio', room: 'Studio' },
  { key: 'Cubotti - studio', short: 'Cubotti · Studio', room: 'Studio' },
  { key: 'Cubotti - camera', short: 'Cubotti · Camera', room: 'Camera' },
  { key: 'Mensola - camera', short: 'Mensola · Camera', room: 'Camera' },
  { key: 'Mensola - corridoio', short: 'Mensola · Corridoio', room: 'Camera' },
  { key: 'Libreria - ingresso', short: 'Libreria · Ingresso', room: 'Ingresso' },
];

// Sheet value (English, as Apps Script normalizes it) → label shown in the app.
export const LANGUAGES = {
  Italian: 'Italiano',
  English: 'Inglese',
  Spanish: 'Spagnolo',
  German: 'Tedesco',
  French: 'Francese',
  Latin: 'Latino',
  Portuguese: 'Portoghese',
  Swedish: 'Svedese',
};

// Subjects offered as chips and as a filter: the same list, in the same
// order, as SUBJECTS in apps-script/subjects.gs (Dewey-based, see there).
export const SUBJECTS = [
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
/** The book's subjects that are on the list (the sheet may still hold old free-text headings). */
export const subjectsOf = (b) =>
  String(b.subjects || '')
    .split(/\s*,\s*/)
    .filter((x) => SUBJECTS.includes(x));

// A face from the sheet: SVG markup, shown as an image (an <img> never runs
// what's inside an SVG). Anything else is ignored.
const faceURL = (svg) =>
  typeof svg === 'string' && /^\s*<svg[\s>]/i.test(svg)
    ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.trim())
    : '';

/** The sheet's lists ({ shelves: [{ k, s, r }], family, faces: { name: svg }, subjects }, from settingsPayload_), in place of these. */
export function applySettings(st) {
  if (!st) return;
  const fill = (arr, values) => {
    if (values.length) arr.splice(0, arr.length, ...values);
  };
  if (Array.isArray(st.family))
    fill(
      MEMBERS,
      st.family
        .map(String)
        .filter(Boolean)
        .map((name) => ({ name, face: faceURL(st.faces?.[name]) })),
    );
  if (Array.isArray(st.shelves)) {
    fill(
      SHELVES,
      st.shelves
        .filter((x) => x && x.k)
        .map((x) => {
          const k = String(x.k);
          // A shelf with no short name in the sheet: "Libreria - ingresso" → "Libreria · Ingresso".
          const short = x.s ? String(x.s) : k.replace(/\s+-\s+(.)/, (m, c) => ' · ' + c.toUpperCase());
          return { key: k, short, room: String(x.r || '') };
        }),
    );
  }
  if (Array.isArray(st.subjects)) fill(SUBJECTS, st.subjects.map(String).filter(Boolean));
}

export const memberOf = (name) => MEMBERS.find((m) => m.name === name) || null;
export const shelfShort = (key) => (SHELVES.find((s) => s.key === key) || {}).short || key || '';
export const langLabel = (lang) => LANGUAGES[lang] || lang || 'Italiano';
