// dogs.js — home list, smart search, advanced filters, dog form, profile, timeline, badges
import { store, normalizePhotos, firstPhoto, clientName } from './store.js';
import { t, getLang } from './i18n.js';
import {
  $, $$, openModal, closeModal, confirmDialog, chooseDialog, toast, escapeHtml, initials,
  readImageResized, optionsFrom, waLink, smsLink, telLink, fmtDate, fmtTime, durationLabel, todayISO, openLightbox, money,
  cleanPhone, normText, termKey,
} from './utils.js';
import {
  dogVaccineStatus, statusMeta, renderVaccineChecklist, bindVaccineChecklist,
  renderVaccineFormRows, bindVaccineFormRows, readVaccineFormRows,
} from './vaccines.js';
import {
  openVisitForm, serviceLabels, markDeparture, activeVisits, liveVisitFor, startService,
} from './appointments.js';
import { openDogSheet } from './print.js';
import { openClientProfile } from './clients.js';

// in-memory filter state for the home view
const filters = { search: '', breed: '', color: '', sex: '', status: '' };

const SEX_OPTIONS = [{ value: 'Male', label: 'male' }, { value: 'Female', label: 'female' }];

const BLADE_NUMBERS = ['#3', '#3½', '#4', '#5', '#7', '#9', '#10', '#15', '#30', '#40'];

/** Build <select> options for a blade field, preserving any legacy/custom value. */
function bladeOptions(selected = '') {
  let html = `<option value="">${escapeHtml(t('select'))}</option>`;
  if (selected && !BLADE_NUMBERS.includes(selected)) {
    html += `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`;
  }
  html += BLADE_NUMBERS
    .map((n) => `<option value="${n}" ${n === selected ? 'selected' : ''}>${n}</option>`)
    .join('');
  return html;
}

// Comb attachments — identified by color + cut length (see grooming chart).
const COMB_OPTIONS = [
  { size: '1/8"',   en: 'Red',          es: 'Rojo' },
  { size: '1/4"',   en: 'Dark purple',  es: 'Morado oscuro' },
  { size: '3/8"',   en: 'Brown',        es: 'Café (marrón)' },
  { size: '1/2"',   en: 'Light purple', es: 'Morado claro' },
  { size: '5/8"',   en: 'Blue',         es: 'Azul' },
  { size: '3/4"',   en: 'Orange',       es: 'Naranja' },
  { size: '7/8"',   en: 'Dark red',     es: 'Rojo oscuro' },
  { size: '1"',     en: 'Yellow',       es: 'Amarillo' },
  { size: '1 1/8"', en: 'Lavender',     es: 'Lavanda' },
  { size: '1 1/4"', en: 'Green',        es: 'Verde' },
];

/** Human label for a comb size, e.g. 'Red · 1/8"'. */
export function combLabel(size) {
  const c = COMB_OPTIONS.find((o) => o.size === size);
  if (!c) return size;
  return `${getLang() === 'es' ? c.es : c.en} · ${c.size}`;
}

// Routine care this dog normally gets. These are the dog's standing preferences
// ("Luna always gets her paws shaved"), not what happened on a given visit —
// the per-visit record is the services checklist in appointments.js, which
// reuses these same i18n labels.
//
// Stored together in the `care` jsonb column (like `vaccines` / `photos`), so
// adding another checkbox later is a frontend-only change with no migration.
export const CARE_OPTIONS = [
  { key: 'paws', i18n: 'svc_paws' },
  { key: 'teeth', i18n: 'svc_teeth' },
  { key: 'deshed', i18n: 'svc_deshed' },
  { key: 'anal', i18n: 'svc_anal' },
];

/** Labels of the care options turned on for a dog, in CARE_OPTIONS order. */
export function careLabels(dog) {
  const care = (dog && dog.care) || {};
  return CARE_OPTIONS.filter((o) => care[o.key]).map((o) => t(o.i18n));
}

/** Build <select> options for a comb field, preserving any legacy/custom value. */
function combOptions(selected = '') {
  let html = `<option value="">${escapeHtml(t('select'))}</option>`;
  if (selected && !COMB_OPTIONS.some((o) => o.size === selected)) {
    html += `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)}</option>`;
  }
  html += COMB_OPTIONS
    .map((o) => `<option value="${escapeHtml(o.size)}" ${o.size === selected ? 'selected' : ''}>${escapeHtml(combLabel(o.size))}</option>`)
    .join('');
  return html;
}

// ---------------- Badges (birthday / alert) ----------------
function birthdayThisMonth(dog) {
  if (!dog.birthday) return false;
  const d = new Date(dog.birthday + 'T00:00:00');
  return !isNaN(d) && d.getMonth() === new Date().getMonth();
}
function hasAlert(dog) {
  const n = (dog.notes || '').toLowerCase();
  return /(!|urgent|urgente|alert|alerta|bite|muerde|aggress|agres)/.test(n);
}

// ---------------- Pending review (entrance tablet) ----------------
// Dogs a customer registered on the tablet land here instead of in the real
// list. The shop opens each one, fixes anything the customer typed badly, and
// approves it — or deletes it if it's a duplicate.
function renderPendingPanel() {
  const box = $('#pendingPanel');
  if (!box) return;
  const items = store.pendingDogs();
  if (!items.length) { box.classList.add('d-none'); box.innerHTML = ''; return; }

  box.classList.remove('d-none');
  box.innerHTML = `
    <div class="pending-panel__head">
      <i class="ti ti-device-tablet"></i>
      <span>${escapeHtml(t('pending_title'))}</span>
      <span class="pending-panel__count">${items.length}</span>
    </div>
    <p class="pending-panel__desc">${escapeHtml(t('pending_desc'))}</p>
    <div class="pending-list">
      ${items.map((d) => {
        const owner = [d.ownerFirst, d.ownerLast].filter(Boolean).join(' ');
        const sub = [owner, d.phone, d.breed].filter(Boolean).join(' · ');
        return `
          <div class="pending-item">
            ${d.photo
              ? `<img class="pending-item__pic" src="${escapeHtml(d.photo)}" alt="" />`
              : `<span class="pending-item__pic pending-item__pic--empty"><i class="ti ti-dog"></i></span>`}
            <div class="pending-item__info">
              <div class="pending-item__name">${escapeHtml(d.name)}</div>
              <div class="pending-item__sub">${escapeHtml(sub || '—')}</div>
            </div>
            <div class="pending-item__actions">
              <button class="btn btn-sm btn-outline-secondary" data-review="${escapeHtml(d.id)}">
                <i class="ti ti-eye"></i>
              </button>
              <button class="btn btn-sm btn-primary" data-approve="${escapeHtml(d.id)}">
                <i class="ti ti-check"></i> ${escapeHtml(t('approve'))}
              </button>
            </div>
          </div>`;
      }).join('')}
    </div>`;

  // Review opens the full profile, where the shop can edit or delete as usual.
  $$('[data-review]', box).forEach((b) => {
    b.onclick = () => openDogProfile(b.getAttribute('data-review'));
  });
  $$('[data-approve]', box).forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await store.approveDog(b.getAttribute('data-approve'));
        toast(t('approved'));
        renderDogs();
      } catch (e) {
        b.disabled = false; // store already toasted the reason
      }
    };
  });
}

