// finance.js — Finanzas tab.
//
// Income  = the price of every finished visit (appointments table). A dog still
//           being attended (switch ON, no departure yet) is not counted until
//           its visit is closed with the real price.
// Expenses = rows of the `expenses` table, usually recorded by tapping one of
//           the shop's frequent expenses (templates with a photo).
// Profit  = income − expenses for the chosen period.
//
// Periods: today, yesterday, this week (Mon–Sun), this month, or a custom range.
import { store } from './store.js';
import { t, getLang } from './i18n.js';
import {
  $, $$, openModal, closeModal, confirmDialog, toast, escapeHtml, todayISO, fmtTime, readImageResized,
} from './utils.js';
import { openVisitForm, serviceLabels, isLive, parseAmount } from './appointments.js';

// ---------------- state (kept while the app is open) ----------------
const state = {
  period: 'today',          // today | yesterday | week | month | custom
  from: '', to: '',         // custom range (YYYY-MM-DD)
  show: 'all',              // all | income | expense
};

// ---------------- dates ----------------
function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return localISO(d);
}
function localISO(d) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
/** [from, to] (inclusive) for the current period. */
export function periodRange(period = state.period, today = todayISO()) {
  switch (period) {
    case 'yesterday': { const y = addDays(today, -1); return [y, y]; }
    case 'week': {
      const dow = (new Date(today + 'T00:00:00').getDay() + 6) % 7; // Monday = 0
      const mon = addDays(today, -dow);
      return [mon, addDays(mon, 6)];
    }
    case 'month': {
      const [y, m] = today.split('-').map(Number);
      return [`${today.slice(0, 7)}-01`, localISO(new Date(y, m, 0))];
    }
    case 'custom': {
      let a = state.from || today, b = state.to || a;
      if (a > b) [a, b] = [b, a];
      return [a, b];
    }
    default: return [today, today];
  }
}
const locale = () => (getLang() === 'es' ? 'es' : 'en-US');
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1); // "sábado, 19 de…" -> "Sábado, 19 de…"
function dayLabel(iso, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return cap(new Date(iso + 'T00:00:00').toLocaleDateString(locale(), opts));
}
function rangeLabel([a, b]) {
  if (a === b) return dayLabel(a, { weekday: 'long', day: 'numeric', month: 'long' });
  return `${dayLabel(a, { day: 'numeric', month: 'short' })} – ${dayLabel(b, { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

// ---------------- money ----------------
/** 1234.5 -> "$1,234.50"; whole amounts without decimals: "$45". */
export function fmtMoney(n) {
  const v = Math.abs(Number(n) || 0);
  const digits = Number.isInteger(Math.round(v * 100) / 100) ? 0 : 2;
  const s = v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : ''}$${s}`;
}

// ---------------- data for a range ----------------
/** Totals and movements between `from` and `to` (inclusive). */
export function financeSummary(from, to) {
  const inRange = (d) => d && d >= from && d <= to;
  const visits = store.data.appointments.filter((v) => inRange(v.date));
  const done = visits.filter((v) => !isLive(v));
  const live = visits.filter(isLive);
  const expenses = store.data.financeReady ? store.data.expenses.filter((e) => inRange(e.date)) : [];
  const income = done.reduce((s, v) => s + parseAmount(v.price), 0);
  const spent = expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
  return { done, live, expenses, income, spent, profit: income - spent };
}

