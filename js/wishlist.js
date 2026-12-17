// Da comprare: the family's wishlist (the Wishlist sheet).
// Part of the app split by screen: app.js starts it, state.js holds what they share.

import * as api from './api.js';
import { MEMBERS } from './family.js';
import { coverHTML, safeCover, findCover, searchBooks, amazonLink } from './covers.js';
import * as scanner from './scanner.js';
import { $, $$, esc, fold, isPhone, ICON, face, fmtDay, openModal, closeModal, tick } from './ui.js';
import {
  S,
  authorFieldHTML,
  authorHintHTML,
  bindAuthorHint,
  titleKey,
  shelvesLabel,
  ownFormats,
  ours,
  works,
} from './state.js';
import { act, undoRemoveWish } from './sync.js';
import { bindModalBooks } from './io.js';
import { rowHTML } from './chrome.js';
import { placeOf, readForm, openReview, coverPickerInto } from './add.js';
import { openConnect } from './check.js';

/* =====================================================================
   Da comprare: the family's wishlist (Wishlist sheet)
   ===================================================================== */

export function mergeWish(w) {
  const i = S.wish.findIndex((x) => x.id === w.id);
  if (i >= 0) S.wish[i] = w;
  else S.wish.push(w);
}
// Yours first, then everyone else's; the newest first in each.
export const wishesSorted = () =>
  S.wish
    .slice()
    .sort(
      (a, b) =>
        (b.by === S.me && !!S.me) - (a.by === S.me && !!S.me) ||
        (b.added || '').localeCompare(a.added || '') ||
        fold(a.title).localeCompare(fold(b.title)),
    );
export const wishFor = (w) => (!w.by ? '' : w.by === S.me ? 'Per te' : 'Per ' + w.by);
const wishLink = (w) => w.link || amazonLink(w);
// The library's books that are this wish already (same ISBN, or same title and author).
const wishInLibrary = (w) => {
  const k = scanner.normIsbn(w.isbn);
  return ours().filter((b) =>
    k ? scanner.normIsbn(b.isbn) === k : b._t === titleKey(w.title) && fold(b.author) === fold(w.author),
  );
};
// The books we own that are this wish in any edition (F8): the same ISBN, or the same work
// (title before the first ". ", author and language), each work once.
const ownedAlready = (w) => {
  const k = api.workKey(api.toCompact({ shelves: [], held: [], readBy: [], ...w }));
  return works([...wishInLibrary(w), ...(k ? ours().filter((b) => api.workKey(api.toCompact(b)) === k) : [])]);
};
export function wishCellHTML(w, cap) {
  return `<button type="button" class="cell" data-wish="${esc(w.id)}"><span class="cbox" aria-hidden="true">${coverHTML(w)}</span><span class="ct">${esc(w.title)}</span><span class="ca">${w.author ? `<span class="vh">di </span>${esc(w.author)}` : ' '}</span>${cap ? `<span class="cs">${esc(cap)}</span>` : ''}</button>`;
}
export function wishRowHTML(w, sub) {
  return `<button type="button" class="row brow" data-wish="${esc(w.id)}"><span class="cbox">${coverHTML(w)}</span><span class="rt"><b>${esc(w.title)}</b><span>${esc(sub ?? (w.author || 'Autore non indicato'))}</span>${w.notes ? `<span class="note">${esc(w.notes)}</span>` : ''}</span>${ICON.chev}</button>`;
}
export function bindWishes(root, back) {
  $$('[data-wish]', root).forEach(
    (el) =>
      (el.onclick = () => {
        const w = S.wish.find((x) => x.id === el.dataset.wish);
        if (w) openWish(w, back);
      }),
  );
}

