/**
 * Paramètres de l'application : valeurs par défaut et normalisation.
 * Partagé main/renderer pour que l'UI puisse afficher les valeurs par défaut.
 *
 * Horaires : chaque jour travaillé a une « plage de travail » { start, end, breakMinutes }.
 * L'objectif du jour (dailyTargets) en est DÉDUIT : fin − début − pause.
 * Si un ancien fichier n'a que dailyTargets, la plage est reconstruite (début 08:30, 1h de pause).
 */
import { formatHM, isValidISODate, parseHM } from './dates.js';

/** Plage type d'un jour : 08:30 → 17:18 avec 1h de pause = 7h48 (39h sur 5 jours). */
export const DEFAULT_DAY_SCHEDULE = Object.freeze({ start: '08:30', end: '17:18', breakMinutes: 60 });

/** 39h réparties sur 5 jours = 7h48 (468 min) par jour. */
export const DEFAULT_SETTINGS = Object.freeze({
  /** Objectif hebdomadaire de référence, en heures (sert au bouton "Répartir"). */
  weeklyHours: 39,
  /** Plage de travail par jour (index 0 = lundi … 6 = dimanche), null = jour non travaillé. */
  schedule: [0, 1, 2, 3, 4].map(() => ({ ...DEFAULT_DAY_SCHEDULE })).concat([null, null]),
  /** Objectif journalier en minutes (déduit de `schedule`). 0 = jour non travaillé. */
  dailyTargets: [468, 468, 468, 468, 468, 0, 0],
  /** Date 'YYYY-MM-DD' à partir de laquelle le solde est calculé (null = 1er lancement). */
  trackingStart: null,
  /** Point de départ choisi par l'utilisateur (sinon Tempik le propose sur l'accueil). */
  startConfigured: false,
  /** Solde reporté au démarrage du suivi, en minutes (peut être négatif). */
  initialBalance: 0,
  /**
   * Congés payés : solde lu sur le bulletin de paie (en jours, null = non suivi), à la date `paidLeaveDate`,
   * + `paidLeaveMonthly` jours acquis à chaque fin de mois suivante (2,08 j ouvrés ≈ 25 j/an ; 0 = pas d'acquisition auto).
   */
  paidLeaveBalance: null, // solde N-1 au bulletin (null = congés payés non suivis)
  paidLeaveN: 0, // acquis N au bulletin (période en cours)
  paidLeaveDate: null,
  paidLeaveMonthly: 2.08,
  /** Décompte des congés payés : 'ouvres' (lun-ven, 25 j/an) ou 'ouvrables' (lun-sam, 30 j/an : le samedi après un vendredi posé compte). */
  paidLeaveUnit: 'ouvres',
  /** Mois de début de la période de congés (0 = janvier … 5 = juin, le plus courant). */
  paidLeaveStartMonth: 5,
  /**
   * RTT : 'none' | 'contrat' (heures du contrat au-delà de `rttThreshold` h/sem.) | 'forfait' (`rttPerYear` jours par an civil).
   * Point de départ : `rttBalance` jours au soir du `rttDate` (bulletin), ou 0 depuis l'arrivée.
   */
  rttMode: 'none',
  rttPerYear: 10,
  rttBalance: 0,
  rttDate: null,
  /** Date d'arrivée dans l'entreprise 'YYYY-MM-DD' (null = non renseignée). Aucun objectif avant. */
  hireDate: null,
  /** Jours fériés français comptés automatiquement (pas d'objectif ces jours-là). */
  autoHolidays: true,
  /**
   * RTT : les heures du contrat au-delà de ce seuil hebdomadaire (ex. 35 h pour un contrat de 39 h)
   * donnent des jours RTT. 0 = pas de RTT acquis automatiquement.
   */
  rttThreshold: 0,
  /** Heures supp payées par l'employeur : affiche « Déclarer des heures payées » (sinon masqué et non compté). */
  overtimePayable: false,
  /** Alternance : active le type d'absence « École ». */
  apprentice: false,
  /** Heures d'école par semaine : un jour d'école compte (ces heures ÷ jours travaillés) de travail. */
  schoolWeeklyHours: 35,

  /** Lancer l'application à l'ouverture de session Windows. */
  launchAtStartup: false,
  /** Au lancement automatique, démarrer réduit dans la zone de notification. */
  startMinimized: true,
  /** Fermer la fenêtre la réduit dans la zone de notification au lieu de quitter. */
  closeToTray: true,

  /** Vérifier une fois par jour si une nouvelle version est publiée (seul le numéro de version est demandé). */
  checkUpdates: true,

  /** Raccourci clavier global pour pointer / dépointer sans ouvrir la fenêtre ('' = désactivé). */
  globalShortcut: 'Control+Alt+P',

  /** Arrondi des pointages en minutes (0 = à la minute près, sinon 5, 10, 15…). */
  roundingMinutes: 0,

  /** Notification quand l'objectif du jour est atteint pendant un pointage. */
  notifyTargetReached: true,
  /** Rappel "as-tu oublié de dépointer ?" après N heures de session continue (0 = désactivé). */
  forgotReminderHours: 10,
  /** Rappel à l'heure indiquée ('HH:MM') si aucun pointage un jour travaillé ('' = désactivé). */
  startReminderTime: '',

  /** 'system' | 'light' | 'dark' */
  theme: 'system',

  /* ---- Accessibilité ---- */
  /** Police : 'standard' (Segoe UI) | 'lisible' (Verdana) | 'opendys' (OpenDyslexic, intégrée) | 'dys' (Comic Sans, forme des lettres distincte) | 'simple' (Arial). */
  a11yFont: 'standard',
  /** Taille du texte et de l'interface, en % (100, 115, 130, 150). */
  a11yScale: 100,
  /** Espacement du texte (lettres, mots, lignes) : 'normal' | 'large' (recommandé dyslexie). */
  a11ySpacing: 'normal',
  /** Texte plus gras. */
  a11yBold: false,
  /** Contraste renforcé (textes plus foncés, bordures visibles). */
  a11yContrast: false,
  /** Couleurs des absences : 'standard' | 'daltonien' (palette Okabe-Ito). */
  a11yPalette: 'standard',
  /** Couleur principale de l'interface : 'indigo' | 'bleu' | 'sarcelle' | 'graphite'. */
  a11yAccent: 'indigo',
  /** Animations : 'system' (suit Windows) | 'reduce' (aucune animation). */
  a11yMotion: 'system',
  /** Contour bien visible autour de l'élément sélectionné au clavier. */
  a11yFocus: false,
  /** Souligner les liens et boutons texte. */
  a11yUnderline: false,
});

