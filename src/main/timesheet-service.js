/**
 * Service applicatif : SEUL endroit qui modifie l'état.
 * Toute mutation passe par ici, est validée, sauvegardée, puis notifiée via l'événement 'change'
 * (la fenêtre et l'icône de notification se mettent à jour en écoutant cet événement).
 */
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { daysBetween, isValidISODate, roundDate, todayISO } from '../shared/dates.js';
import { normalizeSettings } from '../shared/settings.js';
import {
  DAY_OFF_TYPES, MAX_PERIOD_DAYS, findOverlap, getRunningSession, periodDays, sessionsStartingOn,
} from '../shared/timesheet.js';
import { migrate } from './store.js';

const slot = (s) => ({ start: s.start, end: s.end ?? null });
const sameMinute = (a, b) => Math.floor(Date.parse(a) / 60000) === Math.floor(Date.parse(b) / 60000);
const offInfo = (d) => (d ? { type: d.type, portion: d.portion, ...(d.minutes ? { minutes: d.minutes } : {}) } : null);

export class TimesheetService extends EventEmitter {
  /** @param {{ load: () => object, save: (state: object) => void }} store */
  constructor(store) {
    super();
    this.store = store;
    this.state = store.load();
    if (!this.state.settings.trackingStart) {
      this.state.settings.trackingStart = todayISO();
      this.#commit();
    }
  }

  getState() {
    return this.state;
  }

  isRunning() {
    return Boolean(getRunningSession(this.state.sessions));
  }

  /* --------------------------------------------------------------- pointage */

  toggle(now = new Date()) {
    return this.isRunning() ? this.stop(now) : this.start(now);
  }

  start(now = new Date()) {
    if (this.isRunning()) return this.state;
    const start = roundDate(now, this.state.settings.roundingMinutes);
    this.state.sessions.push({ id: randomUUID(), start: start.toISOString(), end: null, source: 'live', createdAt: now.toISOString() });
    return this.#commit();
  }

  stop(now = new Date()) {
    const running = getRunningSession(this.state.sessions);
    if (!running) return this.state;
    const end = roundDate(now, this.state.settings.roundingMinutes);
    if (end <= new Date(running.start)) {
      // Session nulle (ex : arrondi) : on la supprime plutôt que de garder une durée de 0.
      this.state.sessions = this.state.sessions.filter((s) => s !== running);
    } else {
      running.end = end.toISOString();
    }
    return this.#commit();
  }

  /* --------------------------------------------------------------- édition */