// ---------------- render ----------------
export function renderFinance() {
  const pane = $('#financePane');
  if (!pane) return;
  const range = periodRange();
  const sum = financeSummary(...range);
  const ready = store.data.financeReady;

  const periods = [['today', 'fin_today'], ['yesterday', 'fin_yesterday'], ['week', 'fin_week'], ['month', 'fin_month'], ['custom', 'fin_range']];

  pane.innerHTML = `
    ${ready ? '' : `
      <div class="fin-setup">
        <i class="ti ti-database-cog"></i>
        <div><b>${escapeHtml(t('fin_setup_title'))}</b><div>${escapeHtml(t('fin_setup_desc'))}</div></div>
      </div>`}

    <div class="fin-periods" role="tablist">
      ${periods.map(([k, key]) => `<button type="button" class="fin-chip ${state.period === k ? 'is-active' : ''}" data-period="${k}" role="tab" aria-selected="${state.period === k}">${escapeHtml(t(key))}</button>`).join('')}
    </div>
    ${state.period === 'custom' ? `
      <div class="form-row fin-range">
        <div class="field"><label class="form-label">${escapeHtml(t('fin_from'))}</label>
          <input type="date" class="form-control" id="finFrom" value="${range[0]}" /></div>
        <div class="field"><label class="form-label">${escapeHtml(t('fin_to'))}</label>
          <input type="date" class="form-control" id="finTo" value="${range[1]}" /></div>
      </div>` : ''}
    <div class="fin-range-label"><i class="ti ti-calendar"></i> ${escapeHtml(rangeLabel(range))}</div>

    <div class="fin-summary">
      <div class="fin-profit ${sum.profit < 0 ? 'is-neg' : ''}">
        <span class="fin-profit__lbl">${escapeHtml(t('fin_profit'))}</span>
        <span class="fin-profit__val">${escapeHtml(fmtMoney(sum.profit))}</span>
      </div>
      <div class="fin-tiles">
        <div class="fin-tile fin-tile--in">
          <span class="fin-tile__lbl"><i class="ti ti-arrow-down-left"></i> ${escapeHtml(t('fin_income'))}</span>
          <span class="fin-tile__val">${escapeHtml(fmtMoney(sum.income))}</span>
          <span class="fin-tile__sub">${escapeHtml(t('fin_visits_n', { n: sum.done.length }))}</span>
        </div>
        <div class="fin-tile fin-tile--out">
          <span class="fin-tile__lbl"><i class="ti ti-arrow-up-right"></i> ${escapeHtml(t('fin_expenses'))}</span>
          <span class="fin-tile__val">${escapeHtml(fmtMoney(sum.spent))}</span>
          <span class="fin-tile__sub">${escapeHtml(t('fin_expenses_n', { n: sum.expenses.length }))}</span>
        </div>
      </div>
      ${sum.live.length ? `<div class="fin-note"><i class="ti ti-scissors"></i> ${escapeHtml(t('fin_live_note', { n: sum.live.length }))}</div>` : ''}
    </div>

    <div class="fin-actions">
      <button type="button" class="btn btn-primary" data-fin="add-visit"><i class="ti ti-dog"></i> ${escapeHtml(t('fin_add_visit'))}</button>
      <button type="button" class="btn btn-outline-danger" data-fin="add-expense" ${ready ? '' : 'disabled'}><i class="ti ti-receipt-2"></i> ${escapeHtml(t('fin_add_expense'))}</button>
    </div>

    <div class="section-title fin-list-title">
      <span>${escapeHtml(t('fin_movements'))}</span>
      <div class="seg seg--xs">
        ${[['all', 'fin_all'], ['income', 'fin_income'], ['expense', 'fin_expenses']].map(([k, key]) =>
          `<button type="button" class="seg__btn ${state.show === k ? 'is-active' : ''}" data-show="${k}">${escapeHtml(t(key))}</button>`).join('')}
      </div>
    </div>
    <div class="fin-list">${movementsHTML(sum)}</div>

    ${ready ? `
      <button type="button" class="btn btn-outline-secondary w-100 fin-manage" data-fin="templates">
        <i class="ti ti-photo-cog"></i> ${escapeHtml(t('fin_manage_templates'))}
      </button>` : ''}`;

  wire(pane);
}

