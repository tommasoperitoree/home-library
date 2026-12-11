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
// everywhere. A drawn face is per name (FACES); anyone else gets an initial.

// The family's drawn faces, by name.
const FACES = {
  'Papà': 'icons/family/papa.svg', Mamma: 'icons/family/mamma.svg', Tommi: 'icons/family/tommi.svg', Vitto: 'icons/family/vitto.svg',
  Checco: 'icons/family/checco.svg', Giachi: 'icons/family/giachi.svg', Gio: 'icons/family/gio.svg', Ale: 'icons/family/ale.svg',
};

export const MEMBERS = [
  { name: 'Papà',   face: 'icons/family/papa.svg' },
  { name: 'Mamma',  face: 'icons/family/mamma.svg' },
  { name: 'Tommi',  face: 'icons/family/tommi.svg' },
  { name: 'Vitto',  face: 'icons/family/vitto.svg' },
  { name: 'Checco', face: 'icons/family/checco.svg' },
  { name: 'Giachi', face: 'icons/family/giachi.svg' },
  { name: 'Gio',    face: 'icons/family/gio.svg' },
  { name: 'Ale',    face: 'icons/family/ale.svg' },
];

export const SHELVES = [
  { key: 'Libreria bianca - mansarda',          short: 'Bianca · Mansarda',   room: 'Mansarda' },
  { key: 'Libreria legno - mansarda',           short: 'Legno · Mansarda',    room: 'Mansarda' },
  { key: 'Cubotti - mansarda',                  short: 'Cubotti · Mansarda',  room: 'Mansarda' },
  { key: 'Libreria bianca - cameretta piccoli', short: 'Bianca · Piccoli',    room: 'Cameretta piccoli' },
  { key: 'Cubotti - cameretta piccoli',         short: 'Cubotti · Piccoli',   room: 'Cameretta piccoli' },
  { key: 'Cubotti - cameretta grandi',          short: 'Cubotti · Grandi',    room: 'Cameretta grandi' },
  { key: 'Mensola - cameretta grandi',          short: 'Mensola · Grandi',    room: 'Cameretta grandi' },
  { key: 'Mensola - letto Ale',                 short: 'Mensola · Letto Ale', room: 'Cameretta grandi' },
  { key: 'Libreria - scala',                    short: 'Libreria · Scala',    room: 'Scala' },
];

// Sheet value (English, as Apps Script normalizes it) → label shown in the app.
export const LANGUAGES = {
  Italian: 'Italiano', English: 'Inglese', Spanish: 'Spagnolo', German: 'Tedesco',
  French: 'Francese', Latin: 'Latino', Portuguese: 'Portoghese', Swedish: 'Svedese',
};

// Subjects offered as chips and as a filter: the same list, in the same
// order, as SUBJECTS in apps-script/subjects.gs (Dewey-based, see there).
export const SUBJECTS = [
  'Narrativa', 'Poesia', 'Teatro', 'Letteratura', 'Ragazzi', 'Fumetti',
  'Bibbia', 'Spiritualità', 'Religione', 'Filosofia', 'Psicologia',
  'Società e politica', 'Educazione e famiglia', 'Lingue', 'Scienze',
  'Medicina e salute', 'Cucina', 'Tecnica', 'Arte', 'Musica e spettacolo',
  'Sport e giochi', 'Storia', 'Geografia e viaggi', 'Biografie', 'Opere generali',
];
/** The book's subjects that are on the list (the sheet may still hold old free-text headings). */
export const subjectsOf = (b) => String(b.subjects || '').split(/\s*,\s*/).filter((x) => SUBJECTS.includes(x));

/** The sheet's lists ({ shelves: [{ k, s, r }], family, subjects }, from settingsPayload_), in place of these. */
export function applySettings(st) {
  if (!st) return;
  const fill = (arr, values) => { if (values.length) arr.splice(0, arr.length, ...values); };
  if (Array.isArray(st.family)) fill(MEMBERS, st.family.map(String).filter(Boolean).map((name) => ({ name, face: FACES[name] || '' })));
  if (Array.isArray(st.shelves)) {
    fill(SHELVES, st.shelves.filter((x) => x && x.k).map((x) => {
      const k = String(x.k);
      // A shelf with no short name in the sheet: "Libreria - scala" → "Libreria · Scala".
      const short = x.s ? String(x.s) : k.replace(/\s+-\s+(.)/, (m, c) => ' · ' + c.toUpperCase());
      return { key: k, short, room: String(x.r || '') };
    }));
  }
  if (Array.isArray(st.subjects)) fill(SUBJECTS, st.subjects.map(String).filter(Boolean));
}

export const memberOf = (name) => MEMBERS.find((m) => m.name === name) || null;
export const shelfShort = (key) => (SHELVES.find((s) => s.key === key) || {}).short || key || '';
export const langLabel = (lang) => LANGUAGES[lang] || lang || 'Italiano';
