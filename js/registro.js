// registro.js — "register your dog" on the customer's own phone.
//
// Opened from the QR code on the entrance tablet. No login: the page can only
// call the two public functions in supabase/registro-qr.sql, one that lists
// the breed / color names already in use and one that adds a dog with
// pending = true. The dog then shows up in "New dogs to review", exactly like
// a registration made on the tablet itself.
import { sb, store } from './store.js';
import { t } from './i18n.js';
import { $, $$, escapeHtml, groupTerms, canonicalFrom } from './utils.js';
import { mountRegisterWizard } from './register-wizard.js';

const host = $('#regRoot');

// Opens in English; the EN / ES switch in the header changes it at any point
// without losing what was typed. The choice is kept for this visit only.
const LANG_KEY = 'sotos_reg_lang';
let lang = 'en';
try { if (sessionStorage.getItem(LANG_KEY) === 'es') lang = 'es'; } catch (e) { /* private mode */ }

let wizard = null;     // the running wizard, or null on the thank-you screen
let thanksName = '';   // whose thank-you is showing, to redraw it in the other language

function applyLang(next) {
  lang = next;
  store.data.settings.language = lang;
  document.documentElement.lang = lang;
  document.title = `${t('k_form_title')} · Soto's Dog Grooming`;
  $$('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  try { sessionStorage.setItem(LANG_KEY, lang); } catch (e) { /* private mode */ }
}

$$('[data-lang]').forEach((b) => {
  b.onclick = () => {
    if (b.dataset.lang === lang) return;
    applyLang(b.dataset.lang);
    if (wizard) wizard.relabel(); else if (thanksName) thanks(thanksName);
  };
});

// Breeds and colors to search. Loaded in the background: if they arrive after
// the breed step is already showing, the customer can still type their own.
let terms = { breed: [], color: [] };
sb.rpc('registro_terminos').then(({ data, error }) => {
  if (error || !data) { console.warn('Could not load breeds', error); return; }
  terms = { breed: groupTerms(data.breed || []), color: groupTerms(data.color || []) };
}, (e) => console.warn('Could not load breeds', e));

function start() {
  thanksName = '';
  wizard = mountRegisterWizard(host, {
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
  wizard = null;
  thanksName = dogName;
  host.innerHTML = `
    <div class="kiosk__screen kiosk-centred kiosk-thanks">
      <div class="kiosk-thanks__ico"><i class="ti ti-circle-check"></i></div>
      <h2 class="kiosk-thanks__title">${escapeHtml(t('k_thanks'))}</h2>
      <p class="kiosk-thanks__sub">${escapeHtml(t('r_thanks_sub', { dog: dogName }))}</p>
      <button class="kiosk-btn" id="rAgain"><i class="ti ti-plus"></i>${escapeHtml(t('r_another'))}</button>
    </div>`;
  $('#rAgain', host).onclick = start;
}

applyLang(lang);
start();
