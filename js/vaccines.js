// vaccines.js — dynamic vaccine status logic + catalog management UI
import { store } from './store.js';
import { t } from './i18n.js';
import { openModal, closeModal, confirmDialog, toast, escapeHtml, $, $$, addMonths, todayISO, fmtDate } from './utils.js';

/**
 * Compute a dog's vaccine status against the master catalog.
 * Returns one of: 'upToDate' | 'renewal' | 'missing'
 *   - missing  : at least one catalog vaccine never applied
 *   - renewal  : all applied, but at least one expired
 *   - upToDate : all applied and currently valid
 * (Empty catalog => upToDate.)
 */
export function dogVaccineStatus(dog) {
  const catalog = store.data.vaccineCatalog;
  if (!catalog.length) return 'upToDate';
  const records = dog.vaccines || {};
  let anyExpired = false;
  for (const vax of catalog) {
    const rec = records[vax.id];
    if (!rec || !rec.date) return 'missing';
    const expiry = addMonths(rec.date, vax.months);
    if (expiry < todayISO()) anyExpired = true;
  }
  return anyExpired ? 'renewal' : 'upToDate';
}

export function statusMeta(status) {
  switch (status) {
    case 'upToDate': return { key: 'st_uptodate', cls: 'upToDate', icon: 'ti-circle-check' };
    case 'renewal': return { key: 'st_renewal', cls: 'renewal', icon: 'ti-clock' };
    default: return { key: 'st_missing', cls: 'missing', icon: 'ti-alert-triangle' };
  }
}

/** HTML for the vaccine checklist inside the dog profile. Mutates dog on toggle. */
export function renderVaccineChecklist(dog, onChange) {
  const catalog = store.data.vaccineCatalog;
  const records = dog.vaccines || (dog.vaccines = {});
  if (!catalog.length) return `<p class="text-muted small">${escapeHtml(t('vaccine_catalog'))} —</p>`;

  return catalog.map((vax) => {
    const rec = records[vax.id];
    const applied = !!(rec && rec.date);
    let meta = '';
    if (applied) {
      const expiry = addMonths(rec.date, vax.months);
      const expired = expiry < todayISO();
      meta = expired
        ? `<span class="text-danger">${escapeHtml(t('expired'))} · ${fmtDate(expiry)}</span>`
        : `${escapeHtml(t('applied_on'))} ${fmtDate(rec.date)} · ${escapeHtml(t('valid_until'))} ${fmtDate(expiry)}`;
    } else {
      meta = escapeHtml(t('not_applied'));
    }
    return `
      <label class="vax-row">
        <input type="checkbox" data-vax="${escapeHtml(vax.id)}" ${applied ? 'checked' : ''}/>
        <span class="vax-row__info">
          <span class="vax-row__name">${escapeHtml(vax.name)} <small class="text-muted">· ${vax.months}m</small></span>
          <span class="vax-row__meta">${meta}</span>
        </span>
      </label>`;
  }).join('');
}

/** Wire checkbox toggles inside a container for a given dog. */
export function bindVaccineChecklist(container, dog, onChange) {
  $$('[data-vax]', container).forEach((cb) => {
    cb.addEventListener('change', async () => {
      const id = cb.getAttribute('data-vax');
      dog.vaccines = dog.vaccines || {};
      if (cb.checked) dog.vaccines[id] = { date: todayISO() };
      else delete dog.vaccines[id];
      try {
        await store.upsertDog(dog);
        if (typeof onChange === 'function') onChange();
      } catch (e) {
        cb.checked = !cb.checked; // revert the toggle on failure (store toasted)
      }
    });
  });
}

// ---------------- Vaccine checklist inside the dog form ----------------
// Unlike the profile checklist (which saves on every tap and stamps today's
// date), the form lets the shop pick the date each vaccine was applied, so a
// dog vaccinated months ago gets the right expiry from day one. Nothing is
// saved until the form's Save button.

/** HTML rows: one checkbox + applied-on date per catalog vaccine. */
export function renderVaccineFormRows(records = {}) {
  const catalog = store.data.vaccineCatalog;
  if (!catalog.length) return `<p class="text-muted small mb-2">${escapeHtml(t('vax_empty_catalog'))}</p>`;
  const today = todayISO();
  return catalog.map((vax) => {
    const rec = records[vax.id];
    const date = rec && rec.date ? rec.date : '';
    return `
      <div class="vax-row vax-row--form">
        <label class="vax-row__info vax-row__check">
          <input type="checkbox" data-vaxform="${escapeHtml(vax.id)}" ${date ? 'checked' : ''}/>
          <span class="vax-row__name">${escapeHtml(vax.name)} <small class="text-muted">· ${vax.months}m</small></span>
        </label>
        <input type="date" class="form-control vax-row__date" data-vaxdate="${escapeHtml(vax.id)}"
               value="${date}" max="${today}" aria-label="${escapeHtml(t('applied_on'))} ${escapeHtml(vax.name)}" ${date ? '' : 'disabled'}/>
      </div>`;
  }).join('');
}