// Everyone's wishes, one group per person in family order, then the ones nobody claimed.
export function openWishList() {
  const who = [...MEMBERS.map((m) => m.name), ''];
  const groups = who
    .map((n) => ({ n, list: wishesSorted().filter((w) => (n ? w.by === n : !MEMBERS.some((m) => m.name === w.by))) }))
    .filter((g) => g.list.length);
  openModal({
    title: 'Da comprare',
    left: { label: 'Chiudi', fn: closeModal },
    right: api.canWrite() ? { label: 'Aggiungi', strong: true, fn: () => openWishAdd('', openWishList) } : null,
    body: groups.length
      ? `<p class="lead">I libri che vorremmo: tocca un libro per aprirlo su Amazon o, quando arriva, metterlo in libreria.</p>
      ${groups.map((g) => `<p class="gh wgh">${g.n ? `${face(g.n, 22)}Per ${esc(g.n === S.me ? 'te' : g.n)}` : 'Per tutti'}</p><div class="group">${g.list.map((w) => wishRowHTML(w, [w.author, w.added && 'dal ' + fmtDay(w.added)].filter(Boolean).join(' · '))).join('')}</div>`).join('')}`
      : '<div class="empty"><b>Nessun desiderio</b>Aggiungi un libro che vorremmo comprare: incolla il link di Amazon o cercalo per titolo.</div>',
  });
  bindModalBooks(openWishList);
}