// ---------------- Home render ----------------
export function renderDogs() {
  closeContactMenu(); // its card is about to be rebuilt
  syncFilterOptions();
  renderPendingPanel();
  const list = $('#dogList');
  const empty = $('#dogEmpty');
  const dogs = filteredDogs();

  if (!store.data.dogs.length) { list.innerHTML = ''; empty.classList.remove('d-none'); }
  else { empty.classList.add('d-none'); }

  // Dogs being attended right now (switch ON) are pinned to the top, in the
  // order they arrived; everyone else keeps the chosen sort below them.
  const live = new Map(activeVisits().map((v) => [v.dogId, v]));
  const inService = dogs.filter((d) => live.has(d.id))
    .sort((a, b) => (live.get(a.id).time || '').localeCompare(live.get(b.id).time || ''));
  const rest = dogs.filter((d) => !live.has(d.id));

  const head = (icon, text, cls = '') =>
    `<div class="dog-list-head ${cls}"><i class="ti ${icon}"></i> ${escapeHtml(text)}</div>`;

  list.innerHTML = (inService.length
    ? head('ti-scissors', `${t('in_service_now')} (${inService.length})`, 'dog-list-head--live')
      + inService.map((d) => dogCardHTML(d, live.get(d.id))).join('')
      + (rest.length ? head('ti-dog', t('all_dogs')) : '')
    : '')
    + rest.map((d) => dogCardHTML(d, null)).join('');

  $$('.dog-card', list).forEach((c) => c.onclick = (e) => {
    // the switch and the ⋮ menu have their own actions
    if (e.target.closest('.svc-switch, .dog-card__more, .contact-menu')) return;
    openDogProfile(c.getAttribute('data-id'));
  });
  $$('[data-svc-switch]', list).forEach((input) => input.addEventListener('change', () => onServiceSwitch(input)));
  $$('[data-more]', list).forEach((b) => b.onclick = (e) => {
    e.stopPropagation();
    toggleContactMenu(b);
  });
}

// ---------------- ⋮ menu on the dog card: contact the owner ----------------
// WhatsApp, SMS or a call to the owner's phone, without opening the profile.
// One menu at a time; it closes on any tap outside it, on scroll and on Esc.
let openMenu = null;
function closeContactMenu() {
  if (!openMenu) return;
  openMenu.btn.setAttribute('aria-expanded', 'false');
  openMenu.el.remove();
  openMenu = null;
}
function toggleContactMenu(btn) {
  const wasThis = openMenu && openMenu.btn === btn;
  closeContactMenu();
  if (wasThis) return;
  const dog = store.getDog(btn.getAttribute('data-more'));
  if (!dog) return;
  const phone = (dog.phone || '').trim();
  const el = document.createElement('div');
  el.className = 'contact-menu';
  el.setAttribute('role', 'menu');
  el.innerHTML = phone
    ? `
      <div class="contact-menu__head">${escapeHtml([dog.ownerFirst, dog.ownerLast].filter(Boolean).join(' ') || dog.name)}</div>
      <a role="menuitem" class="contact-menu__item contact-menu__item--wa" href="${waLink(phone)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-brand-whatsapp"></i> ${escapeHtml(t('whatsapp'))}</a>
      <a role="menuitem" class="contact-menu__item contact-menu__item--sms" href="${smsLink(phone)}"><i class="ti ti-message"></i> ${escapeHtml(t('sms'))}</a>
      <a role="menuitem" class="contact-menu__item contact-menu__item--call" href="${telLink(phone)}"><i class="ti ti-phone"></i> ${escapeHtml(t('call'))}</a>`
    : `<div class="contact-menu__empty"><i class="ti ti-phone-off"></i> ${escapeHtml(t('no_phone'))}</div>`;
  // Anchored to the card (position: relative) under the ⋮ button.
  btn.closest('.dog-card').appendChild(el);
  btn.setAttribute('aria-expanded', 'true');
  openMenu = { btn, el };
  // a tap on an option leaves the app (WhatsApp / SMS / phone): close behind it
  el.addEventListener('click', (e) => { e.stopPropagation(); if (e.target.closest('a')) closeContactMenu(); });
}
document.addEventListener('click', (e) => {
  if (openMenu && !openMenu.el.contains(e.target) && !openMenu.btn.contains(e.target)) closeContactMenu();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeContactMenu(); });
window.addEventListener('scroll', closeContactMenu, { passive: true });

