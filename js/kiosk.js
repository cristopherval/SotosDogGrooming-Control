// kiosk.js — the entrance tablet.
//
// A full-screen, customer-facing skin that covers the whole app. The tablet is
// still signed in as the shop (that's how it reaches Supabase at all), so the
// job here is to make sure a customer standing at the door can do exactly two
// things and nothing else:
//
//   1. Register a new dog  → saved with `pending = true`, so it lands in the
//      shop's review panel instead of straight in the real client list.
//   2. Look up a dog       → read-only grooming card. No editing, no deleting.
//
// Leaving kiosk mode needs the 4-digit PIN (long-press the logo). That keeps a
// curious customer out of Settings, the backup export and the full client list.
// It is a deterrent, not real security — pair it with the tablet's own Guided
// Access / screen pinning, as SUPABASE_SETUP.md explains.
import { store, normalizePhotos, firstPhoto } from './store.js';
import { t } from './i18n.js';
import { $, $$, escapeHtml, fmtDate, addMonths, todayISO } from './utils.js';
import { mountRegisterWizard } from './register-wizard.js';
import { CARE_OPTIONS, careLabels, combLabel } from './dogs.js';
import { dogVaccineStatus, statusMeta } from './vaccines.js';

// Cut-out shot of three dogs (real transparency, so it sits straight on the
// background with no photo box around it).
const HERO = 'img/welcome-dogs.webp';
const DEFAULT_PIN = '1234';

// Send the tablet back to the welcome screen if a customer walks away
// mid-flow, so their dog's card isn't left on screen for the next person.
const IDLE_MS = 90_000;
// How long the "Thank you!" screen stays up before resetting itself.
const THANKS_MS = 6_000;

let idleTimer = null;
let onExit = null; // set by init(): hands control back to app.js
// Set by a screen with something to lose (the registration). The home button
// asks before leaving when it returns true. Cleared on every screen change.
let leaveGuard = null;

// ---------------- helpers ----------------

