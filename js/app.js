// app.js — bootstrap: auth gate, routing, bottom nav, theme, global event delegation
import { store, sb } from './store.js';
import { applyTranslations, t } from './i18n.js';
import { $, $$, closeModal, isModalOpen, escapeHtml, toast, confirmDialog } from './utils.js';
import {
  renderDogs, initDogFilters, clearFilters, openDogForm,
} from './dogs.js';
import { openEmployeeForm } from './employees.js';
import { renderClients, openClientForm, initClientFilters } from './clients.js';
import { renderSettings, exportBackup, triggerImport, handleImportFile, setLanguage } from './settings.js';
import { openVaccineForm } from './vaccines.js';
import { activeVisits, markDeparture, serviceLabels } from './appointments.js';
import { renderAgenda, initAgenda, openAgendaNew, refreshAgendaIfVisible, updateAgendaBadge } from './agenda.js';
import { fmtTime } from './utils.js';
import { initThemes, applyTheme, resolveTheme } from './themes.js';
import { isKioskOn, enterKiosk, initKiosk } from './kiosk.js';

// Employees is not here on purpose: it lives inside Settings now, and
// renderSettings renders it, so the language switch keeps working for free.
const views = {
  dogs: renderDogs,
  clients: renderClients,
  appointments: renderAgenda, // the Agenda tab (its History sub-tab is the old visits list)
  settings: renderSettings,
};
let currentView = 'dogs';

// ---------------- Routing ----------------
function showView(name) {
  currentView = name;
  $$('.view').forEach((v) => v.classList.toggle('d-none', v.getAttribute('data-view') !== name));
  $$('.bottom-nav__item').forEach((b) => b.classList.toggle('is-active', b.getAttribute('data-nav') === name));
  if (views[name]) views[name]();
  if (name === 'dogs') renderUpcoming();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ---------------- "In the shop now" widget (home) ----------------
// Live walk-in visits (arrived today, not checked out yet) with a quick
// check-out button. Hidden when nobody is currently in the shop.
function renderUpcoming() {
  const wrap = $('#upcomingWrap');
  const list = $('#upcomingList');
  const items = activeVisits();
  if (!items.length) { wrap.classList.add('d-none'); list.innerHTML = ''; return; }
  wrap.classList.remove('d-none');
  list.innerHTML = items.map((v) => {
    const dog = store.getDog(v.dogId);
    if (!dog) return '';
    return `
      <div class="upcoming-item">
        <div class="upcoming-item__info">
          <div class="upcoming-item__name">${escapeHtml(dog.name)}</div>
          <div class="upcoming-item__date"><i class="ti ti-login-2"></i> ${escapeHtml(fmtTime(v.time))} · ${escapeHtml(serviceLabels(v).join(', ') || '—')}</div>
        </div>
        <div class="upcoming-item__actions">
          <button class="btn btn-sm btn-checkout" data-checkout="${escapeHtml(v.id)}"><i class="ti ti-logout-2"></i></button>
        </div>
      </div>`;
  }).join('');
  $$('[data-checkout]', list).forEach((b) => b.onclick = () => {
    const v = store.data.appointments.find((a) => a.id === b.getAttribute('data-checkout'));
    if (v) markDeparture(v, renderUpcoming);
  });
}

// Theme handling lives in themes.js (12+1 swappable themes with its own selector).

// ---------------- Refresh button (Home) ----------------
// Re-fetch the latest data from Supabase and re-render, without a full reload.
async function refreshData() {
  const btn = $('#refreshBtn');
  if (btn) btn.classList.add('is-spinning');
  try {
    await store.init();
    showView(currentView);
    toast(t('refreshed'));
  } catch (e) {
    console.error(e);
    toast(t('load_failed'));
  } finally {
    if (btn) btn.classList.remove('is-spinning');
  }
}
// Full page reload — also pulls the newest app version after a deploy. Session persists.
function fullReload() { location.reload(); }

function wireRefresh() {
  const btn = $('#refreshBtn');
  if (!btn) return;
  let holdTimer = null;
  let held = false;
  const start = () => { held = false; holdTimer = setTimeout(() => { held = true; fullReload(); }, 600); };
  const cancel = () => { clearTimeout(holdTimer); };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', () => { cancel(); if (!held) refreshData(); });
  btn.addEventListener('pointerleave', cancel);
  btn.addEventListener('pointercancel', cancel);
  btn.addEventListener('contextmenu', (e) => e.preventDefault()); // avoid long-press menu
}

// ---------------- Global event wiring ----------------
function wireEvents() {
  // bottom nav
  $$('.bottom-nav__item').forEach((b) => b.onclick = () => showView(b.getAttribute('data-nav')));

  // home refresh button (tap = refresh data, hold = full reload)
  wireRefresh();

  // modal: close button only (backdrop click intentionally does NOT close)
  document.addEventListener('click', (e) => {
    const closer = e.target.closest('[data-action="close-modal"]');
    if (closer) closeModal();
  });
  // ESC closes modal (convenience; backdrop still won't)
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // delegated action buttons across views
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    switch (btn.getAttribute('data-action')) {
      case 'add-dog': openDogForm(); break;
      case 'agenda-new': openAgendaNew(); break;
      case 'add-employee': openEmployeeForm(); break;
      case 'add-client': openClientForm(); break;
      case 'add-vaccine': openVaccineForm(); break;
      case 'clear-filters': clearFilters(); break;
      case 'export-backup': exportBackup(); break;
      case 'import-backup': triggerImport(); break;
      case 'migrate-local': migrateLocal(btn); break;
      case 'backfill-clients': backfillClients(btn); break;
      case 'start-kiosk': startKiosk(); break;
      case 'logout': logout(); break;
    }
  });

  // search + filter inputs (wired once, never inside a render)
  initDogFilters();
  initClientFilters();
  initAgenda();

  // import file input
  $('#importFile').addEventListener('change', (e) => {
    handleImportFile(e.target.files[0], async () => {
      e.target.value = '';
      applyTheme(resolveTheme(store.data.settings.theme));
      applyTranslations();
      showView('settings');
    });
  });

  // language buttons
  $$('.lang-btn').forEach((b) => b.onclick = () => {
    setLanguage(b.getAttribute('data-lang'), () => {
      // refresh dynamic content in current language
      if (views[currentView]) views[currentView]();
      if (currentView === 'dogs') renderUpcoming();
    });
  });
}