export const A11Y_CHOICES = Object.freeze({
  a11yFont: ['standard', 'lisible', 'opendys', 'dys', 'simple'],
  a11yScale: [100, 115, 130, 150],
  a11ySpacing: ['normal', 'large'],
  a11yPalette: ['standard', 'daltonien'],
  a11yAccent: ['indigo', 'bleu', 'sarcelle', 'graphite'],
  a11yMotion: ['system', 'reduce'],
});

export const ROUNDING_OPTIONS = [0, 5, 10, 15, 30];
export const THEMES = ['system', 'light', 'dark'];
export const SHORTCUTS = ['Control+Alt+P', 'Control+Shift+P', 'Control+Alt+Space', ''];

/** Durée travaillée d'une plage (minutes) : fin − début − pause, jamais négative. */
export function scheduleMinutes(day) {
  if (!day) return 0;
  const start = parseHM(day.start);
  const end = parseHM(day.end);
  if (start === null || end === null) return 0;
  return Math.max(0, end - start - (day.breakMinutes || 0));
}

/** Normalise une plage : heures valides, fin après le début, pause raisonnable. Renvoie null si inexploitable. */
export function normalizeDaySchedule(day) {
  if (!day || typeof day !== 'object') return null;
  let start = parseHM(day.start);
  let end = parseHM(day.end);
  if (start === null || end === null) return null;
  start = clamp(start, 0, 1438);
  end = clamp(end, start + 1, 1439);
  const breakMinutes = clamp(Math.round(Number(day.breakMinutes) || 0), 0, Math.max(0, end - start - 1));
  return { start: formatHM(start), end: formatHM(end), breakMinutes };
}

/**
 * Construit des plages à partir d'objectifs en minutes, en gardant le début et la pause
 * de l'ancienne plage du jour (ou de la première plage connue) et en ajustant l'heure de fin.
 */
export function scheduleFromTargets(targets, previous = null) {
  const fallback = previous?.find(Boolean) ?? DEFAULT_DAY_SCHEDULE;
  return targets.map((t, i) => {
    if (!(t > 0)) return null;
    const base = previous?.[i] ?? fallback;
    const start = parseHM(base.start) ?? parseHM(DEFAULT_DAY_SCHEDULE.start);
    let breakMinutes = Math.max(0, Number(base.breakMinutes) || 0);
    let end = start + t + breakMinutes;
    if (end > 1439) {
      // Journée trop longue pour tenir avant minuit : on rogne d'abord la pause.
      breakMinutes = Math.max(0, breakMinutes - (end - 1439));
      end = Math.min(1439, start + t + breakMinutes);
    }
    return normalizeDaySchedule({ start: formatHM(start), end: formatHM(end), breakMinutes });
  });
}

