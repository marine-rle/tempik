/**
 * Frise d'une journée de travail : plage prévue (horaires), plages pointées, pauses,
 * trait « maintenant » et fin estimée. Échelle adaptative (s'élargit aux heures réellement pointées).
 */
import { formatClock, formatDuration, formatHM } from '../../../shared/dates.js';
import { html } from './dom.js';

const mins = (d) => d.getHours() * 60 + d.getMinutes();
const segMinutes = (s) => ({ a: mins(s.start), b: mins(s.end) || 1440, running: s.running, start: s.start, end: s.end });

/** Échelle [from, to] (minutes) couvrant les plages données, arrondie à l'heure, 10h minimum. */
export function timelineRange(items) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const it of items) {
    if (!it) continue;
    lo = Math.min(lo, it.a);
    hi = Math.max(hi, it.b);
  }
  if (!Number.isFinite(lo)) { lo = 8 * 60; hi = 18 * 60; }
  let from = Math.floor((lo - 30) / 60) * 60;
  let to = Math.ceil((hi + 30) / 60) * 60;
  while (to - from < 600) { from -= 30; to += 30; }
  from = Math.max(0, Math.floor(from / 60) * 60);
  to = Math.min(1440, Math.ceil(to / 60) * 60);
  return { from, to };
}

/**
 * Plage prévue d'une journée, calée sur les pointages réels :
 * de l'arrivée jusqu'à l'heure où l'objectif est (ou sera) atteint, pauses réellement prises comprises.
 * Ex : arrivée 9:00, objectif 7h48, 40 min de pause → 9:00 – 17:28.
 * @returns {{ start, end, breakMinutes, reached } | null}  (minutes depuis minuit)
 */
export function expectedRange(segments, expected, nowMin = null) {
  const segs = segments.map(segMinutes);
  if (!segs.length || !(expected > 0)) return null;
  const start = segs[0].a;
  let acc = 0;
  let end = null;
  for (const s of segs) {
    const dur = Math.max(0, s.b - s.a);
    if (acc + dur >= expected) { end = s.a + (expected - acc); break; }
    acc += dur;
  }
  const reached = end !== null;
  if (!reached) {
    const last = segs.at(-1);
    // Pas encore atteint : on part de maintenant (pause en cours comprise) ou de la dernière sortie.
    end = Math.max(nowMin ?? last.b, last.b) + (expected - acc);
  }
  end = Math.min(1440, Math.round(end));
  return { start, end, breakMinutes: Math.max(0, end - start - expected), reached };
}

/** Éléments à prendre en compte pour l'échelle d'une journée. */
export function rangeItems({ segments, plan, nowMin, projectedEnd }) {
  return [
    ...segments.map(segMinutes),
    plan ? { a: plan.start, b: plan.end } : null,
    nowMin != null ? { a: nowMin, b: nowMin } : null,
    projectedEnd ? { a: mins(projectedEnd), b: mins(projectedEnd) } : null,
  ];
}

/**
 * @param {{ segments, plan, range, nowMin?, projectedEnd?, compact? }} o
 */