// ---------------- Auth ----------------
function showLogin() {
  $('#loginOverlay').classList.remove('d-none');
  $('#appMain').classList.add('d-none');
  document.querySelector('.bottom-nav').classList.add('d-none');
  $('#loginEmail').focus();
}
function hideLogin() {
  $('#loginOverlay').classList.add('d-none');
  $('#appMain').classList.remove('d-none');
  document.querySelector('.bottom-nav').classList.remove('d-none');
}

function wireAuth() {
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('#loginEmail').value.trim();
    const password = $('#loginPassword').value;
    const btn = $('#loginSubmit');
    const errBox = $('#loginError');
    errBox.classList.add('d-none');
    btn.disabled = true; btn.textContent = t('signing_in');
    let error;
    try {
      ({ error } = await sb.auth.signInWithPassword({ email, password }));
    } catch (netErr) {
      error = netErr; // network / config failure (e.g. bad URL, no internet)
    }
    btn.disabled = false; btn.textContent = t('sign_in');
    if (error) {
      console.error('Login failed:', error);
      // show the real reason so problems (e.g. "Email not confirmed") are visible
      errBox.textContent = error.message || t('login_failed');
      errBox.classList.remove('d-none');
      return;
    }
    $('#loginPassword').value = '';
    await bootApp({ fromLogin: true });
  });
}

async function logout() {
  const ok = await confirmDialog(t('confirm_logout'), {
    title: t('logout'), confirmText: t('logout'), confirmClass: 'btn-danger',
  });
  if (!ok) return;
  await sb.auth.signOut();
  location.reload();
}

// ---------------- Kiosk (entrance tablet) ----------------
// Turning it on hides the whole app behind the welcome screen; only the PIN
// brings it back. The flag lives in device settings, so this tablet reopens
// straight into kiosk mode after a reload or a power cycle.
function startKiosk() {
  const input = $('#kioskPinInput');
  const pin = (input ? input.value : '').trim();
  if (!/^\d{4}$/.test(pin)) {
    toast(t('kiosk_pin_invalid'));
    if (input) input.focus();
    return;
  }
  store.setSetting('kioskPin', pin);
  enterKiosk(backFromKiosk);
}