  /**
   * Remplace toutes les sessions qui COMMENCENT le jour `date` et l'absence de ce jour.
   * @param {string} date 'YYYY-MM-DD'
   * @param {{ sessions: {id?: string, start: string, end: string|null}[], dayOff: {type: string, portion: string}|null }} payload
   */
  saveDay(date, { sessions = [], dayOff = null }) {
    if (!isValidISODate(date)) throw new Error('Date invalide.');
    const now = new Date();
    const cleaned = sessions.map((s) => {
      const start = new Date(s.start);
      const end = s.end ? new Date(s.end) : null;
      if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime()))) throw new Error('Horaire invalide.');
      if (end && end <= start) throw new Error('Une plage se termine avant de commencer.');
      if (start > now) throw new Error('Impossible de saisir des heures dans le futur.');
      if (end && end > now) throw new Error('Impossible de saisir des heures dans le futur.');
      return { id: s.id || randomUUID(), start: start.toISOString(), end: end ? end.toISOString() : null };
    });
    if (cleaned.filter((s) => !s.end).length + (this.#runningOutside(date) ? 1 : 0) > 1) {
      throw new Error('Un seul pointage peut être en cours.');
    }

    const previous = sessionsStartingOn(this.state.sessions, date);
    const replaced = new Set(previous.map((s) => s.id));
    const byId = new Map(previous.map((s) => [s.id, s]));
    const stamp = now.toISOString();
    const log = [];
    // Provenance conservée ; toute différence est tracée dans le journal (minute près : l'éditeur affiche HH:MM).
    const merged = cleaned.map((s) => {
      const old = byId.get(s.id);
      if (!old) {
        log.push({ kind: 'add', date, after: slot(s) });
        return { ...s, source: 'manual', createdAt: stamp };
      }
      const same = sameMinute(old.start, s.start) && (old.end === null ? s.end === null : s.end !== null && sameMinute(old.end, s.end));
      if (same) return old;
      log.push({ kind: 'edit', date, before: slot(old), after: slot(s) });
      return { ...old, start: s.start, end: s.end, editedAt: stamp };
    });
    const kept = new Set(merged.map((s) => s.id));
    for (const old of previous) if (!kept.has(old.id)) log.push({ kind: 'delete', date, before: slot(old) });
    const others = this.state.sessions.filter((s) => !replaced.has(s.id));
    const next = [...others, ...merged];
    const overlap = findOverlap(next, now);
    if (overlap) throw new Error('Deux plages horaires se chevauchent.');

    this.state.sessions = next;
    const offsBefore = this.state.dayOffs.slice();
    this.#applyDayOff(date, dayOff);
    for (const entry of log) this.#log(entry);
    this.#logDayOffs(offsBefore);
    return this.#commit();
  }

  setDayOff(date, dayOff) {
    if (!isValidISODate(date)) throw new Error('Date invalide.');
    const offsBefore = this.state.dayOffs.slice();
    this.#applyDayOff(date, dayOff);
    this.#logDayOffs(offsBefore);
    return this.#commit();
  }

  removeDayOff(id) {
    const offsBefore = this.state.dayOffs.slice();
    this.state.dayOffs = this.state.dayOffs.filter((d) => d.id !== id);
    this.#logDayOffs(offsBefore);
    return this.#commit();
  }

  /** Déclare des heures supp payées (elles sortent du crédit d'heures). */
  payOvertime({ date, minutes, note = '' }) {
    if (!isValidISODate(date)) throw new Error('Date invalide.');
    const m = Math.round(Number(minutes));
    if (!(m > 0) || m > 1000 * 60) throw new Error('Durée invalide.');
    const cleanNote = String(note ?? '').trim().slice(0, 200);
    this.state.overtimePaid = [...(this.state.overtimePaid ?? []), { id: randomUUID(), date, minutes: m, ...(cleanNote ? { note: cleanNote } : {}) }];
    return this.#commit();
  }

  /** Ajustement manuel d'un compteur de jours (cp | rtt), positif ou négatif. */
  addLeaveAdjustment({ date, counter, days, note = '' }) {
    if (!isValidISODate(date)) throw new Error('Date invalide.');
    if (!['cp', 'rtt'].includes(counter)) throw new Error('Compteur inconnu.');
    const d = Math.round(Number(days) * 100) / 100;
    if (!Number.isFinite(d) || d === 0 || Math.abs(d) > 100) throw new Error('Nombre de jours invalide.');
    const cleanNote = String(note ?? '').trim().slice(0, 200);
    this.state.leaveAdjustments = [...(this.state.leaveAdjustments ?? []), { id: randomUUID(), date, counter, days: d, ...(cleanNote ? { note: cleanNote } : {}) }];
    return this.#commit();
  }

  removeLeaveAdjustment(id) {
    this.state.leaveAdjustments = (this.state.leaveAdjustments ?? []).filter((a) => a.id !== id);
    return this.#commit();
  }

  removeOvertimePayment(id) {
    this.state.overtimePaid = (this.state.overtimePaid ?? []).filter((p) => p.id !== id);
    return this.#commit();
  }

  /** Supprime plusieurs absences d'un coup (une période entière). */
  removeDayOffs(ids = []) {
    const set = new Set(ids);
    const offsBefore = this.state.dayOffs.slice();
    this.state.dayOffs = this.state.dayOffs.filter((d) => !set.has(d.id));
    this.#logDayOffs(offsBefore);
    return this.#commit();
  }

  /**
   * Pose (ou modifie) une absence sur une période : un enregistrement par jour travaillé, liés par un groupId.
   * @param {{ from: string, to: string, type: string, portion?: 'full'|'half', startHalf?: boolean,
   *           endHalf?: boolean, note?: string, replaceIds?: string[] }} period
   *   replaceIds : absences remplacées (la période qu'on est en train de modifier).
   *   Les autres absences déjà posées sur ces jours sont remplacées aussi.
   */
  setDayOffPeriod({ from, to, type, portion = 'full', minutes = null, halfPart = 'am', startHalf = false, endHalf = false, note = '', replaceIds = [] }) {
    if (!isValidISODate(from) || !isValidISODate(to)) throw new Error('Date invalide.');
    if (to < from) throw new Error('La date de fin est avant la date de début.');
    if (daysBetween(from, to) >= MAX_PERIOD_DAYS) throw new Error('Période trop longue (un an maximum).');
    if (!DAY_OFF_TYPES[type]) throw new Error("Type d'absence inconnu.");

    const days = periodDays(this.state.settings, { from, to, portion, startHalf, endHalf });
    if (!days.length) throw new Error('Aucun jour travaillé sur cette période.');
    // Récup d'une durée libre (une seule journée) : ex. 10 min.
    const custom = portion === 'custom' && from === to;
    const customMinutes = Math.round(Number(minutes) || 0);
    if (custom && (!DAY_OFF_TYPES[type].byDuration || customMinutes <= 0 || customMinutes > 24 * 60)) {
      throw new Error('Durée de récup invalide.');
    }

    const replaced = new Set(replaceIds);
    const dates = new Set(days.map((d) => d.date));
    const groupId = randomUUID();
    const cleanNote = String(note ?? '').trim().slice(0, 200);
    const offsBefore = this.state.dayOffs.slice();
    this.state.dayOffs = [
      ...this.state.dayOffs.filter((d) => !replaced.has(d.id) && !dates.has(d.date)),
      ...days.map((d) => ({
        id: randomUUID(),
        date: d.date,
        type,
        portion: custom ? 'custom' : d.portion,
        ...(custom ? { minutes: customMinutes } : {}),
        ...(from === to && d.portion === 'half' ? { halfPart: halfPart === 'pm' ? 'pm' : 'am' } : {}),
        groupId,
        ...(cleanNote ? { note: cleanNote } : {}),
      })),
    ];
    this.#logDayOffs(offsBefore);
    return this.#commit();
  }

  updateSettings(patch) {
    this.state.settings = normalizeSettings({ ...this.state.settings, ...patch });
    return this.#commit();
  }

  /** Remplace toutes les données (import d'une sauvegarde). */
  replaceAll(raw) {
    const history = this.state.history ?? [];
    this.state = migrate(raw);
    // L'import ne fait pas disparaître le journal existant, et il y est noté.
    const ids = new Set(this.state.history.map((h) => h.id));
    this.state.history = [...history.filter((h) => !ids.has(h.id)), ...this.state.history].sort((a, b) => a.at.localeCompare(b.at));
    this.#log({ kind: 'import' });
    return this.#commit();
  }

  /* --------------------------------------------------------------- interne */

  #runningOutside(date) {
    const running = getRunningSession(this.state.sessions);
    return running && !sessionsStartingOn([running], date).length;
  }

  #applyDayOff(date, dayOff) {
    const current = this.state.dayOffs.find((d) => d.date === date);
    // Absence inchangée (ex : on corrige seulement les heures) : on la garde telle quelle,
    // pour ne pas la détacher de sa période.
    const wanted = dayOff?.portion === 'half' || dayOff?.portion === 'custom' ? dayOff.portion : 'full';
    if (current && dayOff && current.type === dayOff.type && current.portion === wanted) return;
    this.state.dayOffs = this.state.dayOffs.filter((d) => d.date !== date);
    if (!dayOff || !dayOff.type) return;
    if (!DAY_OFF_TYPES[dayOff.type]) throw new Error("Type d'absence inconnu.");
    this.state.dayOffs.push({
      id: randomUUID(),
      date,
      type: dayOff.type,
      portion: wanted === 'custom' && dayOff.minutes > 0 ? 'custom' : wanted === 'custom' ? 'full' : wanted,
      ...(wanted === 'custom' && dayOff.minutes > 0 ? { minutes: Math.round(dayOff.minutes) } : {}),
      ...(dayOff.note ? { note: String(dayOff.note).slice(0, 200) } : {}),
    });
  }

  /** Ajoute une entrée au journal (jamais modifié ni supprimé par l'appli). */
  #log(entry) {
    this.state.history = [...(this.state.history ?? []), { id: randomUUID(), at: new Date().toISOString(), ...entry }];
  }

  /** Trace les absences ajoutées / changées / retirées par rapport à l'état d'avant. */
  #logDayOffs(before) {
    const key = (d) => (d ? `${d.type}|${d.portion}|${d.minutes ?? ''}` : '');
    const map = (list) => new Map(list.map((d) => [d.date, d]));
    const a = map(before);
    const b = map(this.state.dayOffs);
    for (const date of [...new Set([...a.keys(), ...b.keys()])].sort()) {
      if (key(a.get(date)) !== key(b.get(date))) this.#log({ kind: 'absence', date, before: offInfo(a.get(date)), after: offInfo(b.get(date)) });
    }
  }

  #commit() {
    this.store.save(this.state);
    this.emit('change', this.state);
    return this.state;
  }
}
