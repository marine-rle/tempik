/**
 * Relevé d'heures imprimable (HTML autonome -> PDF via Electron).
 * Pensé comme une pièce justificative : provenance de chaque plage, historique des
 * modifications de la période, date de génération et empreinte du contenu.
 */
import { eachDay, formatClock, formatDuration, formatLongDate, parseISODate } from './dates.js';
import { DAY_OFF_TYPES, buildWorkedIndex, daySummary, sessionsStartingOn } from './timesheet.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = (n) => String(n).padStart(2, '0');
export const stamp = (iso) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} à ${formatClock(d)}`; };
const dateFr = (iso) => { const d = parseISODate(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const slotText = (x) => (x ? `${formatClock(new Date(x.start))} → ${x.end ? formatClock(new Date(x.end)) : 'en cours'}` : '');
const offText = (o) => {
  if (!o) return 'aucune';
  const t = DAY_OFF_TYPES[o.type]?.label ?? o.type;
  return o.portion === 'custom' ? `${t} ${formatDuration(o.minutes)}` : o.portion === 'half' ? `${t} (demi-journée)` : t;
};
export function describeChange(h) {
  switch (h.kind) {
    case 'add': return `Plage ajoutée : ${slotText(h.after)}`;
    case 'edit': return `Plage modifiée : ${slotText(h.before)} devient ${slotText(h.after)}`;
    case 'delete': return `Plage supprimée : ${slotText(h.before)}`;
    case 'absence': return !h.before ? `Absence posée : ${offText(h.after)}` : !h.after ? `Absence retirée : ${offText(h.before)}` : `Absence changée : ${offText(h.before)} devient ${offText(h.after)}`;
    case 'import': return 'Import d’une sauvegarde';
    default: return h.kind;
  }
}

/** Lignes du relevé (une par jour travaillé, absent ou pointé). */
export function reportRows(state, { from, to }, now = new Date()) {
  const index = buildWorkedIndex(state.sessions, now);
  const rows = [];
  for (const date of eachDay(from, to)) {
    const d = daySummary(state, date, now, index);
    const sessions = sessionsStartingOn(state.sessions, date).slice().sort((a, b) => a.start.localeCompare(b.start));
    if (!sessions.length && !d.dayOff && d.expected <= 0 && !d.holiday) continue;
    rows.push({
      date,
      sessions: sessions.map((s) => ({ start: s.start, end: s.end, source: s.source ?? null, createdAt: s.createdAt ?? null, editedAt: s.editedAt ?? null })),
      worked: d.worked, expected: d.expected, base: d.base, delta: d.isFuture ? 0 : d.delta,
      dayOff: d.dayOff ? { type: d.dayOff.type, portion: d.dayOff.portion, minutes: d.dayOff.minutes ?? null } : null,
      holiday: d.holiday ?? null,
    });
  }
  const history = (state.history ?? []).filter((h) => !h.date || (h.date >= from && h.date <= to)).sort((a, b) => a.at.localeCompare(b.at));
  return { from, to, rows, history };
}

export function reportHtml(data, { generatedAt, version = '', hash = '' }) {
  const { from, to, rows, history } = data;
  const tot = rows.reduce((a, r) => ({ worked: a.worked + r.worked, expected: a.expected + r.expected, delta: a.delta + r.delta }), { worked: 0, expected: 0, delta: 0 });
  const counts = rows.flatMap((r) => r.sessions).reduce((a, s) => { a[s.source ?? 'old'] = (a[s.source ?? 'old'] ?? 0) + 1; return a; }, {});
  const mark = (s) => [
    s.source === 'live' ? '<span class="m live" title="pointée en direct">●</span>' : '',
    s.source === 'manual' ? `<span class="m man">✎</span><small> saisie le ${esc(stamp(s.createdAt))}</small>` : '',
    s.editedAt ? `<span class="m ed">*</span><small> modifiée le ${esc(stamp(s.editedAt))}</small>` : '',
  ].join('');
  const body = rows.map((r) => `
    <tr>
      <td class="date">${esc(formatLongDate(r.date, parseISODate(r.date)))}<br><small>${dateFr(r.date)}</small></td>
      <td>${r.sessions.length ? r.sessions.map((s) => `<div class="slot">${esc(slotText(s))} ${mark(s)}</div>`).join('') : '<span class="muted">—</span>'}</td>
      <td class="num">${formatDuration(r.worked)}</td>
      <td class="num">${formatDuration(r.expected)}</td>
      <td class="num ${r.delta > 0 ? 'pos' : r.delta < 0 ? 'neg' : ''}">${formatDuration(r.delta, { signed: true })}</td>
      <td>${r.holiday ? `Férié (${esc(r.holiday)})` : ''}${r.dayOff ? esc(offText(r.dayOff)) : ''}</td>
    </tr>`).join('');
  const hist = history.length
    ? `<table class="hist"><thead><tr><th>Enregistré le</th><th>Jour concerné</th><th>Changement</th></tr></thead><tbody>${history.map((h) => `<tr><td>${esc(stamp(h.at))}</td><td>${h.date ? dateFr(h.date) : '—'}</td><td>${esc(describeChange(h))}</td></tr>`).join('')}</tbody></table>`
    : '<p class="muted">Aucune modification enregistrée sur cette période.</p>';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Relevé d'heures ${dateFr(from)} – ${dateFr(to)}</title>
<style>
  @page { size: A4; margin: 14mm 12mm 16mm; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #1b1d2a; font-size: 10.5pt; margin: 0; }
  h1 { font-size: 17pt; margin: 0 0 2px; } h2 { font-size: 11.5pt; margin: 18px 0 6px; text-transform: uppercase; letter-spacing: .04em; color: #4b4f66; }
  .sub { color: #6b7085; margin: 0 0 12px; }
  .sum { display: flex; gap: 10px; margin: 10px 0 4px; } .sum div { flex: 1; border: 1px solid #e3e6f0; border-radius: 8px; padding: 6px 10px; }
  .sum small { display: block; color: #6b7085; font-size: 8.5pt; } .sum b { font-size: 13pt; }
  table { width: 100%; border-collapse: collapse; } th { text-align: left; font-size: 8.5pt; color: #6b7085; border-bottom: 1.5px solid #c9cdda; padding: 5px 6px; }
  td { border-bottom: 1px solid #e9ebf2; padding: 5px 6px; vertical-align: top; } tr { page-break-inside: avoid; }
  .date { white-space: nowrap; text-transform: capitalize; } .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .pos { color: #047857; } .neg { color: #b91c1c; } small, .muted { color: #6b7085; font-size: 8.5pt; }
  .slot { white-space: nowrap; } .m { font-weight: 700; margin-left: 4px; } .live { color: #10b981; } .man { color: #6b7085; } .ed { color: #d97706; }
  .legend { margin-top: 8px; color: #4b4f66; font-size: 8.5pt; line-height: 1.6; }
  .hist td, .hist th { font-size: 9pt; }
  footer { margin-top: 18px; border-top: 1px solid #e3e6f0; padding-top: 6px; color: #6b7085; font-size: 8pt; word-break: break-all; }
</style></head><body>
  <h1>Relevé d'heures</h1>
  <p class="sub">Du ${esc(formatLongDate(from, parseISODate(from)))} au ${esc(formatLongDate(to, parseISODate(to)))} ${parseISODate(to).getFullYear()} · généré le ${esc(stamp(generatedAt))}</p>
  <div class="sum">
    <div><small>Temps travaillé</small><b>${formatDuration(tot.worked)}</b></div>
    <div><small>Objectif</small><b>${formatDuration(tot.expected)}</b></div>
    <div><small>Écart (heures supp)</small><b class="${tot.delta > 0 ? 'pos' : tot.delta < 0 ? 'neg' : ''}">${formatDuration(tot.delta, { signed: true })}</b></div>
    <div><small>Plages pointées en direct</small><b>${counts.live ?? 0} / ${rows.reduce((a, r) => a + r.sessions.length, 0)}</b></div>
  </div>
  <h2>Détail par jour</h2>
  <table><thead><tr><th>Jour</th><th>Plages</th><th class="num">Travaillé</th><th class="num">Objectif</th><th class="num">Écart</th><th>Absence</th></tr></thead><tbody>${body}</tbody></table>
  <p class="legend"><b class="live">●</b> pointée en direct avec le bouton (heure de l'horloge au moment du pointage) ·
    <b class="man">✎</b> ajoutée à la main, avec sa date de saisie ·
    <b class="ed">*</b> modifiée après coup (voir l'historique ci-dessous). Les plages sans signe datent d'avant le suivi de provenance.</p>
  <h2>Historique des modifications</h2>
  ${hist}
  <footer>Généré par Tempik ${esc(version)} le ${esc(stamp(generatedAt))}.${hash ? ` Empreinte SHA-256 du contenu : ${esc(hash)}` : ''}</footer>
</body></html>`;
}