/** One dog card. `visit` is its in-progress visit when the dog is being attended. */
function dogCardHTML(d, visit) {
  const status = dogVaccineStatus(d);
  const meta = statusMeta(status);
  const avatar = d.photo
    ? `<span class="dog-card__avatar"><img src="${d.photo}" alt=""/></span>`
    : `<span class="dog-card__avatar"><i class="ti ti-dog"></i></span>`;
  const badges =
    (birthdayThisMonth(d) ? `<span class="mini-badge badge-bday" title="${escapeHtml(t('birthday_month'))}"><i class="ti ti-cake"></i></span>` : '') +
    (hasAlert(d) ? `<span class="mini-badge badge-alert" title="${escapeHtml(t('has_alert'))}"><i class="ti ti-alert-triangle"></i></span>` : '');
  const owner = [d.ownerFirst, d.ownerLast].filter(Boolean).join(' ');
  const on = !!visit;
  return `
    <div class="dog-card ${on ? 'is-in-service' : ''}" data-id="${escapeHtml(d.id)}">
      ${avatar}
      <div class="dog-card__body">
        <div class="dog-card__name">
          <span class="status-dot status-${status}"></span>
          ${escapeHtml(d.name)} ${badges}
        </div>
        <div class="dog-card__sub">${escapeHtml([d.breed, d.color].filter(Boolean).join(' · ') || '—')}</div>
        ${on
          ? `<div class="dog-card__live"><i class="ti ti-clock"></i> ${escapeHtml(t('in_service_since', { time: fmtTime(visit.time) }))}</div>`
          : (owner ? `<div class="dog-card__owner"><i class="ti ti-user"></i> ${escapeHtml(owner)}</div>` : '')}
      </div>
      <div class="dog-card__side">
        <div class="dog-card__side-top">
          <span class="status-pill pill-${meta.cls}"><i class="ti ${meta.icon}"></i></span>
          <button type="button" class="btn btn-icon dog-card__more" data-more="${escapeHtml(d.id)}"
                  aria-haspopup="menu" aria-expanded="false" aria-label="${escapeHtml(t('contact_owner'))}">
            <i class="ti ti-dots-vertical"></i>
          </button>
        </div>
        <label class="svc-switch" title="${escapeHtml(t(on ? 'service_switch_off' : 'service_switch_on'))}">
          <input type="checkbox" role="switch" data-svc-switch="${escapeHtml(d.id)}" ${on ? 'checked' : ''}
                 aria-label="${escapeHtml(t('in_service'))}: ${escapeHtml(d.name)}" />
          <span class="svc-switch__track"><span class="svc-switch__thumb"></span></span>
        </label>
      </div>
    </div>`;
}

/**
 * The "in service" switch.
 *   ON  → the dog starts being attended (a visit opens with arrival = now).
 *   OFF → the checkout form opens to record the visit and its price. The
 *         switch stays on until that form is saved; cancelling keeps the dog
 *         in service.
 */
async function onServiceSwitch(input) {
  const dog = store.getDog(input.getAttribute('data-svc-switch'));
  if (!dog) return;
  if (input.checked) {
    input.disabled = true;
    try {
      await startService(dog);
      toast(t('service_started', { dog: dog.name }));
    } catch (e) {
      input.checked = false; // store already toasted the reason
    }
    renderDogs();
    return;
  }
  input.checked = true; // not off until the visit is saved
  const visit = liveVisitFor(dog.id);
  if (!visit) { renderDogs(); return; }
  markDeparture(visit, renderDogs);
}

function filteredDogs() {
  const q = filters.search.trim().toLowerCase();
  // Dogs registered on the entrance tablet stay out of the list until the shop
  // approves them — they live in the review panel above it instead.
  const list = store.approvedDogs()
    .filter((d) => {
      if (q) {
        const owner = `${d.ownerFirst || ''} ${d.ownerLast || ''}`.toLowerCase();
        if (!(`${d.name}`.toLowerCase().includes(q) || owner.includes(q))) return false;
      }
      // Filter values are term keys, so "Aussie" and "aussie " count as one breed.
      if (filters.breed && termKey(d.breed) !== filters.breed) return false;
      if (filters.color && termKey(d.color) !== filters.color) return false;
      if (filters.sex && d.sex !== filters.sex) return false;
      if (filters.status && dogVaccineStatus(d) !== filters.status) return false;
      return true;
    });
  return sortDogs(list);
}

// ---------------- Sorting ----------------
const SORT_MODES = ['az', 'owner', 'added', 'modified', 'visit'];

/** The saved sort mode (device-local), defaulting to alphabetical. */
function currentSort() {
  const s = store.data.settings.dogSort;
  return SORT_MODES.includes(s) ? s : 'az';
}

/** Creation timestamp embedded in `store.uid()` ids: dog_<time base36>_<rand>. */
function uidTime(id) {
  const m = /^[a-z]+_([a-z0-9]+)_/i.exec(id || '');
  const t = m ? parseInt(m[1], 36) : 0;
  return isNaN(t) ? 0 : t;
}

function sortDogs(list) {
  const mode = currentSort();
  const byName = (a, b) => a.name.localeCompare(b.name);

  if (mode === 'owner') {
    const owner = (d) => `${d.ownerFirst || ''} ${d.ownerLast || ''}`.trim().toLowerCase();
    return list.sort((a, b) => {
      const ao = owner(a), bo = owner(b);
      if (!!ao !== !!bo) return ao ? -1 : 1;           // dogs without owner go last
      return (ao !== bo ? ao.localeCompare(bo) : 0) || byName(a, b);
    });
  }
  if (mode === 'added') {
    return list.sort((a, b) => uidTime(b.id) - uidTime(a.id) || byName(a, b));
  }
  if (mode === 'modified') {
    // fall back to the creation time for dogs never saved since updated_at existed
    const mtime = (d) => (d.updatedAt ? (Date.parse(d.updatedAt) || 0) : uidTime(d.id));
    return list.sort((a, b) => mtime(b) - mtime(a) || byName(a, b));
  }
  if (mode === 'visit') {
    // most recent visit first; dogs that never visited go last
    const last = {};
    store.data.appointments.forEach((v) => {
      const k = `${v.date || ''} ${v.time || ''}`;
      if (!last[v.dogId] || k > last[v.dogId]) last[v.dogId] = k;
    });
    return list.sort((a, b) => {
      const la = last[a.id] || '', lb = last[b.id] || '';
      if (la !== lb) return la < lb ? 1 : -1;
      return byName(a, b);
    });
  }
  return list.sort(byName); // 'az'
}