function movementsHTML(sum) {
  const rows = [];
  if (state.show !== 'expense') {
    sum.done.forEach((v) => rows.push({ kind: 'in', date: v.date, time: v.timeOut || v.time || '', v }));
  }
  if (state.show !== 'income') {
    sum.expenses.forEach((e) => rows.push({ kind: 'out', date: e.date, time: (e.createdAt || '').slice(11, 16), e }));
  }
  if (!rows.length) {
    return `<div class="empty-state empty-state--sm"><i class="ti ti-coin-off"></i><p>${escapeHtml(t('fin_empty'))}</p></div>`;
  }
  rows.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (a.time < b.time ? 1 : -1)));

  // grouped by day, newest first, with that day's net
  const days = [];
  rows.forEach((r) => {
    let g = days[days.length - 1];
    if (!g || g.date !== r.date) { g = { date: r.date, rows: [], net: 0 }; days.push(g); }
    g.rows.push(r);
    g.net += r.kind === 'in' ? parseAmount(r.v.price) : -(Number(r.e.amount) || 0);
  });

  return days.map((g) => `
    <div class="fin-day">
      <div class="fin-day__head">
        <span>${escapeHtml(dayLabel(g.date))}</span>
        <span class="${g.net < 0 ? 'text-danger' : 'fin-pos'}">${escapeHtml(fmtMoney(g.net))}</span>
      </div>
      ${g.rows.map((r) => (r.kind === 'in' ? visitRow(r.v) : expenseRow(r.e))).join('')}
    </div>`).join('');
}

function visitRow(v) {
  const dog = store.getDog(v.dogId);
  const emp = v.employeeId ? store.getEmployee(v.employeeId) : null;
  const amount = parseAmount(v.price);
  const meta = [serviceLabels(v).join(', '), emp ? emp.fullName : '', v.timeOut ? fmtTime(v.timeOut) : '']
    .filter(Boolean).join(' · ');
  return `
    <button type="button" class="fin-row" data-visit="${escapeHtml(v.id)}">
      <span class="fin-row__pic">${dog && dog.photo ? `<img src="${dog.photo}" alt="" />` : '<i class="ti ti-dog"></i>'}</span>
      <span class="fin-row__main">
        <span class="fin-row__name">${escapeHtml(dog ? dog.name : '—')}</span>
        <span class="fin-row__meta">${escapeHtml(meta || '—')}</span>
      </span>
      ${amount ? `<span class="fin-row__amt fin-pos">+${escapeHtml(fmtMoney(amount))}</span>`
        : `<span class="fin-row__amt fin-noprice">${escapeHtml(t('fin_no_price'))}</span>`}
    </button>`;
}

function expenseRow(e) {
  return `
    <button type="button" class="fin-row" data-expense="${escapeHtml(e.id)}">
      <span class="fin-row__pic fin-row__pic--out">${e.photo ? `<img src="${e.photo}" alt="" />` : '<i class="ti ti-receipt-2"></i>'}</span>
      <span class="fin-row__main">
        <span class="fin-row__name">${escapeHtml(e.name)}</span>
        <span class="fin-row__meta">${escapeHtml(e.notes || t('fin_expense'))}</span>
      </span>
      <span class="fin-row__amt text-danger">-${escapeHtml(fmtMoney(e.amount))}</span>
    </button>`;
}

function wire(pane) {
  $$('[data-period]', pane).forEach((b) => b.onclick = () => {
    const p = b.getAttribute('data-period');
    if (p === 'custom' && state.period !== 'custom') {
      // start the custom range from whatever was on screen
      const [a, z] = periodRange();
      state.from = a; state.to = z;
    }
    state.period = p;
    renderFinance();
  });
  const from = $('#finFrom', pane), to = $('#finTo', pane);
  if (from) from.onchange = () => { state.from = from.value; renderFinance(); };
  if (to) to.onchange = () => { state.to = to.value; renderFinance(); };
  $$('[data-show]', pane).forEach((b) => b.onclick = () => { state.show = b.getAttribute('data-show'); renderFinance(); });

  $$('[data-fin]', pane).forEach((b) => b.onclick = () => {
    switch (b.getAttribute('data-fin')) {
      case 'add-visit': openVisitForm(undefined, renderFinance, undefined, { finished: true, date: defaultDate() }); break;
      case 'add-expense': openExpenseForm(); break;
      case 'templates': openTemplatesManager(); break;
    }
  });
  $$('[data-visit]', pane).forEach((b) => b.onclick = () => {
    const v = store.data.appointments.find((a) => a.id === b.getAttribute('data-visit'));
    if (v) openVisitForm(v.dogId, renderFinance, v.id);
  });
  $$('[data-expense]', pane).forEach((b) => b.onclick = () => openExpenseForm(b.getAttribute('data-expense')));
}

