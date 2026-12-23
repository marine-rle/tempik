/**
 * Cœur métier : calcul des heures travaillées, des objectifs et du crédit d'heures.
 * Fonctions PURES : elles reçoivent l'état et l'instant `now`, ne lisent ni horloge ni disque.
 *
 * Modèle de données (voir aussi CLAUDE.md) :
 *   state.sessions : [{ id, start: ISO, end: ISO|null, note?: string }]
 *       une session = une plage de travail continue ; end = null => pointage en cours.
 *   state.dayOffs  : [{ id, date: 'YYYY-MM-DD', type, portion: 'full'|'half', note?: string, groupId?: string, halfPart?: 'am'|'pm' }]
 *       une absence posée sur une période = un enregistrement par jour travaillé, liés par groupId.
 *   state.settings : voir settings.js
 *
 * Règles de calcul :
 *   - Objectif d'un jour = settings.dailyTargets[jourDeSemaine] (0 avant settings.trackingStart).
 *   - Une absence "neutre" (congé, férié, maladie…) réduit l'objectif du jour (totalement ou de moitié).
 *   - Une "récupération" NE réduit PAS l'objectif : on ne travaille pas, donc l'écart du jour
 *     est négatif et vient consommer le crédit d'heures. C'est exactement "poser une journée
 *     avec son crédit".
 *   - Écart d'un jour = travaillé - objectif. Solde = solde initial + somme des écarts des
 *     jours CLOS (avant aujourd'hui). La journée en cours est affichée à part.
 */

import { holidayName } from './holidays.js';
import { addDays, dayIndex, eachDay, isoWeekNumber, minutesBetween, parseISODate, startOfWeek, toISODate } from './dates.js';

export const DAY_OFF_TYPES = Object.freeze({
  recup: { label: 'Récupération', short: 'Récup', usesCredit: true, byDuration: true, hint: 'Prise sur le crédit d’heures' },
  conge: { label: 'Congé payé', short: 'Congé', usesCredit: false, hint: 'Ne touche pas au crédit' },
  rtt: { label: 'RTT', short: 'RTT', usesCredit: false, hint: 'Ne touche pas au crédit' },
  ferie: { label: 'Jour férié', short: 'Férié', usesCredit: false, hint: 'Ne touche pas au crédit' },
  maladie: { label: 'Arrêt maladie', short: 'Maladie', usesCredit: false, hint: 'Ne touche pas au crédit' },
  autre: { label: 'Autre absence', short: 'Absence', usesCredit: false, byDuration: true, hint: 'Ne touche pas au crédit' },
  // Alternance : le jour d'école garde son objectif et le remplit (compté comme travaillé).
  ecole: { label: 'École', short: 'École', usesCredit: false, school: true, hint: 'Objectif du jour rempli' },
});

// 'custom' = durée libre (récup ou autre absence, champ `minutes`) (champ `minutes`), ex. partir 10 min plus tôt : ne compte pas en jours.
export const PORTIONS = Object.freeze({ full: 1, half: 0.5, custom: 0 });

export function portionFactor(portion) {
  return PORTIONS[portion] ?? 1;
}

/* ------------------------------------------------------------------ sessions */

export function sessionEnd(session, now) {
  return session.end ? new Date(session.end) : now;
}

export function getRunningSession(sessions) {
  return sessions.find((s) => !s.end) ?? null;
}

/**
 * Découpe chaque session aux minuits et renvoie Map<'YYYY-MM-DD', minutes>.
 * Une session à cheval sur minuit est donc répartie sur les deux jours.
 */
export function buildWorkedIndex(sessions, now) {
  const index = new Map();
  for (const s of sessions) {
    for (const seg of splitByDay(new Date(s.start), sessionEnd(s, now))) {
      index.set(seg.date, (index.get(seg.date) ?? 0) + minutesBetween(seg.start, seg.end));
    }
  }
  return index;
}

function* splitByDay(start, end) {
  let cursor = start;
  while (cursor < end) {
    const date = toISODate(cursor);
    const nextMidnight = parseISODate(addDays(date, 1));
    const segEnd = end < nextMidnight ? end : nextMidnight;
    yield { date, start: cursor, end: segEnd };
    cursor = segEnd;
  }
}