export function openWish(w, back) {
  const have = wishInLibrary(w);
  openModal({
    title: 'Da comprare',
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<div class="rvcov"><span class="cbox">${coverHTML(w)}</span></div>
      <div class="hello wish"><b>${esc(w.title)}</b><p>${esc(w.author || 'Autore non indicato')}</p>
        ${w.by ? `<p class="who">${face(w.by, 20)}<span>${w.by === S.me ? 'Lo vorresti tu' : 'Lo vorrebbe ' + esc(w.by)}${w.added ? ` · dal ${fmtDay(w.added, true)}` : ''}</span></p>` : w.added ? `<p>Nella lista dal ${fmtDay(w.added, true)}</p>` : ''}
        ${w.notes ? `<p class="note">${esc(w.notes)}</p>` : ''}</div>
      ${haveHTML(have, "Ce l'abbiamo già")}
      <div class="btns"><a class="bt fill" href="${esc(wishLink(w))}" target="_blank" rel="noopener noreferrer">${ICON.link}${w.link ? 'Apri su Amazon' : 'Cerca su Amazon'}</a></div>
      ${
        api.canWrite()
          ? `<div class="group">
        <button type="button" class="row ic strong" id="wBought">${ICON.shelf}<span class="lbl">L'abbiamo comprato: mettilo in libreria</span></button>
        <button type="button" class="row ic" id="wEdit">${ICON.pencil}<span class="lbl">Modifica</span></button>
      </div>
      <div class="group"><button type="button" class="row ic red" id="wDel">${ICON.trash}<span class="lbl">Non lo vogliamo più: togli dalla lista</span></button></div>`
          : ''
      }`,
  });
  const again = () => {
    const now = S.wish.find((x) => x.id === w.id);
    return now ? openWish(now, back) : (back || closeModal)();
  };
  bindModalBooks(again); // the copies we already have open their book
  $('#wBought')?.addEventListener('click', () =>
    openReview(
      {
        title: w.title,
        author: w.author,
        isbn: w.isbn,
        cover: w.cover,
        ...placeOf(S.addShelf.startsWith('fmt:') ? '' : S.addShelf),
      },
      'wish',
      have,
      { wishId: w.id, back: again, done: () => (back ? back() : closeModal()) },
    ),
  );
  $('#wEdit')?.addEventListener('click', () => openWishForm(w, null, { back: again, done: again }));
  $('#wDel')?.addEventListener('click', async () => {
    try {
      await act('removeWish', { wishId: w.id, title: w.title }, 'Tolto dalla lista', undoRemoveWish(w));
      (back || closeModal)();
    } catch {
      /* reported */
    }
  });
}

// Books of ours a wish matches, each opening its page: no need to buy it.
function haveHTML(have, title) {
  return have.length
    ? `<p class="gh">${title}</p><div class="group">${have.map((b) => rowHTML(b, shelvesLabel(b) || ownFormats(b).join(', ') || 'Senza scaffale')).join('')}</div>`
    : '';
}

// Adding a wish: an Amazon link, an ISBN, or words to search the catalogues for.
export function openWishAdd(text = '', back, run = !!text) {
  if (!api.canWrite()) return openConnect(true);
  const paste = !!navigator.clipboard?.readText;
  openModal({
    title: 'Da comprare',
    left: back ? { label: 'Indietro', fn: back } : { label: 'Chiudi', fn: closeModal },
    body: `<p class="lead">Incolla il link del libro su Amazon (nell'app di Amazon: Condividi → Copia), oppure scrivi titolo e autore o l'ISBN.</p>
      <form class="group isbn" id="wishF"><input id="wishIn" value="${esc(text)}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Link, titolo o ISBN" aria-label="Link di Amazon, titolo o ISBN"><button class="tb strong">Cerca</button></form>
      ${paste ? `<div class="btns left"><button type="button" class="bt tinted sm" id="wishPaste">${ICON.copy}Incolla il link</button></div>` : ''}
      <p class="ferr" id="wishErr" hidden></p>
      <div id="wishRes"></div>
      <div class="group"><button type="button" class="row ic" id="wishManual">${ICON.pencil}<span class="lbl">Inserisci a mano</span></button></div>`,
  });
  const err = (m) => {
    const e = $('#wishErr');
    if (e) {
      e.textContent = m;
      e.hidden = !m;
    }
  };
  const res = $('#wishRes');
  // Back here from the form: a search runs again, a link (slow to read) doesn't.
  const me = () => {
    const q = $('#wishIn')?.value || text;
    openWishAdd(q, back, !/https?:\/\/|amzn\.|amazon\./i.test(q));
  };
  const busy = (m) => {
    err('');
    res.innerHTML = `<div class="work sm">${ICON.spin}<p>${esc(m)}</p></div>`;
  };
  let found = [];
  async function go(q) {
    q = q.trim();
    if (!q) return;
    const isbn = scanner.normIsbn(q);
    // A link: the script reads the ASIN (for paper books, the ISBN) and asks the catalogues.
    if (/https?:\/\/|amzn\.|amazon\./i.test(q)) {
      busy('Leggo il link di Amazon…');
      try {
        // Shared text often has words around the link ("Guarda questo: https://amzn.eu/d/…").
        const url =
          q.match(/https?:\/\/\S+/i)?.[0] ||
          'https://' + (q.match(/\S*(?:amzn|amazon)\.\S+/i)?.[0] || q).replace(/^\/+/, '');
        // The whole text goes: when Amazon won't show the page, its title is in the words before the link.
        const r = await api.amazon(/https?:\/\//i.test(q) ? q : url);
        const i = r.info || {};
        // A Kindle edition has no ISBN: its cover is looked for by title and author.
        const cover =
          safeCover(i.coverUrl) ||
          (r.isbn || i.title
            ? await findCover({ isbn: r.isbn || '', title: i.title || '', author: i.author || '' }).catch(() => '')
            : '');
        return openWishForm(
          { title: i.title || '', author: i.author || '', isbn: r.isbn || '', cover, link: r.link },
          r.info ? 'found' : r.isbn ? 'notfound' : 'kindle',
          { back: me },
        );
      } catch (e) {
        res.innerHTML = '';
        return err(
          e.message === 'UNAUTHORIZED'
            ? 'Il collegamento di questo dispositivo non è più valido'
            : /HTTP|fetch|rispond/i.test(e.message)
              ? 'Il foglio non risponde: riprova tra poco.'
              : e.message,
        );
      }
    }
    if (isbn) {
      busy(`Cerco ${isbn} nei cataloghi…`);
      const coverP = findCover({ isbn, title: '' }).catch(() => '');
      let info = null;
      try {
        info = await api.lookup(isbn);
      } catch (e) {
        console.warn(e);
      }
      const cover = (info && safeCover(info.coverUrl)) || (await coverP);
      return openWishForm(
        { title: info?.title || '', author: info?.author || '', isbn, cover, link: amazonLink({ isbn }) },
        info ? 'found' : 'notfound',
        { back: me },
      );
    }
    busy(`Cerco «${q}»…`);
    found = await searchBooks(q).catch(() => []);
    res.innerHTML = found.length
      ? `<p class="gh">Scegli il libro</p><div class="group">${found.map((b, i) => `<button type="button" class="row brow" data-k="${i}"><span class="cbox">${coverHTML(b)}</span><span class="rt"><b>${esc(b.title)}</b><span>${esc([b.author, b.publisher, b.year].filter(Boolean).join(' · ') || 'Autore non indicato')}</span></span>${ICON.chev}</button>`).join('')}</div>`
      : `<div class="empty"><b>Non trovo niente</b>Prova con meno parole, o scrivilo tu.<div class="btns c"><button type="button" class="bt gray" data-manual>${ICON.pencil}Inseriscilo a mano</button></div></div>`;
  }
  res.onclick = async (e) => {
    if (e.target.closest('[data-manual]')) return $('#wishManual').click();
    const r = e.target.closest('[data-k]');
    const b = r && found[Number(r.dataset.k)];
    if (!b) return;
    const cover = safeCover(b.cover) || (b.isbn ? await findCover(b).catch(() => '') : '');
    openWishForm({ ...b, cover, link: amazonLink(b) }, 'search', { back: me });
  };
  $('#wishF').onsubmit = (e) => {
    e.preventDefault();
    go($('#wishIn').value);
  };
  $('#wishPaste')?.addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      $('#wishIn').value = t;
      go(t);
    } catch {
      err('Non posso leggere gli appunti: incolla il link nel campo.');
    }
  });
  $('#wishManual').onclick = () =>
    openWishForm({ title: /https?:/i.test($('#wishIn').value) ? '' : $('#wishIn').value.trim() }, null, { back: me });
  if (text && run) go(text);
  else if (!isPhone()) setTimeout(() => $('#wishIn')?.focus(), 60);
}

const WISH_FIELDS = [
  ['title', 'Titolo', 'Obbligatorio'],
  ['author', 'Autore', 'Nome Cognome'],
  ['isbn', 'ISBN', ''],
  ['link', 'Link', 'https://www.amazon.it/…'],
  ['notes', 'Note', 'Edizione, regalo per…'],
];
// A new wish (base without id) or a change to one.
function openWishForm(base, how, opts = {}) {
  const editing = !!base.id;
  const by = editing ? base.by : S.me;
  const note = {
    found: 'Ho trovato questi dati: controllali prima di aggiungerlo.',
    notfound: 'Ho il codice del libro ma nessun catalogo lo conosce: scrivi titolo e autore.',
    kindle:
      "È un libro solo digitale e il link non dice il titolo: scrivilo con l'autore (il link resta). Condividendolo dall'app di Amazon il titolo arriva da solo.",
    search: 'Controlla i dati prima di aggiungerlo.',
  }[how];
  const have = wishInLibrary({ title: '', author: '', ...base });
  const val = (k) => esc(base[k] ?? '');
  openModal({
    title: editing ? 'Modifica' : 'Nuovo desiderio',
    left: { label: 'Indietro', fn: opts.back || closeModal },
    right: { label: editing ? 'Salva' : 'Aggiungi', strong: true, fn: () => $('#wishForm').requestSubmit() },
    body: `${note ? `<p class="lead">${note}</p>` : ''}${base.isbn ? haveHTML(have, "Questo ISBN ce l'abbiamo già") : ''}
      <form id="wishForm"><div class="rvcov"><button type="button" class="cbox" id="fCov" aria-label="Scegli la copertina">${coverHTML(base)}</button><button type="button" class="tb" id="fCovBtn">Scegli la copertina</button><input type="hidden" name="cover" value="${val('cover')}"></div>
      <div id="covPick"></div>
      <div class="group form">${WISH_FIELDS.map(([k, l, ph]) => (k === 'author' ? authorFieldHTML(base.author) : `<label class="row"><span>${l}</span><input name="${k}" value="${val(k)}" placeholder="${esc(ph)}" autocomplete="off"${k === 'isbn' ? ' inputmode="numeric"' : k === 'link' ? ' inputmode="url"' : ''}></label>`)).join('')}</div>${authorHintHTML()}
      <p class="gh">Chi lo vorrebbe</p><div class="chips wrap" data-by>${[...MEMBERS.map((m) => m.name), ''].map((n) => `<button type="button" class="chip t" data-n="${esc(n)}" aria-pressed="${n === (by || '')}">${n ? face(n, 20) + esc(n) : 'Per tutti'}</button>`).join('')}</div>
      <input type="hidden" name="by" value="${esc(by || '')}">
      <p class="ferr" id="wishFErr" hidden></p><button class="bt fill wide">${editing ? 'Salva' : 'Aggiungi alla lista'}</button></form>`,
  });
  const f = $('#wishForm');
  // A book we already have opens its page; coming back keeps what was typed.
  bindModalBooks(() => openWishForm({ ...base, ...readForm(f) }, how, opts));
  const preview = () => {
    $('#fCov', f).innerHTML = coverHTML({ ...base, ...readForm(f) });
  };
  ['title', 'author'].forEach((k) => f.elements[k].addEventListener('input', preview));
  bindAuthorHint(f);
  const pick = () =>
    coverPickerInto(
      $('#covPick', f),
      () => ({ ...base, ...readForm(f) }),
      (url) => {
        f.elements.cover.value = url;
        preview();
      },
    );
  $('#fCovBtn', f).onclick = pick;
  $('#fCov', f).onclick = pick;
  $('[data-by]', f).onclick = (e) => {
    const c = e.target.closest('[data-n]');
    if (!c) return;
    $$('[data-n]', f).forEach((x) => x.setAttribute('aria-pressed', String(x === c)));
    f.elements.by.value = c.dataset.n;
    tick();
  };
  if (!base.title) setTimeout(() => f.elements.title.focus(), 60);
  let anyway = false;
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = readForm(f);
    if (!v.title) {
      const er = $('#wishFErr');
      er.textContent = 'Serve almeno il titolo.';
      er.hidden = false;
      return;
    }
    // A book we own already, in this edition or another: said once, then added if asked.
    const owned = editing || anyway ? [] : ownedAlready({ title: v.title, author: v.author, isbn: v.isbn });
    if (owned.length) {
      const er = $('#wishFErr');
      er.innerHTML = `Ce l'abbiamo già: «${esc(owned[0].title)}» (${esc(shelvesLabel(owned[0]) || ownFormats(owned[0]).join(', ') || 'senza scaffale')}). <button type="button" class="linkbtn" id="wishAnyway">Aggiungi comunque</button>`;
      er.hidden = false;
      $('#wishAnyway').onclick = () => {
        anyway = true;
        f.requestSubmit();
      };
      return;
    }
    $$('#mRight, #wishForm .bt').forEach((x) => (x.disabled = true));
    const isbn = scanner.normIsbn(v.isbn) || v.isbn;
    let cover = v.cover;
    if (!cover && !editing)
      cover = await Promise.race([
        findCover({ ...v, isbn }).catch(() => ''),
        new Promise((r) => setTimeout(() => r(''), 6000)),
      ]);
    try {
      const r = await act(
        'saveWish',
        {
          wishId: base.id,
          oldTitle: base.title,
          title: v.title,
          author: v.author,
          isbn,
          cover,
          link: v.link || (isbn ? amazonLink({ isbn }) : ''),
          requestedBy: v.by,
          notes: v.notes,
        },
        (r) =>
          r.duplicate
            ? `«${r.wish?.title || v.title}» è già nella lista`
            : editing
              ? 'Salvato'
              : `«${v.title}» tra i libri da comprare`,
      );
      if (opts.done) opts.done(r.wish);
      else if (r.wish) openWish(r.wish);
      else closeModal();
    } catch {
      $$('#mRight, #wishForm .bt').forEach((x) => (x.disabled = false));
    }
  };
}
