// registro.js — "register your dog" on the customer's own phone.
//
// Opened from the QR code on the entrance tablet. No login: the page can only
// call the two public functions in supabase/registro-qr.sql, one that lists
// the breed / color names already in use and one that adds a dog with
// pending = true. The dog then shows up in "New dogs to review", exactly like
// a registration made on the tablet itself.
import { sb, store } from './store.js';
import { t } from './i18n.js';
import { $, escapeHtml, groupTerms, canonicalFrom } from './utils.js';
import { mountRegisterWizard } from './register-wizard.js';

// Speak the phone's language (Spanish or English).
const lang = (navigator.language || 'en').toLowerCase().startsWith('es') ? 'es' : 'en';
store.data.settings.language = lang;
document.documentElement.lang = lang;
document.title = `${t('k_form_title')} · Soto's Dog Grooming`;

const host = $('#regRoot');

// Breeds and colors to search. Loaded in the background: if they arrive after
// the breed step is already showing, the customer can still type their own.
let terms = { breed: [], color: [] };
sb.rpc('registro_terminos').then(({ data, error }) => {
  if (error || !data) { console.warn('Could not load breeds', error); return; }
  terms = { breed: groupTerms(data.breed || []), color: groupTerms(data.color || []) };
}, (e) => console.warn('Could not load breeds', e));

function start() {
  mountRegisterWizard(host, {
    terms: (field) => terms[field] || [],
    save: async (reg) => {
      const { error } = await sb.rpc('registro_crear', {
        p: {
          ...reg,
          // Same spelling as the shop already uses, so no duplicate breeds.
          breed: canonicalFrom(terms.breed, reg.breed),
          color: canonicalFrom(terms.color, reg.color),
        },
      });
      if (error) throw error;
    },
    onDone: (reg) => thanks(reg.name),
    onExit: null, // nothing before the first question on a phone
  });
}

function thanks(dogName) {
  host.innerHTML = `
    <div class="kiosk__screen kiosk-centred kiosk-thanks">
      <div class="kiosk-thanks__ico"><i class="ti ti-circle-check"></i></div>
      <h2 class="kiosk-thanks__title">${escapeHtml(t('k_thanks'))}</h2>
      <p class="kiosk-thanks__sub">${escapeHtml(t('r_thanks_sub', { dog: dogName }))}</p>
      <button class="kiosk-btn" id="rAgain"><i class="ti ti-plus"></i>${escapeHtml(t('r_another'))}</button>
    </div>`;
  $('#rAgain', host).onclick = start;
}

start();
