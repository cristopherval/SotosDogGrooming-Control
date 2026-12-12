// agenda.js — the Agenda tab (replaces the old "Visits" tab).
//
//   • Web booking requests (sotosdoggrooming.com/book) arrive as 'Pendiente'
//     and the owner confirms or cancels them.
//   • The owner adds appointments by hand, with the free times suggested; she
//     may still pick any time (double-booking is allowed, with a warning).
//   • Blocked time (lunch, a big dog, a day off) closes those hours online.
//   • "Check in" turns an appointment into a normal visit, so the dog's
//     history, receipt and stats keep working as before.
//   • The old visits list lives on as the "History" tab.
//
// Data: store.data.citas / bloqueos / bookingConfig (see store.js).
// Free-time math: booking-engine.js (same rules as the website and the database).
import { store } from './store.js';
import { t, getLang } from './i18n.js';
import {
  $, $$, openModal, closeModal, confirmDialog, chooseDialog, toast, escapeHtml, normText,
  todayISO, nowTime, fmtTime, smsLink, telLink, cleanPhone,
} from './utils.js';
import {
  SERVICES, serviceLabels, activeVisits, markDeparture, openVisitForm, renderAppointments,
} from './appointments.js';
import { openDogProfile } from './dogs.js';
import {
  ACTIVE, toMin, toHHMM, durations, withRequired, freeStarts, planManual,
} from './booking-engine.js';

const SHOP = "Soto's Dog Grooming";

let day = todayISO();          // the day on screen
let tab = 'day';               // 'day' | 'history'
let mode = 'list';             // 'list' | 'timeline'
let openCode = null;           // expanded booking (codigo)
let showCancelled = false;