/** New records default to the day on screen when it is a single past day (e.g. Yesterday). */
function defaultDate() {
  const [a, b] = periodRange();
  return a === b && a <= todayISO() ? a : todayISO();
}

// ---------------- expense form ----------------
export function openExpenseForm(id, presetTemplateId) {
  const editing = id ? store.data.expenses.find((e) => e.id === id) : null;
  const templates = store.templatesSorted();
  let picked = editing ? editing.templateId : (presetTemplateId || '');
  let photo = editing ? editing.photo : '';
  const preset = !editing && picked ? store.data.expenseTemplates.find((x) => x.id === picked) : null;
  if (preset) photo = preset.photo;

  openModal({
    title: editing ? t('fin_expense_edit') : t('fin_expense_new'),
    bodyHTML: `
      <div class="fin-pick-head">
        <label class="form-label mb-0">${escapeHtml(t('fin_pick_template'))}</label>
        <button type="button" class="btn btn-link btn-sm p-0" id="exManage"><i class="ti ti-settings"></i> ${escapeHtml(t('fin_templates'))}</button>
      </div>
      ${templates.length ? `
        <div class="tpl-grid" id="exTpls">
          ${templates.map((tp) => `
            <button type="button" class="tpl-tile ${tp.id === picked ? 'is-picked' : ''}" data-tpl="${escapeHtml(tp.id)}">
              <span class="tpl-tile__pic">${tp.photo ? `<img src="${tp.photo}" alt="" />` : '<i class="ti ti-receipt-2"></i>'}</span>
              <span class="tpl-tile__name">${escapeHtml(tp.name)}</span>
              ${tp.amount !== '' ? `<span class="tpl-tile__amt">${escapeHtml(fmtMoney(tp.amount))}</span>` : ''}
            </button>`).join('')}
        </div>` : `<p class="text-muted small">${escapeHtml(t('fin_templates_empty'))}</p>`}

      <div class="field">
        <label class="form-label">${escapeHtml(t('fin_concept'))}</label>
        <input id="exName" class="form-control" value="${escapeHtml(editing ? editing.name : (preset ? preset.name : ''))}" />
      </div>
      <div class="form-row">
        <div class="field">
          <label class="form-label">${escapeHtml(t('fin_amount'))}</label>
          <input id="exAmount" class="form-control" inputmode="decimal" placeholder="$"
                 value="${escapeHtml(editing ? String(editing.amount) : (preset && preset.amount !== '' ? String(preset.amount) : ''))}" />
        </div>
        <div class="field">
          <label class="form-label">${escapeHtml(t('date'))}</label>
          <input id="exDate" type="date" class="form-control" value="${editing ? editing.date : defaultDate()}" />
        </div>
      </div>
      <div class="field">
        <label class="form-label">${escapeHtml(t('notes'))}</label>
        <input id="exNotes" class="form-control" value="${escapeHtml(editing ? editing.notes : '')}" />
      </div>`,
    footHTML: `
      ${editing ? `<button class="btn btn-icon text-danger me-auto" data-act="delete" aria-label="${escapeHtml(t('delete'))}"><i class="ti ti-trash"></i></button>` : ''}
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-primary" data-act="save">${escapeHtml(t('save'))}</button>`,
    onMount(body, foot) {
      const name = $('#exName', body), amount = $('#exAmount', body);
      $$('[data-tpl]', body).forEach((b) => b.onclick = () => {
        const tp = store.data.expenseTemplates.find((x) => x.id === b.getAttribute('data-tpl'));
        if (!tp) return;
        picked = tp.id; photo = tp.photo;
        $$('[data-tpl]', body).forEach((x) => x.classList.toggle('is-picked', x === b));
        name.value = tp.name;
        amount.value = tp.amount !== '' ? String(tp.amount) : '';
        amount.focus(); amount.select();
      });
      // typing a different concept unlinks it from the template
      name.addEventListener('input', () => {
        const tp = store.data.expenseTemplates.find((x) => x.id === picked);
        if (tp && name.value.trim() !== tp.name) {
          picked = ''; photo = '';
          $$('[data-tpl]', body).forEach((x) => x.classList.remove('is-picked'));
        }
      });
      $('#exManage', body).onclick = () => openTemplatesManager();

      foot.querySelector('[data-act="cancel"]').onclick = closeModal;
      const del = foot.querySelector('[data-act="delete"]');
      if (del) del.onclick = async () => {
        // the confirm dialog replaces this form: reopen it if they say no
        if (!(await confirmDialog(t('fin_confirm_delete_expense')))) { openExpenseForm(id); return; }
        try { await store.deleteExpense(editing.id); toast(t('deleted')); renderFinance(); }
        catch (e) { /* store toasted */ }
      };
      const save = foot.querySelector('[data-act="save"]');
      save.onclick = async () => {
        const n = name.value.trim();
        const amt = parseAmount(amount.value);
        if (!n) { toast(t('required_name')); name.focus(); return; }
        if (!(amt > 0)) { toast(t('fin_amount_required')); amount.focus(); return; }
        save.disabled = true;
        try {
          await store.upsertExpense({
            id: editing ? editing.id : store.uid('exp'),
            date: $('#exDate', body).value || todayISO(),
            name: n, amount: amt,
            notes: $('#exNotes', body).value.trim(),
            photo, templateId: picked,
            createdAt: editing ? editing.createdAt : new Date().toISOString(),
          });
          closeModal(); toast(t('saved')); renderFinance();
        } catch (e) { save.disabled = false; }
      };
    },
  });
}