/** Lowercase + strip accents, so "Lolá" matches "lola". */
function norm(s) {
  // The combining-marks range is written as escapes on purpose: as literal
  // bytes it silently stops stripping accents if the file is ever re-saved in
  // another encoding.
  return (s || '').toString().toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function photoOf(dog) {
  return firstPhoto(normalizePhotos(dog.photos));
}

function root() { return $('#kioskRoot'); }

// What drifts up behind the welcome screen. Mostly soap bubbles (the logo is
// a dog in a bubble bath), with the odd bone or ball mixed in.
const TOYS = ['kiosk-toy--bone', 'kiosk-toy--teal', 'kiosk-toy--pink', 'kiosk-toy--tennis'];

const rand = (min, max) => min + Math.random() * (max - min);

/** One floating thing: a bubble, or a toy every so often. */
function floaty(isToy) {
  const cls = isToy
    ? `kiosk-float kiosk-toy ${TOYS[Math.floor(Math.random() * TOYS.length)]}`
    : 'kiosk-float kiosk-bubble';
  // Toys read as heavier, so they run a little bigger and slower than bubbles.
  const size = isToy ? rand(34, 72) : rand(20, 92);
  const dur = isToy ? rand(20, 34) : rand(13, 29);
  const style = [
    `width:${size.toFixed(0)}px`,
    // A bubble is a circle; a toy gets its height from its aspect-ratio.
    isToy ? '' : `height:${size.toFixed(0)}px`,
    `left:${rand(0, 100).toFixed(1)}%`,
    `animation-duration:${dur.toFixed(1)}s`,
    // Negative delay: they are already mid-rise on the first paint, so the
    // screen never starts empty and then fills up.
    `animation-delay:${(-rand(0, 30)).toFixed(1)}s`,
    `--drift:${rand(-60, 60).toFixed(0)}px`,
    isToy ? `--spin-from:${rand(-30, 0).toFixed(0)}deg` : '',
    isToy ? `--spin-to:${rand(10, 40).toFixed(0)}deg` : '',
  ].filter(Boolean).join(';');
  return `<span class="${cls}" style="${style}"></span>`;
}

/** The whole backdrop: bubbles with toys sprinkled through them. */
function floatiesHTML(bubbles = 15, toys = 6) {
  const items = [];
  for (let i = 0; i < bubbles; i++) items.push(floaty(false));
  for (let i = 0; i < toys; i++) items.push(floaty(true));
  // Interleave so the toys aren't all stacked at the end of the DOM order
  // (which also keeps the :nth-child(5n) pink bubbles spread out).
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items.join('');
}

/**
 * Build the parts that never change: the bubble backdrop and the hidden
 * long-press corner. Screens are swapped inside #kioskScreen, so the bubbles
 * keep drifting instead of restarting on every navigation.
 */
function buildShell() {
  const el = root();
  if ($('#kioskScreen', el)) return; // already built
  el.innerHTML = `
    <div class="kiosk-bg" aria-hidden="true">${floatiesHTML()}</div>
    <button class="kiosk-exit" id="kioskExit" aria-hidden="true" tabindex="-1"></button>
    <button class="kiosk-home" id="kHome" hidden aria-label="${escapeHtml(t('k_home'))}">
      <i class="ti ti-home"></i>
    </button>
    <button class="kiosk-qr" id="kQr" aria-label="${escapeHtml(t('k_qr_title'))}">
      <span class="kiosk-qr__code"><i class="ti ti-qrcode"></i><span id="kQrCode"></span></span>
      <span class="kiosk-qr__txt">
        <b>${escapeHtml(t('k_qr_title'))}</b>
        <span>${escapeHtml(t('k_qr_sub'))}</span>
      </span>
    </button>
    <div id="kioskScreen" style="display:contents"></div>`;
  wireExit();
  $('#kHome', el).onclick = goHome;
  $('#kQr', el).onclick = openQrBig;
  qrSVG().then((svg) => {
    const box = $('#kQrCode', el);
    if (box && svg) { box.innerHTML = svg; box.parentElement.classList.add('has-svg'); }
  });
}

/** Swap the current kiosk screen and restart the idle countdown. */
function screen(html, mount) {
  buildShell();
  closeOverlays();
  leaveGuard = null;
  const host = $('#kioskScreen');
  host.innerHTML = html;
  if (mount) mount(host);
  const scroller = host.querySelector('.kiosk__screen');
  if (scroller) scroller.scrollTop = 0;
  // The welcome screen IS home: no house button there.
  $('#kHome').hidden = !!host.querySelector('.kiosk-welcome');
  // Lets the CSS place the QR dock to suit the screen (beside the questions).
  root().dataset.screen = host.querySelector('.kiosk-wiz') ? 'wiz' : '';
  resetIdle();
}

// ---------------- Home button + QR ----------------

/** The page a customer opens on their own phone (same site, no login). */
function registerURL() {
  return new URL('registro.html', location.href).href;
}

let qrCache = null;
/** The registration link as an SVG QR code (the encoder loads on first use). */
function qrSVG() {
  if (!qrCache) {
    qrCache = import('../vendor/qrcode-generator.js').then(({ default: qrcode }) => {
      const qr = qrcode(0, 'M');
      qr.addData(registerURL());
      qr.make();
      const n = qr.getModuleCount();
      let d = '';
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
      }
      // 2-module quiet zone inside the SVG; the white card around adds more.
      return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" aria-hidden="true">
        <rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/>
        <path d="${d}" fill="#14566F"/></svg>`;
    }).catch((e) => { console.warn('QR unavailable', e); qrCache = null; return ''; });
  }
  return qrCache;
}

function closeOverlays() {
  $$('.kiosk-overlay, .kiosk-viewer', root()).forEach((n) => n.remove());
}

/** A centred card over a dimmed kiosk. Tapping outside it closes it. */
function openOverlay(html, mount) {
  closeOverlays();
  const box = document.createElement('div');
  box.className = 'kiosk-overlay';
  box.innerHTML = `<div class="kiosk-overlay__card" role="dialog" aria-modal="true">${html}</div>`;
  root().appendChild(box);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  if (!still) {
    box.firstElementChild.animate(
      [{ opacity: 0, transform: 'translateY(18px) scale(.96)' }, { opacity: 1, transform: 'none' }],
      { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }
  const close = () => box.remove();
  box.addEventListener('click', (e) => { if (e.target === box) close(); });
  mount(box, close);
}

/** Home: straight there, unless the customer would lose what they typed. */
function goHome() {
  if (!leaveGuard || !leaveGuard()) { renderWelcome(); return; }
  openOverlay(`
    <div class="kiosk-overlay__ico kiosk-overlay__ico--warn"><i class="ti ti-alert-triangle"></i></div>
    <h3 class="kiosk-overlay__title">${escapeHtml(t('k_leave_title'))}</h3>
    <p class="kiosk-overlay__text">${escapeHtml(t('k_leave_body'))}</p>
    <div class="kiosk-overlay__btns">
      <button class="kiosk-btn kiosk-btn--primary" data-act="stay">${escapeHtml(t('k_leave_stay'))}</button>
      <button class="kiosk-btn kiosk-btn--danger" data-act="go"><i class="ti ti-home"></i>${escapeHtml(t('k_leave_go'))}</button>
    </div>`, (box, close) => {
    $('[data-act="stay"]', box).onclick = close;
    $('[data-act="go"]', box).onclick = renderWelcome; // screen() closes the overlay
    $('[data-act="stay"]', box).focus();
  });
}

/** The QR, big enough to scan from a step back. */
function openQrBig() {
  openOverlay(`
    <h3 class="kiosk-overlay__title">${escapeHtml(t('k_qr_big'))}</h3>
    <div class="kiosk-qrbig" id="kQrBig"></div>
    <p class="kiosk-overlay__text">${escapeHtml(t('k_qr_big_sub'))}</p>
    <div class="kiosk-overlay__btns">
      <button class="kiosk-btn" data-act="close"><i class="ti ti-x"></i>${escapeHtml(t('k_close'))}</button>
    </div>`, (box, close) => {
    $('[data-act="close"]', box).onclick = close;
    qrSVG().then((svg) => { const el = $('#kQrBig', box); if (el) el.innerHTML = svg; });
  });
}

function resetIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(renderWelcome, IDLE_MS);
}

// ---------------- 1. Welcome ----------------

export function renderWelcome() {
  // Split screen on anything tablet-landscape and wider: the brand on one
  // half, the two choices on the other. On a narrow or portrait screen the
  // CSS stacks the same markup instead.
  screen(`
    <div class="kiosk__screen kiosk-centred kiosk-welcome">
      <div class="kiosk-frame">
      <div class="kiosk-split">

        <div class="kiosk-split__visual">
          <img class="kiosk-hero" src="${HERO}" alt="" />
        </div>

        <div class="kiosk-split__panel">
          <div class="kiosk-welcome__hi">${escapeHtml(t('k_welcome'))}</div>
          <h1 class="kiosk-welcome__shop">Soto's Dog Grooming</h1>
          <p class="kiosk-welcome__tagline">${escapeHtml(t('k_tagline'))}</p>

          <div class="kiosk-choices">
            <button class="kiosk-choice kiosk-choice--new" id="kNew">
              <i class="ti ti-plus"></i>
              <span>${escapeHtml(t('k_new_dog'))}</span>
            </button>
            <button class="kiosk-choice kiosk-choice--find" id="kFind">
              <i class="ti ti-search"></i>
              <span>${escapeHtml(t('k_find_dog'))}</span>
            </button>
          </div>

          <button class="kiosk-exitbtn" id="kExit">
            <i class="ti ti-lock"></i>${escapeHtml(t('k_exit_system'))}
          </button>
        </div>

      </div>
      </div>
    </div>`, (el) => {
    // NOTE: these must be wrapped, not passed straight as the handler.
    // `onclick = renderSearch` would hand the click event to renderSearch as
    // its `prefill` argument, and the box would open showing "[object PointerEvent]".
    $('#kNew', el).onclick = () => renderForm();
    $('#kFind', el).onclick = () => renderSearch();

    // Three ways for staff to get out, all of them behind the PIN: the
    // visible button, three taps on the photo, and the hidden corner.
    // (The taps used to be on the logo, which this screen no longer shows.)
    $('#kExit', el).onclick = () => openPinPad();
    wireTripleTap($('.kiosk-hero', el), openPinPad);
  });
}

// ---------------- 2. Search ----------------

function renderSearch(prefillArg = '') {
  // Defensive: only ever treat a real string as the prefill, so wiring this up
  // as a bare event handler can never leak an event object into the box.
  const prefill = typeof prefillArg === 'string' ? prefillArg : '';
  screen(`
    <div class="kiosk__screen">
      <div class="kiosk-head">
        <h2 class="kiosk-title">${escapeHtml(t('k_search_title'))}</h2>
      </div>

      <div class="kiosk-search__row">
        <input id="kQ" class="kiosk-search__input" type="text" inputmode="text"
               autocomplete="off" autocapitalize="words" spellcheck="false"
               placeholder="${escapeHtml(t('k_search_ph'))}" value="${escapeHtml(prefill)}" />
        <button class="kiosk-btn kiosk-btn--primary" id="kGo">
          <i class="ti ti-search"></i>${escapeHtml(t('k_search_btn'))}
        </button>
      </div>

      <div id="kResults"></div>

      <div class="kiosk-foot">
        <button class="kiosk-btn" id="kBack"><i class="ti ti-arrow-left"></i>${escapeHtml(t('k_back'))}</button>
      </div>
    </div>`, (el) => {
    const input = $('#kQ', el);
    const go = () => showResults(input.value, el);
    $('#kGo', el).onclick = go;
    // Enter on the tablet's on-screen keyboard searches too.
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    $('#kBack', el).onclick = renderWelcome;
    // Mouse and keyboard only: on a touch screen the keyboard waits for a tap.
    if (matchMedia('(pointer: fine)').matches) input.focus();
    if (prefill) go();
  });
}

function showResults(query, el) {
  const q = norm(query).trim();
  const box = $('#kResults', el);
  resetIdle();
  if (!q) { box.innerHTML = ''; return; }

  // Only approved dogs: a dog still waiting for review isn't findable yet.
  // Matches the dog's name OR the owner's, so a customer who doesn't remember
  // how their dog is spelled in our system can just type their own name. Reads
  // the owner fields on the dog (not a join through clients) so it also works
  // for dogs that aren't linked to a client row yet.
  const hits = store.approvedDogs()
    .filter((d) => {
      const owner = `${d.ownerFirst || ''} ${d.ownerLast || ''}`;
      return norm(d.name).includes(q) || norm(owner).includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  if (!hits.length) {
    box.innerHTML = `
      <div class="kiosk-empty">
        <i class="ti ti-dog"></i>
        <div class="kiosk-empty__title">${escapeHtml(t('k_no_results', { name: query.trim() }))}</div>
        <p>${escapeHtml(t('k_no_results_hint'))}</p>
      </div>`;
    return;
  }

  // Big cards in a horizontal carousel: swipe on the tablet, or use the
  // arrows. Cards snap into place so one is always squarely in view.
  box.innerHTML = `
    <p class="kiosk-hint-strong">${escapeHtml(t('k_pick_yours'))}</p>
    <div class="kiosk-carousel__wrap">
      <button class="kiosk-carousel__nav kiosk-carousel__nav--prev" id="kPrev" hidden aria-label="◀">
        <i class="ti ti-chevron-left"></i>
      </button>
      <div class="kiosk-carousel" id="kCar">
        ${hits.map((d) => {
          const pic = photoOf(d);
          // Breed/colour only — enough for an owner to recognise their dog,
          // without putting other clients' phone numbers on screen.
          const sub = [d.breed, d.color].filter(Boolean).join(' · ');
          return `
            <button class="kiosk-result" data-dog="${escapeHtml(d.id)}">
              ${pic
                ? `<img class="kiosk-result__pic" src="${escapeHtml(pic)}" alt="" />`
                : `<span class="kiosk-result__pic kiosk-result__pic--empty"><i class="ti ti-dog"></i></span>`}
              <span class="kiosk-result__name">${escapeHtml(d.name)}</span>
              ${sub ? `<span class="kiosk-result__sub">${escapeHtml(sub)}</span>` : ''}
            </button>`;
        }).join('')}
      </div>
      <button class="kiosk-carousel__nav kiosk-carousel__nav--next" id="kNext" hidden aria-label="▶">
        <i class="ti ti-chevron-right"></i>
      </button>
    </div>`;

  $$('[data-dog]', box).forEach((b) => {
    b.onclick = () => {
      const dog = store.getDog(b.getAttribute('data-dog'));
      if (dog) renderCard(dog);
    };
  });

  wireCarousel(box);
}

/** Show the arrows only while the row actually overflows, and scroll by a card. */
function wireCarousel(box) {
  const car = $('#kCar', box);
  const prev = $('#kPrev', box);
  const next = $('#kNext', box);
  if (!car || !prev || !next) return;

  const step = () => {
    const card = car.querySelector('.kiosk-result');
    return card ? card.offsetWidth + 22 : car.clientWidth * .8;
  };

  const sync = () => {
    const overflow = car.scrollWidth - car.clientWidth > 8;
    // 2px of slack so a rounded scroll position still counts as "at the end".
    prev.hidden = !overflow || car.scrollLeft <= 2;
    next.hidden = !overflow || car.scrollLeft >= car.scrollWidth - car.clientWidth - 2;
  };

  prev.onclick = () => { car.scrollBy({ left: -step(), behavior: 'smooth' }); resetIdle(); };
  next.onclick = () => { car.scrollBy({ left: step(), behavior: 'smooth' }); resetIdle(); };
  car.addEventListener('scroll', sync, { passive: true });
  // Photos loading changes the width, so re-check once they settle.
  $$('.kiosk-result__pic', car).forEach((img) => img.addEventListener && img.addEventListener('load', sync));
  window.addEventListener('resize', sync);
  sync();
}

// ---------------- 3. Dog card (read-only) ----------------

/**
 * Read-only vaccine summary for the customer: the overall state, then each
 * vaccine with the date it runs out. The point is that someone standing at the
 * door sees "Rabies — expires 03/12/2026" for themselves and brings the record
 * in, instead of the front desk having to chase them for it.
 */
function vaccinesHTML(dog) {
  const catalog = store.data.vaccineCatalog;
  if (!catalog.length) return ''; // shop doesn't track vaccines
  const records = dog.vaccines || {};
  const meta = statusMeta(dogVaccineStatus(dog));

  const rows = catalog.map((vax) => {
    const rec = records[vax.id];
    let state;
    let cls;
    if (!rec || !rec.date) {
      state = t('not_applied');
      cls = 'missing';
    } else {
      const expiry = addMonths(rec.date, vax.months);
      const expired = expiry < todayISO();
      state = expired
        ? `${t('expired')} · ${fmtDate(expiry)}`
        : `${t('valid_until')} ${fmtDate(expiry)}`;
      cls = expired ? 'renewal' : 'upToDate';
    }
    return `
      <div class="kiosk-vax kiosk-vax--${cls}">
        <span class="kiosk-vax__name">${escapeHtml(vax.name)}</span>
        <span class="kiosk-vax__state">${escapeHtml(state)}</span>
      </div>`;
  }).join('');

  return `
    <div class="kiosk-note">
      <div class="kiosk-spec__lbl">${escapeHtml(t('vaccines'))}</div>
      <div class="kiosk-vax__head kiosk-vax__head--${meta.cls}">
        <i class="ti ${meta.icon}"></i> ${escapeHtml(t(meta.key))}
      </div>
      <div class="kiosk-vax-list">${rows}</div>
    </div>`;
}

// ---- Photos on the card: big main photo + every other one as a thumbnail ----

/** Every photo of the dog, the cover first. */
function photosOf(dog) {
  const p = normalizePhotos(dog.photos);
  const cover = firstPhoto(p);
  return cover ? [cover, ...p.list.filter((x) => x !== cover)] : p.list;
}

function galleryHTML(photos) {
  const many = photos.length > 1;
  return `
    <div class="kiosk-gallery">
      <button type="button" class="kiosk-gallery__main" id="kMain" aria-label="${escapeHtml(t('k_photo_open'))}">
        <img class="kiosk-gallery__blur" src="${escapeHtml(photos[0])}" alt="" aria-hidden="true" />
        <img class="kiosk-gallery__img" src="${escapeHtml(photos[0])}" alt="" />
        <span class="kiosk-gallery__zoom"><i class="ti ti-arrows-maximize"></i></span>
        ${many ? `<span class="kiosk-gallery__count" id="kCount">1 / ${photos.length}</span>` : ''}
      </button>
      ${many ? `<div class="kiosk-gallery__thumbs">${photos.map((src, i) => `
        <button type="button" class="kiosk-gallery__thumb ${i === 0 ? 'is-on' : ''}" data-i="${i}">
          <img src="${escapeHtml(src)}" alt="" loading="lazy" /></button>`).join('')}</div>` : ''}
    </div>`;
}

function wireGallery(el, photos) {
  let cur = 0;
  const main = $('#kMain', el);
  const show = (i) => {
    cur = i;
    $('.kiosk-gallery__img', main).src = photos[i];
    $('.kiosk-gallery__blur', main).src = photos[i];
    const count = $('#kCount', el);
    if (count) count.textContent = `${i + 1} / ${photos.length}`;
    $$('.kiosk-gallery__thumb', el).forEach((b) => b.classList.toggle('is-on', Number(b.dataset.i) === i));
  };
  main.onclick = () => openViewer(photos, cur, show);
  $$('.kiosk-gallery__thumb', el).forEach((b) => { b.onclick = () => show(Number(b.dataset.i)); });
}

/**
 * Full-screen photo viewer: arrows, swipe, keyboard, "2 / 5". Tapping the dark
 * area (or ✕) closes it. `onChange` keeps the card's main photo in step.
 */
function openViewer(photos, start, onChange) {
  closeOverlays();
  let i = start;
  const many = photos.length > 1;
  const box = document.createElement('div');
  box.className = 'kiosk-viewer';
  box.innerHTML = `
    <img class="kiosk-viewer__img" src="${escapeHtml(photos[i])}" alt="" draggable="false" />
    <button type="button" class="kiosk-viewer__close" aria-label="${escapeHtml(t('k_close'))}"><i class="ti ti-x"></i></button>
    ${many ? `
      <button type="button" class="kiosk-viewer__nav kiosk-viewer__nav--prev" aria-label="${escapeHtml(t('k_back'))}"><i class="ti ti-chevron-left"></i></button>
      <button type="button" class="kiosk-viewer__nav kiosk-viewer__nav--next" aria-label="${escapeHtml(t('k_next'))}"><i class="ti ti-chevron-right"></i></button>
      <div class="kiosk-viewer__count">${i + 1} / ${photos.length}</div>` : ''}`;
  root().appendChild(box);
  const img = $('.kiosk-viewer__img', box);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!still) {
    box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
    img.animate([{ transform: 'scale(.92)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      { duration: 320, easing: 'cubic-bezier(.2, .8, .2, 1)' });
  }

  const go = (dir) => {
    if (!many) return;
    i = (i + dir + photos.length) % photos.length;
    img.src = photos[i];
    $('.kiosk-viewer__count', box).textContent = `${i + 1} / ${photos.length}`;
    if (!still) {
      img.animate([{ opacity: 0, transform: `translateX(${dir * 48}px)` }, { opacity: 1, transform: 'none' }],
        { duration: 260, easing: 'cubic-bezier(.2, .8, .2, 1)' });
    }
    onChange(i);
  };
  const close = () => { document.removeEventListener('keydown', onKey); box.remove(); };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowLeft') go(-1);
    else if (e.key === 'ArrowRight') go(+1);
  };
  document.addEventListener('keydown', onKey);

  $('.kiosk-viewer__close', box).onclick = close;
  if (many) {
    $('.kiosk-viewer__nav--prev', box).onclick = () => go(-1);
    $('.kiosk-viewer__nav--next', box).onclick = () => go(+1);
  }
  // Swipe left / right on the photo; a plain tap on the dark area closes.
  let x0 = null;
  box.addEventListener('pointerdown', (e) => { x0 = e.clientX; });
  box.addEventListener('pointerup', (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0;
    x0 = null;
    if (Math.abs(dx) > 50) go(dx < 0 ? +1 : -1);
    else if (e.target === box) close();
  });
}

function renderCard(dog) {
  const photos = photosOf(dog);
  const sub = [dog.breed, dog.color, dog.sex && t(dog.sex.toLowerCase())].filter(Boolean).join(' · ');
  const care = careLabels(dog);

  const spec = (lbl, val) => `
    <div class="kiosk-spec">
      <div class="kiosk-spec__lbl">${escapeHtml(lbl)}</div>
      <div class="kiosk-spec__val">${escapeHtml(val || '—')}</div>
    </div>`;

  const hasSpecs = dog.bladeHead || dog.bladeBody || dog.combHead || dog.combBody;

  // Owner block. Only on THIS screen, never on the search results: here the
  // customer has already picked their own dog, whereas the results list would
  // let anyone type a common surname and read off who owns which dog.
  // The phone is shown so they can tell us on the spot when it's out of date —
  // it's the field that goes stale most and the one needed to call them when
  // the dog is ready.
  const owner = [dog.ownerFirst, dog.ownerLast].filter(Boolean).join(' ');
  const hasOwner = !!(owner || dog.phone);

  screen(`
    <div class="kiosk__screen">
      <div class="kiosk-head">
        <h2 class="kiosk-title">${escapeHtml(t('k_card_title'))}</h2>
      </div>

      <div class="kiosk-card__hero ${photos.length ? 'kiosk-card__hero--photos' : ''}">
        ${photos.length ? galleryHTML(photos)
          : `<span class="kiosk-card__pic kiosk-card__pic--empty"><i class="ti ti-dog"></i></span>`}
        <div class="kiosk-card__info">
          <div class="kiosk-card__name">${escapeHtml(dog.name)}</div>
          ${sub ? `<div class="kiosk-card__sub">${escapeHtml(sub)}</div>` : ''}
          ${dog.birthday ? `<div class="kiosk-card__sub"><i class="ti ti-cake"></i> ${escapeHtml(fmtDate(dog.birthday))}</div>` : ''}
        </div>
      </div>

      ${hasOwner ? `
        <div class="kiosk-specs kiosk-specs--owner">
          ${spec(t('owner'), owner)}
          ${spec(t('phone'), dog.phone)}
        </div>
        <p class="kiosk-hint kiosk-hint--owner">${escapeHtml(t('k_owner_check'))}</p>` : ''}

      ${vaccinesHTML(dog)}

      ${hasSpecs ? `
        <div class="kiosk-specs">
          ${spec(t('blade_head'), dog.bladeHead)}
          ${spec(t('blade_body'), dog.bladeBody)}
          ${spec(t('comb_head'), dog.combHead ? combLabel(dog.combHead) : '')}
          ${spec(t('comb_body'), dog.combBody ? combLabel(dog.combBody) : '')}
        </div>`
        : `<div class="kiosk-note"><p>${escapeHtml(t('k_no_specs'))}</p></div>`}

      ${care.length ? `
        <div class="kiosk-note">
          <div class="kiosk-spec__lbl">${escapeHtml(t('care_specs'))}</div>
          <div class="kiosk-chips">
            ${care.map((c) => `<span class="kiosk-chip">${escapeHtml(c)}</span>`).join('')}
          </div>
        </div>` : ''}

      ${dog.cutRequest ? `
        <div class="kiosk-note kiosk-note--accent">
          <div class="kiosk-spec__lbl">${escapeHtml(t('cut_request'))}</div>
          <p>${escapeHtml(dog.cutRequest)}</p>
        </div>` : ''}

      <div class="kiosk-foot">
        <button class="kiosk-btn" id="kBack"><i class="ti ti-arrow-left"></i>${escapeHtml(t('k_back'))}</button>
        <button class="kiosk-btn kiosk-btn--primary" id="kDone" style="margin-left:auto">
          <i class="ti ti-check"></i>${escapeHtml(t('k_done'))}
        </button>
      </div>
    </div>`, (el) => {
    $('#kBack', el).onclick = () => renderSearch();
    $('#kDone', el).onclick = renderWelcome;
    if (photos.length) wireGallery(el, photos);
  });
}

// ---------------- 4. New dog: step by step ----------------

function renderForm() {
  screen('', (host) => {
    const wizard = mountRegisterWizard(host, {
      terms: (field) => store.knownTerms(field),
      save: async (reg) => {
        await store.upsertDog({
          id: store.uid('dog'),
          ...reg,
          employeeId: '',
          // Blades, combs, care and the cut are filled in by the groomer
          // after talking it through with the customer.
          bladeHead: '', bladeBody: '', combHead: '', combBody: '',
          care: Object.fromEntries(CARE_OPTIONS.map((o) => [o.key, false])),
          cutRequest: '',
          price: '', notes: '',
          photos: normalizePhotos(null),
          vaccines: {},
          pending: true, // waits for the shop to review it
        });
      },
      onDone: (reg) => renderThanks(reg.name),
      onExit: renderWelcome,
      onActivity: resetIdle,
    });
    // The home button asks before throwing away a half-filled registration.
    leaveGuard = () => wizard.isDirty();
  });
}

// ---------------- 5. Thank you ----------------

function renderThanks(dogName) {
  screen(`
    <div class="kiosk__screen kiosk-centred kiosk-thanks">
      <div class="kiosk-thanks__ico"><i class="ti ti-circle-check"></i></div>
      <h2 class="kiosk-thanks__title">${escapeHtml(t('k_thanks'))}</h2>
      <p class="kiosk-thanks__sub">${escapeHtml(t('k_thanks_sub', { dog: dogName }))}</p>
      <button class="kiosk-btn kiosk-btn--primary" id="kDone">
        <i class="ti ti-check"></i>${escapeHtml(t('k_done'))}
      </button>
    </div>`, (el) => {
    $('#kDone', el).onclick = renderWelcome;
  });
  // Reset itself even if the customer just walks off.
  clearTimeout(idleTimer);
  idleTimer = setTimeout(renderWelcome, THANKS_MS);
}

// ---------------- PIN pad (staff only) ----------------

function currentPin() {
  const pin = store.data.settings.kioskPin;
  return /^\d{4}$/.test(pin || '') ? pin : DEFAULT_PIN;
}

/**
 * Three taps in quick succession on `el` run `fn`. Used on the logo so staff
 * have an obvious way in, while a customer tapping the logo once or twice out
 * of curiosity never triggers it. The counter resets after a short pause.
 */
function wireTripleTap(el, fn, taps = 3, windowMs = 800) {
  if (!el) return;
  let count = 0;
  let timer = null;
  el.style.cursor = 'pointer';
  el.addEventListener('click', () => {
    count++;
    clearTimeout(timer);
    if (count >= taps) { count = 0; fn(); return; }
    timer = setTimeout(() => { count = 0; }, windowMs);
  });
}

/** Long-press the top-right corner to ask for the PIN (works on every screen). */
function wireExit() {
  const btn = $('#kioskExit');
  if (!btn) return;
  let timer = null;
  const start = () => { timer = setTimeout(openPinPad, 1200); };
  const cancel = () => clearTimeout(timer);
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', cancel);
  btn.addEventListener('pointerleave', cancel);
  btn.addEventListener('pointercancel', cancel);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}

function openPinPad() {
  const pad = $('#kioskPin');
  let entered = '';

  const draw = (errMsg = '') => {
    pad.innerHTML = `
      <div class="kiosk-pin__title">${escapeHtml(t('k_pin_title'))}</div>
      <div class="kiosk-pin__dots">
        ${[0, 1, 2, 3].map((i) => `<span class="kiosk-pin__dot ${i < entered.length ? 'is-on' : ''}"></span>`).join('')}
      </div>
      <div class="kiosk-pin__err">${escapeHtml(errMsg)}</div>
      <div class="kiosk-pin__pad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button class="kiosk-pin__key" data-k="${n}">${n}</button>`).join('')}
        <button class="kiosk-pin__key kiosk-pin__key--wide" data-k="cancel"><i class="ti ti-x"></i></button>
        <button class="kiosk-pin__key" data-k="0">0</button>
        <button class="kiosk-pin__key kiosk-pin__key--wide" data-k="del"><i class="ti ti-backspace"></i></button>
      </div>`;

    $$('[data-k]', pad).forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute('data-k');
        if (k === 'cancel') { closePinPad(); return; }
        if (k === 'del') { entered = entered.slice(0, -1); draw(); return; }
        if (entered.length >= 4) return;
        entered += k;
        if (entered.length < 4) { draw(); return; }
        if (entered === currentPin()) { closePinPad(); exitKiosk(); return; }
        entered = '';
        draw(t('k_pin_wrong'));
      };
    });
  };

  pad.classList.remove('d-none');
  draw();
  resetIdle();
}

function closePinPad() {
  const pad = $('#kioskPin');
  pad.classList.add('d-none');
  pad.innerHTML = '';
}

// ---------------- Enter / leave ----------------

/** True when this device is set up as the entrance tablet. */
export function isKioskOn() { return !!store.data.settings.kiosk; }

let idleBound = false;

/** Show the kiosk. `exitCb` runs when staff unlock it with the PIN. */
export function enterKiosk(exitCb) {
  if (exitCb) onExit = exitCb;
  store.setSetting('kiosk', true);
  document.body.classList.add('kiosk-on');
  root().classList.remove('d-none');
  // Any touch anywhere postpones the idle reset. Bound once: leaving and
  // re-entering kiosk mode must not stack duplicate listeners.
  if (!idleBound) {
    root().addEventListener('pointerdown', resetIdle);
    idleBound = true;
  }
  renderWelcome();
}

/** Unlock back to the normal app (and stop booting into kiosk next time). */
export function exitKiosk() {
  clearTimeout(idleTimer);
  store.setSetting('kiosk', false);
  document.body.classList.remove('kiosk-on');
  const el = root();
  el.classList.add('d-none');
  el.innerHTML = '';
  closePinPad();
  if (onExit) onExit();
}

/** Called once at boot so the module can hand control back to app.js later. */
export function initKiosk(exitCb) { onExit = exitCb; }
