// register-wizard.js — "register your dog", one question per screen.
//
// Shared by the entrance tablet (kiosk.js) and the page a customer opens on
// their own phone from the kiosk's QR code (registro.js). It only asks and
// collects; where the answers go is up to the caller's `save`.
//
// One question per card instead of one long form: a customer at the counter
// with a leash in one hand answers "what's your dog's name?" much faster than
// they scan a dozen boxes. Cut request and routine care are left out on
// purpose: those are talked through in person anyway.
import { t } from './i18n.js';
import { $, $$, escapeHtml, todayISO, termKey, tidyTerm } from './utils.js';

const EASE_OUT = 'cubic-bezier(.2, .8, .2, 1)';

// What sits above each question: a short looping video (video/<name>.mp4 plus
// a .webp poster that shows while it loads), else a photo, else the step's
// icon. To give a step a video or a photo, add it here.
const STEP_ICONS = { name: 'paw', owner: 'user', phone: 'phone', breed: 'dog', details: 'sparkles', cut: 'scissors' };
const STEP_VIDEOS = { name: 'video/paso-nombre' };
const STEP_IMAGES = { owner: 'img/paso-dueno.webp', breed: 'img/paso-raza.webp', details: 'img/paso-detalles.webp' };
// Shown whole across the card's width (with a blurred fill), never cropped.
const FIT_IMAGES = new Set(['breed', 'details']);

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The 10 digits of a US number. A leading country code 1 is dropped as it is
 * typed: no US area code starts with 1, so "1281…" can only mean +1 281….
 */
function usDigits(value) {
  return String(value || '').replace(/\D/g, '').replace(/^1/, '').slice(0, 10);
}

/**
 * Format as the customer types: "2812" → "(281) 2", up to "(281) 223-7882",
 * the same way the Agenda shows phones. Deleting works naturally because the
 * format is rebuilt from the digits each time.
 */
