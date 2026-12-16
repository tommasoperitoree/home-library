// The Famiglia tab: each person, the totals, the shelves.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import { MEMBERS } from './family.js';
import { $, $$, esc, plural, LS, ICON, face, fmtDay, openModal, closeModal, modalBody, toast } from './ui.js';
import {
  S,
  bookOfLoan,
  YEAR,
  readOn,
  OTHERS,
  ownFormats,
  digitalOnly,
  notOurs,
  GONE,
  ours,
  onShelf,
  formatsAll,
  shelvesAll,
  seriesAll,
} from './state.js';
import { rowHTML, notice, setTab, renderAll } from './chrome.js';
import { setHTML } from './libreria.js';
import { authorsAll, openAuthors, openSeriesList, bindModalBooks } from './io.js';
import { wishesSorted, wishRowHTML, openWishList, openWishAdd } from './wishlist.js';

/* =====================================================================
   Famiglia
   ===================================================================== */

const memberStats = (m) => ({
  held: S.books.filter((b) => b.heldBy === m).length,
  lent: S.loans.filter((l) => l.lentBy === m).length,
  read: S.books.filter((b) => b.readBy.includes(m)).length,
  year: S.books.filter((b) => readOn(b, m).startsWith(YEAR)).length,
});
export function renderFamily() {
  const v = $('#v-famiglia');
  // Copies on paper: a digital-only book has none.
  const mine = ours();
  const copies = mine.reduce((n, b) => n + (digitalOnly(b) ? 0 : b.copies || 1), 0);
  const digital = S.books.filter((b) => ownFormats(b).length).length;
  const others = S.books.filter(notOurs).length;
  const authors = authorsAll().length;
  const series = seriesAll().length;
  const shelves = shelvesWithBooks();
  const html = `<h1 class="large">Famiglia</h1><p class="sub">${plural(MEMBERS.length, 'persona', 'persone')} · ${plural(mine.length, 'libro', 'libri')}</p>${notice()}
    <div class="group">${MEMBERS.map((m) => {
      const s = memberStats(m.name);
      const parts = [
        s.held && `${s.held} con sé`,
        s.lent && plural(s.lent, 'prestato', 'prestati'),
        s.read && `${plural(s.read, 'letto', 'letti')}${s.year ? `, ${s.year} nel ${YEAR}` : ''}`,
      ].filter(Boolean);
      return `<button type="button" class="row brow person" data-m="${esc(m.name)}">${face(m.name, 44)}<span class="rt"><b>${esc(m.name)}${m.name === S.me ? ' <span class="badge held">Tu</span>' : ''}</b><span>${parts.join(' · ') || 'Ancora nessun libro letto'}</span></span>${ICON.chev}</button>`;
    }).join('')}</div>
    <h2 class="sect"><button type="button" class="sect-go" id="wishList">Da comprare<small>${S.wish.length || 'nessuno: tocca per aggiungerne uno'}</small></button></h2>
    <h2 class="sect">La biblioteca</h2>
    <div class="stats six">
      <div class="stat"><b>${mine.length}</b><span>Titoli</span></div><div class="stat"><b>${copies}</b><span>Copie</span></div><div class="stat"><b>${digital}</b><span>Digitali</span></div>
      <button type="button" class="stat" data-list="shelves"><b>${shelves.length}</b><span>Scaffali ›</span></button><button type="button" class="stat" data-list="authors"><b>${authors}</b><span>Autori ›</span></button><button type="button" class="stat" data-list="series"><b>${series}</b><span>Serie ›</span></button>
    </div>
    ${digital ? `<p class="foot">Le copie contano solo la carta: ${plural(digital, 'libro è', 'libri sono')} anche o solo in digitale.</p>` : ''}
    ${others ? `<p class="foot">I libri prestati da altri non contano tra i titoli, ma contano tra le letture.</p>` : ''}
    <p class="foot">${S.updatedAt ? `Dati della libreria aggiornati ${fmtDay(S.updatedAt.slice(0, 10), true)}` : ''}</p>`;
  if (!setHTML(v, html)) return; // the same as on screen: its covers stay as they are
  $$('[data-m]', v).forEach((b) => (b.onclick = () => openMember(b.dataset.m)));
  $('#wishList', v).onclick = () => (S.wish.length ? openWishList() : openWishAdd());
  $('[data-list="authors"]', v).onclick = () => openAuthors();
  $('[data-list="series"]', v).onclick = () => openSeriesList();
  $('[data-list="shelves"]', v).onclick = () => openShelvesList();
}

