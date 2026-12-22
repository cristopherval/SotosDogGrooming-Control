// utils.js — DOM helpers, modal system, toast, photo handling, contact links
import { t } from './i18n.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Lowercase + strip accents, for searching. Names here are Spanish, and nobody
 * types the accents into a search box: "lopez" has to find "López".
 */
export function normText(s = '') {
  return String(s)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().trim();
}

/**
 * Identity of a breed / color, so "Golden  retriever", "golden retriever " and
 * "Golden-Retriever" are the same thing: accents, case, hyphens and extra
 * spaces don't count.
 */
export function termKey(s = '') {
  return normText(s).replace(/[-_.]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Clean spelling for a brand-new breed / color: "  GOLDEN   retriever" -> "Golden Retriever". */
export function tidyTerm(s = '') {
  return String(s).replace(/\s+/g, ' ').trim().toLowerCase()
    .replace(/(^|[\s-])(\p{L})/gu, (m, sep, ch) => sep + ch.toUpperCase());
}

/**
 * Group free-text values into one entry per termKey, each spelled the way it
 * is used most. `entries` is a list of [value, count]. Most used first.
 * → [{ key, label, count }]
 */
export function groupTerms(entries) {
  const groups = new Map();
  entries.forEach(([value, n = 1]) => {
    const raw = String(value || '').trim();
    const key = termKey(raw);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, { key, count: 0, spellings: new Map() });
    const g = groups.get(key);
    g.count += n;
    g.spellings.set(raw, (g.spellings.get(raw) || 0) + n);
  });
  return [...groups.values()]
    .map((g) => ({ key: g.key, count: g.count, label: [...g.spellings].sort((a, b) => b[1] - a[1])[0][0] }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** The spelling to store: the known one if it is the same term, else a tidy new one. */
export function canonicalFrom(known, raw) {
  const key = termKey(raw);
  if (!key) return '';
  const hit = known.find((x) => x.key === key);
  return hit ? hit.label : tidyTerm(raw);
}

export function initials(name = '') {
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?';
}

/** YYYY-MM-DD -> US date format MM/DD/YYYY. */
export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso + 'T00:00:00');
  if (isNaN(d)) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${mm}/${dd}/${d.getFullYear()}`;
}

/** "HH:MM" (24h) -> US 12-hour time, e.g. "2:30 PM". Empty string if no time. */
export function fmtTime(hhmm) {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  if (isNaN(h)) return hhmm;
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(m || 0).padStart(2, '0')} ${ampm}`;
}

export function todayISO() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

/** Current local time as "HH:MM" (24h) — used as the default arrival time. */
export function nowTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Human duration between two "HH:MM" times (same day), e.g. "1h 20m" or "45m".
 * Returns '' if either time is missing or the range is not positive.
 */
export function durationLabel(start, end) {
  if (!start || !end) return '';
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  if ([sh, sm, eh, em].some(isNaN)) return '';
  let mins = (eh * 60 + em) - (sh * 60 + sm);
  if (mins <= 0) return '';
  const h = Math.floor(mins / 60), m = mins % 60;
  return h ? `${h}h${m ? ' ' + m + 'm' : ''}` : `${m}m`;
}

/** Add N months to an ISO date, return ISO. */
export function addMonths(iso, months) {
  const d = new Date(iso + 'T00:00:00');
  d.setMonth(d.getMonth() + Number(months));
  return d.toISOString().slice(0, 10);
}

/**
 * Price for display. The price field is free text, so only prepend "$" when the
 * user didn't type it themselves ("45" -> "$45", "$45" -> "$45").
 */
export function money(value) {
  const s = String(value || '').trim();
  if (!s) return '';
  return s.startsWith('$') ? s : `$${s}`;
}

/** Keep only digits. */
export function cleanPhone(phone = '') { return phone.replace(/[^\d]/g, ''); }

/**
 * Normalize a phone number to full international digits (no '+').
 * Most numbers here are from the USA, so a bare 10-digit number gets the
 * country code '1' added. Numbers that already include a country code are
 * left as-is.
 */
export function normalizePhone(phone = '') {
  let d = cleanPhone(phone);
  if (d.length === 10) d = '1' + d;                 // US/Canada local number
  // 11 digits starting with 1 -> already US country code; longer -> already international
  return d;
}

export function waLink(phone, text = '') {
  const base = `https://wa.me/${normalizePhone(phone)}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}
export function smsLink(phone, text = '') {
  const p = '+' + normalizePhone(phone);
  return text ? `sms:${p}?&body=${encodeURIComponent(text)}` : `sms:${p}`;
}
export function telLink(phone) { return `tel:+${normalizePhone(phone)}`; }

// ---------------- Toast ----------------
let toastTimer;
export function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('d-none');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('d-none'), 2200);
}

// ---------------- Modal ----------------
// Clicking the backdrop does NOT close (per requirement). Only explicit close/cancel.
let modalOnClose = null;

export function openModal({ title, bodyHTML, footHTML = '', onMount, onClose }) {
  const root = $('#modalRoot');
  $('#modalTitle').textContent = title || '';
  $('#modalBody').innerHTML = bodyHTML || '';
  $('#modalFoot').innerHTML = footHTML;
  modalOnClose = onClose || null;
  root.classList.remove('d-none');
  document.body.style.overflow = 'hidden';
  if (typeof onMount === 'function') onMount($('#modalBody'), $('#modalFoot'));
}

/** Actually hide the modal and run its onClose. Returns true if it was open. */
function doCloseModal() {
  const root = $('#modalRoot');
  if (root.classList.contains('d-none')) return false;
  root.classList.add('d-none');
  document.body.style.overflow = '';
  $('#modalBody').innerHTML = '';
  $('#modalFoot').innerHTML = '';
  const cb = modalOnClose; modalOnClose = null;
  if (typeof cb === 'function') cb();
  return true;
}

export function closeModal() { doCloseModal(); }

export function isModalOpen() {
  return !$('#modalRoot').classList.contains('d-none');
}

// ---------------- Lightbox (full-screen image viewer) ----------------
let currentLightboxClose = null; // set while a photo is enlarged, so Back can close it
/** Open an image full-screen with an X in the corner to close it. */
export function openLightbox(src) {
  if (!src) return;
  const overlay = document.createElement('div');
  overlay.className = 'lightbox';
  overlay.innerHTML = `
    <button class="lightbox__close" aria-label="Close"><i class="ti ti-x"></i></button>
    <img class="lightbox__img" src="${src}" alt="" />`;

  function close() {
    overlay.remove();
    if (currentLightboxClose === close) currentLightboxClose = null;
    document.removeEventListener('keydown', onKey, true);
  }
  function onKey(e) {
    // intercept ESC before the global modal handler so only the lightbox closes
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  }
  // close on X or on the dark backdrop (but not when tapping the image itself)
  overlay.addEventListener('click', (e) => {
    if (e.target.closest('.lightbox__close') || e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(overlay);
  currentLightboxClose = close;
}

// ---------------- Back-button guard ----------------
// The phone's Back button/gesture must NEVER close the app. We keep a history
// entry armed at all times: a Back press closes the open photo viewer or modal
// if there is one, otherwise it does nothing — the app can only be left via the
// Home button / app switcher.
(function armBackGuard() {
  if (typeof window === 'undefined' || !window.history) return;
  try { history.pushState({ sotos: true }, ''); } catch (e) { /* ignore */ }
  window.addEventListener('popstate', () => {
    if (currentLightboxClose) currentLightboxClose();
    else doCloseModal();
    try { history.pushState({ sotos: true }, ''); } catch (e) { /* re-arm */ }
  });
})();

/** Simple confirm dialog returning a Promise<boolean>. */
export function confirmDialog(message, opts = {}) {
  const title = opts.title || t('delete');
  const confirmText = opts.confirmText || t('delete');
  const confirmClass = opts.confirmClass || 'btn-danger';
  return new Promise((resolve) => {
    let done = false;
    openModal({
      title,
      bodyHTML: `<p style="margin:6px 0 2px">${escapeHtml(message)}</p>`,
      footHTML: `
        <button class="btn btn-outline-secondary" data-confirm="no">${escapeHtml(t('cancel'))}</button>
        <button class="btn ${confirmClass}" data-confirm="yes">${escapeHtml(confirmText)}</button>`,
      onMount(body, foot) {
        foot.querySelector('[data-confirm="no"]').onclick = () => { done = true; closeModal(); resolve(false); };
        foot.querySelector('[data-confirm="yes"]').onclick = () => { done = true; closeModal(); resolve(true); };
      },
      onClose() { if (!done) resolve(false); },
    });
  });
}

/** Pick one option from a list. Resolves the chosen value, or null if cancelled. */
export function chooseDialog(title, choices) {
  return new Promise((resolve) => {
    let done = false;
    openModal({
      title,
      bodyHTML: `<div class="choose-list">${choices.map((c) =>
        `<button class="btn btn-outline-primary choose-opt" data-choice="${escapeHtml(c.value)}">${escapeHtml(c.label)}</button>`).join('')}</div>`,
      footHTML: `<button class="btn btn-outline-secondary" data-choice-cancel>${escapeHtml(t('cancel'))}</button>`,
      onMount(body, foot) {
        const pick = (v) => { done = true; closeModal(); resolve(v); };
        $$('[data-choice]', body).forEach((b) => b.onclick = () => pick(b.getAttribute('data-choice')));
        foot.querySelector('[data-choice-cancel]').onclick = () => pick(null);
      },
      onClose() { if (!done) resolve(null); },
    });
  });
}

// ---------------- Photo handling ----------------
//
// GOAL: a picked photo must ALWAYS end up saved on the dog's profile, whether it
// comes from the camera or the gallery, on any phone (Samsung included).
//
// Strategy: try to decode + downscale + re-encode it as a JPEG (small, and it
// displays everywhere). That is only an OPTIMIZATION — if any step fails
// (HEIC/HEIF the browser can't decode, a huge photo that runs out of memory,
// etc.) we DON'T drop the photo: we fall back to storing the original file
// exactly as picked. Worst case it's a bigger upload; it is never lost.

/**
 * Decode a blob with an <img> element. Tried FIRST because mobile browsers
 * auto-downsample huge images here (so a 50MP photo won't run the tab out of
 * memory) and apply EXIF orientation automatically.
 */
function decodeWithImg(blob, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    const cleanup = () => { clearTimeout(to); URL.revokeObjectURL(url); };
    const to = setTimeout(() => { img.src = ''; cleanup(); reject(new Error('image timeout')); }, timeout);
    img.onload = () => { cleanup(); resolve(img); };
    img.onerror = () => { cleanup(); reject(new Error('image decode failed')); };
    img.src = url;
  });
}

/** Get a drawable source (<img> or ImageBitmap) from a blob, or throw. */
async function decodeImage(blob) {
  try { return await decodeWithImg(blob); } catch (e) { /* try the next decoder */ }
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch (e) { /* */ }
    try { return await createImageBitmap(blob); } catch (e) { /* */ }
  }
  throw new Error('decode failed');
}

// Lazily load the heic2any converter. Tries the local copy first (offline), then
// the CDN as a fallback in case the bundled file didn't load on the device.
let heicLibPromise = null;
function loadHeicConverter() {
  if (heicLibPromise) return heicLibPromise;
  const sources = [
    './vendor/heic2any.min.js',
    'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
  ];
  heicLibPromise = new Promise((resolve, reject) => {
    if (window.heic2any) return resolve(window.heic2any);
    let i = 0;
    const tryNext = () => {
      if (i >= sources.length) return reject(new Error('heic converter unavailable'));
      const s = document.createElement('script');
      s.src = sources[i++];
      s.onload = () => (window.heic2any ? resolve(window.heic2any) : tryNext());
      s.onerror = () => tryNext();
      document.head.appendChild(s);
    };
    tryNext();
  });
  return heicLibPromise;
}

/** Convert a HEIC/HEIF blob to a JPEG blob using the converter. */
async function heicToJpeg(file) {
  const heic2any = await loadHeicConverter();
  const out = await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.9 });
  return Array.isArray(out) ? out[0] : out;
}

/**
 * Get a drawable image source from a picked file, or throw if impossible.
 * Tries a direct decode first; if that fails, assumes HEIC/HEIF (Android often
 * mis-reports the type) and converts before decoding.
 */
async function getDrawableSource(file) {
  try { return await decodeImage(file); } catch (e) { /* probably HEIC */ }
  try { return await decodeImage(await heicToJpeg(file)); } catch (e) { /* give up below */ }
  throw new Error('unsupported image');
}

/** Read a File as a base64 data-URL (keeps its original type). */
function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : null);
    r.onerror = () => reject(new Error('file read failed'));
    r.readAsDataURL(file);
  });
}

/** Encode an already-decoded source to a JPEG data-URL at a given max size. */
function encodeSource(source, maxSize, quality) {
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;
  let width = sw, height = sh;
  if (width > height && width > maxSize) { height = Math.round(height * maxSize / width); width = maxSize; }
  else if (height > maxSize) { width = Math.round(width * maxSize / height); height = maxSize; }

  const canvas = document.createElement('canvas');
  canvas.width = width || sw; canvas.height = height || sh;
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  if (!dataUrl || dataUrl.length < 64) throw new Error('encode failed');
  return dataUrl;
}

/**
 * Turn a picked image File into an uploadable base64 data-URL.
 *
 * The photo is ALWAYS returned (never dropped):
 *   1. Decode the pixels (with HEIC/HEIF conversion if needed).
 *   2. Re-encode as a compressed JPEG; if that fails (e.g. a low-memory phone
 *      choking on a huge image) retry at progressively smaller sizes so it still
 *      comes out reduced instead of giving up.
 *   3. If the pixels can't be decoded at all — the only case we can't shrink —
 *      keep the ORIGINAL file untouched so it is still uploaded.
 */
export async function readImageResized(file, maxSize = 1600, quality = 0.85) {
  if (!file) return null;

  let source;
  try {
    source = await getDrawableSource(file);
  } catch (e) {
    // Can't read the pixels -> can't recompress. Keep the original so the photo
    // is still saved no matter what.
    console.warn('Photo could not be decoded; storing the original instead', e);
    return fileToDataURL(file);
  }

  // Decoded OK. Try to compress, shrinking the target size on each failure.
  const attempts = [[maxSize, quality], [1280, 0.8], [1024, 0.75], [800, 0.7]];
  try {
    for (const [size, q] of attempts) {
      try { return encodeSource(source, size, q); }
      catch (e) { /* too big for this device — try a smaller size */ }
    }
    // Decoded but every encode failed (extremely rare): still upload the original.
    console.warn('Photo decoded but could not be re-encoded; storing the original');
    return fileToDataURL(file);
  } finally {
    if (source && typeof source.close === 'function') source.close(); // free ImageBitmap
  }
}

/** Build a <select> options string with a default placeholder. */
export function optionsFrom(values, selected = '', placeholder = '') {
  let html = placeholder ? `<option value="">${escapeHtml(placeholder)}</option>` : '';
  html += values.map((v) => {
    const val = typeof v === 'object' ? v.value : v;
    const label = typeof v === 'object' ? v.label : v;
    const sel = String(val) === String(selected) ? 'selected' : '';
    return `<option value="${escapeHtml(val)}" ${sel}>${escapeHtml(label)}</option>`;
  }).join('');
  return html;
}