export function renderTimeline({ segments, plan, range, nowMin = null, projectedEnd = null, compact = false }) {
  const span = range.to - range.from;
  const pos = (m) => Math.min(100, Math.max(0, ((m - range.from) / span) * 100));
  const segs = segments.map(segMinutes);
  const hours = [];
  for (let h = range.from; h <= range.to; h += 60) hours.push(h);
  const labelStep = span > 14 * 60 ? 120 : 60;

  const pauses = [];
  for (let i = 1; i < segs.length; i++) {
    const gap = segs[i].a - segs[i - 1].b;
    if (gap > 0) pauses.push({ a: segs[i - 1].b, b: segs[i].a, gap });
  }

  return html`
    <div class="tl ${compact ? 'tl-compact' : ''}">
      <div class="tl-track">
        ${hours.map((h) => html`<span class="tl-hour" style="left:${pos(h)}%"></span>`)}
        ${plan ? html`<span class="tl-plan" style="left:${pos(plan.start)}%;width:${pos(plan.end) - pos(plan.start)}%"
            title="Plage prévue ${formatHM(plan.start)} → ${formatHM(plan.end)}${plan.breakMinutes ? ` (pauses ${formatDuration(plan.breakMinutes)})` : ''}"></span>
          <span class="tl-plan-end" style="left:${pos(plan.end)}%" title="Fin prévue ${formatHM(plan.end)}"></span>` : ''}
        ${pauses.map((p) => html`<span class="tl-pause" style="left:${pos(p.a)}%;width:${pos(p.b) - pos(p.a)}%" title="Pause ${formatHM(p.a)} → ${formatHM(p.b)} (${formatDuration(p.gap)})">
          ${!compact && pos(p.b) - pos(p.a) > 6 ? formatDuration(p.gap) : ''}</span>`)}
        ${segs.map((s) => html`<span class="tl-seg ${s.running ? 'is-running' : ''}" style="left:${pos(s.a)}%;width:${Math.max(0.6, pos(s.b) - pos(s.a))}%"
            title="${formatClock(s.start)} → ${s.running ? 'en cours' : formatClock(s.end)} (${formatDuration(s.b - s.a)})">
          ${!compact && pos(s.b) - pos(s.a) > 9 ? formatDuration(s.b - s.a) : ''}</span>`)}
        ${projectedEnd && nowMin != null ? html`<span class="tl-projected" style="left:${pos(nowMin)}%;width:${pos(mins(projectedEnd)) - pos(nowMin)}%" title="Fin estimée ${formatClock(projectedEnd)}"></span>` : ''}
        ${nowMin != null && nowMin >= range.from && nowMin <= range.to ? html`<span class="tl-now" style="left:${pos(nowMin)}%" title="Maintenant"></span>` : ''}
      </div>
      ${compact ? '' : html`<div class="tl-scale">${hours.filter((h) => (h - range.from) % labelStep === 0).map((h, i) => html`<span class="${i % 2 ? 'is-odd' : ''}" style="left:${pos(h)}%">${h / 60}h</span>`)}</div>`}
      ${!compact && plan ? html`<div class="tl-end-row"><span class="tl-end-label" style="left:${pos(plan.end)}%">Fin prévue ${formatHM(plan.end)}</span></div>` : ''}
    </div>
  `;
}

/** Ligne de faits sous la frise : arrivée, pauses, départ (ou fin estimée), amplitude. */
export function timelineFacts({ segments, plan, off = null, delta = null }) {
  const segs = segments.map(segMinutes);
  if (!segs.length) return null;
  const first = segs[0];
  const last = segs.at(-1);
  const pause = segs.slice(1).reduce((a, s, i) => a + Math.max(0, s.a - segs[i].b), 0);
  const worked = segs.reduce((a, s) => a + Math.max(0, s.b - s.a), 0);
  // Horaires dans l'ordre de la journée : arrivée → fin prévue → départ.
  const times = [
    { key: 'arrivee', label: 'Arrivée', value: formatClock(first.start), icon: 'play' },
    ...(plan ? [{ key: 'fin', label: plan.reached ? 'Objectif atteint' : 'Fin prévue', value: formatHM(plan.end), icon: 'target' }] : []),
    last.running
      ? { key: 'depart', label: 'Départ', value: 'en cours', icon: 'stop', pending: true }
      : { key: 'depart', label: 'Départ', value: formatClock(last.end), icon: 'stop' },
  ];
  // Durées : travaillé + pauses = amplitude (de l'arrivée au départ / à maintenant).
  const durations = [
    { key: 'travaille', label: 'Travaillé', value: formatDuration(worked), icon: 'clock' },
    { key: 'pauses', label: 'Pauses', value: pause > 0 ? formatDuration(pause) : '—', icon: 'coffee' },
    // 3e info utile : la part d'absence (récup…) si elle existe, sinon l'écart à l'objectif du jour.
    off
      ? { key: 'off', label: off.label, value: formatDuration(off.minutes), type: off.type, icon: 'sun' }
      : delta !== null
        ? { key: 'ecart', label: 'Écart du jour', value: formatDuration(delta, { signed: true }), tone: delta >= 0 ? 'pos' : 'neg', icon: 'piggy' }
        : { key: 'amplitude', label: 'Amplitude', value: formatDuration(last.b - first.a), icon: 'briefcase' },
  ];
  return { times, durations };
}