/** Populate breed/color filter dropdowns from existing data. */
function syncFilterOptions() {
  const terms = (field) => store.knownTerms(field)
    .map((x) => ({ value: x.key, label: x.label }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const breeds = terms('breed');
  const colors = terms('color');
  const fBreed = $('#fBreed'), fColor = $('#fColor');
  if (fBreed) fBreed.innerHTML = `<option value="">${escapeHtml(t('all'))}</option>` + optionsFrom(breeds, filters.breed);
  if (fColor) fColor.innerHTML = `<option value="">${escapeHtml(t('all'))}</option>` + optionsFrom(colors, filters.color);
}

// ---------------- Filter wiring (called once from app.js) ----------------
export function initDogFilters() {
  $('#dogSearch').addEventListener('input', (e) => { filters.search = e.target.value; renderDogs(); });

  $('#filterToggle').addEventListener('click', () => {
    $('#filterPanel').classList.toggle('d-none');
  });

  // sort selector (persisted per device)
  const sortBtn = $('#sortToggle');
  if (sortBtn) {
    const syncSortBtn = () => sortBtn.classList.toggle('is-on', currentSort() !== 'az');
    syncSortBtn();
    sortBtn.addEventListener('click', async () => {
      const cur = currentSort();
      const opt = (value, label) => ({ value, label: value === cur ? `${label} ✓` : label });
      const choice = await chooseDialog(t('sort_by'), [
        opt('az', t('sort_az')),
        opt('owner', t('sort_owner')),
        opt('added', t('sort_added')),
        opt('modified', t('sort_modified')),
        opt('visit', t('sort_visit')),
      ]);
      if (!choice) return;
      store.setSetting('dogSort', choice);
      syncSortBtn();
      renderDogs();
    });
  }

  ['fBreed', 'fColor', 'fSex', 'fStatus'].forEach((id) => {
    $('#' + id).addEventListener('change', (e) => {
      const map = { fBreed: 'breed', fColor: 'color', fSex: 'sex', fStatus: 'status' };
      filters[map[id]] = e.target.value;
      updateFilterCount(); renderDogs();
    });
  });
}

function updateFilterCount() {
  const active = ['breed', 'color', 'sex', 'status'].filter((k) => filters[k]).length;
  const badge = $('#filterCount');
  badge.textContent = active;
  badge.classList.toggle('d-none', active === 0);
}

export function clearFilters() {
  filters.breed = filters.color = filters.sex = filters.status = '';
  ['fBreed', 'fColor', 'fSex', 'fStatus'].forEach((id) => { const el = $('#' + id); if (el) el.value = ''; });
  updateFilterCount(); renderDogs();
}

// ---------------- Dog form (create / edit) ----------------
export function openDogForm(id) {
  const d = id ? store.getDog(id) : null;
  // photos grouped in three sections; legacy flat arrays fold into "before".
  const photos = normalizePhotos(d ? d.photos : null);

  const sexOpts = optionsFrom(SEX_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) })), d ? d.sex : '', t('select'));

  const emps = store.data.employees.slice().sort((a, b) => a.fullName.localeCompare(b.fullName));
  const empOpts = optionsFrom(emps.map((e) => ({ value: e.id, label: e.fullName })), d ? (d.employeeId || '') : '', t('select'));

  // Owner = a client row. A dog saved before the migration (or registered on
  // the entrance tablet and not approved yet) still carries plain owner text
  // instead; we show it, and the save path preserves it, so editing such a dog
  // can never silently wipe its owner off the cards and the printed sheet.
  const pickedClient = d && d.clientId ? store.getClient(d.clientId) : null;
  const legacyOwner = d && !pickedClient ? [d.ownerFirst, d.ownerLast].filter(Boolean).join(' ') : '';
  const hasLegacyOwner = !!(d && !pickedClient && (legacyOwner || d.phone));

  openModal({
    title: d ? t('dog_edit') : t('dog_new'),
    bodyHTML: `
      <label class="form-label">${escapeHtml(t('photos'))}</label>
      <div class="photo-gallery" id="photoGallery"></div>
      <div class="photo-add-row">
        <label class="photo-add-btn">
          <i class="ti ti-camera"></i><span>${escapeHtml(t('take_photo'))}</span>
          <input type="file" id="dogPhotoCam" accept="image/*" capture="environment" />
        </label>
        <label class="photo-add-btn">
          <i class="ti ti-photo"></i><span>${escapeHtml(t('choose_gallery'))}</span>
          <input type="file" id="dogPhotoGal" accept="image/*" multiple />
        </label>
      </div>

      <div class="field">
        <label class="form-label">${escapeHtml(t('name'))}</label>
        <input id="dName" class="form-control" value="${d ? escapeHtml(d.name) : ''}" />
      </div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('breed'))}</label>
          <input id="dBreed" class="form-control" list="dBreedList" autocomplete="off" value="${d ? escapeHtml(d.breed || '') : ''}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('color'))}</label>
          <input id="dColor" class="form-control" list="dColorList" autocomplete="off" value="${d ? escapeHtml(d.color || '') : ''}" /></div>
      </div>
      <datalist id="dBreedList">${store.knownTerms('breed').map((x) => `<option value="${escapeHtml(x.label)}"></option>`).join('')}</datalist>
      <datalist id="dColorList">${store.knownTerms('color').map((x) => `<option value="${escapeHtml(x.label)}"></option>`).join('')}</datalist>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('sex'))}</label>
          <select id="dSex" class="form-select">${sexOpts}</select></div>
        <div class="field"><label class="form-label">${escapeHtml(t('birthday'))}</label>
          <input id="dBday" type="date" class="form-control" value="${d ? (d.birthday || '') : ''}" /></div>
      </div>

      <label class="form-label" style="margin-top:6px">${escapeHtml(t('owner_info'))}</label>
      <div class="field">
        <div class="dog-combo">
          <span class="input-icon-addon dog-combo__ico"><i class="ti ti-search"></i></span>
          <input type="text" id="dClientSearch" class="form-control dog-combo__input"
                 placeholder="${escapeHtml(t('choose_client'))}" autocomplete="off"
                 value="${escapeHtml(pickedClient ? clientName(pickedClient) : '')}" />
          <input type="hidden" id="dClient" value="${escapeHtml(pickedClient ? pickedClient.id : '')}" />
          <div class="dog-combo__list d-none" id="dClientList"></div>
        </div>
      </div>

      <button type="button" class="btn btn-outline-primary w-100" id="dNewClientToggle" style="margin-bottom:14px">
        <i class="ti ti-user-plus"></i> ${escapeHtml(t('new_client'))}
      </button>
      <div id="dNewClient" class="newclient-box d-none">
        <div class="form-row">
          <div class="field"><label class="form-label">${escapeHtml(t('owner_first'))}</label>
            <input id="dOwnerF" class="form-control" autocapitalize="words" /></div>
          <div class="field"><label class="form-label">${escapeHtml(t('owner_last'))}</label>
            <input id="dOwnerL" class="form-control" autocapitalize="words" /></div>
        </div>
        <div class="field" style="margin-bottom:0"><label class="form-label">${escapeHtml(t('phone'))}</label>
          <input id="dPhone" class="form-control" type="tel" inputmode="tel" /></div>
      </div>

      ${hasLegacyOwner ? `
      <div class="info-box" style="margin-bottom:14px">
        <div class="info-box__lbl">${escapeHtml(t('legacy_owner'))}</div>
        <div class="info-box__val">${escapeHtml([legacyOwner, d.phone].filter(Boolean).join(' · '))}</div>
        <div class="text-muted small" style="margin-top:4px">${escapeHtml(t('legacy_owner_hint'))}</div>
      </div>` : ''}

      <div class="field"><label class="form-label">${escapeHtml(t('attended_by'))}</label>
        <select id="dEmp" class="form-select">${empOpts}</select></div>

      <label class="form-label" style="margin-top:6px">${escapeHtml(t('grooming_specs'))}</label>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('blade_head'))}</label>
          <select id="dBladeH" class="form-select">${bladeOptions(d ? (d.bladeHead || '') : '')}</select></div>
        <div class="field"><label class="form-label">${escapeHtml(t('blade_body'))}</label>
          <select id="dBladeB" class="form-select">${bladeOptions(d ? (d.bladeBody || '') : '')}</select></div>
      </div>

      <label class="form-label" style="margin-top:6px">${escapeHtml(t('comb_specs'))}</label>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('comb_head'))}</label>
          <select id="dCombH" class="form-select">${combOptions(d ? (d.combHead || '') : '')}</select></div>
        <div class="field"><label class="form-label">${escapeHtml(t('comb_body'))}</label>
          <select id="dCombB" class="form-select">${combOptions(d ? (d.combBody || '') : '')}</select></div>
      </div>

      <label class="form-label" style="margin-top:6px">${escapeHtml(t('care_specs'))}</label>
      <div class="services-list" id="dCare">
        ${CARE_OPTIONS.map((o) => `
          <label class="service-check">
            <input type="checkbox" data-care="${o.key}" ${d && d.care && d.care[o.key] ? 'checked' : ''} />
            <span>${escapeHtml(t(o.i18n))}</span>
          </label>`).join('')}
      </div>

      <label class="form-label" style="margin-top:14px"><i class="ti ti-vaccine"></i> ${escapeHtml(t('vaccines'))}</label>
      <div class="text-muted small" style="margin:-2px 0 8px">${escapeHtml(t('vax_form_hint'))}</div>
      <div id="dVax">${renderVaccineFormRows(d ? d.vaccines : {})}</div>

      <div class="field" style="margin-top:6px"><label class="form-label">${escapeHtml(t('cut_request'))}</label>
        <textarea id="dCut" class="form-control" rows="2">${d ? escapeHtml(d.cutRequest || '') : ''}</textarea></div>

      <div class="field"><label class="form-label">${escapeHtml(t('price'))}</label>
        <input id="dPrice" class="form-control" inputmode="decimal" placeholder="$" value="${d ? escapeHtml(d.price || '') : ''}" /></div>

      <div class="field"><label class="form-label">${escapeHtml(t('notes'))}</label>
        <textarea id="dNotes" class="form-control" rows="2">${d ? escapeHtml(d.notes || '') : ''}</textarea></div>`,
    footHTML: `
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-primary" data-act="save">${escapeHtml(t('save'))}</button>`,
    onMount(body, foot) {
      const gallery = $('#photoGallery', body);

      // Render the thumbnails for the single photo list.
      function renderGallery() {
        const arr = photos.list;
        gallery.classList.toggle('d-none', arr.length === 0);
        gallery.innerHTML = arr.map((src, i) => `
          <div class="photo-thumb">
            <img src="${src}" alt=""/>
            <button type="button" class="photo-thumb__del" data-rm="${i}" aria-label="Remove"><i class="ti ti-x"></i></button>
          </div>`).join('');
        $$('[data-rm]', gallery).forEach((b) => b.onclick = () => {
          arr.splice(Number(b.getAttribute('data-rm')), 1);
          renderGallery();
        });
      }
      renderGallery();
      bindVaccineFormRows($('#dVax', body));

      // Read + resize selected files into the photo list. Shows a spinner tile
      // and blocks Save while photos are still being processed, so a slow phone
      // never saves the dog before its photos finished loading.
      async function addFiles(input) {
        const files = [...input.files];
        if (!files.length) return;
        const saveBtn = foot.querySelector('[data-act="save"]');
        if (saveBtn) saveBtn.disabled = true;
        gallery.classList.remove('d-none');
        const loader = document.createElement('div');
        loader.className = 'photo-thumb photo-thumb--loading';
        loader.innerHTML = '<span class="photo-spin"></span>';
        gallery.appendChild(loader);

        let failed = 0;
        let lastErr = '';
        for (const file of files) {
          try {
            const data = await readImageResized(file); // never drops a readable photo
            if (data) photos.list.push(data);
            else failed++;
          } catch (err) {
            console.warn('Photo could not be processed', file.name, err);
            failed++;
            lastErr = (err && err.message) ? err.message : String(err);
          }
        }
        input.value = ''; // allow re-selecting the same file later
        if (saveBtn) saveBtn.disabled = false;
        renderGallery(); // rebuilds the thumbnails (removes the loader tile)
        // Only fires now for truly unreadable files (e.g. a corrupt/0-byte pick).
        if (failed) toast(t('photo_error') + (lastErr ? ' — ' + lastErr : ''));
      }
      const camInput = $('#dogPhotoCam', body);
      const galInput = $('#dogPhotoGal', body);
      camInput.addEventListener('change', () => addFiles(camInput));
      galInput.addEventListener('change', () => addFiles(galInput));

      // ---- Client picker (same combobox as the visit form's dog picker) ----
      const cSearch = $('#dClientSearch', body);
      const cHidden = $('#dClient', body);
      const cList = $('#dClientList', body);
      const newBox = $('#dNewClient', body);

      const renderClientOptions = (q = '') => {
        const ql = normText(q); // accent-insensitive: "lopez" finds "López"
        const digits = cleanPhone(ql);
        const matches = store.clientsSorted().filter((c) => {
          if (!ql) return true;
          return normText(clientName(c)).includes(ql)
            || (!!digits && cleanPhone(c.phone).includes(digits));
        }).slice(0, 50);

        cList.innerHTML = matches.length
          ? matches.map((c) => `
              <button type="button" class="dog-combo__opt" data-cid="${escapeHtml(c.id)}">
                <span class="dog-combo__name">${escapeHtml(clientName(c))}</span>
                ${c.phone ? `<span class="dog-combo__owner">${escapeHtml(c.phone)}</span>` : ''}
              </button>`).join('')
          : `<div class="dog-combo__empty">${escapeHtml(t('no_clients_found'))}</div>`;

        // mousedown (not click) so selection beats the input's blur on mobile
        $$('[data-cid]', cList).forEach((b) => b.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const c = store.getClient(b.getAttribute('data-cid'));
          cHidden.value = c ? c.id : '';
          cSearch.value = c ? clientName(c) : '';
          cList.classList.add('d-none');
          newBox.classList.add('d-none'); // a picked client beats a typed one
        }));
      };

      const openList = () => { renderClientOptions(cSearch.value); cList.classList.remove('d-none'); };
      cSearch.addEventListener('focus', openList);
      cSearch.addEventListener('input', () => { cHidden.value = ''; openList(); });
      cSearch.addEventListener('blur', () => { setTimeout(() => cList.classList.add('d-none'), 150); });

      // "New client" expands inside THIS form on purpose. Opening the client
      // form as a modal would replace this one (there is a single modal root)
      // and take the photos already decoded into `photos.list` with it.
      $('#dNewClientToggle', body).onclick = () => {
        const opening = newBox.classList.contains('d-none');
        newBox.classList.toggle('d-none', !opening);
        if (opening) {
          cHidden.value = '';
          cSearch.value = '';
          $('#dOwnerF', body).focus();
        }
      };

      foot.querySelector('[data-act="cancel"]').onclick = closeModal;
      const saveBtn = foot.querySelector('[data-act="save"]');
      saveBtn.onclick = async () => {
        const name = $('#dName', body).value.trim();
        if (!name) { toast(t('required_name')); return; }

        // Resolve the owner: a picked client, else the inline "new client" row.
        let clientId = cHidden.value;
        const newFirst = $('#dOwnerF', body).value.trim();
        const newLast = $('#dOwnerL', body).value.trim();
        const newPhone = $('#dPhone', body).value.trim();
        if (!clientId && (newFirst || newLast)) {
          saveBtn.disabled = true;
          try {
            clientId = (await store.resolveClient(newFirst, newLast, newPhone)).id;
          } catch (e) {
            saveBtn.disabled = false; // store already toasted
            return;
          }
        } else if (!clientId && newPhone) {
          // A phone with nobody attached to it would be lost silently.
          toast(t('client_required'));
          return;
        }

        const dog = {
          id: d ? d.id : store.uid('dog'),
          name,
          breed: $('#dBreed', body).value.trim(),
          color: $('#dColor', body).value.trim(),
          sex: $('#dSex', body).value,
          birthday: $('#dBday', body).value,
          clientId,
          // With a client, upsertDog derives these from it. Without one, carry
          // the dog's existing owner text over untouched so saving an
          // unmigrated dog never erases its owner.
          ownerFirst: clientId ? '' : (d ? d.ownerFirst || '' : ''),
          ownerLast: clientId ? '' : (d ? d.ownerLast || '' : ''),
          phone: clientId ? '' : (d ? d.phone || '' : ''),
          employeeId: $('#dEmp', body).value,
          bladeHead: $('#dBladeH', body).value.trim(),
          bladeBody: $('#dBladeB', body).value.trim(),
          combHead: $('#dCombH', body).value.trim(),
          combBody: $('#dCombB', body).value.trim(),
          care: Object.fromEntries(
            $$('[data-care]', body).map((cb) => [cb.getAttribute('data-care'), cb.checked])),
          cutRequest: $('#dCut', body).value.trim(),
          price: $('#dPrice', body).value.trim(),
          notes: $('#dNotes', body).value.trim(),
          photos,
          photo: firstPhoto(photos), // representative thumbnail for card/avatar
          vaccines: readVaccineFormRows($('#dVax', body), d ? d.vaccines : {}),
          // Editing a pending dog is not the same as approving it — that stays
          // an explicit tap on Approve, so nothing slips into the list silently.
          pending: d ? !!d.pending : false,
        };
        saveBtn.disabled = true;
        try {
          await store.upsertDog(dog); // uploads new photos, then writes to Supabase
          closeModal(); renderDogs(); toast(t('saved'));
        } catch (e) {
          saveBtn.disabled = false; // store already toasted; let the user retry
        }
      };
    },
  });
}