/** Segments [start, end] de toutes les sessions, découpés sur la journée `date` (pour les frises). */
export function segmentsOnDay(sessions, date, now) {
  const out = [];
  for (const s of sessions) {
    for (const seg of splitByDay(new Date(s.start), sessionEnd(s, now))) {
      if (seg.date === date) out.push({ sessionId: s.id, start: seg.start, end: seg.end, running: !s.end });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** Sessions qui COMMENCENT le jour `date` (celles qu'on édite dans l'éditeur de journée). */
export function sessionsStartingOn(sessions, date) {
  return sessions
    .filter((s) => toISODate(new Date(s.start)) === date)
    .sort((a, b) => new Date(a.start) - new Date(b.start));
}

/** Renvoie la première paire de sessions qui se chevauchent, ou null. */
export function findOverlap(sessions, now = new Date()) {
  const sorted = [...sessions].sort((a, b) => new Date(a.start) - new Date(b.start));
  for (let i = 1; i < sorted.length; i++) {
    if (new Date(sorted[i].start) < sessionEnd(sorted[i - 1], now)) return [sorted[i - 1], sorted[i]];
  }
  return null;
}

/* ------------------------------------------------------------------ objectifs */

export function dayOffFor(dayOffs, date) {
  return dayOffs.find((d) => d.date === date) ?? null;
}

export function baseTarget(settings, date) {
  if (settings.trackingStart && date < settings.trackingStart) return 0;
  if (settings.hireDate && date < settings.hireDate) return 0; // pas d'objectif avant l'arrivée
  if (holidayOf(settings, date)) return 0; // jour férié : pas d'objectif, tout ce qui est fait part en crédit
  return settings.dailyTargets[dayIndex(date)] ?? 0;
}

/** Nom du jour férié de `date` si les fériés automatiques sont activés, sinon null. */
export function holidayOf(settings, date) {
  return settings.autoHolidays === false ? null : holidayName(date);
}

/** Jour habituellement travaillé (d'après la semaine type, sans tenir compte des dates de début). */
export function isScheduledWorkday(settings, date) {
  if (holidayOf(settings, date)) return false; // un congé posé sur une période saute les fériés
  return (settings.dailyTargets[dayIndex(date)] ?? 0) > 0;
}

/**
 * Plage de travail prévue pour `date` : { start, end, breakMinutes, half } (minutes depuis minuit), ou null.
 * Une absence d'une journée entière supprime la plage ; une demi-journée la conserve (half = true).
 */
export function plannedRange(settings, dayOffs, date) {
  if (baseTarget(settings, date) <= 0) return null;
  const day = settings.schedule?.[dayIndex(date)];
  if (!day) return null;
  const off = dayOffFor(dayOffs, date);
  if (off && off.portion !== 'half') return null;
  const [sh, sm] = day.start.split(':').map(Number);
  const [eh, em] = day.end.split(':').map(Number);
  return { start: sh * 60 + sm, end: eh * 60 + em, breakMinutes: day.breakMinutes || 0, half: Boolean(off) };
}

/** Objectif effectif du jour, en tenant compte des absences neutres. */
/** Minutes d'objectif couvertes par une absence ce jour-là (durée libre plafonnée à l'objectif). */
export function offMinutes(settings, off, date = off?.date) {
  if (!off) return 0;
  const base = baseTarget(settings, date);
  if (off.portion === 'custom') return Math.min(base, Math.max(0, Number(off.minutes) || 0));
  return base * portionFactor(off.portion);
}

/**
 * Objectif du jour, absences déduites. Une récup réduit aussi l'objectif ; c'est le solde
 * (computeBalance) qui débite le crédit via recupCost. L'école ne réduit rien (heures comptées en plus).
 */
export function expectedMinutes(settings, dayOffs, date) {
  const base = baseTarget(settings, date);
  const off = dayOffFor(dayOffs, date);
  if (!off || DAY_OFF_TYPES[off.type]?.school) return base;
  return base - offMinutes(settings, off, date);
}

/** Types d'absence proposés selon les réglages (« École » seulement pour les alternants). */
export function dayOffTypesFor(settings) {
  return Object.entries(DAY_OFF_TYPES).filter(([, t]) => !t.school || settings.apprentice);
}

/**
 * Minutes d'école comptées comme travaillées ce jour-là : un jour d'école remplit l'objectif du jour
 * (une demi-journée, la moitié). Vrai aussi après la fin de l'alternance : les jours déjà marqués restent comptés.
 */
export function schoolMinutes(settings, dayOffs, date) {
  const off = dayOffFor(dayOffs, date);
  if (!off || !DAY_OFF_TYPES[off.type]?.school) return 0;
  return Math.round(offMinutes(settings, off, date));
}

/** Minutes de crédit consommées par une récupération posée ce jour-là. */
export function recupCost(settings, dayOff) {
  if (!dayOff || !DAY_OFF_TYPES[dayOff.type]?.usesCredit) return 0;
  return offMinutes(settings, dayOff);
}

export function averageDailyTarget(settings) {
  const worked = settings.dailyTargets.filter((t) => t > 0);
  return worked.length ? worked.reduce((a, b) => a + b, 0) / worked.length : 0;
}

/* ------------------------------------------------------------------ périodes d'absence */

/** Durée maximale d'une période posée en une fois (garde-fou). */
export const MAX_PERIOD_DAYS = 366;

/**
 * Jours concernés par une période d'absence : uniquement les jours habituellement travaillés.
 *  - une seule date : `portion` ('full' | 'half') s'applique ;
 *  - plusieurs dates : `startHalf` = le premier jour ne commence qu'à midi (demi-journée),
 *    `endHalf` = le dernier jour se termine à midi (demi-journée).
 * @returns {{ date: string, portion: 'full'|'half' }[]}
 */
export function periodDays(settings, { from, to, portion = 'full', startHalf = false, endHalf = false }) {
  if (!from || !to || to < from) return [];
  const days = [];
  for (const date of eachDay(from, to)) {
    if (!isScheduledWorkday(settings, date)) continue;
    let p = 'full';
    if (from === to) p = portion === 'half' ? 'half' : 'full';
    else if ((date === from && startHalf) || (date === to && endHalf)) p = 'half';
    days.push({ date, portion: p });
  }
  return days;
}

/** Nombre de jours (0,5 pour une demi-journée) d'une liste de jours d'absence. */
export function countDays(days) {
  return days.reduce((a, d) => a + portionFactor(d.portion), 0);
}

/**
 * Regroupe les absences en périodes (même `groupId`), triées par date de début.
 * Une absence sans groupId forme une période d'un jour.
 */
export function groupDayOffs(dayOffs) {
  const groups = new Map();
  for (const d of dayOffs) {
    const key = d.groupId ? `g:${d.groupId}` : `d:${d.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  return [...groups.entries()]
    .map(([key, days]) => {
      days.sort((a, b) => a.date.localeCompare(b.date));
      const first = days[0];
      const last = days.at(-1);
      return {
        key,
        groupId: first.groupId ?? null,
        ids: days.map((d) => d.id),
        type: first.type,
        note: first.note ?? '',
        from: first.date,
        to: last.date,
        days,
        count: countDays(days),
        startHalf: days.length > 1 && first.portion === 'half',
        endHalf: days.length > 1 && last.portion === 'half',
        portion: days.length === 1 ? first.portion : 'full',
        minutes: days.length === 1 && first.portion === 'custom' ? first.minutes : null,
        halfPart: days.length === 1 && first.portion === 'half' ? (first.halfPart ?? 'am') : null,
      };
    })
    .sort((a, b) => a.from.localeCompare(b.from));
}

/** Période (au sens de groupDayOffs) qui contient l'absence `dayOff`, ou null. */
export function periodOf(dayOffs, dayOff) {
  if (!dayOff) return null;
  return groupDayOffs(dayOffs).find((p) => p.ids.includes(dayOff.id)) ?? null;
}

/* ------------------------------------------------------------------ synthèses */

export function daySummary(state, date, now, index = buildWorkedIndex(state.sessions, now)) {
  const today = toISODate(now);
  const school = schoolMinutes(state.settings, state.dayOffs, date);
  const worked = (index.get(date) ?? 0) + school;
  const expected = expectedMinutes(state.settings, state.dayOffs, date);
  return {
    date,
    worked,
    expected,
    delta: worked - expected,
    base: baseTarget(state.settings, date),
    dayOff: dayOffFor(state.dayOffs, date),
    school,
    holiday: holidayOf(state.settings, date),
    isWorkday: baseTarget(state.settings, date) > 0,
    isToday: date === today,
    isPast: date < today,
    isFuture: date > today,
  };
}

/**
 * Synthèse d'une semaine (lundi -> dimanche) contenant `anyDate`.
 *  - expected   : objectif total de la semaine
 *  - remaining  : ce qu'il reste à faire pour atteindre l'objectif
 *  - closedDelta: écart cumulé sur les jours déjà terminés de la semaine
 */
export function weekSummary(state, anyDate, now) {
  const index = buildWorkedIndex(state.sessions, now);
  const monday = startOfWeek(anyDate);
  const days = Array.from({ length: 7 }, (_, i) => daySummary(state, addDays(monday, i), now, index));
  const worked = sum(days, 'worked');
  const expected = sum(days, 'expected');
  const closed = days.filter((d) => d.isPast);
  return {
    monday,
    sunday: addDays(monday, 6),
    weekNumber: isoWeekNumber(monday),
    days,
    worked,
    expected,
    delta: worked - expected,
    remaining: Math.max(0, expected - worked),
    closedDelta: closed.reduce((a, d) => a + d.delta, 0),
    isCurrent: days.some((d) => d.isToday),
  };
}

/** Premier jour pris en compte dans le solde. */
export function trackingStartDate(state, now) {
  if (state.settings.trackingStart) return state.settings.trackingStart;
  const first = state.sessions.reduce((min, s) => (s.start < min ? s.start : min), now.toISOString());
  return toISODate(new Date(first));
}

/**
 * Crédit d'heures.
 *  - closed    : solde au soir d'hier (solde initial + écarts des jours terminés)
 *  - today     : synthèse du jour (l'écart du jour n'est pas encore "acquis")
 *  - live      : closed + écart du jour si on s'arrêtait maintenant
 *  - planned   : crédit déjà réservé par des récupérations posées aujourd'hui ou plus tard
 *  - available : closed - planned => ce qu'on peut encore poser
 */
export function computeBalance(state, now) {
  const index = buildWorkedIndex(state.sessions, now);
  const today = toISODate(now);
  const start = trackingStartDate(state, now);
  // Heures supp payées : elles sortent du crédit (elles ne sont plus à récupérer).
  // Option désactivée : les paiements déjà saisis sont gardés mais ne comptent plus (réactiver les fait revenir).
  const paid = !state.settings.overtimePayable ? 0 : (state.overtimePaid ?? []).reduce((a, p) => a + (Number(p.minutes) || 0), 0);
  let closed = (state.settings.initialBalance || 0) - paid;
  for (const date of eachDay(start, addDays(today, -1))) {
    closed += (index.get(date) ?? 0) + schoolMinutes(state.settings, state.dayOffs, date)
      - expectedMinutes(state.settings, state.dayOffs, date) - recupCost(state.settings, dayOffFor(state.dayOffs, date));
  }
  const todaySummary = daySummary(state, today, now, index);
  const plannedDays = state.dayOffs
    .filter((d) => d.date >= today && DAY_OFF_TYPES[d.type]?.usesCredit)
    .sort((a, b) => a.date.localeCompare(b.date));
  const planned = plannedDays.reduce((a, d) => a + recupCost(state.settings, d), 0);
  return {
    closed,
    today: todaySummary,
    live: closed + todaySummary.delta - recupCost(state.settings, todaySummary.dayOff),
    paid,
    planned,
    plannedDays,
    available: closed - planned,
  };
}


const round2 = (x) => Math.round(x * 100) / 100;
const pad2 = (n) => String(n).padStart(2, '0');

/** Période de référence (clé = année de début) contenant la date, pour un début de période au mois `startMonth` (0-11). */
export function periodKey(date, startMonth) {
  const y = +date.slice(0, 4);
  return +date.slice(5, 7) - 1 >= startMonth ? y : y - 1;
}

/**
 * Jours décomptés pour une liste d'absences d'un même type, avec leur date d'imputation.
 * En jours ouvrables, le samedi qui suit un vendredi posé en entier compte aussi (règle usuelle de la paie).
 */
function countedDays(dayOffs, unit) {
  const out = dayOffs.map((d) => ({ date: d.date, days: portionFactor(d.portion) }));
  if (unit === 'ouvrables') {
    for (const d of dayOffs) {
      if (d.portion !== 'full' || parseISODate(d.date).getDay() !== 5) continue;
      out.push({ date: addDays(d.date, 1), days: 1 });
    }
  }
  return out;
}

/**
 * Moteur commun des compteurs de jours (congés payés, RTT) — registre mois par mois, comparable aux bulletins.
 *  - départ : `startOld` (solde des périodes précédentes, N-1) + `startN` (acquis de la période en cours) au soir de `from` ;
 *  - chaque fin de mois passée ajoute `monthly(first, i)` jours (le 1er mois au prorata s'il est entamé) ;
 *  - `roundUp` : à la clôture d'une période, un total acquis non entier passe à l'entier supérieur (congés payés) ;
 *  - jours pris = absences du type après `from` (à venir comprises) ; ajustements manuels (+/- jours) datés ;
 *  - vue bulletin arrêtée à la fin du dernier mois écoulé : N-1 / N (les jours pris consomment d'abord N-1).
 */
function leaveLedger(state, now, { type, counter, from, startOld, startN, monthly, startMonth, roundUp, unit }) {
  const today = toISODate(now);
  const taken = countedDays(state.dayOffs.filter((d) => d.type === type && d.date > from), unit);
  const adjustments = (state.leaveAdjustments ?? []).filter((a) => a.counter === counter && a.date > from);
  const last = [...taken, ...adjustments].reduce((m, d) => (d.date > m ? d.date : m), today);
  const f = parseISODate(from);
  const fromPeriod = periodKey(from, startMonth);
  const acqByPeriod = new Map([[fromPeriod - 1, startOld], [fromPeriod, startN]]);
  const months = [];
  let balance = startOld + startN;
  for (let i = 0; i < 1200; i++) {
    const first = new Date(f.getFullYear(), f.getMonth() + i, 1, 12);
    const month = toISODate(first).slice(0, 7);
    if (`${month}-01` > last) break;
    const dim = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const end = `${month}-${pad2(dim)}`;
    const key = periodKey(end, startMonth);
    let acquired = 0;
    if (end > from && end <= today) {
      const fraction = i === 0 ? (dim - f.getDate()) / dim : 1;
      acquired = round2(monthly(first, i) * fraction);
    }
    // Clôture de la période précédente au 1er jour de la nouvelle : arrondi au jour supérieur (sur le bulletin de ce mois, en N-1).
    let rounding = 0;
    if (roundUp && i > 0 && first.getMonth() === startMonth && `${month}-01` <= today) {
      const prev = round2(acqByPeriod.get(key - 1) ?? 0);
      rounding = round2(Math.ceil(prev - 1e-9) - prev);
      if (rounding) acqByPeriod.set(key - 1, prev + rounding);
    }
    const adj = round2(adjustments.filter((a) => a.date.startsWith(month)).reduce((x, a) => x + a.days, 0));
    for (const a of adjustments.filter((x) => x.date.startsWith(month))) {
      const k = periodKey(a.date, startMonth);
      acqByPeriod.set(k, (acqByPeriod.get(k) ?? 0) + a.days);
    }
    acqByPeriod.set(key, (acqByPeriod.get(key) ?? 0) + acquired);
    const takenM = round2(taken.filter((d) => d.date.startsWith(month)).reduce((x, d) => x + d.days, 0));
    balance = round2(balance + acquired + rounding + adj - takenM);
    months.push({ month, end, acquired: round2(acquired + rounding), rounding, adjustment: adj, taken: takenM, balance, future: `${month}-01` > today });
  }

  // Vue « bulletin de paie » : fin du dernier mois écoulé.
  const cutoff = toISODate(new Date(now.getFullYear(), now.getMonth(), 0, 12));
  const cutKey = periodKey(cutoff, startMonth);
  const closedMonths = months.filter((m) => m.end <= cutoff);
  // Acquis par période jusqu'au bulletin (départ + mois + arrondis + ajustements).
  const slipAcq = new Map([[fromPeriod - 1, startOld], [fromPeriod, startN]]);
  const addTo = (k, v) => slipAcq.set(k, (slipAcq.get(k) ?? 0) + v);
  for (const m of closedMonths) {
    addTo(periodKey(m.end, startMonth), m.acquired - m.rounding);
    if (m.rounding) addTo(periodKey(m.end, startMonth) - 1, m.rounding);
  }
  for (const a of adjustments.filter((x) => x.date <= cutoff)) addTo(periodKey(a.date, startMonth), a.days);
  let old = 0;
  let nAcq = 0;
  for (const [k, v] of slipAcq) {
    if (k < cutKey) old += v;
    else if (k === cutKey) nAcq += v;
  }
  if (cutoff < from) { old = startOld; nAcq = startN; }
  const slipTaken = taken.filter((d) => d.date <= cutoff).reduce((x, d) => x + d.days, 0);
  const takenOld = Math.min(slipTaken, Math.max(0, old));
  const sumAll = (list) => round2(list.reduce((x, d) => x + d.days, 0));
  const acquiredTotal = round2(months.reduce((x, m) => x + m.acquired, 0));
  const adjTotal = sumAll(adjustments);
  const takenTotal = sumAll(taken);
  return {
    from, start: round2(startOld + startN), startOld, startN, months, startMonth,
    currentPeriod: periodKey(today, startMonth),
    acquired: acquiredTotal, adjustments: adjTotal, taken: takenTotal,
    planned: sumAll(taken.filter((d) => d.date > today)),
    available: round2(startOld + startN + acquiredTotal + adjTotal - takenTotal),
    payslip: {
      cutoff, periodStart: `${cutKey}-${pad2(startMonth + 1)}-01`,
      n1: { acquired: round2(old), taken: round2(takenOld), balance: round2(old - takenOld) },
      n: { acquired: round2(nAcq), taken: round2(slipTaken - takenOld), balance: round2(nAcq - (slipTaken - takenOld)) },
      after: sumAll(taken.filter((d) => d.date > cutoff)),
    },
  };
}

/** Congés payés (null si non suivis) : période du 1er juin au 31 mai, arrondi au jour supérieur à la clôture. */
export function paidLeaveLedger(state, now) {
  const s = state.settings;
  if (s.paidLeaveBalance === null || s.paidLeaveBalance === undefined) return null;
  return leaveLedger(state, now, {
    type: 'conge', counter: 'cp', from: s.paidLeaveDate ?? toISODate(now),
    startOld: s.paidLeaveBalance, startN: s.paidLeaveN || 0,
    monthly: () => s.paidLeaveMonthly || 0, startMonth: s.paidLeaveStartMonth ?? 5, roundUp: true, unit: s.paidLeaveUnit,
  });
}

/** Compatibilité. */
export function paidLeaveBalance(state, now) {
  return paidLeaveLedger(state, now);
}

/**
 * RTT (null si aucun) : année civile.
 *  - 'forfait' : `rttPerYear` / 12 jours par mois ;
 *  - 'contrat' : part de l'objectif du mois au-delà du seuil hebdo (ex. 39 h → 35 h : 4/39 de chaque jour travaillé), en jours.
 *    Les jours RTT eux-mêmes comptent comme travaillés pour l'acquisition.
 */
export function rttLedger(state, now) {
  const s = state.settings;
  if (s.rttMode === 'none' || !s.rttMode) return null;
  const from = s.rttDate ?? addDays(s.hireDate ?? trackingStartDate(state, now), -1);
  let monthly;
  if (s.rttMode === 'forfait') monthly = () => (s.rttPerYear || 0) / 12;
  else {
    if (!(s.rttThreshold > 0 && s.weeklyHours > s.rttThreshold)) return null;
    const ratio = (s.weeklyHours - s.rttThreshold) / s.weeklyHours;
    const avg = averageDailyTarget(s) || 1;
    monthly = (first) => {
      const y = first.getFullYear();
      const m = first.getMonth();
      let min = 0;
      for (let d = 1; d <= new Date(y, m + 1, 0).getDate(); d++) {
        const date = `${y}-${pad2(m + 1)}-${pad2(d)}`;
        if (date <= from) continue;
        const off = dayOffFor(state.dayOffs, date);
        min += (off?.type === 'rtt' ? baseTarget(s, date) : expectedMinutes(s, state.dayOffs, date)) * ratio;
      }
      // Le prorata du 1er mois est déjà fait jour par jour : on compense la fraction appliquée par le moteur.
      return min / avg;
    };
  }
  const ledger = leaveLedger(state, now, {
    type: 'rtt', counter: 'rtt', from, startOld: s.rttBalance || 0, startN: 0,
    monthly: s.rttMode === 'contrat'
      ? (first, i) => {
          if (i > 0) return monthly(first);
          const f = parseISODate(from);
          const dim = new Date(f.getFullYear(), f.getMonth() + 1, 0).getDate();
          const frac = (dim - f.getDate()) / dim;
          return frac > 0 ? monthly(first) / frac : 0;
        }
      : monthly,
    startMonth: 0, roundUp: false, unit: 'ouvres',
  });
  return { ...ledger, perWeek: s.rttMode === 'contrat' ? Math.round((s.weeklyHours - s.rttThreshold) * 60) : 0 };
}

/** Heure estimée à laquelle l'objectif du jour sera atteint si le pointage continue (ou null). */
export function estimateTargetReachedAt(state, now) {
  if (!getRunningSession(state.sessions)) return null;
  const today = daySummary(state, toISODate(now), now);
  if (today.expected <= 0 || today.worked >= today.expected) return null;
  return new Date(now.getTime() + (today.expected - today.worked) * 60000);
}

function sum(arr, key) {
  return arr.reduce((a, x) => a + x[key], 0);
}