// ---------------- frequent expenses (templates) ----------------
export function openTemplatesManager() {
  const list = store.templatesSorted();
  openModal({
    title: t('fin_templates'),
    bodyHTML: `
      <p class="text-muted small">${escapeHtml(t('fin_templates_help'))}</p>
      ${list.length ? `
        <div class="tpl-grid">
          ${list.map((tp) => `
            <button type="button" class="tpl-tile" data-edit-tpl="${escapeHtml(tp.id)}">
              <span class="tpl-tile__pic">${tp.photo ? `<img src="${tp.photo}" alt="" />` : '<i class="ti ti-receipt-2"></i>'}</span>
              <span class="tpl-tile__name">${escapeHtml(tp.name)}</span>
              ${tp.amount !== '' ? `<span class="tpl-tile__amt">${escapeHtml(fmtMoney(tp.amount))}</span>` : ''}
              <span class="tpl-tile__edit"><i class="ti ti-pencil"></i></span>
            </button>`).join('')}
        </div>` : `<div class="empty-state empty-state--sm"><i class="ti ti-photo-plus"></i><p>${escapeHtml(t('fin_templates_empty'))}</p></div>`}`,
    footHTML: `
      <button class="btn btn-outline-secondary" data-act="close">${escapeHtml(t('fin_done'))}</button>
      <button class="btn btn-primary" data-act="new"><i class="ti ti-plus"></i> ${escapeHtml(t('fin_new_template'))}</button>`,
    onMount(body, foot) {
      foot.querySelector('[data-act="close"]').onclick = () => { closeModal(); renderFinance(); };
      foot.querySelector('[data-act="new"]').onclick = () => openTemplateForm();
      $$('[data-edit-tpl]', body).forEach((b) => b.onclick = () => openTemplateForm(b.getAttribute('data-edit-tpl')));
    },
  });
}