// ---------------- small helpers ----------------
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
const locale = () => (getLang() === 'es' ? 'es-US' : 'en-US');
function dateLabel(iso, opts = { weekday: 'short', month: 'short', day: 'numeric' }) {
  return new Date(iso + 'T00:00:00').toLocaleDateString(locale(), opts);
}
function dayName(iso) {
  const today = todayISO();
  if (iso === today) return t('today');
  if (iso === addDays(today, 1)) return t('tomorrow');
  if (iso === addDays(today, -1)) return t('yesterday');
  const s = dateLabel(iso, { weekday: 'long' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
/** Long English date for messages to customers: "Saturday, December 12". */
const msgDate = (iso) => new Date(iso + 'T00:00:00')
  .toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

const rules = () => (store.data.bookingConfig && store.data.bookingConfig.rules) || {
  open: '08:00', lastDropOff: '16:00', close: '18:00', slotStepMin: 30, maxCutWaitMin: 30, finishBeforeClose: true,
};
const config = () => store.data.bookingConfig || { services: [], sizes: [], rules: rules() };

/** Service name in the app's language (known ids) or as named in the settings. */
function svcName(id) {
  const known = SERVICES.find((s) => s.key === id);
  if (known) return t(known.i18n);
  const s = (config().services || []).find((x) => x.id === id);
  return s ? s.label : id;
}
function sizeName(id) {
  if (!id) return '';
  const k = 'size_' + id;
  const v = t(k);
  return v === k ? id : v;
}
const statusName = (s) => t('cs_' + s);
const statusClass = (s) => ({ Pendiente: 'pend', Confirmada: 'conf', Cancelada: 'canc', Atendida: 'done' }[s] || 'pend');
const span = (a, b) => `${fmtTime(a)} – ${fmtTime(b)}`;
const bathEnd = (c) => toHHMM(toMin(c.time) + c.bathMin);
const cutEnd = (c) => toHHMM(toMin(c.cutTime) + c.cutMin);

/** US phone → "(281) 223-7882"; anything else is kept as typed. */
function fmtPhone(p) {
  let d = cleanPhone(p || '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (p || '').trim();
}
const samePhone = (a, b) => {
  const x = cleanPhone(a || '').slice(-10);
  return x.length === 10 && x === cleanPhone(b || '').slice(-10);
};

/** Appointments of one booking, grouped (dogs booked together share a code). */
function groupsOf(list) {
  const map = new Map();
  list.forEach((c) => {
    if (!map.has(c.codigo)) map.set(c.codigo, []);
    map.get(c.codigo).push(c);
  });
  return [...map.values()].map((items) => {
    items.sort((a, b) => a.time.localeCompare(b.time));
    const live = items.filter((c) => c.status !== 'Cancelada');
    let status = 'Cancelada';
    if (live.some((c) => c.status === 'Pendiente')) status = 'Pendiente';
    else if (live.length && live.every((c) => c.status === 'Atendida')) status = 'Atendida';
    else if (live.length) status = 'Confirmada';
    return { codigo: items[0].codigo, items, live, status, first: items[0], time: items[0].time, date: items[0].date };
  });
}

/** Number on the Agenda tab: web requests waiting for the owner. */
export function updateAgendaBadge() {
  const n = store.bookingsReady() ? new Set(store.pendingCitas().map((c) => c.codigo)).size : 0;
  $$('[data-nav="appointments"]').forEach((b) => {
    let badge = b.querySelector('.nav-badge');
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'nav-badge';
      b.appendChild(badge);
    }
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.classList.toggle('d-none', n === 0);
  });
}

/** Re-render if the Agenda is on screen (used by live updates). */
export function refreshAgendaIfVisible() {
  updateAgendaBadge();
  const view = $('[data-view="appointments"]');
  if (view && !view.classList.contains('d-none')) renderAgenda();
}

// ---------------- main render ----------------
export function renderAgenda() {
  updateAgendaBadge();
  $$('[data-agenda-tab]').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-agenda-tab') === tab));
  $('#agendaPane').classList.toggle('d-none', tab !== 'day');
  $('#historyPane').classList.toggle('d-none', tab !== 'history');
  if (tab === 'history') { renderAppointments(); return; }

  const pane = $('#agendaPane');
  if (!store.bookingsReady()) {
    pane.innerHTML = `
      <div class="card soft-card"><div class="card-body">
        <strong>${escapeHtml(t('agenda_setup_title'))}</strong>
        <p class="text-muted small mb-0 mt-1">${escapeHtml(t('agenda_setup_desc'))}</p>
      </div></div>
      ${liveVisitsHTML()}`;
    wireLive(pane);
    return;
  }

  const today = todayISO();
  const ofDay = store.data.citas.filter((c) => c.date === day);
  const groups = groupsOf(ofDay);
  const blocks = store.data.bloqueos.filter((b) => b.date === day);
  const live = ofDay.filter((c) => c.status !== 'Cancelada');
  const nCancelled = groups.filter((g) => g.status === 'Cancelada').length;

  pane.innerHTML = `
    ${requestsHTML()}
    <div class="ag-daynav card soft-card">
      <button class="btn btn-icon ag-daynav__arrow" data-day="-1" aria-label="${escapeHtml(t('prev_day'))}"><i class="ti ti-chevron-left"></i></button>
      <label class="ag-daynav__label">
        <strong>${escapeHtml(dayName(day))} <i class="ti ti-calendar-event"></i></strong>
        <small>${escapeHtml(dateLabel(day, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }))}</small>
        <input type="date" id="agDate" value="${day}" aria-label="${escapeHtml(t('date'))}" />
      </label>
      <button class="btn btn-icon ag-daynav__arrow" data-day="1" aria-label="${escapeHtml(t('next_day'))}"><i class="ti ti-chevron-right"></i></button>
    </div>
    ${day !== today ? `<button class="btn btn-link ag-today" data-day="today">${escapeHtml(t('go_today'))}</button>` : ''}

    <div class="ag-stats">
      <div class="card soft-card ag-stat"><div class="ag-stat__num">${live.length}</div><div class="ag-stat__lbl">${escapeHtml(t('ag_dogs'))}</div></div>
      <div class="card soft-card ag-stat"><div class="ag-stat__num ag-stat__num--pend">${live.filter((c) => c.status === 'Pendiente').length}</div><div class="ag-stat__lbl">${escapeHtml(t('cs_Pendiente'))}</div></div>
      <div class="card soft-card ag-stat"><div class="ag-stat__num ag-stat__num--done">${live.filter((c) => c.status === 'Atendida').length}</div><div class="ag-stat__lbl">${escapeHtml(t('cs_Atendida'))}</div></div>
    </div>

    ${day === today ? liveVisitsHTML() : ''}

    <div class="seg seg--sm">
      <button class="seg__btn ${mode === 'list' ? 'is-active' : ''}" data-mode="list"><i class="ti ti-list"></i> ${escapeHtml(t('ag_list'))}</button>
      <button class="seg__btn ${mode === 'timeline' ? 'is-active' : ''}" data-mode="timeline"><i class="ti ti-layout-columns"></i> ${escapeHtml(t('ag_timeline'))}</button>
    </div>

    ${mode === 'list' ? listHTML(groups, blocks) : timelineHTML(ofDay, blocks)}

    ${nCancelled ? `<button class="btn btn-link ag-today" data-toggle-cancelled>${escapeHtml(showCancelled ? t('hide_cancelled') : t('show_cancelled', { n: nCancelled }))}</button>` : ''}
  `;
  wireAgenda(pane);
}

// ---- requests waiting for the owner (any day from today on) ----
function requestsHTML() {
  const groups = groupsOf(store.pendingCitas())
    .filter((g) => g.status === 'Pendiente')
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  if (!groups.length) return '';
  return `
    <div class="ag-requests">
      <div class="ag-requests__head"><i class="ti ti-bell-ringing"></i> ${escapeHtml(t('requests_title'))} <span class="ag-requests__count">${groups.length}</span></div>
      ${groups.map((g) => `
        <button class="ag-request" data-go="${escapeHtml(g.codigo)}" data-go-date="${g.date}">
          <span class="ag-request__when">${escapeHtml(dateLabel(g.date))} · ${escapeHtml(fmtTime(g.time))}</span>
          <span class="ag-request__who">${escapeHtml(g.first.contactName || '—')} — ${escapeHtml(g.live.map((c) => c.dogName).join(', '))}</span>
          <i class="ti ti-chevron-right"></i>
        </button>`).join('')}
    </div>`;
}

// ---- dogs in the shop right now (walk-ins and checked-in appointments) ----
function liveVisitsHTML() {
  const items = activeVisits();
  if (!items.length) return '';
  return `
    <div class="visit-live-wrap">
      <div class="visit-live__head"><i class="ti ti-dog"></i> ${escapeHtml(t('in_shop_now'))}</div>
      ${items.map((v) => {
        const dog = store.getDog(v.dogId);
        if (!dog) return '';
        return `
          <div class="upcoming-item">
            <div class="upcoming-item__info" data-dog="${escapeHtml(dog.id)}">
              <div class="upcoming-item__name">${escapeHtml(dog.name)}</div>
              <div class="upcoming-item__date"><i class="ti ti-login-2"></i> ${escapeHtml(fmtTime(v.time))} · ${escapeHtml(serviceLabels(v).join(', ') || '—')}</div>
            </div>
            <div class="upcoming-item__actions">
              <button class="btn btn-sm btn-checkout" data-checkout="${escapeHtml(v.id)}"><i class="ti ti-logout-2"></i> ${escapeHtml(t('mark_departure'))}</button>
            </div>
          </div>`;
      }).join('')}
    </div>`;
}
function wireLive(root) {
  $$('[data-checkout]', root).forEach((b) => b.onclick = () => {
    const v = store.data.appointments.find((a) => a.id === b.getAttribute('data-checkout'));
    if (v) markDeparture(v, renderAgenda);
  });
  $$('.upcoming-item__info[data-dog]', root).forEach((el) => el.onclick = () => openDogProfile(el.getAttribute('data-dog')));
}

// ---- list view ----
function listHTML(groups, blocks) {
  const items = [
    ...groups.filter((g) => showCancelled || g.status !== 'Cancelada').map((g) => ({ kind: 'g', time: g.time, g })),
    ...blocks.map((b) => ({ kind: 'b', time: b.start, b })),
  ].sort((a, b) => a.time.localeCompare(b.time));

  if (!items.length) {
    return `<div class="empty-state empty-state--sm"><i class="ti ti-calendar-off"></i><p>${escapeHtml(t('ag_empty'))}</p></div>`;
  }
  return `<div class="ag-list card soft-card">${items.map((it) => (it.kind === 'b' ? blockRow(it.b) : groupCard(it.g))).join('')}</div>`;
}

function blockRow(b) {
  const where = b.station === 'bano' ? t('st_bath') : b.station === 'corte' ? t('st_cut') : t('st_both');
  return `
    <div class="ag-block">
      <span class="ag-bar ag-bar--block"></span>
      <span class="ag-time">${escapeHtml(fmtTime(b.start))}</span>
      <div class="ag-main">
        <div class="ag-name"><i class="ti ti-lock"></i> ${escapeHtml(b.reason || t('blocked'))}</div>
        <div class="ag-sub">${escapeHtml(span(b.start, b.end))} · ${escapeHtml(where)}</div>
      </div>
      <button class="btn btn-sm btn-icon text-danger" data-del-block="${escapeHtml(b.id)}" aria-label="${escapeHtml(t('delete'))}"><i class="ti ti-trash"></i></button>
    </div>`;
}

function groupCard(g) {
  const c0 = g.first;
  const open = openCode === g.codigo;
  const dogs = g.items.map((c) => `${c.dogName}${c.services.length ? ` (${c.services.map(svcName).join(', ')})` : ''}`).join(' · ');
  return `
    <div class="ag-item ag-item--${statusClass(g.status)} ${open ? 'is-open' : ''}" data-group="${escapeHtml(g.codigo)}">
      <button class="ag-item__head" data-toggle="${escapeHtml(g.codigo)}" aria-expanded="${open}">
        <span class="ag-bar"></span>
        <span class="ag-time">${escapeHtml(fmtTime(g.time))}</span>
        <span class="ag-main">
          <span class="ag-name">${escapeHtml(c0.contactName || c0.dogName)}</span>
          <span class="ag-sub">${escapeHtml(dogs)}</span>
          <span class="ag-chips">
            <span class="ag-chip ag-chip--${statusClass(g.status)}">${escapeHtml(statusName(g.status))}</span>
            ${c0.origin === 'Web' ? `<span class="ag-chip ag-chip--web"><i class="ti ti-world"></i> ${escapeHtml(t('origin_web'))}</span>` : ''}
          </span>
        </span>
        <i class="ti ti-chevron-down ag-item__chev"></i>
      </button>
      ${open ? groupBody(g) : ''}
    </div>`;
}

function groupBody(g) {
  const c0 = g.first;
  const today = todayISO();
  const pending = g.items.some((c) => c.status === 'Pendiente');
  const active = g.items.some((c) => ACTIVE.includes(c.status));
  const dogRows = g.items.map((c) => {
    const times = [
      c.bathMin > 0 ? `${t('st_bath')} ${span(c.time, bathEnd(c))}` : '',
      c.cutMin > 0 && c.cutTime ? `${t('st_cut')} ${span(c.cutTime, cutEnd(c))}` : '',
    ].filter(Boolean).join(' · ');
    const canCheckIn = ACTIVE.includes(c.status) && c.date === today && !c.visitId;
    return `
      <div class="ag-dog ${c.status === 'Cancelada' ? 'is-cancelled' : ''}">
        <div class="ag-dog__top">
          <span class="ag-dog__name" ${c.dogId ? `data-dog="${escapeHtml(c.dogId)}"` : ''}>${escapeHtml(c.dogName)}${c.dogId ? ' <i class="ti ti-external-link"></i>' : ''}</span>
          <span class="ag-dog__meta">${escapeHtml([sizeName(c.size), c.breed].filter(Boolean).join(' · '))}</span>
          ${c.status === 'Cancelada' ? `<span class="ag-chip ag-chip--canc">${escapeHtml(statusName('Cancelada'))}</span>` : ''}
          ${c.status === 'Atendida' ? `<span class="ag-chip ag-chip--done"><i class="ti ti-check"></i> ${escapeHtml(statusName('Atendida'))}</span>` : ''}
        </div>
        <div class="ag-dog__times"><i class="ti ti-clock"></i> ${escapeHtml(times || '—')}</div>
        <div class="tl-services">${c.services.map((s) => `<span class="tl-tag">${escapeHtml(svcName(s))}</span>`).join('')}</div>
        <div class="ag-dog__actions">
          ${canCheckIn ? `<button class="btn btn-sm btn-checkout" data-checkin="${escapeHtml(c.id)}"><i class="ti ti-login-2"></i> ${escapeHtml(t('check_in'))}</button>` : ''}
          <button class="btn btn-sm btn-icon btn-outline-primary" data-edit-cita="${escapeHtml(c.id)}" aria-label="${escapeHtml(t('edit'))}"><i class="ti ti-pencil"></i></button>
          <button class="btn btn-sm btn-icon text-danger" data-del-cita="${escapeHtml(c.id)}" aria-label="${escapeHtml(t('delete'))}"><i class="ti ti-trash"></i></button>
        </div>
      </div>`;
  }).join('');

  return `
    <div class="ag-item__body">
      <div class="ag-info">
        ${c0.phone ? `<span><i class="ti ti-phone"></i> ${escapeHtml(c0.phone)}</span>` : ''}
        <span><i class="ti ti-hash"></i> ${escapeHtml(g.codigo)}</span>
        ${c0.origin === 'Web' && c0.createdAt ? `<span><i class="ti ti-world"></i> ${escapeHtml(t('requested_on', { when: new Date(c0.createdAt).toLocaleString(locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }))}</span>` : ''}
      </div>
      ${c0.notes ? `<div class="ag-notes"><i class="ti ti-message"></i> ${escapeHtml(c0.notes)}</div>` : ''}
      ${dogRows}
      <div class="ag-actions">
        ${pending ? `<button class="btn btn-success" data-confirm-group="${escapeHtml(g.codigo)}"><i class="ti ti-check"></i> ${escapeHtml(t('confirm_booking'))}</button>` : ''}
        ${c0.phone ? `<button class="btn btn-sms" data-text-group="${escapeHtml(g.codigo)}"><i class="ti ti-message"></i> ${escapeHtml(t('text_client'))}</button>` : ''}
        ${c0.phone ? `<a class="btn btn-outline-secondary" href="${escapeHtml(telLink(c0.phone))}"><i class="ti ti-phone"></i> ${escapeHtml(t('call'))}</a>` : ''}
        ${active ? `<button class="btn btn-outline-danger" data-cancel-group="${escapeHtml(g.codigo)}"><i class="ti ti-x"></i> ${escapeHtml(t('cancel_booking'))}</button>` : ''}
      </div>
    </div>`;
}

// ---- timeline view: one column per station ----
const PX = 1.1; // pixels per minute
function timelineHTML(ofDay, blocks) {
  const r = rules();
  let start = toMin(r.open);
  let end = toMin(r.close);
  ofDay.filter((c) => c.status !== 'Cancelada').forEach((c) => {
    start = Math.min(start, toMin(c.time));
    end = Math.max(end, toMin(c.time) + c.bathMin, c.cutTime ? toMin(c.cutTime) + c.cutMin : 0);
  });
  start = Math.floor(start / 60) * 60;
  end = Math.ceil(end / 60) * 60;
  const y = (m) => Math.round((m - start) * PX);

  const hours = [];
  for (let m = start; m <= end; m += 60) {
    hours.push(`<div class="tl2__hour" style="top:${y(m)}px"><span>${escapeHtml(fmtTime(toHHMM(m)).replace(':00', ''))}</span></div>`);
  }
  const blockEl = (b, a0, a1) => `
    <div class="tl2__ev tl2__ev--block" style="top:${y(a0)}px;height:${Math.max(14, y(a1) - y(a0))}px">
      <span><i class="ti ti-lock"></i> ${escapeHtml(b.reason || t('blocked'))}</span></div>`;
  const citaEl = (c, a0, len, what) => `
    <button class="tl2__ev tl2__ev--${statusClass(c.status)}" data-go="${escapeHtml(c.codigo)}" style="top:${y(a0)}px;height:${Math.max(18, Math.round(len * PX))}px">
      <strong>${escapeHtml(c.dogName)}</strong><span>${escapeHtml(fmtTime(toHHMM(a0)))} · ${escapeHtml(what)}</span></button>`;

  const bath = [];
  const cut = [];
  blocks.forEach((b) => {
    if (b.station !== 'corte') bath.push(blockEl(b, toMin(b.start), toMin(b.end)));
    if (b.station !== 'bano') cut.push(blockEl(b, toMin(b.start), toMin(b.end)));
  });
  ofDay.filter((c) => c.status !== 'Cancelada').forEach((c) => {
    if (c.bathMin > 0) bath.push(citaEl(c, toMin(c.time), c.bathMin, `${c.bathMin} min`));
    if (c.cutMin > 0 && c.cutTime) cut.push(citaEl(c, toMin(c.cutTime), c.cutMin, `${c.cutMin} min`));
  });

  return `
    <div class="tl2 card soft-card">
      <div class="tl2__heads"><span></span><strong>${escapeHtml(t('st_bath'))}</strong><strong>${escapeHtml(t('st_cut'))}</strong></div>
      <div class="tl2__grid" style="height:${y(end) + 8}px">
        ${hours.join('')}
        <div class="tl2__col tl2__col--bath">${bath.join('')}</div>
        <div class="tl2__col tl2__col--cut">${cut.join('')}</div>
      </div>
    </div>`;
}

// ---------------- events ----------------
function wireAgenda(pane) {
  wireLive(pane);
  $$('[data-day]', pane).forEach((b) => b.onclick = () => {
    const v = b.getAttribute('data-day');
    day = v === 'today' ? todayISO() : addDays(day, Number(v));
    openCode = null;
    renderAgenda();
  });
  const dateInput = $('#agDate', pane);
  dateInput.onchange = () => { if (dateInput.value) { day = dateInput.value; openCode = null; renderAgenda(); } };
  // The whole label opens the picker (showPicker where the browser has it).
  dateInput.parentElement.onclick = (e) => {
    if (e.target === dateInput) return;
    e.preventDefault();
    try { dateInput.showPicker(); } catch (err) { dateInput.focus(); }
  };
  $$('[data-mode]', pane).forEach((b) => b.onclick = () => { mode = b.getAttribute('data-mode'); renderAgenda(); });
  $$('[data-toggle]', pane).forEach((b) => b.onclick = () => {
    const code = b.getAttribute('data-toggle');
    openCode = openCode === code ? null : code;
    renderAgenda();
  });
  $$('[data-go]', pane).forEach((b) => b.onclick = () => {
    const code = b.getAttribute('data-go');
    const c = store.citasByCode(code)[0];
    if (!c) return;
    day = c.date; mode = 'list'; openCode = code;
    if (c.status === 'Cancelada') showCancelled = true;
    renderAgenda();
    const el = $(`[data-group="${CSS.escape(code)}"]`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  const tc = $('[data-toggle-cancelled]', pane);
  if (tc) tc.onclick = () => { showCancelled = !showCancelled; renderAgenda(); };

  $$('[data-del-block]', pane).forEach((b) => b.onclick = async () => {
    if (!(await confirmDialog(t('confirm_delete_block')))) return;
    try { await store.deleteBloqueo(b.getAttribute('data-del-block')); toast(t('deleted')); renderAgenda(); } catch (e) { /* toasted */ }
  });
  $$('[data-confirm-group]', pane).forEach((b) => b.onclick = () => confirmGroup(b.getAttribute('data-confirm-group')));
  $$('[data-cancel-group]', pane).forEach((b) => b.onclick = () => cancelGroup(b.getAttribute('data-cancel-group')));
  $$('[data-text-group]', pane).forEach((b) => b.onclick = () => textGroup(b.getAttribute('data-text-group')));
  $$('[data-checkin]', pane).forEach((b) => b.onclick = () => openCheckIn(b.getAttribute('data-checkin')));
  $$('[data-edit-cita]', pane).forEach((b) => b.onclick = () => openCitaForm(b.getAttribute('data-edit-cita')));
  $$('[data-del-cita]', pane).forEach((b) => b.onclick = async () => {
    if (!(await confirmDialog(t('confirm_delete_cita')))) return;
    try { await store.deleteCita(b.getAttribute('data-del-cita')); toast(t('deleted')); renderAgenda(); } catch (e) { /* toasted */ }
  });
  $$('.ag-dog__name[data-dog]', pane).forEach((el) => el.onclick = () => openDogProfile(el.getAttribute('data-dog')));
}

/** Wired once from app.js: the Agenda | History switch. */
export function initAgenda() {
  $$('[data-agenda-tab]').forEach((b) => b.onclick = () => { tab = b.getAttribute('data-agenda-tab'); renderAgenda(); });
}

// ---------------- messages to the customer (English, like the website) ----------------
function groupWords(items) {
  const c0 = items[0];
  const first = (c0.contactName || '').split(' ')[0] || 'there';
  const dogs = items.map((c) => c.dogName).join(' & ');
  return { first, dogs, when: `${msgDate(c0.date)} at ${fmtTime(items[0].time)}` };
}
function sendText(phone, body) {
  if (!phone) return;
  window.location.href = smsLink(phone, body);
}
const MSG = {
  confirmed: (w, code) => `Hi ${w.first}! Your appointment for ${w.dogs} at ${SHOP} is confirmed for ${w.when}. See you then! (Booking code ${code})`,
  cancelled: (w) => `Hi ${w.first}, this is ${SHOP}. We're sorry, we can't take ${w.dogs} on ${w.when}. Reply to this message and we'll find you another time.`,
  pending: (w) => `Hi ${w.first}! This is ${SHOP} about your request for ${w.dogs} on ${w.when}.`,
  reminder: (w) => `Hi ${w.first}! Reminder from ${SHOP}: ${w.dogs} is booked for ${w.when}. See you soon!`,
};

async function confirmGroup(code) {
  const items = store.citasByCode(code);
  const ids = items.filter((c) => c.status === 'Pendiente').map((c) => c.id);
  if (!ids.length) return;
  try { await store.setCitasStatus(ids, 'Confirmada'); } catch (e) { return; }
  toast(t('booking_confirmed'));
  renderAgenda();
  const phone = items[0].phone;
  if (phone && await confirmDialog(t('ask_text_confirm', { name: items[0].contactName || '' }), {
    title: t('text_client'), confirmText: t('send_text'), confirmClass: 'btn-primary',
  })) sendText(phone, MSG.confirmed(groupWords(items.filter((c) => c.status !== 'Cancelada')), code));
}

async function cancelGroup(code) {
  const items = store.citasByCode(code);
  const ids = items.filter((c) => ACTIVE.includes(c.status)).map((c) => c.id);
  if (!ids.length) return;
  const ok = await confirmDialog(t('confirm_cancel_booking', { name: items[0].contactName || items[0].dogName }), {
    title: t('cancel_booking'), confirmText: t('cancel_booking'), confirmClass: 'btn-danger',
  });
  if (!ok) return;
  const words = groupWords(items.filter((c) => ids.includes(c.id)));
  try { await store.setCitasStatus(ids, 'Cancelada'); } catch (e) { return; }
  toast(t('booking_cancelled'));
  renderAgenda();
  const phone = items[0].phone;
  if (phone && await confirmDialog(t('ask_text_cancel'), {
    title: t('text_client'), confirmText: t('send_text'), confirmClass: 'btn-primary',
  })) sendText(phone, MSG.cancelled(words));
}

function textGroup(code) {
  const items = store.citasByCode(code).filter((c) => c.status !== 'Cancelada');
  const all = store.citasByCode(code);
  if (!all.length) return;
  const w = groupWords(items.length ? items : all);
  const pending = items.some((c) => c.status === 'Pendiente');
  sendText(all[0].phone, pending ? MSG.pending(w) : MSG.reminder(w));
}

// ---------------- "+" button: what to add ----------------
export async function openAgendaNew() {
  const choices = [{ value: 'walkin', label: t('new_walkin') }];
  if (store.bookingsReady()) {
    choices.unshift({ value: 'cita', label: t('new_cita') });
    choices.push({ value: 'block', label: t('block_time') });
  }
  const pick = await chooseDialog(t('add'), choices);
  if (pick === 'cita') openCitaForm(null);
  else if (pick === 'block') openBlockForm();
  else if (pick === 'walkin') openVisitForm(null, () => { tab = 'day'; renderAgenda(); });
}

// ---------------- block time ----------------
function openBlockForm() {
  const r = rules();
  openModal({
    title: t('block_time'),
    bodyHTML: `
      <p class="text-muted small mt-0">${escapeHtml(t('block_desc'))}</p>
      <div class="field">
        <label class="form-label">${escapeHtml(t('date'))}</label>
        <input id="bDate" type="date" class="form-control" value="${day}" />
      </div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('from'))}</label><input id="bFrom" type="time" class="form-control" value="${r.open}" step="300" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('to'))}</label><input id="bTo" type="time" class="form-control" value="${r.close}" step="300" /></div>
      </div>
      <button type="button" class="btn btn-link p-0 mb-3" id="bAllDay">${escapeHtml(t('all_day'))}</button>
      <div class="field">
        <label class="form-label">${escapeHtml(t('station'))}</label>
        <select id="bStation" class="form-select">
          <option value="ambas">${escapeHtml(t('st_both'))}</option>
          <option value="bano">${escapeHtml(t('st_bath'))}</option>
          <option value="corte">${escapeHtml(t('st_cut'))}</option>
        </select>
      </div>
      <div class="field">
        <label class="form-label">${escapeHtml(t('reason'))} <span class="text-muted">(${escapeHtml(t('optional'))})</span></label>
        <input id="bReason" class="form-control" maxlength="200" placeholder="${escapeHtml(t('reason_ph'))}" />
      </div>`,
    footHTML: `
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-primary" data-act="save">${escapeHtml(t('save'))}</button>`,
    onMount(body, foot) {
      $('#bAllDay', body).onclick = () => { $('#bFrom', body).value = r.open; $('#bTo', body).value = r.close; };
      foot.querySelector('[data-act="cancel"]').onclick = closeModal;
      const save = foot.querySelector('[data-act="save"]');
      save.onclick = async () => {
        const b = {
          id: store.uid('blq'),
          date: $('#bDate', body).value,
          start: $('#bFrom', body).value,
          end: $('#bTo', body).value,
          station: $('#bStation', body).value,
          reason: $('#bReason', body).value.trim(),
        };
        if (!b.date || !b.start || !b.end || toMin(b.end) <= toMin(b.start)) { toast(t('block_invalid')); return; }
        save.disabled = true;
        try {
          await store.upsertBloqueo(b);
          closeModal(); toast(t('saved'));
          day = b.date; tab = 'day'; renderAgenda();
        } catch (e) { save.disabled = false; }
      };
    },
  });
}

// ---------------- new / edit appointment ----------------
/**
 * One dog per appointment. For a web booking with several dogs, each dog is
 * edited on its own (they share the booking code).
 */
export function openCitaForm(id) {
  const editing = id ? store.getCita(id) : null;
  const cfg = config();
  const st = {
    dogId: editing ? editing.dogId : '',
    clientId: editing ? editing.clientId : '',
    size: editing ? editing.size : 'M',
    services: editing ? editing.services.slice() : [],
    bathMin: editing ? editing.bathMin : 0,
    cutMin: editing ? editing.cutMin : 0,
    // Editing keeps the saved minutes (maybe adjusted for a big dog) until the
    // owner changes the size or the services.
    minutesTouched: !!editing,
    cutTouched: !!editing,
  };

  const dogs = store.approvedDogs().slice().sort((a, b) => a.name.localeCompare(b.name));
  const sizes = cfg.sizes && cfg.sizes.length ? cfg.sizes : [{ id: 'S' }, { id: 'M' }, { id: 'L' }];

  openModal({
    title: editing ? t('cita_edit') : t('new_cita'),
    bodyHTML: `
      ${editing ? '' : `
      <div class="field">
        <label class="form-label">${escapeHtml(t('find_dog'))} <span class="text-muted">(${escapeHtml(t('optional'))})</span></label>
        <div class="dog-combo">
          <span class="input-icon-addon dog-combo__ico"><i class="ti ti-search"></i></span>
          <input type="text" id="aDogSearch" class="form-control dog-combo__input" placeholder="${escapeHtml(t('choose_dog'))}" autocomplete="off" />
          <div class="dog-combo__list d-none" id="aDogList"></div>
        </div>
      </div>`}
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('dog'))}</label><input id="aDog" class="form-control" maxlength="50" value="${escapeHtml(editing ? editing.dogName : '')}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('breed'))}</label><input id="aBreed" class="form-control" maxlength="50" value="${escapeHtml(editing ? editing.breed : '')}" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('owner'))}</label><input id="aOwner" class="form-control" maxlength="100" value="${escapeHtml(editing ? editing.contactName : '')}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('phone'))}</label><input id="aPhone" class="form-control" type="tel" inputmode="tel" maxlength="20" value="${escapeHtml(editing ? editing.phone : '')}" /></div>
      </div>

      <label class="form-label">${escapeHtml(t('size'))}</label>
      <div class="ag-pills mb-3" id="aSizes">
        ${sizes.map((s) => `<button type="button" class="ag-pill" data-size="${escapeHtml(s.id)}">${escapeHtml(sizeName(s.id))}</button>`).join('')}
      </div>

      <label class="form-label">${escapeHtml(t('services'))}</label>
      <div class="ag-pills mb-3" id="aSvcs">
        ${(cfg.services || []).map((s) => `<button type="button" class="ag-pill" data-svc="${escapeHtml(s.id)}">${escapeHtml(svcName(s.id))}</button>`).join('')}
      </div>

      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('bath_min'))}</label><input id="aBathMin" class="form-control" type="number" min="0" max="720" step="5" inputmode="numeric" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('cut_min'))}</label><input id="aCutMin" class="form-control" type="number" min="0" max="720" step="5" inputmode="numeric" /></div>
      </div>
      <p class="text-muted small ag-hint">${escapeHtml(t('minutes_hint'))}</p>

      <div class="field">
        <label class="form-label">${escapeHtml(t('date'))}</label>
        <input id="aDate" type="date" class="form-control" value="${editing ? editing.date : day}" />
      </div>
      <label class="form-label">${escapeHtml(t('free_times'))}</label>
      <div class="ag-pills ag-pills--times mb-2" id="aTimes"></div>
      <div class="form-row">
        <div class="field"><label class="form-label">${escapeHtml(t('dropoff_time'))}</label><input id="aTime" type="time" class="form-control" step="300" value="${editing ? editing.time : ''}" /></div>
        <div class="field" id="aCutWrap"><label class="form-label">${escapeHtml(t('cut_start'))}</label><input id="aCut" type="time" class="form-control" step="300" value="${editing ? editing.cutTime : ''}" /></div>
      </div>
      <div id="aPlan" class="ag-plan"></div>

      ${editing ? `
      <div class="field">
        <label class="form-label">${escapeHtml(t('status'))}</label>
        <select id="aStatus" class="form-select">
          ${['Pendiente', 'Confirmada', 'Atendida', 'Cancelada'].map((s) => `<option value="${s}" ${editing.status === s ? 'selected' : ''}>${escapeHtml(statusName(s))}</option>`).join('')}
        </select>
      </div>` : ''}
      <div class="field">
        <label class="form-label">${escapeHtml(t('notes'))}</label>
        <textarea id="aNotes" class="form-control" rows="2" maxlength="500">${escapeHtml(editing ? editing.notes : '')}</textarea>
      </div>`,
    footHTML: `
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-primary" data-act="save">${escapeHtml(t('save'))}</button>`,
    onMount(body, foot) {
      const bathIn = $('#aBathMin', body);
      const cutIn = $('#aCutMin', body);
      const dateIn = $('#aDate', body);
      const timeIn = $('#aTime', body);
      const cutTimeIn = $('#aCut', body);

      const dur = () => ({ bath: Math.max(0, Number(bathIn.value) || 0), cut: Math.max(0, Number(cutIn.value) || 0) });

      function paintPills() {
        $$('[data-size]', body).forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-size') === st.size)));
        $$('[data-svc]', body).forEach((b) => b.setAttribute('aria-pressed', String(st.services.includes(b.getAttribute('data-svc')))));
      }
      function recomputeMinutes() {
        if (st.minutesTouched) return;
        const d = durations(cfg, st.size, st.services);
        bathIn.value = d.bath;
        cutIn.value = d.cut;
      }
      function paintTimes() {
        let free = freeStarts(dateIn.value, dur(), store.data.citas, store.data.bloqueos, rules(), editing ? editing.id : null);
        // today: only suggest times that haven't passed (she can still type one)
        if (dateIn.value === todayISO()) free = free.filter((h) => toMin(h) >= toMin(nowTime()));
        const box = $('#aTimes', body);
        box.innerHTML = free.length
          ? free.map((h) => `<button type="button" class="ag-pill" data-time="${h}" aria-pressed="${h === timeIn.value}">${escapeHtml(fmtTime(h))}</button>`).join('')
          : `<span class="text-muted small">${escapeHtml(dur().bath + dur().cut ? t('no_free_times') : t('pick_services_first'))}</span>`;
        $$('[data-time]', box).forEach((b) => b.onclick = () => {
          timeIn.value = b.getAttribute('data-time');
          st.cutTouched = false;
          paintTimes(); paintPlan();
        });
      }
      function paintPlan() {
        // any change re-arms the "taken time" check on Save
        if (st.overlapOk) {
          st.overlapOk = false;
          const btn = foot.querySelector('[data-act="save"]');
          btn.textContent = t('save');
          btn.classList.replace('btn-warning', 'btn-primary');
        }
        const d = dur();
        $('#aCutWrap', body).classList.toggle('d-none', !(d.cut > 0));
        const out = $('#aPlan', body);
        if (!timeIn.value || !(d.bath + d.cut)) { out.innerHTML = ''; return; }
        const p = planManual(dateIn.value, timeIn.value, d, store.data.citas, store.data.bloqueos, rules(), editing ? editing.id : null);
        if (d.cut > 0 && !st.cutTouched) cutTimeIn.value = toHHMM(p.cutStart);
        const lines = [];
        if (d.bath > 0) lines.push(`${t('st_bath')}: ${span(timeIn.value, toHHMM(p.bathEnd))}`);
        if (d.cut > 0 && cutTimeIn.value) lines.push(`${t('st_cut')}: ${span(cutTimeIn.value, toHHMM(toMin(cutTimeIn.value) + d.cut))}`);
        const cutEarly = d.cut > 0 && cutTimeIn.value && toMin(cutTimeIn.value) < p.bathEnd;
        out.innerHTML = `
          <div><i class="ti ti-clock"></i> ${escapeHtml(lines.join(' · '))}</div>
          ${!p.fits ? `<div class="ag-plan__warn"><i class="ti ti-alert-triangle"></i> ${escapeHtml(t('overlap_warn'))}</div>` : ''}
          ${cutEarly ? `<div class="ag-plan__warn"><i class="ti ti-alert-triangle"></i> ${escapeHtml(t('cut_before_bath'))}</div>` : ''}`;
      }
      const refresh = () => { paintPills(); paintTimes(); paintPlan(); };

      if (editing) { bathIn.value = st.bathMin; cutIn.value = st.cutMin; } else recomputeMinutes();
      refresh();

      $$('[data-size]', body).forEach((b) => b.onclick = () => {
        st.size = b.getAttribute('data-size'); st.minutesTouched = false; st.cutTouched = false;
        recomputeMinutes(); refresh();
      });
      $$('[data-svc]', body).forEach((b) => b.onclick = () => {
        const sid = b.getAttribute('data-svc');
        if (st.services.includes(sid)) {
          // removing a service also removes the ones that need it (no haircut without bath)
          const drop = new Set([sid]);
          (cfg.services || []).forEach((s) => { if ((s.requires || []).includes(sid)) drop.add(s.id); });
          st.services = st.services.filter((x) => !drop.has(x));
        } else {
          st.services = withRequired(cfg, [...st.services, sid]);
        }
        st.minutesTouched = false; st.cutTouched = false;
        recomputeMinutes(); refresh();
      });
      [bathIn, cutIn].forEach((el) => el.oninput = () => { st.minutesTouched = true; st.cutTouched = false; paintTimes(); paintPlan(); });
      dateIn.onchange = () => { st.cutTouched = false; paintTimes(); paintPlan(); };
      timeIn.oninput = () => { st.cutTouched = false; paintTimes(); paintPlan(); };
      cutTimeIn.oninput = () => { st.cutTouched = true; paintPlan(); };

      // optional: pick a dog the shop already has → fills the rest
      const search = $('#aDogSearch', body);
      if (search) {
        const list = $('#aDogList', body);
        const render = () => {
          const q = normText(search.value);
          const hits = dogs.filter((d) => !q || normText(d.name).includes(q)
            || normText(`${d.ownerFirst} ${d.ownerLast}`).includes(q)).slice(0, 40);
          list.innerHTML = hits.length
            ? hits.map((d) => {
                const owner = [d.ownerFirst, d.ownerLast].filter(Boolean).join(' ');
                return `<button type="button" class="dog-combo__opt" data-id="${escapeHtml(d.id)}">
                  <span class="dog-combo__name">${escapeHtml(d.name)}</span>
                  ${owner ? `<span class="dog-combo__owner">${escapeHtml(owner)}</span>` : ''}</button>`;
              }).join('')
            : `<div class="dog-combo__empty">${escapeHtml(t('no_dogs'))}</div>`;
          $$('[data-id]', list).forEach((b) => b.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const d = store.getDog(b.getAttribute('data-id'));
            if (!d) return;
            st.dogId = d.id;
            st.clientId = d.clientId || '';
            search.value = d.name;
            $('#aDog', body).value = d.name;
            $('#aBreed', body).value = d.breed || '';
            $('#aOwner', body).value = [d.ownerFirst, d.ownerLast].filter(Boolean).join(' ');
            $('#aPhone', body).value = fmtPhone(d.phone || '');
            list.classList.add('d-none');
          }));
        };
        const open = () => { render(); list.classList.remove('d-none'); };
        search.addEventListener('focus', open);
        search.addEventListener('input', () => { st.dogId = ''; st.clientId = ''; open(); });
        search.addEventListener('blur', () => setTimeout(() => list.classList.add('d-none'), 150));
      }
      $('#aPhone', body).addEventListener('blur', (e) => { e.target.value = fmtPhone(e.target.value); });

      foot.querySelector('[data-act="cancel"]').onclick = closeModal;
      const save = foot.querySelector('[data-act="save"]');
      save.onclick = async () => {
        const d = dur();
        const dogName = $('#aDog', body).value.trim();
        const time = timeIn.value;
        const date = dateIn.value;
        if (!dogName) { toast(t('required_dog_name')); return; }
        if (!st.services.length) { toast(t('required_services')); return; }
        if (!(d.bath + d.cut)) { toast(t('required_minutes')); return; }
        if (!date || !time) { toast(t('required_time')); return; }

        const p = planManual(date, time, d, store.data.citas, store.data.bloqueos, rules(), editing ? editing.id : null);
        // Taken time: the owner may double-book, but has to tap a second time.
        // (Inline on purpose: a confirm dialog would replace this form.)
        if (!p.fits && !st.overlapOk) {
          st.overlapOk = true;
          save.textContent = t('save_anyway');
          save.classList.replace('btn-primary', 'btn-warning');
          toast(t('overlap_confirm'));
          return;
        }

        const cita = {
          ...(editing || {}),
          id: editing ? editing.id : store.uid('cita'),
          codigo: editing ? editing.codigo : store.newCitaCode(),
          contactName: $('#aOwner', body).value.trim(),
          phone: fmtPhone($('#aPhone', body).value),
          dogName,
          breed: $('#aBreed', body).value.trim(),
          size: st.size,
          services: withRequired(cfg, st.services),
          notes: $('#aNotes', body).value.trim(),
          date,
          time,
          bathMin: d.bath,
          cutMin: d.cut,
          cutTime: d.cut > 0 ? (cutTimeIn.value || toHHMM(p.cutStart)) : '',
          status: editing ? $('#aStatus', body).value : 'Confirmada', // the owner booked it herself
          origin: editing ? editing.origin : 'Manual',
          dogId: st.dogId,
          clientId: st.clientId,
          visitId: editing ? editing.visitId : '',
        };
        save.disabled = true;
        try {
          await store.upsertCita(cita);
          closeModal(); toast(t('saved'));
          day = cita.date; tab = 'day'; mode = 'list'; openCode = cita.codigo;
          renderAgenda();
        } catch (e) { save.disabled = false; }
      };
    },
  });
}

// ---------------- check-in: appointment → visit ----------------
/** Dogs that are probably this appointment's dog (same phone, or same name). */
function candidateDogs(c) {
  if (c.dogId && store.getDog(c.dogId)) return [store.getDog(c.dogId)];
  const name = normText(c.dogName);
  return store.approvedDogs().filter((d) =>
    (c.phone && samePhone(d.phone, c.phone)) || (name && normText(d.name) === name));
}

function openCheckIn(id) {
  const c = store.getCita(id);
  if (!c) return;
  const cands = candidateDogs(c);
  const options = [
    ...cands.map((d, i) => `
      <label class="service-check">
        <input type="radio" name="ciDog" value="${escapeHtml(d.id)}" ${i === 0 ? 'checked' : ''} />
        <span><strong>${escapeHtml(d.name)}</strong> <span class="text-muted small">${escapeHtml([d.breed, [d.ownerFirst, d.ownerLast].filter(Boolean).join(' ')].filter(Boolean).join(' · '))}</span></span>
      </label>`),
    `<label class="service-check">
        <input type="radio" name="ciDog" value="__new" ${cands.length ? '' : 'checked'} />
        <span><i class="ti ti-plus"></i> ${escapeHtml(t('ci_new_dog', { dog: c.dogName }))}</span>
      </label>`,
  ].join('');

  openModal({
    title: t('check_in'),
    bodyHTML: `
      <p class="mt-0">${escapeHtml(t('ci_which_dog', { dog: c.dogName, owner: c.contactName || '—' }))}</p>
      <div class="services-list">${options}</div>
      <p class="text-muted small mt-3 mb-0">${escapeHtml(t('ci_desc'))}</p>`,
    footHTML: `
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-checkout" data-act="go"><i class="ti ti-login-2"></i> ${escapeHtml(t('check_in'))}</button>`,
    onMount(body, foot) {
      foot.querySelector('[data-act="cancel"]').onclick = closeModal;
      const go = foot.querySelector('[data-act="go"]');
      go.onclick = async () => {
        const pick = ($('input[name="ciDog"]:checked', body) || {}).value;
        if (!pick) return;
        go.disabled = true;
        try {
          let dog = pick === '__new' ? null : store.getDog(pick);
          if (!dog) dog = await createDogFromCita(c);
          const services = { full: false };
          c.services.forEach((s) => { services[s] = true; });
          const visit = {
            id: store.uid('visit'),
            dogId: dog.id,
            date: todayISO(),
            time: nowTime(),
            timeOut: '',
            price: dog.price || '',
            employeeId: '',
            services,
            createdAt: todayISO(),
          };
          await store.upsertAppointment(visit);
          await store.upsertCita({ ...c, status: 'Atendida', dogId: dog.id, clientId: dog.clientId || c.clientId, visitId: visit.id });
          closeModal(); toast(t('checked_in', { dog: dog.name }));
          renderAgenda();
        } catch (e) {
          console.error('Check-in failed', e);
          go.disabled = false;
        }
      };
    },
  });
}

/** New dog (and client, if there is contact data) from a web appointment. */
async function createDogFromCita(c) {
  const parts = (c.contactName || '').trim().split(/\s+/).filter(Boolean);
  const first = parts.shift() || '';
  const last = parts.join(' ');
  let client = null;
  if (first || c.phone) client = await store.resolveClient(first, last, c.phone || '');
  const dog = {
    id: store.uid('dog'),
    name: c.dogName,
    breed: c.breed || '', color: '', sex: '', birthday: '',
    clientId: client ? client.id : '',
    ownerFirst: client ? client.firstName : first,
    ownerLast: client ? client.lastName : last,
    phone: client ? client.phone : (c.phone || ''),
    employeeId: '', price: '',
    bladeHead: '', bladeBody: '', combHead: '', combBody: '',
    notes: c.notes || '',
    photos: { list: [], cover: '' },
    vaccines: {}, care: {},
    pending: false, cutRequest: '',
  };
  await store.upsertDog(dog);
  return dog;
}

