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

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  const reg = { name: '', ownerFirst: '', ownerLast: '', phone: '', breed: '', color: '', sex: '', birthday: '' };
  const dogName = () => reg.name || '…';

  const question = (icon, title, sub = '') => `
    <div class="kiosk-wiz__ico" data-rise><i class="ti ti-${icon}"></i></div>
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
        ${question('paw', t('k_q_dog'))}
        <div data-rise>${input('wName', reg.name, `autocapitalize="words" enterkeyhint="next" placeholder="${escapeHtml(t('k_q_dog_ph'))}"`)}</div>`,
      read: (c) => { reg.name = $('#wName', c).value.trim(); },
      check: () => (reg.name ? '' : t('k_required_name')),
    },
    {
      html: () => `
        ${question('user', t('k_q_owner', { dog: dogName() }), t('k_q_owner_sub', { dog: dogName() }))}
        <div class="kiosk-wiz__pair" data-rise>
          <label class="kiosk-field"><span class="kiosk-field__lbl">${escapeHtml(t('owner_first'))}</span>
            ${input('wOwnerF', reg.ownerFirst, 'autocapitalize="words" autocomplete="given-name" enterkeyhint="next"')}</label>
          <label class="kiosk-field"><span class="kiosk-field__lbl">${escapeHtml(t('owner_last'))}</span>
            ${input('wOwnerL', reg.ownerLast, 'autocapitalize="words" autocomplete="family-name" enterkeyhint="next"')}</label>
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
        <div data-rise>${input('wPhone', reg.phone, 'type="tel" inputmode="tel" autocomplete="tel" enterkeyhint="next" placeholder="0000 0000"')}</div>`,
      read: (c) => { reg.phone = $('#wPhone', c).value.trim(); },
      skip: true,
    },
    {
      html: () => `
        ${question('dog', t('k_q_breed', { dog: dogName() }), t('k_q_breed_sub'))}
        <div class="kiosk-wiz__search" data-rise>
          <i class="ti ti-search"></i>
          ${input('wBreed', reg.breed, `autocapitalize="words" enterkeyhint="next" placeholder="${escapeHtml(t('k_breed_ph'))}"`)}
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
          ${question('sparkles', t('k_q_details', { dog: dogName() }))}
          <div class="kiosk-wiz__fields">
            <div class="kiosk-field" data-rise>
              <label class="kiosk-field__lbl" for="wColor">${escapeHtml(t('color'))}</label>
              ${input('wColor', reg.color, `autocapitalize="words" enterkeyhint="done" placeholder="${escapeHtml(t('k_color_ph'))}"`)}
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

  const showError = (msg) => {
    const box = $('[data-err]', card);
    box.textContent = msg;
    box.classList.remove('d-none');
    if (!reducedMotion()) {
      box.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-8px)' }, { transform: 'translateX(8px)' },
        { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }], { duration: 320, easing: 'ease-out' });
    }
    card.querySelector('input')?.focus({ preventScroll: true });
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
        $$('input', card).forEach((i) => { i.value = ''; });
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
    // Text steps open the keyboard straight away; the last step has several
    // kinds of answer, so it waits for the customer to choose.
    if (!last) card.querySelector('input')?.focus({ preventScroll: true });
  };

  const submit = async () => {
    sending = true;
    const btn = $('[data-act="next"]', card);
    btn.disabled = true;
    btn.innerHTML = `<i class="ti ti-loader-2 kiosk-spin"></i>${escapeHtml(t('k_sending'))}`;
    try {
      await save({ ...reg });
      onDone({ ...reg });
    } catch (e) {
      console.error('Registration failed', e);
      sending = false;
      btn.disabled = false;
      btn.innerHTML = `<i class="ti ti-check"></i>${escapeHtml(t('k_finish'))}`;
      showError(t('k_save_failed'));
      onActivity();
    }
  };

  show(0);

  return {
    isDirty() {
      if (sending) return false;
      if (touched) return true;
      if (card) STEPS[step].read(card);
      return Object.values(reg).some(Boolean);
    },
  };
}