// ---------------- Dog profile ----------------
export function openDogProfile(id) {
  const dog = store.getDog(id);
  if (!dog) return;
  const status = dogVaccineStatus(dog);
  const meta = statusMeta(status);
  const owner = [dog.ownerFirst, dog.ownerLast].filter(Boolean).join(' ');

  const infoBox = (lbl, val) => `<div class="info-box"><div class="info-box__lbl">${escapeHtml(lbl)}</div><div class="info-box__val">${escapeHtml(val || '—')}</div></div>`;

  // photos grouped in three sections (legacy flat arrays fold into "before")
  const photos = normalizePhotos(dog.photos);
  const hero = firstPhoto(photos);
  const groomer = dog.employeeId ? store.getEmployee(dog.employeeId) : null;

  // The photo currently shown as the dog's main photo (card + hero).
  const currentCover = firstPhoto(photos);

  // The full photo gallery. Each photo has a star to make it the main photo;
  // the active main photo is highlighted.
  const photoGallery = () => {
    const arr = photos.list;
    if (!arr.length) return '';
    return `
      <div class="section-title section-title--sm">${escapeHtml(t('photos'))}</div>
      <div class="photo-gallery profile-gallery">
        ${arr.map((src) => `
          <div class="photo-thumb ${src === currentCover ? 'is-cover' : ''}">
            <img src="${src}" alt="" data-zoom/>
            <button type="button" class="photo-thumb__star" data-cover="${escapeHtml(src)}" title="${escapeHtml(t('set_cover'))}" aria-label="${escapeHtml(t('set_cover'))}"><i class="ti ti-star"></i></button>
          </div>`).join('')}
      </div>`;
  };

  function bodyHTML() {
    return `
      <div class="profile-hero">
        <div class="profile-hero__avatar ${hero ? 'profile-hero__avatar--photo' : ''}">
          ${hero ? `<img src="${hero}" alt="" data-zoom/>` : `<i class="ti ti-dog"></i>`}
        </div>
        <div class="profile-hero__name">${escapeHtml(dog.name)}</div>
        <div class="profile-hero__sub">${escapeHtml([dog.breed, dog.color, dog.sex && t(dog.sex.toLowerCase())].filter(Boolean).join(' · ') || '—')}</div>
        <div style="margin-top:8px">
          <span class="status-pill pill-${meta.cls}"><i class="ti ${meta.icon}"></i> ${escapeHtml(t(meta.key))}</span>
        </div>
      </div>

      <div class="info-grid">
        ${dog.clientId ? `
          <div class="info-box info-box--link" data-client="${escapeHtml(dog.clientId)}">
            <div class="info-box__lbl">${escapeHtml(t('owner'))}</div>
            <div class="info-box__val">${escapeHtml(owner || '—')} <i class="ti ti-chevron-right"></i></div>
          </div>`
        : infoBox(t('owner'), owner)}
        ${infoBox(t('birthday'), dog.birthday ? fmtDate(dog.birthday) : '')}
        ${infoBox(t('attended_by'), groomer ? groomer.fullName : '')}
        ${infoBox(t('price'), money(dog.price))}
        ${infoBox(t('blade_head'), dog.bladeHead)}
        ${infoBox(t('blade_body'), dog.bladeBody)}
        ${infoBox(t('comb_head'), dog.combHead ? combLabel(dog.combHead) : '')}
        ${infoBox(t('comb_body'), dog.combBody ? combLabel(dog.combBody) : '')}
      </div>

      <div class="info-box" style="margin-bottom:10px">
        <div class="info-box__lbl">${escapeHtml(t('care_specs'))}</div>
        <div class="tl-services" style="margin-top:6px">
          ${careLabels(dog).map((l) => `<span class="tl-tag">${escapeHtml(l)}</span>`).join('')
            || '<span class="text-muted small">—</span>'}
        </div>
      </div>

      ${dog.cutRequest ? `
      <div class="info-box" style="margin-bottom:10px">
        <div class="info-box__lbl">${escapeHtml(t('cut_request'))}</div>
        <div class="info-box__val" style="font-weight:400;white-space:pre-wrap">${escapeHtml(dog.cutRequest)}</div>
      </div>` : ''}

      ${dog.pending ? `
      <div class="info-box" style="margin-bottom:10px;border-color:var(--brand)">
        <div class="info-box__lbl">${escapeHtml(t('pending_badge'))}</div>
        <div class="text-muted small" style="margin:4px 0 8px">${escapeHtml(t('pending_desc'))}</div>
        <button class="btn btn-primary w-100" data-act="approve">
          <i class="ti ti-check"></i> ${escapeHtml(t('approve'))}
        </button>
      </div>` : ''}

      <button class="btn btn-outline-primary btn-sheet" data-act="sheet">
        <i class="ti ti-printer"></i> ${escapeHtml(t('print_share_sheet'))}
      </button>

      ${photoGallery()}

      ${dog.phone ? `
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-bottom:6px">
        <a class="btn btn-wa" href="${waLink(dog.phone)}" target="_blank" rel="noopener noreferrer"><i class="ti ti-brand-whatsapp"></i> ${escapeHtml(t('whatsapp'))}</a>
        <a class="btn btn-sms" href="${smsLink(dog.phone)}"><i class="ti ti-message"></i> ${escapeHtml(t('sms'))}</a>
        <a class="btn btn-outline-secondary" href="${telLink(dog.phone)}"><i class="ti ti-phone"></i> ${escapeHtml(t('call'))}</a>
      </div>` : ''}

      ${dog.notes ? `<div class="info-box" style="margin-bottom:6px"><div class="info-box__lbl">${escapeHtml(t('notes'))}</div><div class="info-box__val" style="font-weight:400">${escapeHtml(dog.notes)}</div></div>` : ''}

      <div class="section-title"><i class="ti ti-vaccine"></i> ${escapeHtml(t('vaccines'))}</div>
      <div id="vaxBox">${renderVaccineChecklist(dog)}</div>

      <div class="section-title">
        <i class="ti ti-timeline"></i> ${escapeHtml(t('grooming_history'))}
        <button class="btn btn-sm btn-primary" data-act="add-appt" style="margin-left:auto"><i class="ti ti-plus"></i> ${escapeHtml(t('add_visit'))}</button>
      </div>
      <div id="timelineBox">${renderTimeline(dog)}</div>`;
  }

  function mount(body, foot) {
    // tap any photo to view it full-screen (with an X in the corner to close)
    $$('[data-zoom]', body).forEach((img) => {
      img.style.cursor = 'zoom-in';
      img.onclick = () => openLightbox(img.src);
    });

    // pick which photo is the dog's main photo (card + hero)
    $$('[data-cover]', body).forEach((b) => b.onclick = async () => {
      dog.photos = normalizePhotos(dog.photos);
      dog.photos.cover = b.getAttribute('data-cover');
      try { await store.upsertDog(dog); renderDogs(); openDogProfile(id); toast(t('cover_set')); }
      catch (e) { /* store toasted */ }
    });

    // vaccine checklist live status update
    bindVaccineChecklist($('#vaxBox', body), dog, () => {
      renderDogs();
      // update pill + checklist meta in place
      $('#vaxBox', body).innerHTML = renderVaccineChecklist(store.getDog(id));
      bindVaccineChecklist($('#vaxBox', body), store.getDog(id), () => openDogProfile(id));
      const fresh = dogVaccineStatus(store.getDog(id));
      const m = statusMeta(fresh);
      const pill = body.querySelector('.profile-hero .status-pill');
      if (pill) { pill.className = `status-pill pill-${m.cls}`; pill.innerHTML = `<i class="ti ${m.icon}"></i> ${escapeHtml(t(m.key))}`; }
    });

    // tapping the owner opens their client profile (replaces this modal)
    $$('[data-client]', body).forEach((el) => el.onclick = () =>
      openClientProfile(el.getAttribute('data-client')));

    // the sheet reuses the same modal root, so reopen the profile when it closes
    body.querySelector('[data-act="sheet"]').onclick = () => openDogSheet(id, () => openDogProfile(id));

    body.querySelector('[data-act="add-appt"]').onclick = () =>
      openVisitForm(id, () => openDogProfile(id));

    // only present while the dog is still waiting for review
    const approveBtn = body.querySelector('[data-act="approve"]');
    if (approveBtn) approveBtn.onclick = async () => {
      approveBtn.disabled = true;
      try { await store.approveDog(id); renderDogs(); openDogProfile(id); toast(t('approved')); }
      catch (e) { approveBtn.disabled = false; /* store toasted */ }
    };

    // timeline delete + reminder
    bindTimeline(body, dog, () => openDogProfile(id));

    foot.querySelector('[data-act="edit"]').onclick = () => { closeModal(); openDogForm(id); };
    foot.querySelector('[data-act="delete"]').onclick = async () => {
      if (await confirmDialog(t('confirm_delete_dog'))) {
        try { await store.deleteDog(id); closeModal(); renderDogs(); toast(t('deleted')); }
        catch (e) { /* store toasted */ }
      }
    };
  }

  openModal({
    title: dog.name,
    bodyHTML: bodyHTML(),
    footHTML: `
      <button class="btn btn-outline-danger" data-act="delete"><i class="ti ti-trash"></i> ${escapeHtml(t('delete'))}</button>
      <button class="btn btn-primary" data-act="edit"><i class="ti ti-pencil"></i> ${escapeHtml(t('edit'))}</button>`,
    onMount: mount,
  });
}

