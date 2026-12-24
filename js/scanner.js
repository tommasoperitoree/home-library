// Barcode scanning: live from the camera, book after book, or from a photo.
// Uses the browser's BarcodeDetector where there is one (Chrome on Android,
// Safari 17+ on some devices) and ZXing otherwise, loaded only when needed.

import { $, esc, lock, unlock, sleep } from './ui.js';

/* ---------- ISBN ---------- */

/** Valid ISBN-13 for any ISBN-10/13 written any way, or null. */
export function normIsbn(s) {
  const d = String(s || '')
    .toUpperCase()
    .replace(/[^0-9X]/g, '');
  if (d.length === 13 && /^97[89]\d{10}$/.test(d)) {
    let t = 0;
    for (let i = 0; i < 12; i++) t += +d[i] * (i % 2 ? 3 : 1);
    return (10 - (t % 10)) % 10 === +d[12] ? d : null;
  }
  if (d.length === 10 && /^\d{9}[\dX]$/.test(d)) {
    let t = 0;
    for (let i = 0; i < 10; i++) t += (d[i] === 'X' ? 10 : +d[i]) * (10 - i);
    if (t % 11) return null;
    const c = '978' + d.slice(0, 9);
    let u = 0;
    for (let i = 0; i < 12; i++) u += +c[i] * (i % 2 ? 3 : 1);
    return c + ((10 - (u % 10)) % 10);
  }
  return null;
}

/** The code a book carries, to match a scan with it: its ISBN, or else the digits of
 *  whatever code is written in its ISBN field (an old book, a magazine, a code a
 *  shop printed). Null with no code. */
export function codeKey(s) {
  const n = normIsbn(s);
  if (n) return n;
  const d = String(s || '').replace(/\D/g, '');
  return d.length >= 6 ? d : null;
}
/** For a scanner that also takes the codes our books carry that aren't ISBNs: the
 *  key of `code` if a book in `books` has it, else null. */
export const knownCode = (books) => (code) => {
  const k = codeKey(code);
  return k && books.some((b) => codeKey(b.isbn) === k) ? k : null;
};

/* ---------- decoders ---------- */

let zx;
function loadZX() {
  return (zx ||= new Promise((res, rej) => {
    if (window.ZXing) return res(window.ZXing);
    const s = document.createElement('script');
    // Pinned and checked: the browser refuses a file that isn't exactly the
    // one published as @zxing/library 0.21.3 (its hash, from the npm package).
    s.src = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
    s.integrity = 'sha384-BzBxP10ZE72aitqj5UMmUsbKFliP/DZqA8Wq+BNNhlIJDGoEd1tpkMYXOg9+n6sB';
    s.crossOrigin = 'anonymous';
    s.onload = () => (window.ZXing ? res(window.ZXing) : rej(new Error('lettore')));
    s.onerror = () => {
      zx = null;
      rej(new Error('lettore'));
    };
    document.head.append(s);
  }));
}
function drawTo(src, sx, sy, sw, sh, max, rot) {
  const k = Math.min(1, max / Math.max(sw, sh));
  const W = Math.round(sw * k),
    H = Math.round(sh * k);
  const c = document.createElement('canvas');
  c.width = rot ? H : W;
  c.height = rot ? W : H;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (rot) {
    x.translate(H, 0);
    x.rotate(Math.PI / 2);
  }
  x.drawImage(src, sx, sy, sw, sh, 0, 0, W, H);
  return c;
}
// The barcodes read: books carry EAN-13 (the ISBN); `all` adds the others a
// book may carry instead (EAN-8, UPC, Code 128, Code 39).
const WIDE = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'];
async function makeDetector(hard, all) {
  if ('BarcodeDetector' in window) {
    try {
      const can = await BarcodeDetector.getSupportedFormats();
      if (can.includes('ean_13')) {
        const bd = new BarcodeDetector({ formats: all ? WIDE.filter((f) => can.includes(f)) : ['ean_13'] });
        return async (c) => (await bd.detect(c)).map((r) => r.rawValue);
      }
    } catch {
      /* fall back to ZXing */
    }
  }
  const Z = await loadZX();
  const rd = new Z.MultiFormatReader();
  const formats = all
    ? ['EAN_13', 'EAN_8', 'UPC_A', 'UPC_E', 'CODE_128', 'CODE_39'].map((f) => Z.BarcodeFormat[f])
    : [Z.BarcodeFormat.EAN_13];
  const hints = new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, formats]]);
  if (hard) hints.set(Z.DecodeHintType.TRY_HARDER, true);
  rd.setHints(hints);
  return async (c) => {
    try {
      return [
        rd.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(c)))).getText(),
      ];
    } catch {
      return [];
    }
  };
}

function blobImg(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => {
      URL.revokeObjectURL(u);
      rej(new Error('immagine'));
    };
    im.src = u;
  });
}