/** Checking a vaccine fills in today's date; unchecking disables the date. */
export function bindVaccineFormRows(container) {
  $$('[data-vaxform]', container).forEach((cb) => {
    cb.addEventListener('change', () => {
      const date = container.querySelector(`[data-vaxdate="${CSS.escape(cb.getAttribute('data-vaxform'))}"]`);
      if (!date) return;
      date.disabled = !cb.checked;
      if (cb.checked && !date.value) date.value = todayISO();
    });
  });
}

/**
 * Build the dog's vaccines object from the form. Records for vaccines that
 * are not in the catalog are carried over untouched.
 */
export function readVaccineFormRows(container, previous = {}) {
  const catalogIds = new Set(store.data.vaccineCatalog.map((v) => v.id));
  const out = {};
  Object.entries(previous || {}).forEach(([k, v]) => { if (!catalogIds.has(k)) out[k] = v; });
  $$('[data-vaxform]', container).forEach((cb) => {
    if (!cb.checked) return;
    const id = cb.getAttribute('data-vaxform');
    const date = container.querySelector(`[data-vaxdate="${CSS.escape(id)}"]`);
    out[id] = { ...((previous || {})[id] || {}), date: (date && date.value) || todayISO() };
  });
  return out;
}

// ---------------- Catalog management (Settings) ----------------
export function renderCatalog() {
  const wrap = $('#catalogList');
  if (!wrap) return;
  const catalog = store.data.vaccineCatalog;
  wrap.innerHTML = catalog.map((v) => `
    <div class="catalog-item" data-id="${escapeHtml(v.id)}">
      <div>
        <div class="catalog-item__name">${escapeHtml(v.name)}</div>
        <div class="catalog-item__dur">${v.months} ${escapeHtml(t('duration_months').toLowerCase())}</div>
      </div>
      <div class="d-flex gap-1">
        <button class="btn btn-icon btn-sm" data-edit-vax="${escapeHtml(v.id)}"><i class="ti ti-pencil"></i></button>
        <button class="btn btn-icon btn-sm text-danger" data-del-vax="${escapeHtml(v.id)}"><i class="ti ti-trash"></i></button>
      </div>
    </div>`).join('') || `<p class="text-muted small mb-0">—</p>`;

  $$('[data-edit-vax]', wrap).forEach((b) =>
    b.onclick = () => openVaccineForm(b.getAttribute('data-edit-vax')));
  $$('[data-del-vax]', wrap).forEach((b) =>
    b.onclick = async () => {
      if (await confirmDialog(t('confirm_delete_vax'))) {
        try { await store.deleteVaccine(b.getAttribute('data-del-vax')); renderCatalog(); toast(t('deleted')); }
        catch (e) { /* store toasted */ }
      }
    });
}

export function openVaccineForm(id) {
  const editing = id ? store.data.vaccineCatalog.find((v) => v.id === id) : null;
  openModal({
    title: editing ? editing.name : t('vax_new'),
    bodyHTML: `
      <div class="field">
        <label class="form-label">${escapeHtml(t('vax_name'))}</label>
        <input id="vxName" class="form-control" value="${editing ? escapeHtml(editing.name) : ''}" />
      </div>
      <div class="field">
        <label class="form-label">${escapeHtml(t('duration_months'))}</label>
        <input id="vxMonths" type="number" min="1" class="form-control" value="${editing ? editing.months : 12}" />
      </div>`,
    footHTML: `
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-primary" data-act="save">${escapeHtml(t('save'))}</button>`,
    onMount(body, foot) {
      foot.querySelector('[data-act="cancel"]').onclick = closeModal;
      const saveBtn = foot.querySelector('[data-act="save"]');
      saveBtn.onclick = async () => {
        const name = $('#vxName').value.trim();
        const months = parseInt($('#vxMonths').value, 10) || 12;
        if (!name) { toast(t('required_name')); return; }
        saveBtn.disabled = true;
        try {
          await store.upsertVaccine({ id: editing ? editing.id : store.uid('vax'), name, months });
          closeModal(); renderCatalog(); toast(t('saved'));
        } catch (e) { saveBtn.disabled = false; }
      };
    },
  });
}