function openTemplateForm(id) {
  const editing = id ? store.data.expenseTemplates.find((x) => x.id === id) : null;
  let photo = editing ? editing.photo : '';
  openModal({
    title: editing ? t('fin_edit_template') : t('fin_new_template'),
    bodyHTML: `
      <label class="form-label">${escapeHtml(t('fin_photo'))}</label>
      <div class="tpl-photo" id="tpPhoto"></div>
      <div class="photo-add-row">
        <label class="photo-add-btn">
          <i class="ti ti-camera"></i><span>${escapeHtml(t('take_photo'))}</span>
          <input type="file" id="tpCam" accept="image/*" capture="environment" />
        </label>
        <label class="photo-add-btn">
          <i class="ti ti-photo"></i><span>${escapeHtml(t('choose_gallery'))}</span>
          <input type="file" id="tpGal" accept="image/*" />
        </label>
      </div>
      <div class="field" style="margin-top:12px">
        <label class="form-label">${escapeHtml(t('fin_template_name'))}</label>
        <input id="tpName" class="form-control" placeholder="${escapeHtml(t('fin_template_name_ph'))}" value="${escapeHtml(editing ? editing.name : '')}" />
      </div>
      <div class="field">
        <label class="form-label">${escapeHtml(t('fin_usual_amount'))}</label>
        <input id="tpAmount" class="form-control" inputmode="decimal" placeholder="$ (${escapeHtml(t('optional'))})"
               value="${escapeHtml(editing && editing.amount !== '' ? String(editing.amount) : '')}" />
      </div>`,
    footHTML: `
      ${editing ? `<button class="btn btn-icon text-danger me-auto" data-act="delete" aria-label="${escapeHtml(t('delete'))}"><i class="ti ti-trash"></i></button>` : ''}
      <button class="btn btn-outline-secondary" data-act="cancel">${escapeHtml(t('cancel'))}</button>
      <button class="btn btn-primary" data-act="save">${escapeHtml(t('save'))}</button>`,
    onMount(body, foot) {
      const box = $('#tpPhoto', body);
      const save = foot.querySelector('[data-act="save"]');
      const paint = () => {
        box.innerHTML = photo ? `<img src="${photo}" alt="" />` : '<i class="ti ti-photo"></i>';
        box.classList.toggle('is-empty', !photo);
      };
      paint();
      const onFile = async (input) => {
        const file = input.files && input.files[0];
        input.value = '';
        if (!file) return;
        save.disabled = true;
        box.innerHTML = '<span class="photo-spin"></span>';
        try { photo = (await readImageResized(file, 800, 0.82)) || photo; }
        catch (e) { toast(t('photo_error')); }
        save.disabled = false;
        paint();
      };
      $('#tpCam', body).addEventListener('change', (e) => onFile(e.target));
      $('#tpGal', body).addEventListener('change', (e) => onFile(e.target));

      const back = () => openTemplatesManager();
      foot.querySelector('[data-act="cancel"]').onclick = back;
      const del = foot.querySelector('[data-act="delete"]');
      if (del) del.onclick = async () => {
        if (!(await confirmDialog(t('fin_confirm_delete_template')))) { openTemplateForm(id); return; }
        try { await store.deleteTemplate(editing.id); toast(t('deleted')); }
        catch (e) { /* store toasted */ }
        back();
      };
      save.onclick = async () => {
        const name = $('#tpName', body).value.trim();
        if (!name) { toast(t('required_name')); return; }
        const raw = $('#tpAmount', body).value.trim();
        save.disabled = true;
        try {
          await store.upsertTemplate({
            id: editing ? editing.id : store.uid('tpl'),
            name,
            amount: raw ? parseAmount(raw) : '',
            photo,
            sort: editing ? editing.sort : store.data.expenseTemplates.length,
          });
          toast(t('saved'));
          back();
        } catch (e) { save.disabled = false; }
      };
    },
  });
}

/** Called once from app.js. Nothing global to wire yet; kept for symmetry with the other tabs. */
export function initFinance() {}
