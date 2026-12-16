// The Prestiti tab: every book out of the house, late ones first.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import { MEMBERS } from './family.js';
import { $, $$, esc, fold, plural, isPhone, ICON, face, fmtDay, openModal, closeModal, modalBody } from './ui.js';
import { S, bookOfLoan, bookOfPast, lateBy, paperless, perWork } from './state.js';
import { bindModalBooks } from './io.js';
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
  const people = borrowersAll();
  const html = `<h1 class="large">Prestiti</h1><p class="sub">${S.loans.length ? `${plural(S.loans.length, 'libro fuori casa', 'libri fuori casa')}${late.length ? ` · ${late.length} in ritardo` : ''}` : 'Nessun libro in prestito'}</p>${notice()}
    <div class="btns left"><button type="button" class="bt tinted sm" id="newLoan">${ICON.plus}Nuovo prestito</button></div>
    ${lenders.length > 1 ? `<div class="chips"><button type="button" class="chip${!S.loanF ? ' on' : ''}" data-f="">Tutti</button>${lenders.map((n) => `<button type="button" class="chip${S.loanF === n ? ' on' : ''}" data-f="${esc(n)}">${face(n, 22)}${esc(n)}</button>`).join('')}</div>` : ''}
    ${shown.length ? `<div class="group">${shown.map(lrow).join('')}</div>` : S.loans.length ? '' : '<div class="empty"><b>Tutto in casa</b>Quando presti un libro a qualcuno fuori casa lo trovi qui, con la data di rientro.</div>'}
    ${people.length ? `<div class="group"><button type="button" class="row plain go" id="borrowers"><span>Chi ha avuto i nostri libri</span><span class="rv">${plural(people.length, 'persona', 'persone')}</span>${ICON.chev}</button></div>` : ''}`;
  if (!setHTML(v, html)) return; // the same as on screen: its covers stay as they are
  $$('.chip', v).forEach(
    (b) =>
      (b.onclick = () => {
        S.loanF = b.dataset.f;
        renderLoans();
      }),
  );
  $('#newLoan').onclick = openLoanPicker;
  const who = $('#borrowers', v);
  if (who) who.onclick = () => openBorrowers();
}

// Everyone outside the house who has had a book of ours (F2), those who have
// one now first, then the most recent: [{ name, now: [loans], past: [returned] }].
// The same name typed with other capitals or accents is the same person.
export function borrowersAll() {
  const by = new Map();
  const add = (l, k) => {
    const n = String(l.borrowedBy || '').trim();
    if (!n) return;
    const p = by.get(fold(n)) || { name: n, now: [], past: [], last: '' };
    p[k].push(l);
    const d = l.returned || l.date || '';
    if (d > p.last) [p.last, p.name] = [d, n]; // the latest spelling
    by.set(fold(n), p);
  };
  S.loans.forEach((l) => add(l, 'now'));
  (S.past || []).forEach((l) => add(l, 'past'));
  return [...by.values()].sort((a, b) => (b.now.length > 0) - (a.now.length > 0) || b.last.localeCompare(a.last));
}
const personRow = (p) =>
  `<button type="button" class="row brow person" data-borrower="${esc(p.name)}">${face(p.name, 44)}<span class="rt"><b>${esc(p.name)}</b><span>${[
    p.now.length ? plural(p.now.length, 'libro', 'libri') + ' ora' : '',
    plural(p.now.length + p.past.length, 'prestito', 'prestiti') + ' in tutto',
  ]
    .filter(Boolean)
    .join(' · ')}</span></span>${ICON.chev}</button>`;

// Everyone who has had our books, a page of its own (from Prestiti): each
// opens their page, which comes back here.
export function openBorrowers() {
  const people = borrowersAll();
  openModal({
    title: 'Chi ha avuto i nostri libri',
    left: { label: 'Chiudi', fn: closeModal },
    body: `<p class="lead">${plural(people.length, 'persona', 'persone')} · prima chi ha un libro ora</p><div class="group">${people.map(personRow).join('')}</div>`,
  });
  modalBody().onclick = (e) => {
    const x = e.target.closest('[data-borrower]');
    if (x) openBorrower(x.dataset.borrower, openBorrowers);
  };
}

// What one person outside the house has had: what they have now, then what
// they gave back, the latest first. A book opened here comes back here.
export function openBorrower(name, back) {
  const p = borrowersAll().find((x) => fold(x.name) === fold(name));
  if (!p) return;
  const row = (l, b) => {
    const d = l.returned ? 0 : lateBy(l);
    const when = l.returned
      ? `${fmtDay(l.date) || '—'} → ${fmtDay(l.returned)}`
      : `dal ${fmtDay(l.date) || '—'}${l.due ? ` · rientro ${fmtDay(l.due)}` : ''}`;
    return rowHTML(b, '', {
      loan: l.returned ? undefined : l.id,
      noBadges: true,
      noShelf: true,
      extra: `<span class="who">${face(l.lentBy, 20)}<span>da ${esc(l.lentBy || '—')}</span></span><span>${esc(when)}</span>${d > 0 ? `<span class="badges"><span class="badge late">In ritardo di ${plural(d, 'giorno', 'giorni')}</span></span>` : ''}`,
    });
  };
  const sec = (t, rows) => (rows.length ? `<p class="gh">${t}</p><div class="group">${rows.join('')}</div>` : '');
  openModal({
    title: '',
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<div class="hello wish"><b>${esc(p.name)}</b><p>${[
      p.now.length ? plural(p.now.length, 'libro', 'libri') + ' ora' : 'Nessun libro ora',
      plural(p.now.length + p.past.length, 'prestito', 'prestiti') + ' in tutto',
    ].join(' · ')}</p></div>
      ${sec(
        p.now.length > 1 ? 'Ce li ha ora' : "Ce l'ha ora",
        p.now.map((l) => row(l, bookOfLoan(l))),
      )}
      ${sec(
        'Cosa ha avuto',
        p.past.map((l) => row(l, bookOfPast(l))),
      )}`,
  });
  bindModalBooks(() => openBorrower(name, back));
}
function openLoanPicker() {
  const draw = (q) => {
    const t = fold(q).trim();
    // Each work once (F8): its first edition that can be lent.
    const l = perWork(
      S.books
        .filter((b) => !S.loanOf.has(b.id) && !paperless(b) && (!t || t.split(/\s+/).every((w) => b._hay.includes(w))))
        .sort((a, b) => a._t.localeCompare(b._t)),
    ).slice(0, 60);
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