/** ISBN found in a photo (of the back cover), or null. `accept(code)`: another
 *  code to take too (knownCode), giving its key or null. */
export async function isbnFromPhoto(file, accept) {
  const im = await blobImg(file);
  try {
    const det = await makeDetector(true, !!accept);
    for (const max of [1200, 800, 1600]) {
      for (const rot of [0, 1]) {
        for (const code of await det(drawTo(im, 0, 0, im.naturalWidth, im.naturalHeight, max, rot))) {
          const n = normIsbn(code) || accept?.(code);
          if (n) return n;
        }
        await sleep(0);
      }
    }
    return null;
  } finally {
    URL.revokeObjectURL(im.src);
  }
}

/* ---------- the live scanner ---------- */

const SC = {
  on: false,
  stream: null,
  det: null,
  last: '',
  lastAt: 0,
  paused: false,
  audio: null,
  onCode: null,
  accept: null,
  peek: false,
};
const el = () => $('#scan');
const video = () => $('#video');

// ok: true (high tone, one buzz), false (low tone, two buzzes: not taken, not ours),
// or 'look' (two rising tones, three short buzzes: one of ours that needs a tap,
// from another shelf, or lent out and back).
export function beep(ok) {
  const tones = ok === 'look' ? [784, 1047] : [ok ? 1175 : 330];
  try {
    const a = SC.audio;
    if (a)
      tones.forEach((f, i) => {
        const o = a.createOscillator(),
          g = a.createGain(),
          t = a.currentTime + i * 0.12;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.25, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + (tones.length > 1 ? 0.1 : 0.14));
        o.connect(g).connect(a.destination);
        o.start(t);
        o.stop(t + 0.15);
      });
  } catch {
    /* no audio */
  }
  try {
    navigator.vibrate?.(ok === 'look' ? [20, 40, 20, 40, 20] : ok ? 40 : [30, 60, 30]);
  } catch {
    /* no vibration */
  }
}

function showError(m) {
  const e = $('#scanErr');
  e.textContent = m;
  e.hidden = false;
  $('#scanHint').hidden = true;
}
function stopStream() {
  SC.stream?.getTracks().forEach((t) => t.stop());
  SC.stream = null;
  video().srcObject = null;
}

/**
 * Opens the full-screen scanner. `onCode(isbn)` is called once per new
 * valid ISBN; `onShelf(anchor)` when the shelf pill is tapped; `onClose()`
 * when the person taps Fine. `accept(code)`: a code that isn't an ISBN but
 * should be taken anyway (knownCode: one of our books carries it), its key or null.
 */
export async function openScanner({ shelfLabel, onCode, onShelf, onClose, onPhoto, accept }) {
  try {
    SC.audio ||= new (window.AudioContext || window.webkitAudioContext)();
    SC.audio.resume?.();
  } catch {
    /* no audio */
  }
  SC.onCode = onCode;
  SC.accept = accept || null;
  el().hidden = false;
  lock();
  setShelfLabel(shelfLabel);
  $('#scanLog').innerHTML = '';
  $('#scanErr').hidden = true;
  $('#scanHint').hidden = false;
  $('#dupCard').hidden = true;
  SC.paused = false;
  SC.peek = false;
  SC.on = true;
  SC.last = '';
  $('#scanClose').onclick = () => {
    closeScanner();
    onClose?.();
  };
  $('#scanShelf').onclick = (e) => onShelf(e.currentTarget);
  $('#scanPhoto').onclick = () => $('#scanFile').click();
  $('#scanFile').onchange = async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const n = await isbnFromPhoto(f, SC.accept).catch(() => null);
    if (n) handle(n);
    else log({ k: 'nf', title: 'Nessun codice in questa foto', sub: 'Prova più da vicino' });
    onPhoto?.(n);
  };
  if (!navigator.mediaDevices?.getUserMedia)
    return showError("Questo browser non può usare la fotocamera: usa «Foto» o scrivi l'ISBN.");
  try {
    SC.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    if (!SC.on) return stopStream();
    const facing = SC.stream.getVideoTracks()[0]?.getSettings?.().facingMode;
    video().classList.toggle('mirror', facing === 'user' || (!facing && innerWidth > 900));
    video().srcObject = SC.stream;
    await video().play();
  } catch (e) {
    return showError(
      e?.name === 'NotAllowedError'
        ? 'Permesso fotocamera negato: abilitalo nelle impostazioni del browser, oppure usa «Foto».'
        : "Fotocamera non disponibile: usa «Foto» o scrivi l'ISBN.",
    );
  }
  try {
    SC.det = await makeDetector(false, !!SC.accept);
  } catch {
    return showError('Non riesco a caricare il lettore di codici a barre: controlla la connessione.');
  }
  loop();
}

export function closeScanner() {
  if (!SC.on && el().hidden) return;
  SC.on = false;
  stopStream();
  el().hidden = true;
  unlock();
}
export const setShelfLabel = (t) => {
  $('#scanShelfName').textContent = t;
};
export const pause = () => {
  SC.paused = true;
};
export const resume = () => {
  SC.paused = false;
  SC.lastAt = Date.now();
};

