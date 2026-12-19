// Small DOM, text and animation helpers shared by every screen, plus the
// app-wide chrome that isn't tied to one view: pop-up menus, modal sheets
// and toasts.

import { memberOf } from './family.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export const isPhone = () => innerWidth < 700;
export const RM = matchMedia('(prefers-reduced-motion: reduce)');

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// localStorage that never throws (private mode, quota, disabled storage).
export const LS = {
  get(k, d) {
    try {
      const v = localStorage.getItem(k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, JSON.stringify(v));
    } catch {
      /* full or disabled */
    }
  },
  del(k) {
    try {
      localStorage.removeItem(k);
    } catch {
      /* ignore */
    }
  },
};

/* ---------- dates: the sheet speaks dd/mm/yyyy, the app ISO ---------- */
export const todayISO = () => isoOf(new Date());
export const isoOf = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export function toISO(v) {
  const s = String(v || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}
const dayOf = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
};
export function fmtDay(iso, withYear) {
  const d = dayOf(iso);
  if (!d) return '';
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(
    'it-IT',
    withYear || !sameYear ? { day: 'numeric', month: 'long', year: 'numeric' } : { day: 'numeric', month: 'short' },
  );
}
export function daysSince(iso) {
  const d = dayOf(iso);
  return d ? Math.floor((dayOf(todayISO()) - d) / 864e5) : 0;
}

