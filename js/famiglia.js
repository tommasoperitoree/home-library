// The Famiglia tab: each person, and the library in numbers (Da comprare among them).
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import { MEMBERS } from './family.js';
import { $, $$, esc, plural, LS, ICON, face, fmtDay, openModal, closeModal, toast } from './ui.js';
import {
  S,
  bookOfLoan,
  YEAR,
  readOn,
  ownFormats,
  digitalOnly,
  notOurs,
  ours,
  seriesAll,
  holders,
  perWork,
} from './state.js';
import { rowHTML, notice, renderAll } from './chrome.js';
import { setHTML } from './libreria.js';
import { authorsAll, openAuthors, openSeriesList, bindModalBooks } from './io.js';
import { wishesSorted, wishRowHTML, openWishList, openWishAdd } from './wishlist.js';

/* =====================================================================
   Famiglia
   ===================================================================== */

const memberStats = (m) => ({
  held: S.books.filter((b) => holders(b).includes(m)).length,
  lent: S.loans.filter((l) => l.lentBy === m).length,
  // A work read in two editions counts once (F8).
  read: perWork(S.books.filter((b) => b.readBy.includes(m))).length,
  year: perWork(S.books.filter((b) => readOn(b, m).startsWith(YEAR))).length,
});
export function renderFamily() {
  const v = $('#v-famiglia');
  // Copies on paper: a digital-only book has none.
  const mine = ours();
  // Titoli counts works (an edition of one already counted is no new title); Copie every copy.
  const titles = perWork(mine).length;
  const copies = mine.reduce((n, b) => n + (digitalOnly(b) ? 0 : b.copies || 1), 0);
  const digital = S.books.filter((b) => ownFormats(b).length).length;
  const others = S.books.filter(notOurs).length;
  const authors = authorsAll().length;
  const series = seriesAll().length;
  const html = `<h1 class="large">Famiglia</h1><p class="sub">${plural(MEMBERS.length, 'persona', 'persone')} · ${plural(titles, 'libro', 'libri')}</p>${notice()}
    <div class="group">${MEMBERS.map((m) => {
      const s = memberStats(m.name);
      const parts = [
        s.held && `${s.held} con sé`,
        s.lent && plural(s.lent, 'prestato', 'prestati'),
        s.read && `${plural(s.read, 'letto', 'letti')}${s.year ? `, ${s.year} nel ${YEAR}` : ''}`,
      ].filter(Boolean);
      return `<button type="button" class="row brow person" data-m="${esc(m.name)}">${face(m.name, 44)}<span class="rt"><b>${esc(m.name)}${m.name === S.me ? ' <span class="badge held">Tu</span>' : ''}</b><span>${parts.join(' · ') || 'Ancora nessun libro letto'}</span></span>${ICON.chev}</button>`;
    }).join('')}</div>
    <h2 class="sect">La biblioteca</h2>
    <div class="stats six">
      <div class="stat"><b>${titles}</b><span>Titoli</span></div><div class="stat"><b>${copies}</b><span>Copie</span></div><div class="stat"><b>${digital}</b><span>Digitali</span></div>
      <button type="button" class="stat wishstat" id="wishList"><b>${ICON.gift}${S.wish.length}</b><span>Da comprare ›</span></button><button type="button" class="stat" data-list="authors"><b>${authors}</b><span>Autori ›</span></button><button type="button" class="stat" data-list="series"><b>${series}</b><span>Serie ›</span></button>
    </div>
    ${digital ? `<p class="foot">Le copie contano solo la carta: ${plural(digital, 'libro è', 'libri sono')} anche o solo in digitale.</p>` : ''}
    ${others ? `<p class="foot">I libri prestati da altri non contano tra i titoli, ma contano tra le letture.</p>` : ''}
    <p class="foot">${S.updatedAt ? `Dati della libreria aggiornati ${fmtDay(S.updatedAt.slice(0, 10), true)}` : ''}</p>`;
  if (!setHTML(v, html)) return; // the same as on screen: its covers stay as they are
  $$('[data-m]', v).forEach((b) => (b.onclick = () => openMember(b.dataset.m)));
  $('#wishList', v).onclick = () => (S.wish.length ? openWishList() : openWishAdd());
  $('[data-list="authors"]', v).onclick = () => openAuthors();
  $('[data-list="series"]', v).onclick = () => openSeriesList();
}

// A family member's page; `back`, if given, is where Indietro goes (the search).
export function openMember(m, back) {
  const held = S.books.filter((b) => holders(b).includes(m));
  const lent = S.loans.filter((l) => l.lentBy === m);
  const read = perWork(
    S.books
      .filter((b) => b.readBy.includes(m))
      .sort((a, b) => readOn(b, m).localeCompare(readOn(a, m)) || a._t.localeCompare(b._t)),
  );
  const sec = (t, rows) => (rows.length ? `<p class="gh">${t}</p><div class="group">${rows.join('')}</div>` : '');
  openModal({
    title: m,
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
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
      ${m !== S.me ? `<div class="group"><button type="button" class="row ic" id="beMe">${ICON.person}<span class="lbl">Sono ${esc(m)}</span></button></div>` : ''}`,
  });
  bindModalBooks(() => openMember(m, back));
  $('#beMe')?.addEventListener('click', () => {
    S.me = m;
    LS.set('hl.me', m);
    renderAll();
    closeModal();
    toast(`Ciao, ${m}`);
  });
}