// Only the band around the on-screen frame is decoded: faster, and it
// avoids reading the barcode of the next book on the pile.
function cropRect() {
  const v = video(),
    vw = v.videoWidth,
    vh = v.videoHeight;
  const vr = v.getBoundingClientRect(),
    fr = $('#frame').getBoundingClientRect();
  const k = Math.max(vr.width / vw, vr.height / vh);
  const ox = (vr.width - vw * k) / 2,
    oy = (vr.height - vh * k) / 2;
  let x = (fr.left - vr.left - ox) / k,
    y = (fr.top - vr.top - oy) / k,
    w = fr.width / k,
    h = fr.height / k;
  x -= w * 0.1;
  y -= h * 0.25;
  w *= 1.2;
  h *= 1.5;
  x = Math.max(0, x);
  y = Math.max(0, y);
  return [x, y, Math.min(vw - x, w), Math.min(vh - y, h)];
}
async function loop() {
  while (SC.on) {
    const v = video();
    if (!SC.paused && v.readyState >= 2 && v.videoWidth) {
      try {
        const [x, y, w, h] = cropRect();
        for (const code of await SC.det(drawTo(v, x, y, w, h, 960, 0))) {
          const n = normIsbn(code) || SC.accept?.(code);
          if (n) {
            handle(n);
            break;
          }
          if (/^\d{13}$/.test(code) && code !== SC.last) {
            SC.last = code;
            SC.lastAt = Date.now();
            log({ k: 'nf', title: 'Questo codice non è un ISBN', sub: code });
            beep(false);
          }
        }
      } catch {
        /* a bad frame */
      }
    }
    await sleep(140);
  }
}
function handle(isbn) {
  if (isbn === SC.last && Date.now() - SC.lastAt < 5000) return;
  SC.last = isbn;
  SC.lastAt = Date.now();
  $('#frame').classList.add('hit');
  setTimeout(() => $('#frame').classList.remove('hit'), 350);
  SC.onCode?.(isbn);
}
/** Lets the app re-run a code (the "Riprova" button). */
export function rescan(isbn) {
  SC.last = '';
  handle(isbn);
}

/* ---------- a book's page, from the log ---------- */
// A line about one of our books opens its page, above the scanner: to fix a
// title, a shelf, the copies. Scanning waits, and goes on when the page and any
// form it opened are closed. The app says how (setBookPage): open(book) opens
// its page, fresh(book) gives the book as it is now (after an edit), or null.
let BP = null;
export const setBookPage = (o) => (BP = o);
const shut = () => $('#detail').hidden && $('#modal').hidden;
function peek(book) {
  if (!SC.on || SC.peek || !BP) return;
  const was = SC.paused;
  SC.paused = true;
  SC.peek = true;
  el().hidden = true;
  let t;
  // Closing the page to open a form (Modifica i dati) leaves a moment with
  // neither open: wait a little before deciding it's all closed.
  const check = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (!shut()) return;
      mo.disconnect();
      SC.peek = false;
      if (!SC.on) return;
      el().hidden = false;
      freshen();
      if (!was) resume();
    }, 250);
  };
  const mo = new MutationObserver(check);
  for (const x of ['#detail', '#modal']) mo.observe($(x), { attributes: true, attributeFilter: ['hidden'] });
  BP.open(book);
  check();
}
// The log's lines after an edit: their books' titles and covers as they are now.
function freshen() {
  for (const row of $('#scanLog').children) {
    if (!row._book) continue;
    const b = BP.fresh(row._book);
    if (!b) continue;
    row._book = b;
    row.querySelector('.tx b').textContent = b.title;
    const c = row.querySelector('.cbox');
    if (c && BP.cover) c.innerHTML = BP.cover(b);
  }
}

/** Adds a line to the scan log; returns its element so it can be replaced.
 *  `book`: the line is about this book of ours, and a tap opens its page. */
export function log(o) {
  const row = document.createElement('div');
  row.className = 'slog ' + (o.k || '');
  row.innerHTML = `${o.cover ? `<span class="cbox">${o.cover}</span>` : ''}<span class="tx"><b>${esc(o.title)}</b><span>${esc(o.sub || '')}</span></span>${o.btn ? `<button type="button" class="tb">${esc(o.btn)}</button>` : ''}`;
  if (o.fn) row.querySelector('.tb').onclick = o.fn;
  if (o.book && BP) {
    row._book = o.book;
    row.classList.add('go');
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.setAttribute('aria-label', `Apri «${o.title}»`);
    row.onclick = (e) => {
      if (!e.target.closest('.tb')) peek(row._book);
    };
    row.onkeydown = (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target === row) {
        e.preventDefault();
        peek(row._book);
      }
    };
  }
  $('#scanLog').prepend(row);
  return row;
}
