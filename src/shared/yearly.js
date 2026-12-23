/**
 * Bilan annuel : travail, objectif, heures supp et récup, mois par mois.
 * Seuls les jours terminés comptent dans l'écart (aujourd'hui est encore en cours).
 */
import { addDays, toISODate } from './dates.js';
import { DAY_OFF_TYPES, buildWorkedIndex, daySummary, recupCost, trackingStartDate } from './timesheet.js';

export const MONTH_SHORT = ['Janv.', 'Févr.', 'Mars', 'Avr.', 'Mai', 'Juin', 'Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'];
export const MONTH_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

export function yearSummary(state, year, now) {
  const index = buildWorkedIndex(state.sessions, now);
  const start = trackingStartDate(state, now);
  const hire = state.settings.hireDate;
  const today = toISODate(now);
  const months = MONTH_SHORT.map((label, m) => ({ month: m, label, worked: 0, expected: 0, supp: 0, missing: 0, recup: 0, days: 0, future: false }));
  for (let d = `${year}-01-01`; d <= `${year}-12-31`; d = addDays(d, 1)) {
    const m = months[Number(d.slice(5, 7)) - 1];
    if (d > today) { m.future = m.future || d.slice(8) === '01'; continue; }
    if (d < start || (hire && d < hire)) continue;
    const s = daySummary(state, d, now, index);
    m.worked += s.worked;
    if (!s.isPast) continue;
    m.expected += s.expected;
    if (s.expected > 0 || s.worked > 0) m.days += 1;
    if (!DAY_OFF_TYPES[s.dayOff?.type]?.school) {
      if (s.delta > 0) m.supp += s.delta;
      else m.missing += -s.delta;
    }
    if (s.dayOff?.type === 'recup') m.recup += recupCost(state.settings, s.dayOff);
  }
  let running = 0;
  for (const m of months) {
    m.delta = m.supp - m.missing;
    running += m.delta;
    m.cumul = running;
  }
  const total = (k) => months.reduce((a, m) => a + m[k], 0);
  return { year, months, worked: total('worked'), expected: total('expected'), supp: total('supp'), missing: total('missing'), recup: total('recup'), delta: total('delta') };
}