/** Fusionne des paramètres partiels avec les valeurs par défaut et corrige les valeurs invalides. */
export function normalizeSettings(input = {}) {
  const s = { ...DEFAULT_SETTINGS, ...input };

  const targets = Array.isArray(s.dailyTargets) ? s.dailyTargets.slice(0, 7) : [];
  while (targets.length < 7) targets.push(0);
  const cleanTargets = targets.map((v) => clamp(Math.round(Number(v) || 0), 0, 24 * 60));

  // La plage de travail fait foi ; sans plage (ancien fichier), on la reconstruit depuis les objectifs.
  const hasSchedule = Array.isArray(input.schedule);
  if (hasSchedule) {
    const sched = input.schedule.slice(0, 7);
    while (sched.length < 7) sched.push(null);
    s.schedule = sched.map(normalizeDaySchedule);
  } else {
    s.schedule = scheduleFromTargets(cleanTargets);
  }
  s.dailyTargets = s.schedule.map(scheduleMinutes);

  s.weeklyHours = clamp(Number(s.weeklyHours) || 0, 0, 80);
  s.rttThreshold = clamp(Number(s.rttThreshold) || 0, 0, 80);
  s.schoolWeeklyHours = clamp(Number(s.schoolWeeklyHours) || 0, 0, 80);
  s.initialBalance = Math.round(Number(s.initialBalance) || 0);
  s.roundingMinutes = ROUNDING_OPTIONS.includes(Number(s.roundingMinutes)) ? Number(s.roundingMinutes) : 0;
  s.forgotReminderHours = clamp(Number(s.forgotReminderHours) || 0, 0, 24);
  s.startReminderTime = /^\d{2}:\d{2}$/.test(s.startReminderTime) ? s.startReminderTime : '';
  s.theme = THEMES.includes(s.theme) ? s.theme : 'system';
  s.globalShortcut = SHORTCUTS.includes(s.globalShortcut) ? s.globalShortcut : DEFAULT_SETTINGS.globalShortcut;
  for (const [key, allowed] of Object.entries(A11Y_CHOICES)) {
    const v = key === 'a11yScale' ? Number(s[key]) : s[key];
    s[key] = allowed.includes(v) ? v : DEFAULT_SETTINGS[key];
  }
  for (const key of ['a11yBold', 'a11yContrast', 'a11yFocus', 'a11yUnderline']) s[key] = Boolean(s[key]);
  for (const key of ['checkUpdates', 'launchAtStartup', 'startMinimized', 'closeToTray', 'notifyTargetReached', 'autoHolidays', 'apprentice', 'overtimePayable', 'startConfigured']) {
    s[key] = Boolean(s[key]);
  }
  if (s.trackingStart !== null && !isValidISODate(s.trackingStart)) s.trackingStart = null;
  if (s.hireDate !== null && !isValidISODate(s.hireDate)) s.hireDate = null;
  s.paidLeaveBalance = s.paidLeaveBalance === null || s.paidLeaveBalance === '' || !Number.isFinite(Number(s.paidLeaveBalance))
    ? null : Math.round(clamp(Number(s.paidLeaveBalance), -100, 400) * 100) / 100;
  if (s.paidLeaveDate !== null && !isValidISODate(s.paidLeaveDate)) s.paidLeaveDate = null;
  s.paidLeaveN = Math.round(clamp(Number(s.paidLeaveN) || 0, -100, 400) * 100) / 100;
  if (!['ouvres', 'ouvrables'].includes(s.paidLeaveUnit)) s.paidLeaveUnit = 'ouvres';
  { const m = Number(s.paidLeaveStartMonth); s.paidLeaveStartMonth = Number.isInteger(m) && m >= 0 && m <= 11 ? m : 5; }
  if (!['none', 'contrat', 'forfait'].includes(s.rttMode)) s.rttMode = s.rttThreshold > 0 ? 'contrat' : 'none';
  s.rttPerYear = Math.round(clamp(Number(s.rttPerYear) || 0, 0, 60) * 100) / 100;
  s.rttBalance = Math.round(clamp(Number(s.rttBalance) || 0, -100, 400) * 100) / 100;
  if (s.rttDate !== null && !isValidISODate(s.rttDate)) s.rttDate = null;
  s.paidLeaveMonthly = Math.round(clamp(Number(s.paidLeaveMonthly) || 0, 0, 5) * 100) / 100;
  return s;
}

/** Répartit `weeklyHours` à parts égales sur les jours cochés (arrondi à la minute, les minutes restantes vont aux premiers jours). */
export function distributeWeeklyHours(weeklyHours, workdays) {
  const total = Math.round(weeklyHours * 60);
  const count = workdays.filter(Boolean).length;
  if (count === 0) return [0, 0, 0, 0, 0, 0, 0];
  const base = Math.floor(total / count);
  let remainder = total - base * count;
  return workdays.map((on) => {
    if (!on) return 0;
    if (remainder > 0) {
      remainder -= 1;
      return base + 1;
    }
    return base;
  });
}

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}
