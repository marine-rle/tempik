/**
 * Jours fériés français (métropole). Calculés, aucune donnée à télécharger.
 * Fêtes mobiles : lundi de Pâques, Ascension (Pâques + 39 j), lundi de Pentecôte (Pâques + 50 j).
 */
const pad = (n) => String(n).padStart(2, '0');
const cache = new Map();

/** Dimanche de Pâques (algorithme de Meeus / grégorien). */
function easter(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day, 12);
}

function iso(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Map 'YYYY-MM-DD' -> nom du jour férié, pour une année. */
export function holidaysOf(year) {
  if (cache.has(year)) return cache.get(year);
  const e = easter(year);
  const plus = (n) => iso(new Date(e.getFullYear(), e.getMonth(), e.getDate() + n, 12));
  const map = new Map([
    [`${year}-01-01`, 'Jour de l’an'],
    [plus(1), 'Lundi de Pâques'],
    [`${year}-05-01`, 'Fête du Travail'],
    [`${year}-05-08`, 'Victoire 1945'],
    [plus(39), 'Ascension'],
    [plus(50), 'Lundi de Pentecôte'],
    [`${year}-07-14`, 'Fête nationale'],
    [`${year}-08-15`, 'Assomption'],
    [`${year}-11-01`, 'Toussaint'],
    [`${year}-11-11`, 'Armistice 1918'],
    [`${year}-12-25`, 'Noël'],
  ]);
  cache.set(year, map);
  return map;
}

/** Nom du jour férié de `date` ('YYYY-MM-DD'), ou null. */
export function holidayName(date) {
  return holidaysOf(Number(date.slice(0, 4))).get(date) ?? null;
}
