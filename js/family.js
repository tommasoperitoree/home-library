// Who lives in the house and where the books live.
//
// MEMBERS order is the order every list in the app uses (and the order the
// sheet's ReadBy column is kept in — FAMILY_MEMBERS in apps-script/api.gs).
// SHELVES `key` is the exact value of the Library column in the sheet; a
// shelf that appears in the sheet but not here still works, it just shows
// its full name everywhere.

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

export const memberOf = (name) => MEMBERS.find((m) => m.name === name) || null;
export const shelfShort = (key) => (SHELVES.find((s) => s.key === key) || {}).short || key || '';
export const langLabel = (lang) => LANGUAGES[lang] || lang || 'Italiano';