function renderTimeline(dog) {
  const visits = store.appointmentsForDog(dog.id);
  if (!visits.length) return `<p class="text-muted small">${escapeHtml(t('no_history'))}</p>`;
  return `<div class="timeline">` + visits.map((v) => {
    const emp = v.employeeId ? store.getEmployee(v.employeeId) : null;
    const tags = serviceLabels(v).map((s) => `<span class="tl-tag">${escapeHtml(s)}</span>`).join('');
    const span = v.time ? fmtTime(v.time) + (v.timeOut ? ` – ${fmtTime(v.timeOut)}` : '') : '';
    const dur = durationLabel(v.time, v.timeOut);
    const live = v.date === todayISO() && !v.timeOut;
    return `
      <div class="tl-item">
        <div class="tl-date">${fmtDate(v.date)}${span ? ` · ${escapeHtml(span)}` : ''}</div>
        <div class="tl-card">
          <div class="tl-emp">
            <i class="ti ti-user"></i> ${escapeHtml(emp ? emp.fullName : '—')}
            ${live ? `<span class="tl-live">${escapeHtml(t('in_progress'))}</span>` : ''}
            ${dur ? `<span class="tl-dur"><i class="ti ti-clock"></i> ${escapeHtml(dur)}</span>` : ''}
            ${v.price ? `<span class="tl-price">${escapeHtml(money(v.price))}</span>` : ''}
          </div>
          <div class="tl-services">${tags || '<span class="text-muted small">—</span>'}</div>
          <div class="d-flex gap-2 mt-2 flex-wrap">
            ${live ? `<button class="btn btn-sm btn-checkout" data-checkout-appt="${escapeHtml(v.id)}"><i class="ti ti-logout-2"></i> ${escapeHtml(t('mark_departure'))}</button>` : ''}
            <button class="btn btn-sm btn-icon btn-outline-primary" data-edit-appt="${escapeHtml(v.id)}" style="margin-left:auto"><i class="ti ti-pencil"></i></button>
            <button class="btn btn-sm btn-icon text-danger" data-del-appt="${escapeHtml(v.id)}"><i class="ti ti-trash"></i></button>
          </div>
        </div>
      </div>`;
  }).join('') + `</div>`;
}

function bindTimeline(body, dog, refresh) {
  const visitById = (id) => store.data.appointments.find((a) => a.id === id);
  $$('[data-checkout-appt]', body).forEach((b) => b.onclick = async () => {
    const v = visitById(b.getAttribute('data-checkout-appt'));
    if (v) { await markDeparture(v, refresh); }
  });
  $$('[data-edit-appt]', body).forEach((b) => b.onclick = () =>
    openVisitForm(dog.id, refresh, b.getAttribute('data-edit-appt')));
  $$('[data-del-appt]', body).forEach((b) => b.onclick = async () => {
    if (await confirmDialog(t('confirm_delete_visit'))) {
      try { await store.deleteAppointment(b.getAttribute('data-del-appt')); refresh(); }
      catch (e) { /* store toasted */ }
    }
  });
}
