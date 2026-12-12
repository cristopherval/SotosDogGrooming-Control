// booking-engine.js — free-time math for the Agenda (no DOM, no network).
//
// The salon is a two-station line: one person BATHS, another CUTS, and the cut
// always comes after the bath. Each appointment takes the bather for
// [time, time + bathMin) and then, if it has a haircut, the cutter for
// [cutTime, cutTime + cutMin).
//
// Same rules as the website (tests/booking-slots.js in the landing repo)
// and as the database (supabase/reservas.sql → reserva_plan). The web can only
// book what the DATABASE allows; this copy only suggests times to the owner,
// who may still pick any time by hand.

export const ACTIVE = ['Pendiente', 'Confirmada'];
const CUT_SEARCH_STEP = 5;

export const toMin = (hhmm) => {
  const [h, m] = String(hhmm || '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
export const toHHMM = (min) =>
  `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const overlaps = (a0, a1, b0, b1) => a0 < b1 && b0 < a1;
const isFree = (list, s, e) => !list.some(([a, b]) => overlaps(s, e, a, b));

export function findService(config, id) {
  return (config && config.services || []).find((s) => s.id === id) || null;
}

/** Minutes of one service for a size: `min` is a number or {S, M, L}. */
export function serviceMinutes(service, size) {
  if (!service) return 0;
  const m = typeof service.min === 'object' && service.min ? service.min[size] : service.min;
  return Number.isFinite(Number(m)) ? Math.max(0, Number(m)) : 0;
}

/** Chosen ids + what they require (haircut → bath), in the settings' order. */
export function withRequired(config, ids) {
  const want = new Set(ids || []);
  (ids || []).forEach((id) => (findService(config, id)?.requires || []).forEach((r) => want.add(r)));
  return (config?.services || []).map((s) => s.id).filter((id) => want.has(id));
}

/** {bath, cut} minutes for a dog. */
export function durations(config, size, ids) {
  const out = { bath: 0, cut: 0 };
  withRequired(config, ids).forEach((id) => {
    const s = findService(config, id);
    if (!s) return;
    out[s.station === 'cut' ? 'cut' : 'bath'] += serviceMinutes(s, size);
  });
  return out;
}

/** Busy ranges per station on a date, from appointments + blocks. */
export function busyOn(date, citas, bloqueos, excludeId = null) {
  const busy = { bath: [], cut: [] };
  citas.forEach((c) => {
    if (c.date !== date || c.id === excludeId || !ACTIVE.includes(c.status)) return;
    if (c.bathMin > 0) busy.bath.push([toMin(c.time), toMin(c.time) + c.bathMin]);
    if (c.cutMin > 0 && c.cutTime) busy.cut.push([toMin(c.cutTime), toMin(c.cutTime) + c.cutMin]);
  });
  bloqueos.forEach((b) => {
    if (b.date !== date) return;
    const r = [toMin(b.start), toMin(b.end)];
    if (b.station !== 'corte') busy.bath.push(r);
    if (b.station !== 'bano') busy.cut.push(r);
  });
  return busy;
}

/**
 * Place one dog at `start` (minutes). Returns {bathStart, bathEnd, cutStart,
 * cutEnd, end} or null when it does not fit (busy bather, no cutter within
 * maxCutWaitMin, or past closing).
 */
export function planDog(start, dur, busy, rules) {
  const close = toMin(rules.close);
  const bathEnd = start + dur.bath;
  if (start >= close) return null;
  if (dur.bath > 0 && !isFree(busy.bath, start, bathEnd)) return null;
  let cutStart = null;
  let end = bathEnd;
  if (dur.cut > 0) {
    const wait = Number(rules.maxCutWaitMin ?? 30);
    for (let c = bathEnd; c <= bathEnd + wait; c += CUT_SEARCH_STEP) {
      if (isFree(busy.cut, c, c + dur.cut)) { cutStart = c; break; }
    }
    if (cutStart === null) return null;
    end = cutStart + dur.cut;
  }
  if (rules.finishBeforeClose !== false && end > close) return null;
  return { bathStart: start, bathEnd, cutStart, cutEnd: cutStart === null ? null : end, end };
}

/** Start times ('HH:MM') where one dog with these durations fits. */
export function freeStarts(date, dur, citas, bloqueos, rules, excludeId = null) {
  if (!rules || !(dur.bath + dur.cut)) return [];
  const busy = busyOn(date, citas, bloqueos, excludeId);
  const out = [];
  const close = toMin(rules.close);
  const last = toMin(rules.lastDropOff || rules.close);
  const step = Math.max(5, Number(rules.slotStepMin) || 30);
  for (let t = toMin(rules.open); t <= last && t < close; t += step) {
    if (planDog(t, dur, busy, rules)) out.push(toHHMM(t));
  }
  return out;
}

/**
 * Where the cut would go for a time the OWNER picked by hand. Never null: if
 * the time does not fit, the cut goes right after the bath and `fits` is false
 * so the form can warn (the owner is allowed to double-book on purpose).
 */
export function planManual(date, time, dur, citas, bloqueos, rules, excludeId = null) {
  const start = toMin(time);
  const busy = busyOn(date, citas, bloqueos, excludeId);
  const plan = planDog(start, dur, busy, rules);
  if (plan) return { ...plan, fits: true };
  const bathEnd = start + dur.bath;
  return {
    bathStart: start, bathEnd,
    cutStart: dur.cut > 0 ? bathEnd : null,
    cutEnd: dur.cut > 0 ? bathEnd + dur.cut : null,
    end: bathEnd + dur.cut,
    fits: false,
  };
}
