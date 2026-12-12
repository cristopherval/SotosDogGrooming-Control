// booking-settings.js — Settings → "Online booking".
//
// Everything the website's booking page uses lives in ONE row
// (ajustes_reserva.config): opening hours, days, services and their minutes.
// The website and the database read it live, so a change here applies to new
// bookings right away. Existing appointments keep the minutes they were booked
// with.
import { store } from './store.js';
import { t } from './i18n.js';
import { $, $$, openModal, closeModal, confirmDialog, toast, escapeHtml, fmtTime } from './utils.js';
import { toMin } from './booking-engine.js';

export const BOOKING_URL = 'https://sotosdoggrooming.com/book';

const DAYS = [0, 1, 2, 3, 4, 5, 6]; // Sun..Sat, like Date#getDay and Postgres dow
const dayShort = (d) => new Date(2024, 0, 7 + d).toLocaleDateString(t('locale_code'), { weekday: 'short' });

/** Render the Settings card (called from renderSettings). */
export function renderBookingSettings() {
  const box = $('#bookingCardBody');
  if (!box) return;
  const cfg = store.data.bookingConfig;
  if (!cfg) {
    box.innerHTML = `<p class="text-muted small mb-0">${escapeHtml(t('agenda_setup_desc'))}</p>`;
    return;
  }
  const r = cfg.rules || {};
  const on = r.onlineEnabled !== false;
  const days = DAYS.filter((d) => (r.openDays || []).includes(d)).map(dayShort).join(', ');
  box.innerHTML = `
    <label class="ag-switch">
      <input type="checkbox" id="bkOnline" ${on ? 'checked' : ''} />
      <span>${escapeHtml(on ? t('online_on') : t('online_off'))}</span>
    </label>
    <p class="text-muted small mt-2 mb-2">
      ${escapeHtml(days || '—')} · ${escapeHtml(fmtTime(r.open))} – ${escapeHtml(fmtTime(r.close))}
      · ${escapeHtml(t('last_dropoff'))} ${escapeHtml(fmtTime(r.lastDropOff || r.close))}
    </p>
    <div class="ag-link">
      <code>${escapeHtml(BOOKING_URL.replace('https://', ''))}</code>
      <button class="btn btn-sm btn-outline-primary" id="bkCopy"><i class="ti ti-copy"></i>${escapeHtml(t('copy'))}</button>
      <button class="btn btn-sm btn-outline-primary" id="bkShare"><i class="ti ti-share"></i>${escapeHtml(t('share'))}</button>
    </div>
    <button class="btn btn-primary mt-3" id="bkEdit"><i class="ti ti-adjustments"></i>${escapeHtml(t('edit_booking_settings'))}</button>`;

  $('#bkOnline', box).onchange = async (e) => {
    const next = structuredClone(cfg);
    next.rules.onlineEnabled = e.target.checked;
    try { await store.saveBookingConfig(next); toast(t('saved')); } catch (err) { e.target.checked = !e.target.checked; }
    renderBookingSettings();
  };
  $('#bkCopy', box).onclick = async () => {
    try { await navigator.clipboard.writeText(BOOKING_URL); toast(t('copied')); } catch (e) { toast(BOOKING_URL); }
  };
  $('#bkShare', box).onclick = async () => {
    const text = t('share_booking_text');
    if (navigator.share) {
      try { await navigator.share({ title: "Soto's Dog Grooming", text, url: BOOKING_URL }); } catch (e) { /* closed */ }
    } else {
      try { await navigator.clipboard.writeText(`${text} ${BOOKING_URL}`); toast(t('copied')); } catch (e) { toast(BOOKING_URL); }
    }
  };
  $('#bkEdit', box).onclick = () => openBookingSettingsForm();
}