function usPhoneMask(value) {
  const d = usDigits(value);
  if (!d) return '';
  if (d.length <= 3) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/**
 * Known terms ranked against what the customer typed: exact match first, then
 * "starts with", then any word starting with it, then "contains". Accents,
 * spaces and capitals never matter (termKey), so "golden" finds "Golden Retriever".
 */
function rankTerms(list, query, max = 12) {
  const q = termKey(query);
  if (!q) return list.slice(0, max);
  const hits = [];
  list.forEach((x) => {
    let score = -1;
    if (x.key === q) score = 0;
    else if (x.key.startsWith(q)) score = 1;
    else if (x.key.split(' ').some((w) => w.startsWith(q))) score = 2;
    else if (x.key.includes(q)) score = 3;
    if (score >= 0) hits.push({ ...x, score });
  });
  return hits.sort((a, b) => a.score - b.score || b.count - a.count).slice(0, max);
}

/**
 * Slide the current step card out and the next one in, in the direction of
 * travel. Interruptible: a card still leaving from a previous tap is dropped
 * on the spot, so tapping quickly never stacks cards. With reduced motion it
 * is a plain cross-fade.
 */
function swapCard(stage, html, dir) {
  stage.querySelectorAll('.is-leaving').forEach((n) => n.remove());
  const old = stage.querySelector('.kiosk-wiz__card');
  const card = document.createElement('div');
  card.className = 'kiosk-wiz__card kiosk-frame';
  card.innerHTML = html;
  stage.appendChild(card);

  const still = reducedMotion();
  const dx = still ? 0 : 64 * dir;
  if (old) {
    old.classList.add('is-leaving');
    old.inert = true;
    const out = old.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-dx}px) scale(${still ? 1 : 0.96})` }],
      { duration: 200, easing: 'ease-in', fill: 'forwards' });
    out.onfinish = () => old.remove();
  }
  card.animate(
    [{ opacity: 0, transform: `translateX(${dx}px) scale(${still ? 1 : 0.98})` }, { opacity: 1, transform: 'none' }],
    { duration: 380, delay: old ? 70 : 0, easing: EASE_OUT, fill: 'backwards' });
  // The pieces inside rise in one after another, so the question lands first.
  if (!still) {
    $$('[data-rise]', card).forEach((n, i) => n.animate(
      [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
      { duration: 420, delay: (old ? 130 : 60) + i * 55, easing: EASE_OUT, fill: 'backwards' }));
  }
  return card;
}

const HEART_PATH = 'M12 21s-7.5-4.6-10-9.3C.4 8.6 2.1 4.5 6 4.5c2.2 0 3.5 1.2 4.3 2.4l1.7 2.4 1.7-2.4c.8-1.2 2.1-2.4 4.3-2.4 3.9 0 5.6 4.1 4 7.2C19.5 16.4 12 21 12 21z';
const LOVE_MS = 4_000; // closes itself if nobody taps "Great!"

/**
 * "Dog registered!" — a heart pops in, beats and throws little hearts, over
 * the last step. Resolves when it closes (button, tap outside, or by itself),
 * so the caller can move on to its thank-you screen.
 */
function celebrate(host, dogName) {
  return new Promise((resolve) => {
    const still = reducedMotion();
    const burst = still ? '' : Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2 + 0.3;
      const r = 78 + (i % 3) * 16;
      return `<svg class="kiosk-love__spark" viewBox="0 0 24 24" style="--dx:${(Math.cos(a) * r).toFixed(0)}px;--dy:${(Math.sin(a) * r).toFixed(0)}px;--d:${(i % 4) * 40}ms;--s:${(0.5 + (i % 3) * 0.2).toFixed(1)}"><path d="${HEART_PATH}"/></svg>`;
    }).join('');
    const box = document.createElement('div');
    box.className = 'kiosk-overlay kiosk-love';
    box.innerHTML = `
      <div class="kiosk-overlay__card kiosk-love__card" role="alertdialog" aria-modal="true" aria-labelledby="loveTitle">
        <div class="kiosk-love__heart" aria-hidden="true">
          <span class="kiosk-love__ring"></span>
          ${burst}
          <svg class="kiosk-love__big" viewBox="0 0 24 24">
            <defs><linearGradient id="loveGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stop-color="#F58BB8"/><stop offset=".55" stop-color="#EC5B98"/><stop offset="1" stop-color="#CE3D7B"/>
            </linearGradient></defs>
            <path d="${HEART_PATH}" fill="url(#loveGrad)"/>
            <path d="M7.2 7.6c-1.3.2-2.2 1.3-2.3 2.6" fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" opacity=".7"/>
          </svg>
        </div>
        <h3 class="kiosk-overlay__title" id="loveTitle">${escapeHtml(t('k_love_title'))}</h3>
        <p class="kiosk-overlay__text">${escapeHtml(t('k_love_sub', { dog: dogName }))}</p>
        <div class="kiosk-overlay__btns">
          <button type="button" class="kiosk-btn kiosk-btn--primary" data-act="ok">${escapeHtml(t('k_love_ok'))}</button>
        </div>
      </div>`;
    (host.closest('.kiosk') || document.body).appendChild(box);
    if (!still) {
      box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
      box.firstElementChild.animate(
        [{ opacity: 0, transform: 'translateY(24px) scale(.9)' }, { opacity: 1, transform: 'none' }],
        { duration: 420, easing: 'cubic-bezier(.2, 1.3, .4, 1)' });
    }
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const end = () => { box.remove(); resolve(); };
      if (still) { end(); return; }
      box.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-in', fill: 'forwards' }).onfinish = end;
    };
    const timer = setTimeout(close, LOVE_MS);
    $('[data-act="ok"]', box).onclick = close;
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    $('[data-act="ok"]', box).focus({ preventScroll: true });
  });
}

/**
 * Render the wizard into `host` (its content is replaced).
 *
 *   terms(field)  → known breeds / colors for 'breed' | 'color' ([{ key, label, count }]).
 *                   Called when the step is shown, so it may fill in late.
 *   save(reg)     → async; throws if it could not be sent.
 *   onDone(reg)   → after a successful save.
 *   onExit()      → "Back" on the first step (null: no Back button there).
 *   onActivity()  → any typing or tap (the kiosk uses it to stay awake).
 *
 * Returns { isDirty() }: whether the customer has typed or chosen anything yet.
 */
export function mountRegisterWizard(host, { terms, save, onDone, onExit, onActivity = () => {} }) {
  // Everything the customer has answered so far; going back shows it again.
  const reg = { name: '', ownerFirst: '', ownerLast: '', phone: '', breed: '', color: '', sex: '', birthday: '', cutRequest: '' };
  const dogName = () => reg.name || '…';

  const media = (step) => {
    const v = STEP_VIDEOS[step];
    const img = STEP_IMAGES[step];
    if (!v && img && FIT_IMAGES.has(step)) {
      // Whole photo across the card, a blurred copy of it filling the sides.
      return `<div class="kiosk-wiz__media kiosk-wiz__media--${step} kiosk-wiz__media--fit" data-rise>
        <img class="kiosk-wiz__media-bg" src="${img}" alt="" aria-hidden="true" draggable="false" />
        <img class="kiosk-wiz__media-fg" src="${img}" alt="" draggable="false" /></div>`;
    }
    if (!v && img) {
      return `<div class="kiosk-wiz__media kiosk-wiz__media--${step}" data-rise>
        <img src="${img}" alt="" draggable="false" /></div>`;
    }
    if (!v) return `<div class="kiosk-wiz__ico" data-rise><i class="ti ti-${STEP_ICONS[step]}"></i></div>`;
    // Muted + playsinline is what lets phones autoplay it. With reduced motion
    // it stays on the still poster.
    return `<div class="kiosk-wiz__media kiosk-wiz__media--video" data-rise>
      <video src="${v}.mp4" poster="${v}.webp" muted loop playsinline disablepictureinpicture
             preload="auto" ${reducedMotion() ? '' : 'autoplay'} aria-hidden="true" tabindex="-1"></video>
    </div>`;
  };

  const question = (step, title, sub = '') => `
    ${media(step)}
    <h2 class="kiosk-wiz__q" data-rise>${escapeHtml(title)}</h2>
    ${sub ? `<p class="kiosk-wiz__sub" data-rise>${escapeHtml(sub)}</p>` : ''}`;

  const input = (id, value, attrs = '') =>
    `<input id="${id}" class="kiosk-input kiosk-input--xl" autocomplete="off" spellcheck="false"
            value="${escapeHtml(value)}" ${attrs} />`;

  // Each step: its markup, how to read it back into `reg`, an optional check
  // that blocks "Next", whether it can be skipped, and any extra wiring.
  const STEPS = [
    {
      html: () => `
        ${question('name', t('k_q_dog'))}
        <div data-rise>${input('wName', reg.name, `autocapitalize="words" enterkeyhint="go" placeholder="${escapeHtml(t('k_q_dog_ph'))}"`)}</div>`,
      read: (c) => { reg.name = $('#wName', c).value.trim(); },
      check: () => (reg.name ? '' : t('k_required_name')),
    },
    {
      html: () => `
        ${question('owner', t('k_q_owner'))}
        <div class="kiosk-wiz__pair" data-rise>
          <label class="kiosk-field"><span class="kiosk-field__lbl">${escapeHtml(t('k_first_name'))}</span>
            ${input('wOwnerF', reg.ownerFirst, 'autocapitalize="words" autocomplete="given-name" enterkeyhint="next"')}</label>
          <label class="kiosk-field"><span class="kiosk-field__lbl">${escapeHtml(t('k_last_name'))}</span>
            ${input('wOwnerL', reg.ownerLast, 'autocapitalize="words" autocomplete="family-name" enterkeyhint="go"')}</label>
        </div>`,
      read: (c) => {
        reg.ownerFirst = $('#wOwnerF', c).value.trim();
        reg.ownerLast = $('#wOwnerL', c).value.trim();
      },
      check: () => (reg.ownerFirst ? '' : t('k_required_owner')),
    },
    {
      html: () => `
        ${question('phone', t('k_q_phone'), t('k_q_phone_sub', { dog: dogName() }))}
        <div data-rise>${input('wPhone', reg.phone, 'type="tel" inputmode="numeric" autocomplete="tel-national" enterkeyhint="go" maxlength="14" placeholder="(555) 123-4567"')}</div>`,
      read: (c) => { reg.phone = $('#wPhone', c).value.trim(); },
      // Optional, but if they type one it must be a whole US number.
      check: () => (!reg.phone || usDigits(reg.phone).length === 10 ? '' : t('k_phone_invalid')),
      skip: true,
      mount: (c) => {
        const field = $('#wPhone', c);
        field.addEventListener('input', () => { field.value = usPhoneMask(field.value); });
      },
    },
    {
      html: () => `
        ${question('breed', t('k_q_breed', { dog: dogName() }), t('k_q_breed_sub'))}
        <div class="kiosk-wiz__search" data-rise>
          <i class="ti ti-search"></i>
          ${input('wBreed', reg.breed, `autocapitalize="words" enterkeyhint="go" placeholder="${escapeHtml(t('k_breed_ph'))}"`)}
        </div>
        <div class="kiosk-picks" id="wPicks" data-rise></div>`,
      read: (c) => { reg.breed = $('#wBreed', c).value.trim(); },
      skip: true,
      mount: (c, next) => {
        const box = $('#wPicks', c);
        const field = $('#wBreed', c);
        const known = terms('breed');
        const draw = () => {
          const typed = field.value;
          const key = termKey(typed);
          const hits = rankTerms(known, typed);
          let html = hits.map((x) => `
            <button type="button" class="kiosk-pick ${x.key === key ? 'is-on' : ''}" data-pick="${escapeHtml(x.label)}">
              ${escapeHtml(x.label)}</button>`).join('');
          // Not on the list yet: offer it as a new breed. It only really
          // becomes one when the registration is sent, and it is stored in
          // its tidy spelling, so "poodle " and "Poodle" never end up as two.
          if (key && !known.some((x) => x.key === key)) {
            const label = tidyTerm(typed);
            html += `<button type="button" class="kiosk-pick kiosk-pick--add" data-pick="${escapeHtml(label)}">
              <i class="ti ti-plus"></i>${escapeHtml(t('k_breed_add', { breed: label }))}</button>`;
          }
          box.innerHTML = html || `<p class="kiosk-hint">${escapeHtml(t('k_breed_empty'))}</p>`;
        };
        field.addEventListener('input', draw);
        box.addEventListener('click', (e) => {
          const b = e.target.closest('[data-pick]');
          if (!b) return;
          field.value = b.dataset.pick;
          $$('.kiosk-pick', box).forEach((p) => p.classList.toggle('is-on', p === b));
          // A short beat so the customer sees their choice light up first.
          setTimeout(next, 260);
        });
        draw();
      },
    },
    {
      html: () => {
        const colors = terms('color').slice(0, 8);
        const sexBtn = (value, icon, label) => `
          <button type="button" class="kiosk-sex__btn kiosk-sex__btn--${value.toLowerCase()} ${reg.sex === value ? 'is-on' : ''}"
                  data-sex="${value}"><i class="ti ti-${icon}"></i><span>${escapeHtml(label)}</span></button>`;
        return `
          ${question('details', t('k_q_details', { dog: dogName() }))}
          <div class="kiosk-wiz__fields">
            <div class="kiosk-field" data-rise>
              <label class="kiosk-field__lbl" for="wColor">${escapeHtml(t('color'))}</label>
              ${input('wColor', reg.color, `autocapitalize="words" enterkeyhint="go" placeholder="${escapeHtml(t('k_color_ph'))}"`)}
              ${colors.length ? `<div class="kiosk-picks kiosk-picks--sm">${colors.map((x) => `
                <button type="button" class="kiosk-pick" data-color="${escapeHtml(x.label)}">${escapeHtml(x.label)}</button>`).join('')}</div>` : ''}
            </div>
            <div class="kiosk-field" data-rise>
              <span class="kiosk-field__lbl">${escapeHtml(t('sex'))}</span>
              <div class="kiosk-sex">
                ${sexBtn('Male', 'gender-male', t('male'))}
                ${sexBtn('Female', 'gender-female', t('female'))}
              </div>
            </div>
            <div class="kiosk-field" data-rise>
              <label class="kiosk-field__lbl" for="wBday">${escapeHtml(t('birthday'))}</label>
              <input id="wBday" class="kiosk-input" type="date" max="${todayISO()}" value="${escapeHtml(reg.birthday)}" />
            </div>
          </div>`;
      },
      read: (c) => {
        reg.color = $('#wColor', c).value.trim();
        reg.sex = $('.kiosk-sex__btn.is-on', c)?.dataset.sex || '';
        reg.birthday = $('#wBday', c).value;
      },
      mount: (c) => {
        c.addEventListener('click', (e) => {
          const color = e.target.closest('[data-color]');
          if (color) $('#wColor', c).value = color.dataset.color;
          const sex = e.target.closest('[data-sex]');
          if (sex) {
            const on = !sex.classList.contains('is-on');
            $$('.kiosk-sex__btn', c).forEach((b) => b.classList.remove('is-on'));
            sex.classList.toggle('is-on', on);
          }
        });
      },
    },
    {
      // How they would like the cut, in their own words. Optional.
      html: () => `
        ${question('cut', t('k_q_cut', { dog: dogName() }), t('k_cut_hint'))}
        <div data-rise><textarea id="wCut" class="kiosk-textarea kiosk-wiz__cut" rows="3" maxlength="500"
          autocapitalize="sentences" placeholder="${escapeHtml(t('k_cut_request_ph'))}">${escapeHtml(reg.cutRequest)}</textarea></div>`,
      read: (c) => { reg.cutRequest = $('#wCut', c).value.trim(); },
      skip: true,
    },
  ];

  let step = 0;
  let card = null;
  let sending = false;
  let touched = false; // a sex button or colour chip counts as "started" too

  host.innerHTML = `
    <div class="kiosk__screen kiosk-wiz">
      <div class="kiosk-wiz__top">
        <div class="kiosk-wiz__meta">
          <span class="kiosk-wiz__label">${escapeHtml(t('k_form_title'))}</span>
          <span class="kiosk-wiz__count" id="wCount"></span>
        </div>
        <div class="kiosk-wiz__track"><div class="kiosk-wiz__bar" id="wBar"></div></div>
      </div>
      <div class="kiosk-wiz__stage" id="wStage"></div>
    </div>`;

  const wiz = $('.kiosk-wiz', host);
  const stage = $('#wStage', host);
  const bar = $('#wBar', host);
  const count = $('#wCount', host);

  wiz.addEventListener('input', () => { touched = true; onActivity(); });
  wiz.addEventListener('pointerdown', onActivity);

  // The keyboard opens only when the customer taps a box. Phones can move
  // focus into a freshly shown step on their own (Android's keyboard "next"
  // key, iOS restoring focus), so a box that gains focus without a tap on it,
  // or without coming from another box of the same step, lets it go again.
  let tapAt = -Infinity;
  wiz.addEventListener('pointerdown', (e) => {
    if (e.target.closest('input, textarea, label')) tapAt = performance.now();
  }, true);
  wiz.addEventListener('keydown', (e) => { if (e.key === 'Tab') tapAt = performance.now(); }, true);
  wiz.addEventListener('focusin', (e) => {
    const box = e.target;
    if (box.tagName !== 'INPUT' && box.tagName !== 'TEXTAREA') return;
    const from = e.relatedTarget;
    const sameStep = (from?.tagName === 'INPUT' || from?.tagName === 'TEXTAREA') && from.closest('.kiosk-wiz__card') === box.closest('.kiosk-wiz__card');
    if (sameStep || performance.now() - tapAt < 1500) return;
    box.blur();
  });

  const showError = (msg) => {
    const box = $('[data-err]', card);
    box.textContent = msg;
    box.classList.remove('d-none');
    if (!reducedMotion()) {
      box.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' },
        { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }], { duration: 320, easing: 'ease-out' });
    }
  };

  const go = (dir) => {
    if (sending) return;
    const cur = STEPS[step];
    cur.read(card);
    if (dir > 0 && cur.check) {
      const msg = cur.check();
      if (msg) { showError(msg); return; }
    }
    if (step + dir < 0) { if (onExit) onExit(); return; }
    if (step + dir >= STEPS.length) { submit(); return; }
    step += dir;
    show(dir);
  };

  const show = (dir) => {
    // Close the keyboard of the step we're leaving; the next box waits for a tap.
    if (wiz.contains(document.activeElement)) document.activeElement.blur();
    const s = STEPS[step];
    const last = step === STEPS.length - 1;
    const at = step; // guards the delayed auto-advance on the breed step
    card = swapCard(stage, `
      ${s.html()}
      <div class="kiosk-error d-none" data-err></div>
      <div class="kiosk-wiz__actions">
        <button type="button" class="kiosk-btn" data-act="back" ${step === 0 && !onExit ? 'hidden' : ''}>
          <i class="ti ti-arrow-left"></i>${escapeHtml(t('k_back'))}</button>
        ${s.skip ? `<button type="button" class="kiosk-btn kiosk-btn--ghost" data-act="skip">${escapeHtml(t('k_skip'))}</button>` : ''}
        <button type="button" class="kiosk-btn kiosk-btn--primary" data-act="next">
          ${last ? `<i class="ti ti-check"></i>${escapeHtml(t('k_finish'))}`
                 : `${escapeHtml(t('k_next'))}<i class="ti ti-arrow-right"></i>`}</button>
      </div>`, dir);

    count.textContent = t('k_step_of', { n: step + 1, total: STEPS.length });
    bar.style.transform = `scaleX(${(step + 1) / STEPS.length})`;

    $('[data-act="back"]', card).onclick = () => go(-1);
    $('[data-act="next"]', card).onclick = () => go(+1);
    const skip = $('[data-act="skip"]', card);
    if (skip) {
      skip.onclick = () => {
        $$('input, textarea', card).forEach((i) => { i.value = ''; });
        go(+1);
      };
    }
    // Enter on the on-screen keyboard moves to the next box, then on.
    card.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
      e.preventDefault();
      const boxes = $$('input:not([type="date"])', card);
      const i = boxes.indexOf(e.target);
      if (i >= 0 && i < boxes.length - 1) boxes[i + 1].focus();
      else go(+1);
    });
    card.addEventListener('input', () => $('[data-err]', card)?.classList.add('d-none'));
    card.addEventListener('click', (e) => { if (e.target.closest('[data-sex], [data-color], [data-pick]')) touched = true; });
    if (s.mount) s.mount(card, () => { if (step === at) go(+1); });
    // Markup inserted by script doesn't always honour `autoplay`: nudge it.
    if (!reducedMotion()) card.querySelector('video')?.play().catch(() => {});
    // The keyboard never opens by itself: the customer taps the box when they
    // are ready (it would otherwise cover the photo and the question).
  };

  const submit = async () => {
    sending = true;
    const btn = $('[data-act="next"]', card);
    btn.disabled = true;
    btn.innerHTML = `<i class="ti ti-loader-2 kiosk-spin"></i>${escapeHtml(t('k_sending'))}`;
    try {
      await save({ ...reg });
    } catch (e) {
      console.error('Registration failed', e);
      sending = false;
      btn.disabled = false;
      btn.innerHTML = `<i class="ti ti-check"></i>${escapeHtml(t('k_finish'))}`;
      showError(t('k_save_failed'));
      onActivity();
      return;
    }
    btn.innerHTML = `<i class="ti ti-heart-filled"></i>${escapeHtml(t('k_finish'))}`;
    await celebrate(host, reg.name);
    onDone({ ...reg });
  };

  show(0);

  return {
    isDirty() {
      if (sending) return false;
      if (touched) return true;
      if (card) STEPS[step].read(card);
      return Object.values(reg).some(Boolean);
    },
    /** Redraw the current step in the current language, keeping every answer. */
    relabel() {
      if (sending || !card) return;
      STEPS[step].read(card);
      $('.kiosk-wiz__label', host).textContent = t('k_form_title');
      show(0);
    },
  };
}
