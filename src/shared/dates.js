/**
 * Helpers de dates et de durées — purs, sans dépendance, utilisables
 * côté main (Node) comme côté renderer (navigateur).
 *
 * Conventions :
 *  - Une "date" métier est une chaîne locale 'YYYY-MM-DD' (jamais d'objet Date
 *    pour représenter un jour, pour éviter les pièges de fuseau horaire).
 *  - Un instant est un objet Date (ou une chaîne ISO 8601 en stockage).
 *  - Les durées sont exprimées en MINUTES (nombre, éventuellement décimal).
 *  - Les jours de la semaine sont indexés 0 = lundi … 6 = dimanche.
 */

export const DAY_NAMES = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
export const DAY_SHORT = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

export const pad = (n) => String(n).padStart(2, '0');

/** Date -> 'YYYY-MM-DD' (heure locale). */
export function toISODate(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 'YYYY-MM-DD' -> Date à minuit, heure locale. */
export function parseISODate(str) {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isValidISODate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  return toISODate(parseISODate(str)) === str;
}

export function addDays(str, n) {
  const d = parseISODate(str);
  d.setDate(d.getDate() + n);
  return toISODate(d);
}

/** 0 = lundi … 6 = dimanche */
export function dayIndex(str) {
  return (parseISODate(str).getDay() + 6) % 7;
}

/** Lundi de la semaine contenant `str`. */
export function startOfWeek(str) {
  return addDays(str, -dayIndex(str));
}

/** Numéro de semaine ISO 8601. */
export function isoWeekNumber(str) {
  const d = parseISODate(str);
  const target = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const firstThursday = new Date(target.getFullYear(), 0, 4);
  const diff = (target - firstThursday) / 86400000;
  return 1 + Math.round((diff - 3 + ((firstThursday.getDay() + 6) % 7)) / 7);
}

/** Itère les dates de `from` à `to` inclus. */
export function* eachDay(from, to) {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

export function todayISO(now = new Date()) {
  return toISODate(now);
}

export function minutesBetween(a, b) {
  return (b.getTime() - a.getTime()) / 60000;
}

/**
 * Formate une durée en minutes : 468 -> "7h48", -30 -> "-0h30".
 * Avec { signed: true } : "+1h05". Zéro n'a jamais de signe négatif.
 */
export function formatDuration(minutes, { signed = false } = {}) {
  const abs = Math.round(Math.abs(minutes));
  const negative = minutes < 0 && abs > 0;
  const sign = negative ? '-' : signed && abs > 0 ? '+' : '';
  return `${sign}${Math.floor(abs / 60)}h${pad(abs % 60)}`;
}

/** Durée en "H:MM:SS" (pour les chronos). */
export function formatTimer(minutes) {
  const totalSec = Math.max(0, Math.floor(minutes * 60));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}:${pad(m)}:${pad(s)}`;
}

/** Date -> "HH:MM" */
export function formatClock(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "HH:MM" -> minutes. Retourne null si invalide. */
export function parseHM(str) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(str).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59) return null;
  return h * 60 + min;
}

/** minutes -> "HH:MM" */
export function formatHM(minutes) {
  const abs = Math.round(Math.abs(minutes));
  return `${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * Parse une durée signée saisie par l'utilisateur.
 * Accepte : "+2h30", "-1:15", "3.5", "-0,5", "45m", "2h". Retourne des minutes ou null.
 */
export function parseSignedDuration(input) {
  const str = String(input ?? '').trim().replace(/\s+/g, '').toLowerCase();
  if (str === '') return 0;
  const m = /^([+-]?)(.*)$/.exec(str);
  const sign = m[1] === '-' ? -1 : 1;
  const body = m[2];
  let minutes = null;
  let r;
  if ((r = /^(\d+)[h:](\d{1,2})?(?:m|min)?$/.exec(body))) {
    const mm = r[2] ? Number(r[2]) : 0;
    if (mm > 59) return null;
    minutes = Number(r[1]) * 60 + mm;
  } else if ((r = /^(\d+)(?:m|min)$/.exec(body))) {
    minutes = Number(r[1]);
  } else if ((r = /^(\d+(?:[.,]\d+)?)$/.exec(body))) {
    minutes = Math.round(Number(r[1].replace(',', '.')) * 60);
  }
  return minutes === null ? null : sign * minutes;
}

/** Combine 'YYYY-MM-DD' + 'HH:MM' -> Date locale. */
export function combineDateTime(dateStr, hm) {
  const d = parseISODate(dateStr);
  const mins = parseHM(hm);
  d.setMinutes(mins ?? 0);
  return d;
}

/** Arrondit un instant au multiple de `step` minutes le plus proche. */
export function roundDate(date, step) {
  if (!step || step <= 1) {
    const d = new Date(date);
    d.setSeconds(0, 0);
    return d;
  }
  const ms = step * 60000;
  const local = date.getTime() - date.getTimezoneOffset() * 60000;
  const rounded = Math.round(local / ms) * ms;
  return new Date(rounded + date.getTimezoneOffset() * 60000);
}

const longFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const longFmtYear = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });

/** "lundi 23 novembre" (année ajoutée si différente de l'année courante). */
export function formatLongDate(str, now = new Date()) {
  const d = parseISODate(str);
  return (d.getFullYear() === now.getFullYear() ? longFmt : longFmtYear).format(d);
}

/** "23 nov." */
export function formatShortDate(str) {
  return shortFmt.format(parseISODate(str));
}

/** Nombre de jours entre deux dates 'YYYY-MM-DD' (b − a). */
export function daysBetween(a, b) {
  return Math.round((parseISODate(b) - parseISODate(a)) / 86400000);
}

/**
 * Ancienneté entre `from` et `to` ('YYYY-MM-DD') en années / mois / jours révolus.
 * Renvoie null si `to` est avant `from`.
 */
export function seniority(from, to) {
  if (!from || to < from) return null;
  const a = parseISODate(from);
  const b = parseISODate(to);
  let years = b.getFullYear() - a.getFullYear();
  let months = b.getMonth() - a.getMonth();
  let days = b.getDate() - a.getDate();
  if (days < 0) {
    months -= 1;
    days += new Date(b.getFullYear(), b.getMonth(), 0).getDate(); // jours du mois précédent
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }
  return { years, months, days, totalDays: daysBetween(from, to) };
}

/** "2 ans et 3 mois", "5 mois", "12 jours", "Premier jour". */
export function formatSeniority(s) {
  if (!s) return '';
  const parts = [];
  if (s.years) parts.push(`${s.years} an${s.years > 1 ? 's' : ''}`);
  if (s.months) parts.push(`${s.months} mois`);
  if (!s.years && !s.months) return s.days ? `${s.days} jour${s.days > 1 ? 's' : ''}` : 'Premier jour';
  return parts.join(' et ');
}

/** Vrai si `date` est un anniversaire (même jour et même mois) de `from`, hors le jour même. */
export function isAnniversary(from, date) {
  return Boolean(from) && date > from && from.slice(5) === date.slice(5);
}

/**
 * Lit une heure tapée librement (pavé numérique compris) et renvoie "HH:MM", ou null si illisible.
 * Accepte : "9" → 09:00, "17" → 17:00, "930" → 09:30, "0930"/"1730", "9h", "9h30", "9:30", "9.30".
 */
export function parseTimeInput(str) {
  const s = String(str ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!s) return null;
  let h;
  let m;
  let match;
  if ((match = /^(\d{1,2})(?:[:h.,](\d{0,2}))?$/.exec(s)) && (match[2] !== undefined || s.length <= 2)) {
    h = Number(match[1]);
    m = match[2] ? Number(match[2].padEnd(2, '0')) : 0;
  } else if ((match = /^(\d{3,4})$/.exec(s))) {
    h = Number(s.slice(0, -2));
    m = Number(s.slice(-2));
  } else return null;
  if (h > 23 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
