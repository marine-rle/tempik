/**
 * Persistance : un simple fichier JSON dans le dossier de données utilisateur
 * (%APPDATA%\Tempik\data.json sous Windows).
 *
 *  - Écriture atomique (fichier temporaire + rename) pour ne jamais corrompre les données.
 *  - Copie de sauvegarde (data.backup.json) au démarrage.
 *  - Champ `version` + fonction `migrate` pour faire évoluer le format proprement.
 */
import fs from 'node:fs';
import path from 'node:path';
import { normalizeSettings } from '../shared/settings.js';

export const DATA_VERSION = 2;

const isDate = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

export function emptyState() {
  return { version: DATA_VERSION, sessions: [], dayOffs: [], overtimePaid: [], leaveAdjustments: [], history: [], settings: normalizeSettings() };
}

/** Met un objet brut (fichier, import) au format courant. Lève une erreur si inexploitable. */
export function migrate(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Fichier de données invalide.');
  if (!Array.isArray(raw.sessions) || !Array.isArray(raw.dayOffs)) {
    throw new Error('Fichier de données invalide : sessions ou absences manquantes.');
  }
  const data = { ...raw };
  // v2 : absences regroupées en périodes (groupId facultatif) + plages horaires par jour
  // (settings.schedule, reconstruite par normalizeSettings) + date d'arrivée. Rien à transformer.
  data.version = DATA_VERSION;
  data.sessions = data.sessions
    .filter((s) => s && s.id && !Number.isNaN(Date.parse(s.start)))
    .map((s) => ({
      id: String(s.id), start: s.start, end: s.end ?? null,
      ...(s.note ? { note: String(s.note) } : {}),
      // Provenance (preuve) : 'live' = pointée avec le bouton, 'manual' = saisie après coup.
      ...(s.source === 'live' || s.source === 'manual' ? { source: s.source } : {}),
      ...(isDate(s.createdAt) ? { createdAt: s.createdAt } : {}),
      ...(isDate(s.editedAt) ? { editedAt: s.editedAt } : {}),
    }));
  // Journal des modifications (append-only, jamais réécrit par l'appli).
  data.history = (Array.isArray(raw.history) ? raw.history : [])
    .filter((h) => h && h.id && isDate(h.at) && typeof h.kind === 'string')
    .map((h) => ({ id: String(h.id), at: h.at, kind: h.kind, ...(h.date ? { date: String(h.date) } : {}), ...(h.before !== undefined ? { before: h.before } : {}), ...(h.after !== undefined ? { after: h.after } : {}) }));
  data.dayOffs = data.dayOffs
    .filter((d) => d && d.id && /^\d{4}-\d{2}-\d{2}$/.test(d.date))
    .map((d) => ({ id: String(d.id), date: d.date, type: d.type, portion: d.portion === 'half' ? 'half' : d.portion === 'custom' && d.minutes > 0 ? 'custom' : 'full', ...(d.portion === 'custom' && d.minutes > 0 ? { minutes: Math.round(d.minutes) } : {}), ...(d.note ? { note: String(d.note) } : {}), ...(d.groupId ? { groupId: String(d.groupId) } : {}), ...(d.halfPart === 'am' || d.halfPart === 'pm' ? { halfPart: d.halfPart } : {}) }));
  // Heures supp payées (facultatif) : [{ id, date, minutes, note? }]
  data.overtimePaid = (Array.isArray(raw.overtimePaid) ? raw.overtimePaid : [])
    .filter((p) => p && p.id && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && Number(p.minutes) > 0)
    .map((p) => ({ id: String(p.id), date: p.date, minutes: Math.round(Number(p.minutes)), ...(p.note ? { note: String(p.note).slice(0, 200) } : {}) }));
  // Ajustements manuels des compteurs (jours d'ancienneté, fractionnement, correction) : [{ id, date, counter: 'cp'|'rtt', days, note? }]
  data.leaveAdjustments = (Array.isArray(raw.leaveAdjustments) ? raw.leaveAdjustments : [])
    .filter((a) => a && a.id && /^\d{4}-\d{2}-\d{2}$/.test(a.date) && ['cp', 'rtt'].includes(a.counter) && Number.isFinite(Number(a.days)) && Number(a.days) !== 0)
    .map((a) => ({ id: String(a.id), date: a.date, counter: a.counter, days: Math.round(Number(a.days) * 100) / 100, ...(a.note ? { note: String(a.note).slice(0, 200) } : {}) }));
  data.settings = normalizeSettings(data.settings);
  return data;
}

export function createStore(dir) {
  const file = path.join(dir, 'data.json');
  const backup = path.join(dir, 'data.backup.json');
  fs.mkdirSync(dir, { recursive: true });

  function load() {
    if (!fs.existsSync(file)) return emptyState();
    try {
      const data = migrate(JSON.parse(fs.readFileSync(file, 'utf8')));
      fs.copyFileSync(file, backup);
      return data;
    } catch (err) {
      // Fichier corrompu : on le met de côté plutôt que de l'écraser.
      const broken = path.join(dir, `data.corrupted-${Date.now()}.json`);
      fs.renameSync(file, broken);
      console.error(`[store] data.json illisible, déplacé vers ${broken}`, err);
      if (fs.existsSync(backup)) {
        try {
          return migrate(JSON.parse(fs.readFileSync(backup, 'utf8')));
        } catch { /* on repart de zéro */ }
      }
      return emptyState();
    }
  }

  function save(state) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  return { dir, file, load, save };
}
