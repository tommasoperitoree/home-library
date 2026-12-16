// The Prestiti tab: every book out of the house, late ones first.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import { MEMBERS } from './family.js';
import { $, $$, esc, fold, plural, isPhone, ICON, face, fmtDay, openModal, closeModal } from './ui.js';
import { S, bookOfLoan, lateBy, paperless } from './state.js';
import { rowHTML, notice } from './chrome.js';
import { setHTML } from './libreria.js';
import { openDetail } from './book.js';

/* =====================================================================
   Prestiti
   ===================================================================== */

export function renderLoans() {
  const v = $('#v-prestiti');
  const late = S.loans.filter((l) => lateBy(l) > 0);
  const lenders = MEMBERS.map((m) => m.name).filter((n) => S.loans.some((l) => l.lentBy === n));
  if (S.loanF && !lenders.includes(S.loanF)) S.loanF = '';
  const shown = S.loans
    .filter((l) => !S.loanF || l.lentBy === S.loanF)
    .sort(
      (a, b) =>
        (lateBy(b) > 0) - (lateBy(a) > 0) || lateBy(b) - lateBy(a) || (a.date || '').localeCompare(b.date || ''),
    );
  const lrow = (l) => {
    const b = bookOfLoan(l),
      d = lateBy(l);
    const when = `dal ${fmtDay(l.date) || '—'}${l.due ? ` · rientro ${fmtDay(l.due)}` : ''}`;
    return rowHTML(b, '', {
      loan: l.id,
      noBadges: true,
      noShelf: true,
      extra: `<span class="who">${face(l.lentBy, 20)}<span>${esc(l.lentBy || '—')}</span><span class="arrow">→</span><span>${esc(l.borrowedBy)}</span></span><span>${when}</span>${d > 0 ? `<span class="badges"><span class="badge late">In ritardo di ${plural(d, 'giorno', 'giorni')}</span></span>` : ''}${l.notes ? `<span class="note">${esc(l.notes)}</span>` : ''}`,
    });
  };
  const html = `<h1 class="large">Prestiti</h1><p class="sub">${S.loans.length ? `${plural(S.loans.length, 'libro fuori casa', 'libri fuori casa')}${late.length ? ` · ${late.length} in ritardo` : ''}` : 'Nessun libro in prestito'}</p>${notice()}
    <div class="btns left"><button type="button" class="bt tinted sm" id="newLoan">${ICON.plus}Nuovo prestito</button></div>
    ${lenders.length > 1 ? `<div class="chips"><button type="button" class="chip${!S.loanF ? ' on' : ''}" data-f="">Tutti</button>${lenders.map((n) => `<button type="button" class="chip${S.loanF === n ? ' on' : ''}" data-f="${esc(n)}">${face(n, 22)}${esc(n)}</button>`).join('')}</div>` : ''}
    ${shown.length ? `<div class="group">${shown.map(lrow).join('')}</div>` : S.loans.length ? '' : '<div class="empty"><b>Tutto in casa</b>Quando presti un libro a qualcuno fuori casa lo trovi qui, con la data di rientro.</div>'}`;
  if (!setHTML(v, html)) return; // the same as on screen: its covers stay as they are
  $$('.chip', v).forEach(
    (b) =>
      (b.onclick = () => {
        S.loanF = b.dataset.f;
        renderLoans();
      }),
  );
  $('#newLoan').onclick = openLoanPicker;
}
function openLoanPicker() {
  const draw = (q) => {
    const t = fold(q).trim();
    const l = S.books
      .filter((b) => !S.loanOf.has(b.id) && !paperless(b) && (!t || t.split(/\s+/).every((w) => b._hay.includes(w))))
      .sort((a, b) => a._t.localeCompare(b._t))
      .slice(0, 60);
    $('#pickList').innerHTML = l.length
      ? `<div class="group">${l.map((b) => rowHTML(b)).join('')}</div>`
      : '<p class="empty">Nessun libro disponibile.</p>';
  };
  openModal({
    title: 'Nuovo prestito',
    left: { label: 'Annulla', fn: closeModal },
    body: `<label class="sf">${ICON.search}<input id="pickQ" type="search" placeholder="Cerca il libro da prestare" autocomplete="off"></label><div id="pickList" style="margin-top:16px"></div>`,
  });
  draw('');
  $('#pickQ').oninput = (e) => draw(e.target.value);
  $('#pickList').onclick = (e) => {
    const r = e.target.closest('[data-id]');
    const b = r && S.byId.get(r.dataset.id);
    if (b) closeModal().then(() => openDetail(b, null, 'lend'));
  };
  if (!isPhone()) setTimeout(() => $('#pickQ')?.focus(), 60);
}