// ---------------- editor ----------------
function slug(label, taken) {
  const base = label.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'service';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}_${n}`;
  return id;
}
const minOf = (s) => (typeof s.min === 'object' && s.min ? Math.max(...Object.values(s.min).map(Number)) : Number(s.min) || 0);

function serviceRow(s, bathId) {
  const isBath = s.id === bathId;
  return `
    <div class="bk-svc" data-row="${escapeHtml(s.id)}">
      <div class="bk-svc__top">
        <input class="form-control" data-f="label" maxlength="40" value="${escapeHtml(s.label)}" placeholder="${escapeHtml(t('name'))}" />
        <button type="button" class="btn btn-icon text-danger" data-del aria-label="${escapeHtml(t('delete'))}"><i class="ti ti-trash"></i></button>
      </div>
      <input class="form-control form-control-sm mt-2" data-f="desc" maxlength="80" value="${escapeHtml(s.desc || '')}" placeholder="${escapeHtml(t('svc_desc_ph'))}" />
      <div class="bk-svc__row">
        <label class="bk-svc__min"><input class="form-control" data-f="min" type="number" min="0" max="720" step="5" inputmode="numeric" value="${minOf(s)}" /> min</label>
        <select class="form-select" data-f="station">
          <option value="bath" ${s.station !== 'cut' ? 'selected' : ''}>${escapeHtml(t('st_bath'))}</option>
          <option value="cut" ${s.station === 'cut' ? 'selected' : ''}>${escapeHtml(t('st_cut'))}</option>
        </select>
      </div>
      ${isBath ? '' : `<label class="bk-svc__req"><input type="checkbox" data-f="req" ${(s.requires || []).includes(bathId) ? 'checked' : ''} /> ${escapeHtml(t('needs_bath'))}</label>`}
    </div>`;
}

export function openBookingSettingsForm() {
  const cfg = structuredClone(store.data.bookingConfig);
  if (!cfg) return;
  const r = cfg.rules;
  // The service everything else "requires" (the bath). Kept by id so renaming it is safe.
  const bathId = (cfg.services.find((s) => s.id === 'bathdry') || cfg.services.find((s) => s.station === 'bath') || {}).id || 'bathdry';
  let services = cfg.services.map((s) => ({ ...s }));

  openModal({
    title: t('booking_settings'),
    bodyHTML: `
      <div class="section-title section-title--sm">${escapeHtml(t('days_hours'))}</div>
      <div class="ag-pills mb-3" id="bsDays">
        ${DAYS.map((d) => `<button type="button" class="ag-pill" data-dow="${d}" aria-pressed="${(r.openDays || []).includes(d)}">${escapeHtml(dayShort(d))}</button>`).join('')}
      </div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('opens'))}</label><input id="bsOpen" type="time" class="form-control" step="300" value="${r.open}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('closes'))}</label><input id="bsClose" type="time" class="form-control" step="300" value="${r.close}" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('last_dropoff'))}</label><input id="bsLast" type="time" class="form-control" step="300" value="${r.lastDropOff || r.close}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('slot_every'))}</label>
          <select id="bsStep" class="form-select">${[15, 20, 30, 45, 60].map((m) => `<option value="${m}" ${Number(r.slotStepMin) === m ? 'selected' : ''}>${m} min</option>`).join('')}</select></div>
      </div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('days_ahead'))}</label><input id="bsAhead" type="number" min="0" max="60" class="form-control" value="${r.daysAhead}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('min_notice'))}</label><input id="bsNotice" type="number" min="0" max="1440" step="15" class="form-control" value="${r.minNoticeMin}" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('max_dogs'))}</label><input id="bsDogs" type="number" min="1" max="10" class="form-control" value="${r.maxDogsPerBooking}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('max_per_phone'))}</label><input id="bsPhone" type="number" min="1" max="20" class="form-control" value="${r.maxActiveBookingsPerPhone}" /></div>
      </div>
      <div class="field"><label class="form-label">${escapeHtml(t('max_cut_wait'))}</label><input id="bsWait" type="number" min="0" max="240" step="5" class="form-control" value="${r.maxCutWaitMin}" /></div>

      <div class="section-title section-title--sm">${escapeHtml(t('services'))}</div>
      <p class="text-muted small">${escapeHtml(t('services_hint'))}</p>
      <div id="bsSvcs" class="bk-svcs"></div>
      <button type="button" class="btn btn-outline-primary w-100 mt-2" id="bsAdd"><i class="ti ti-plus"></i>${escapeHtml(t('add_service'))}</button>`,
    footHTML: `
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-primary" data-act="save">${escapeHtml(t('save'))}</button>`,
    onMount(body, foot) {
      const list = $('#bsSvcs', body);
      // Read what is typed back into `services` before re-rendering or saving.
      const collect = () => {
        services = $$('[data-row]', list).map((row) => {
          const id = row.getAttribute('data-row');
          const prev = services.find((s) => s.id === id) || { id };
          const val = (f) => row.querySelector(`[data-f="${f}"]`);
          const req = val('req');
          const requires = (prev.requires || []).filter((x) => x !== bathId);
          if (req && req.checked) requires.push(bathId);
          const out = {
            ...prev,
            label: val('label').value.trim(),
            desc: val('desc').value.trim(),
            station: val('station').value,
            min: Math.max(0, Math.round(Number(val('min').value) || 0)),
          };
          if (requires.length) out.requires = requires; else delete out.requires;
          return out;
        });
      };
      const paint = () => {
        list.innerHTML = services.map((s) => serviceRow(s, bathId)).join('');
        $$('[data-del]', list).forEach((b) => b.onclick = async () => {
          const id = b.closest('[data-row]').getAttribute('data-row');
          if (id === bathId && !(await confirmDialog(t('delete_bath_warn')))) return;
          collect();
          services = services.filter((s) => s.id !== id);
          paint();
        });
      };
      paint();

      $$('[data-dow]', body).forEach((b) => b.onclick = () =>
        b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true')));
      $('#bsAdd', body).onclick = () => {
        collect();
        services.push({ id: `new_${Date.now()}`, label: '', desc: '', station: 'bath', min: 15, isNew: true });
        paint();
        const rows = $$('[data-row]', list);
        rows[rows.length - 1].querySelector('[data-f="label"]').focus();
      };

      foot.querySelector('[data-act="cancel"]').onclick = closeModal;
      const save = foot.querySelector('[data-act="save"]');
      save.onclick = async () => {
        collect();
        const num = (sel) => Number($(sel, body).value);
        const rules = {
          ...r,
          openDays: $$('[data-dow]', body).filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => Number(b.getAttribute('data-dow'))),
          open: $('#bsOpen', body).value,
          close: $('#bsClose', body).value,
          lastDropOff: $('#bsLast', body).value,
          slotStepMin: num('#bsStep'),
          daysAhead: Math.round(num('#bsAhead')),
          minNoticeMin: Math.round(num('#bsNotice')),
          maxDogsPerBooking: Math.round(num('#bsDogs')),
          maxActiveBookingsPerPhone: Math.round(num('#bsPhone')),
          maxCutWaitMin: Math.round(num('#bsWait')),
        };

        // ---- checks: anything wrong here would break the booking page ----
        const err = (k) => { toast(t(k)); return false; };
        const ok = (() => {
          if (!rules.openDays.length) return err('bs_err_days');
          if (!rules.open || !rules.close || !rules.lastDropOff) return err('bs_err_hours');
          if (!(toMin(rules.open) < toMin(rules.close))) return err('bs_err_hours');
          if (toMin(rules.lastDropOff) < toMin(rules.open) || toMin(rules.lastDropOff) > toMin(rules.close)) return err('bs_err_last');
          if ([rules.daysAhead, rules.minNoticeMin, rules.maxCutWaitMin].some((n) => !Number.isFinite(n) || n < 0)) return err('bs_err_numbers');
          if (!(rules.maxDogsPerBooking >= 1) || !(rules.maxActiveBookingsPerPhone >= 1)) return err('bs_err_numbers');
          if (!services.length) return err('bs_err_services');
          if (services.some((s) => !s.label)) return err('bs_err_names');
          if (services.some((s) => s.min > 720)) return err('bs_err_numbers');
          return true;
        })();
        if (!ok) return;

        // new services get a permanent id from their first name
        const taken = new Set(services.filter((s) => !s.isNew).map((s) => s.id));
        services = services.map((s) => {
          if (!s.isNew) return s;
          const { isNew, ...rest } = s;
          const id = slug(s.label, taken);
          taken.add(id);
          return { ...rest, id };
        });
        // nothing may require a service that no longer exists
        const ids = new Set(services.map((s) => s.id));
        services.forEach((s) => {
          if (s.requires) { s.requires = s.requires.filter((x) => ids.has(x)); if (!s.requires.length) delete s.requires; }
        });
        const presets = (cfg.presets || [])
          .map((p) => ({ ...p, services: p.services.filter((x) => ids.has(x)) }))
          .filter((p) => p.services.length);

        save.disabled = true;
        try {
          await store.saveBookingConfig({ ...cfg, rules, services, presets });
          closeModal(); toast(t('saved'));
          renderBookingSettings();
        } catch (e) { save.disabled = false; }
      };
    },
  });
}
