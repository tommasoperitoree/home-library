// The ⋯ menu: refresh, shelves, covers, CSV, connection.
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import { shelfShort } from './family.js';
import { $, esc, plural, ICON, popMenu, openModal, closeModal, modalBody, toast } from './ui.js';
import { S, onShelf, shelvesAll } from './state.js';
import { refresh } from './sync.js';
import { setTab } from './chrome.js';
import { CK, checkReport, openCheckPicker, openCheckReport, openCovers, copyCsv, openConnect } from './check.js';

/* =====================================================================
   ⋯ menu: refresh, shelves, covers, CSV, connection
   ===================================================================== */

$('#moreBtn').onclick = (e) =>
  popMenu(e.currentTarget, [
    {
      label: 'Aggiorna',
      icon: ICON.refresh,
      fn: () => refresh().then(() => !S.offline && toast('Libreria aggiornata')),
    },
    { label: 'Scaffali', icon: ICON.shelf, fn: openShelves },
    { label: 'Copertine', icon: ICON.image, fn: openCovers },
    { label: "Copia l'elenco (CSV)", icon: ICON.copy, fn: copyCsv },
    { label: 'Collegamento', icon: ICON.link, fn: () => openConnect(false) },
  ]);

export function openShelves() {
  openModal({
    title: 'Scaffali',
    left: { label: 'Fine', strong: true, fn: closeModal },
    body: `<p class="lead">Dove stanno i libri di casa. Tocca uno scaffale per vedere i suoi libri.</p><div class="group">${shelvesAll()
      .map((s) => {
        const n = S.books.filter((b) => onShelf(b, s)).length;
        return `<button type="button" class="row plain go" data-s="${esc(s)}"><span>${esc(s)}</span><span class="rv">${plural(n, 'libro', 'libri')}</span>${ICON.chev}</button>`;
      })
      .join('')}</div><p class="foot">Per rinominare uno scaffale cambialo nella scheda Settings del foglio.</p>
    <p class="gh">Controllo</p><div class="group">${CK ? `<button type="button" class="row strong" data-ckgo>Controllo di ${esc(shelfShort(CK.shelf))}: ${plural(checkReport(CK).ok.length, 'libro visto', 'libri visti')}</button>` : ''}<button type="button" class="row" data-ckpick>${CK ? 'Controlla un altro scaffale' : 'Controlla uno scaffale'}</button></div>
    <p class="foot">Scansioni i libri di uno scaffale e ti dico cosa manca, cosa è di un altro scaffale e cosa non è in libreria.</p>`,
  });
  modalBody().onclick = (e) => {
    if (e.target.closest('[data-ckgo]')) return openCheckReport();
    if (e.target.closest('[data-ckpick]')) return openCheckPicker();
    const r = e.target.closest('[data-s]');
    if (r) {
      S.shelfF = r.dataset.s;
      closeModal().then(() => setTab('libreria'));
    }
  };
}