/* ---------- icons, drawn on a 24-unit grid in the spirit of SF Symbols ---------- */
const svg = (d, cls = 'i') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
export const ICON = {
  chev: '<svg class="chev" viewBox="0 0 9 14" aria-hidden="true"><path d="m1.5 1.5 6 5.5-6 5.5"/></svg>',
  down: '<svg class="dn" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1.5 6 6.5l5-5"/></svg>',
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 'i check'),
  book: svg('<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5zM12 6.5v13"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  more: svg(
    '<circle cx="6" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
  ),
  close: svg('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'),
  search: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 4.5 4.5"/>'),
  filter: svg('<path d="M4 7h16M7 12h10M10 17h4"/>'),
  sort: svg('<path d="M7 4v16M3.5 16.5 7 20l3.5-3.5M17 20V4M13.5 7.5 17 4l3.5 3.5"/>'),
  list: svg(
    '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><g fill="currentColor" stroke="none"><circle cx="4.75" cy="6.5" r="1.25"/><circle cx="4.75" cy="12" r="1.25"/><circle cx="4.75" cy="17.5" r="1.25"/></g>',
  ),
  grid: svg(
    '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  ),
  cam: svg(
    '<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.8l1.4-2h4.6l1.4 2h1.8A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.5" r="3.5"/>',
  ),
  photo: svg(
    '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.6"/><path d="m4 17 5-4.5 4 3.5 2.5-2 4.5 3.5"/>',
  ),
  barcode: svg(
    '<path d="M3.5 8V5.5a2 2 0 0 1 2-2H8M16 3.5h2.5a2 2 0 0 1 2 2V8M20.5 16v2.5a2 2 0 0 1-2 2H16M8 20.5H5.5a2 2 0 0 1-2-2V16M7.5 8v8M10 8v8M12 8v8M14.5 8v8M16.5 8v8"/>',
  ),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'),
  clear:
    '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="m8.5 8.5 7 7m0-7-7 7" stroke="var(--bg)" stroke-width="1.8" stroke-linecap="round"/></svg>',
  spin:
    '<svg class="act" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    [...Array(8)]
      .map(
        (_, i) =>
          `<rect x="11" y="2" width="2" height="6" rx="1" opacity="${(0.15 + i * 0.12).toFixed(2)}" transform="rotate(${i * 45} 12 12)"/>`,
      )
      .join('') +
    '</svg>',
  // tab bar
  home: svg('<path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5H15v-5.5H9v5.5H5.5A1.5 1.5 0 0 1 4 19z"/>'),
  books: svg(
    '<rect x="3.5" y="4" width="4" height="16" rx="1"/><rect x="9" y="4" width="4" height="16" rx="1"/><path d="m14.6 5.4 3.8-1 3.6 14.6-3.8 1z"/>',
  ),
  loans: svg('<path d="M4 8h14M14.5 4.5 18 8l-3.5 3.5M20 16H6M9.5 12.5 6 16l3.5 3.5"/>'),
  family: svg(
    '<circle cx="9" cy="8.5" r="3.2"/><path d="M3 19c.9-3 3.2-4.6 6-4.6s5.1 1.6 6 4.6"/><circle cx="16.8" cy="9.5" r="2.5"/><path d="M16.5 14.3c2.2.1 3.8 1.4 4.5 3.8"/>',
  ),
  // Da comprare: a present
  gift: svg(
    '<rect x="4" y="10" width="16" height="10" rx="1.5"/><path d="M3 10h18M12 10v10M12 10c-1-3.2-5.2-4.6-5.2-1.8 0 1.4 2.2 1.8 5.2 1.8zm0 0c1-3.2 5.2-4.6 5.2-1.8 0 1.4-2.2 1.8-5.2 1.8z"/>',
  ),
  // menu items
  refresh: svg('<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4"/>'),
  shelf: svg(
    '<path d="M3.5 20.5h17M3.5 12h17M5 12V4.5h3V12M9.5 12V6h3v6M14 12l1.6-6.6 2.9.7L17 12M5 20.5V14h3v6.5M10 20.5v-5h3v5"/>',
  ),
  copy: svg(
    '<rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  ),
  link: svg(
    '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  ),
  // the book's page
  pencil: svg('<path d="M4.5 19.5h3.8L18.6 9.2a2.7 2.7 0 0 0-3.8-3.8L4.5 15.7z"/><path d="m13.3 6.9 3.8 3.8"/>'),
  trash: svg(
    '<path d="M4.5 6.5h15M9.5 6.5v-2h5v2M6.5 6.5l1 12.6A1.5 1.5 0 0 0 9 20.5h6a1.5 1.5 0 0 0 1.5-1.4l1-12.6M10 10.5v6M14 10.5v6"/>',
  ),
  take: svg('<path d="M12 3.5v10M8 9.5l4 4 4-4M4.5 14.5v3.5a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3.5"/>'),
  back: svg('<path d="M9 14.5 4.5 10 9 5.5"/><path d="M4.5 10H15a4.5 4.5 0 0 1 0 9h-3"/>'),
  coin: svg('<circle cx="12" cy="12" r="8.5"/><path d="M14.8 8.6a4 4 0 1 0 0 6.8M7.5 11h6M7.5 13.5h6"/>'),
  ask: svg(
    '<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 1 1 3.4 2.3c-.6.3-1 .8-1 1.5v.4"/><circle cx="12" cy="16.8" r=".6" fill="currentColor"/>',
  ),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  person: svg('<circle cx="12" cy="8.5" r="3.6"/><path d="M5 20c1.2-3.6 3.8-5.2 7-5.2s5.8 1.6 7 5.2"/>'),
  box: svg('<path d="M4 8 12 3.8 20 8v8L12 20.2 4 16z"/><path d="M4 8l8 4.2L20 8M12 12.2v8"/>'),
  image: svg(
    '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8 7.5h8M8 11h5"/><path d="m7 17.5 3.5-3 2.5 2 2-1.5 2 1.5"/>',
  ),
};

/* ---------- people ---------- */
// The family's own drawn faces; anyone else (a friend who borrowed a book)
// gets a coloured initial.
const AV = [
  ['#ffb340', '#ff8a00'],
  ['#6ac4ff', '#0a84ff'],
  ['#4cd97b', '#25a244'],
  ['#cf7cff', '#9a3fd1'],
  ['#ff7a95', '#e0405e'],
  ['#7d7bff', '#4b49d6'],
  ['#c3a37d', '#8a6d4d'],
  ['#5fd4d0', '#1d9d99'],
];
export function face(name, size = 32) {
  const m = memberOf(name);
  if (m?.face)
    return `<img class="av" src="${esc(m.face)}" alt="" width="${size}" height="${size}" style="--s:${size}px" decoding="async">`;
  if (!name)
    return `<span class="av none" style="--s:${size}px" aria-hidden="true">${svg('<circle cx="12" cy="9" r="3.6"/><path d="M5 20c1.2-3.6 3.8-5.2 7-5.2s5.8 1.6 7 5.2"/>')}</span>`;
  const [a1, a2] = AV[hash(name) % AV.length];
  const ini = String(name)
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return `<span class="av" style="--s:${size}px;--a1:${a1};--a2:${a2}" aria-hidden="true">${esc(ini)}</span>`;
}

/* ---------- spring easing (critically damped, like UIKit's default) ---------- */
function springEase(response) {
  const w = (2 * Math.PI) / response;
  const x = (t) => 1 - (1 + w * t) * Math.exp(-w * t);
  let T = 0.1;
  while (T < 3 && (1 + w * T) * Math.exp(-w * T) > 0.001) T += 0.01;
  const pts = Array.from({ length: 41 }, (_, i) => +x((T * i) / 40).toFixed(4));
  pts[40] = 1;
  return { easing: `linear(${pts.join(',')})`, duration: Math.round(T * 1000) };
}
export const SPRING = window.CSS?.supports?.('animation-timing-function', 'linear(0, 1)')
  ? springEase(0.42)
  : { easing: 'cubic-bezier(.2,.9,.25,1)', duration: 560 };
export const EXIT = 'cubic-bezier(.32,.72,0,1)';
document.documentElement.style.setProperty('--spring', SPRING.easing);
document.documentElement.style.setProperty('--spring-d', SPRING.duration + 'ms');

/* ---------- scroll lock shared by sheets, detail and scanner ---------- */
let locks = 0;
export const lock = () => {
  if (!locks++) document.documentElement.classList.add('lock');
};
export const unlock = () => {
  if (locks && !--locks) document.documentElement.classList.remove('lock');
};

/* ---------- segmented control ---------- */
export function segHTML(id, items, value, label) {
  const i = Math.max(
    0,
    items.findIndex(([v]) => v === value),
  );
  return `<div class="seg" id="${id}" role="radiogroup" aria-label="${esc(label)}" style="--n:${items.length};--i:${i}"><i class="thumb"></i>${items
    .map(
      ([v, l]) =>
        `<button type="button" role="radio" data-v="${esc(v)}" aria-checked="${v === value}">${esc(l)}</button>`,
    )
    .join('')}</div>`;
}
export function setSeg(seg, v) {
  const bs = $$('button', seg);
  const i = bs.findIndex((b) => b.dataset.v === v);
  seg.style.setProperty('--i', Math.max(0, i));
  bs.forEach((b, k) => b.setAttribute('aria-checked', String(k === i)));
}

/* ---------- pop-up menu (anchored, like a UIMenu) ---------- */
const menu = $('#menu');
export function popMenu(anchor, items) {
  menu.innerHTML = items
    .map((it, i) =>
      it.head
        ? `<div class="mh">${esc(it.head)}</div>`
        : `<button type="button" role="menuitem" data-i="${i}" class="${it.red ? 'red' : ''}"><span>${esc(it.label)}</span>${it.on ? ICON.check : it.icon || ''}</button>`,
    )
    .join('');
  const r = anchor.getBoundingClientRect();
  menu.hidden = false;
  const w = menu.offsetWidth;
  // under the button, from its left edge when it sits on the left of the screen
  const left = Math.min(Math.max(8, r.left + r.width / 2 < innerWidth / 2 ? r.left : r.right - w), innerWidth - w - 8);
  const down = r.bottom + 6 + menu.offsetHeight < innerHeight - 8;
  Object.assign(menu.style, {
    left: left + 'px',
    top: (down ? r.bottom + 6 : Math.max(8, r.top - 6 - menu.offsetHeight)) + 'px',
    transformOrigin: `${r.left + r.width / 2 - left}px ${down ? 0 : '100%'}`,
  });
  if (!RM.matches)
    menu.animate(
      [
        { transform: 'scale(.85)', opacity: 0 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: SPRING.duration * 0.7, easing: SPRING.easing },
    );
  menu.onclick = (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    menu.hidden = true;
    items[+b.dataset.i].fn();
  };
  menu.querySelector('button')?.focus({ preventScroll: true });
}
export const closeMenu = () => {
  menu.hidden = true;
};
document.addEventListener(
  'pointerdown',
  (e) => {
    if (!menu.hidden && !e.target.closest('#menu') && !e.target.closest('[data-menu]')) menu.hidden = true;
  },
  true,
);

/* ---------- modal sheet (a card on desktop, a sheet from the bottom on phones) ---------- */
const modal = $('#modal');
const card = $('.card', modal);
const mscrim = $('.scrim', modal);
const M = { onClose: null };
function setBtn(el, o) {
  el.hidden = !o;
  if (!o) return;
  el.textContent = o.label;
  el.disabled = !!o.disabled;
  el.className = 'tb' + (o.strong ? ' strong' : '') + (o.red ? ' red' : '');
  el.onclick = o.fn;
}
export function setModal(o) {
  if (o.title !== undefined) $('#mTitle').textContent = o.title;
  if ('left' in o) setBtn($('#mLeft'), o.left);
  if ('right' in o) setBtn($('#mRight'), o.right);
  if (o.body !== undefined) {
    $('#mBody').innerHTML = o.body;
    $('#mBody').scrollTop = 0;
  }
}
export const modalBody = () => $('#mBody');
export const modalOpen = () => !modal.hidden;
export function openModal(o) {
  $('#mBody').onclick = null;
  $('#mBody').onsubmit = null;
  setModal({ left: null, right: null, ...o });
  M.onClose = o.onClose || null;
  if (!modal.hidden) return;
  modal.hidden = false;
  lock();
  menu.hidden = true;
  const rm = RM.matches;
  card.animate(
    rm
      ? [{ opacity: 0 }, { opacity: 1 }]
      : isPhone()
        ? [{ transform: 'translateY(100%)' }, { transform: 'none' }]
        : [
            { transform: 'translateY(24px) scale(.96)', opacity: 0 },
            { transform: 'none', opacity: 1 },
          ],
    { duration: rm ? 200 : SPRING.duration, easing: rm ? 'ease' : SPRING.easing },
  );
  mscrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
}
export async function closeModal() {
  if (modal.hidden || modal.dataset.closing) return;
  modal.dataset.closing = '1';
  const rm = RM.matches;
  const o = { duration: rm ? 160 : 380, easing: EXIT, fill: 'both' };
  await Promise.all([
    card.animate(
      rm
        ? [{ opacity: 1 }, { opacity: 0 }]
        : isPhone()
          ? [{ transform: 'none' }, { transform: 'translateY(100%)' }]
          : [
              { transform: 'none', opacity: 1 },
              { transform: 'translateY(24px) scale(.96)', opacity: 0 },
            ],
      o,
    ).finished,
    mscrim.animate([{ opacity: 1 }, { opacity: 0 }], o).finished,
  ]).catch(() => {});
  [card, mscrim].forEach((el) => el.getAnimations().forEach((a) => a.cancel()));
  modal.hidden = true;
  delete modal.dataset.closing;
  unlock();
  const f = M.onClose;
  M.onClose = null;
  if (f) f();
}
mscrim.onclick = () => closeModal();

/* ---------- toast ---------- */
let tt,
  tgen = 0;
// `undo`: a function an Annulla button in the toast runs (U7), kept up longer
// so there's time to tap it. The next toast takes its place, and the button with it.
// `more.open`: tapping the message runs it (a book just added opens);
// `more.action`: { icon, label, fn }, an icon button beside it.
export function toast(msg, ms = 2600, undo, more = {}) {
  const t = $('#toast');
  const done = () => {
    clearTimeout(tt);
    t.hidden = true;
  };
  t.textContent = '';
  if (more.open) {
    const o = document.createElement('button');
    o.type = 'button';
    o.className = 'tmsg';
    o.textContent = msg;
    o.onclick = () => {
      done();
      more.open();
    };
    t.append(o);
  } else t.textContent = msg;
  if (more.action) {
    const a = document.createElement('button');
    a.type = 'button';
    a.className = 'tic';
    a.innerHTML = more.action.icon;
    a.setAttribute('aria-label', more.action.label);
    a.title = more.action.label;
    a.onclick = () => {
      done();
      more.action.fn();
    };
    t.append(a);
  }
  t.classList.toggle('undo', !!(undo || more.action));
  t.classList.toggle('tap', !!more.open);
  if (more.open || more.action) ms = Math.max(ms, 6000);
  if (undo) {
    const u = document.createElement('button');
    u.type = 'button';
    u.textContent = 'Annulla';
    u.onclick = () => {
      if (u.disabled) return;
      u.disabled = true;
      done();
      undo();
    };
    t.append(' ', u);
    ms = Math.max(ms, 6000);
  }
  clearTimeout(tt);
  t.getAnimations().forEach((a) => a.cancel()); // a fade still running
  if (t.hidden) {
    t.hidden = false;
    if (!RM.matches)
      t.animate(
        [
          { transform: 'translateY(-16px)', opacity: 0 },
          { transform: 'none', opacity: 1 },
        ],
        { duration: SPRING.duration, easing: SPRING.easing },
      );
  }
  // A toast fading out when the next one comes doesn't hide it at the end of its fade.
  const gen = ++tgen;
  tt = setTimeout(async () => {
    if (!RM.matches)
      await t
        .animate(
          [
            { transform: 'none', opacity: 1 },
            { transform: 'translateY(-16px)', opacity: 0 },
          ],
          { duration: 260, easing: EXIT },
        )
        .finished.catch(() => {});
    if (gen === tgen) t.hidden = true;
  }, ms);
}

/* ---------- haptic-ish feedback ---------- */
export function tick(ok = true) {
  try {
    navigator.vibrate?.(ok ? 12 : [20, 50, 20]);
  } catch {
    /* not supported */
  }
}