const shelvesWithBooks = () =>
  shelvesAll()
    .map((s) => ({ s, n: S.books.filter((b) => onShelf(b, s)).length }))
    .filter((x) => x.n);
// Every shelf with its count, then the digital formats, the books without a
// shelf, those lent to us and those gone: each opens Libreria on it.
function openShelvesList() {
  const others = S.books.filter(notOurs).length;
  const left = S.books.filter((b) => onShelf(b, GONE)).length;
  const noShelf = S.books.filter((b) => onShelf(b, '—')).length;
  const row = (key, label, n) =>
    `<button type="button" class="row plain go" data-shelf="${esc(key)}"><span>${esc(label)}</span><span class="rv">${n}</span>${ICON.chev}</button>`;
  const rows = [
    ...shelvesWithBooks().map(({ s, n }) => row(s, s, n)),
    ...formatsAll().map((f) =>
      row('fmt:' + f, 'Digitale · ' + f, S.books.filter((b) => onShelf(b, 'fmt:' + f)).length),
    ),
    noShelf ? row('—', 'Senza scaffale', noShelf) : '',
    others ? row(OTHERS, 'Da altri · letti, non nostri', others) : '',
    left ? row(GONE, 'Non più in casa', left) : '',
  ];
  openModal({
    title: 'Scaffali',
    left: { label: 'Chiudi', fn: closeModal },
    body: `<div class="group">${rows.join('')}</div>`,
  });
  modalBody().onclick = (e) => {
    const b = e.target.closest('[data-shelf]');
    if (!b) return;
    closeModal().then(() => {
      S.shelfF = b.dataset.shelf;
      S.q = '';
      const q = $('#q');
      if (q) q.value = '';
      setTab('libreria');
    });
  };
}
function openMember(m) {
  const held = S.books.filter((b) => b.heldBy === m);
  const lent = S.loans.filter((l) => l.lentBy === m);
  const read = S.books
    .filter((b) => b.readBy.includes(m))
    .sort((a, b) => readOn(b, m).localeCompare(readOn(a, m)) || a._t.localeCompare(b._t));
  const sec = (t, rows) => (rows.length ? `<p class="gh">${t}</p><div class="group">${rows.join('')}</div>` : '');
  openModal({
    title: m,
    left: { label: 'Chiudi', fn: closeModal },
    body: `<div class="hello">${face(m, 84)}<b>${esc(m)}</b><p>${held.length} con sé · ${plural(lent.length, 'prestato', 'prestati')} · ${plural(read.length, 'letto', 'letti')}</p></div>
      ${sec(
        'Ha con sé',
        held.map((b) => rowHTML(b)),
      )}
      ${sec(
        'Ha prestato',
        lent.map((l) => rowHTML(bookOfLoan(l), `a ${l.borrowedBy} · dal ${fmtDay(l.date)}`, { loan: l.id })),
      )}
      ${sec(
        'Ha letto',
        read.map((b) =>
          rowHTML(
            b,
            readOn(b, m) ? `${b.author ? b.author + ' · ' : ''}finito il ${fmtDay(readOn(b, m), true)}` : undefined,
          ),
        ),
      )}
      ${sec(
        'Vorrebbe',
        wishesSorted()
          .filter((w) => w.by === m)
          .map((w) => wishRowHTML(w)),
      )}
      ${m !== S.me ? `<div class="group"><button type="button" class="row" id="beMe">Sono ${esc(m)}</button></div>` : ''}`,
  });
  bindModalBooks(() => openMember(m));
  $('#beMe')?.addEventListener('click', () => {
    S.me = m;
    LS.set('hl.me', m);
    renderAll();
    closeModal();
    toast(`Ciao, ${m}`);
  });
}