/** The PIN was accepted — show the normal app again. */
function backFromKiosk() {
  showView(currentView);
}

/**
 * Hydrate from Supabase and show the app.
 *
 * `fromLogin` is true when someone just typed the email and password. Whoever
 * does that is staff, so they always land in the system — never in the kiosk,
 * even on the entrance tablet. The kiosk setting is left alone, so the tablet
 * still comes back up as the welcome screen on its next reload.
 */
async function bootApp({ fromLogin = false } = {}) {
  hideLogin();
  try {
    await store.init();
  } catch (e) {
    console.error(e);
    toast(t('load_failed'));
  }
  // surface the logged-in email + the migrate card if a local DB still exists
  const { data: { user } } = await sb.auth.getUser();
  const emailEl = $('#accountEmail');
  if (emailEl && user) emailEl.textContent = user.email || '';
  showView('dogs');
  startBookingsLive();
  // This device is the entrance tablet: cover the app with the welcome screen.
  // Skipped right after a manual sign-in — see the note above.
  if (!fromLogin && isKioskOn()) enterKiosk(backFromKiosk);
}

// ---------------- Online bookings: live updates ----------------
// A request made on sotosdoggrooming.com/book shows up here within a second
// (Supabase Realtime), with a toast and the number on the Agenda tab. When the
// app comes back from the background the bookings are re-read, in case the
// phone dropped the live connection while it slept.
let bookingsLiveStarted = false;
function startBookingsLive() {
  updateAgendaBadge();
  if (bookingsLiveStarted) return;
  bookingsLiveStarted = true;
  store.listenBookings((kind, cita) => {
    if (kind === 'new' && cita) toast(t('new_request', { dog: cita.dogName }));
    refreshAgendaIfVisible();
  });
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || !store.bookingsReady()) return;
    try {
      await store.loadBookings();
      if (!isModalOpen()) refreshAgendaIfVisible(); else updateAgendaBadge();
    } catch (e) { /* offline: keep what we have */ }
  });
}

// ---------------- One-time owner→client migration ----------------
// Turns the owner text already typed on each dog into real client rows, one
// client per owner, and links their dogs. Only offered while some dog is still
// unlinked, so the card disappears once there is nothing left to do.
async function backfillClients(btn) {
  if (!store.needsClientBackfill()) return;
  const label = btn.querySelector('span');
  btn.disabled = true;
  try {
    await store.backfillClients((n, total) => {
      label.textContent = t('backfill_running', { n, total });
    });
    toast(t('backfill_done'));
    showView('settings');
  } catch (e) {
    console.error(e);
    toast(t('backfill_failed'));
    btn.disabled = false;
    label.textContent = t('backfill_btn');
  }
}

// ---------------- One-time local→cloud migration ----------------
async function migrateLocal(btn) {
  if (!store.hasLocalData()) return;
  btn.disabled = true;
  try {
    await store.migrateLocalData((n, total) => {
      btn.querySelector('span').textContent = t('migrating', { n, total });
    });
    toast(t('migrate_done'));
    $('#migrateCard').classList.add('d-none');
    showView('settings');
  } catch (e) {
    console.error(e);
    toast(t('migrate_failed'));
    btn.disabled = false;
    btn.querySelector('span').textContent = t('migrate_btn');
  }
}

// ---------------- Boot ----------------
async function init() {
  initThemes(); // applies saved theme + builds the theme selector
  applyTranslations();
  wireEvents();
  wireAuth();
  initKiosk(backFromKiosk);

  // prefill the kiosk PIN box with the one saved on this device
  const pinInput = $('#kioskPinInput');
  if (pinInput) pinInput.value = store.data.settings.kioskPin || '';

  // register service worker (PWA) — ignored on file:// or unsupported
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {/* offline cache optional */});
    });
  }

  const { data: { session } } = await sb.auth.getSession();
  if (!session) { showLogin(); return; }
  await bootApp();
}

document.addEventListener('DOMContentLoaded', init);
