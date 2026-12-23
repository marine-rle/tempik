/**
 * Vue "Semaines" : navigation semaine par semaine, détail jour par jour, écart hebdo.
 * Cliquer sur un jour ouvre l'éditeur (saisie d'heures oubliées / déjà faites).
 */
import {
  DAY_NAMES, addDays, formatClock, formatDuration, formatShortDate, startOfWeek, todayISO,
} from '../../../shared/dates.js';
import { DAY_OFF_TYPES, computeBalance, segmentsOnDay, weekSummary } from '../../../shared/timesheet.js';
import { expectedRange, rangeItems, renderTimeline, timelineRange } from '../ui/timeline.js';
import { openDayEditor, openDayView } from '../ui/day-editor.js';
import { openReportDialog } from '../ui/report-dialog.js';
import { deltaClass, html, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

const pct = (a, b) => (b > 0 ? Math.min(100, (a / b) * 100) : a > 0 ? 100 : 0);

export function render(container, ctx) {
  const { state, now } = ctx;
  const anchor = ctx.params.weekOf ?? todayISO(now);
  const week = weekSummary(state, anchor, now);
  const balance = computeBalance(state, now);
  const isPastWeek = week.sunday < todayISO(now);
  // Une seule échelle pour toute la semaine, pour que les frises soient alignées.
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const lines = week.days.map((d) => {
    const segments = segmentsOnDay(state.sessions, d.date, now);
    const dayNow = d.isToday ? nowMin : null;
    return { segments, nowMin: dayNow, plan: expectedRange(segments, d.expected, dayNow) };
  });
  const range = timelineRange(lines.flatMap(rangeItems));
  const scaleHours = [];
  for (let h = range.from; h <= range.to; h += 120) scaleHours.push(h);

  mount(
    container,
    html`
      <header class="page-head">
        <div>
          <p class="eyebrow">Semaine ${week.weekNumber} · ${formatShortDate(week.monday)} → ${formatShortDate(week.sunday)}</p>
          <h1 class="page-title">${week.isCurrent ? 'Cette semaine' : isPastWeek ? 'Semaine passée' : 'Semaine à venir'}</h1>
        </div>
        <div class="btn-group">
          <button class="btn btn-ghost" data-report title="Relevé d’heures en PDF">${icon('download', { size: 16 })} Relevé PDF</button>
          <button class="icon-btn icon-btn-lg" data-nav="-7" title="Semaine précédente">${icon('chevronLeft')}</button>
          <button class="btn btn-ghost" data-nav="today" ${week.isCurrent ? 'disabled' : ''}>Aujourd'hui</button>
          <button class="icon-btn icon-btn-lg" data-nav="7" title="Semaine suivante">${icon('chevronRight')}</button>
        </div>
      </header>

      <section class="summary-strip">
        <div class="summary-item">
          <span class="summary-label">Travaillé</span>
          <span class="summary-value">${formatDuration(week.worked)}</span>
        </div>
        <div class="summary-item">
          <span class="summary-label">Objectif</span>
          <span class="summary-value">${formatDuration(week.expected)}</span>
        </div>
        <div class="summary-item">
          <span class="summary-label">${week.isCurrent ? 'Écart (jours finis)' : 'Écart de la semaine'}</span>
          <span class="summary-value ${deltaClass(week.isCurrent ? week.closedDelta : week.delta)}">
            ${formatDuration(week.isCurrent ? week.closedDelta : week.delta, { signed: true })}
          </span>
        </div>
        <div class="summary-item">
          <span class="summary-label">Crédit total</span>
          <span class="summary-value ${deltaClass(balance.closed)}">${formatDuration(balance.closed, { signed: true })}</span>
        </div>
      </section>

      <section class="card day-list">
        <div class="day-scale">
          <span></span>
          <div class="tl-scale">${scaleHours.map((h) => html`<span style="left:${((h - range.from) / (range.to - range.from)) * 100}%">${h / 60}h</span>`)}</div>
        </div>
        ${week.days.map((d, i) => dayRow(d, i, lines[i], range))}
      </section>

      <p class="hint center">Clique sur un jour pour ajouter, corriger ou supprimer des heures, ou poser une absence.</p>
    `,
  );

  container.onclick = (e) => {
    if (e.target.closest('[data-report]')) return openReportDialog(ctx, anchor);
    const nav = e.target.closest('[data-nav]')?.dataset.nav;
    if (nav === 'today') return ctx.navigate('week');
    if (nav) return ctx.navigate('week', { weekOf: addDays(startOfWeek(anchor), Number(nav)) });
    const day = e.target.closest('[data-day]')?.dataset.day;
    if (day) openDayView(ctx, day);
  };
}

function dayRow(d, i, line, range) {
  const off = d.dayOff ? DAY_OFF_TYPES[d.dayOff.type] : null;
  const { segments } = line;
  const showDelta = (d.isPast || (d.isToday && d.worked >= d.expected)) && (d.expected > 0 || d.worked > 0);
  return html`
    <button class="day-row ${d.isToday ? 'is-today' : ''} ${d.base === 0 ? 'is-off' : ''} ${d.isFuture ? 'is-future' : ''}" data-day="${d.date}">
      <div class="day-name">
        <strong>${DAY_NAMES[i]}</strong>
        <span>${formatShortDate(d.date)}</span>
      </div>
      <div class="day-track">
        ${renderTimeline({ ...line, range, compact: true })}
        <div class="day-slots">
          ${d.holiday && !off ? html`<span class="badge badge-type" data-type="ferie">Férié · ${d.holiday}</span>` : ''}
          ${off && d.dayOff.type === 'recup' ? (() => { const amount = d.dayOff.portion === 'custom' ? formatDuration(d.dayOff.minutes) : d.dayOff.portion === 'half' ? '½ journée' : 'Journée'; return html`<span class="week-bar-extra is-off day-tag" data-type="recup" data-tip="${off.label} · ${amount}">${icon('rotate', { size: 12 })}${amount}<span class="sr-only"> de ${off.label.toLowerCase()}</span></span>`; })() : off ? html`<span class="badge badge-type" data-type="${d.dayOff.type}">${off.label}${d.dayOff.portion === 'half' ? ' · ½' : d.dayOff.portion === 'custom' ? ` · ${formatDuration(d.dayOff.minutes)}` : ''}</span>` : ''}
          ${segments.length
            ? segments.map((s) => html`<span class="slot-pill">${formatClock(s.start)}–${s.running ? '…' : formatClock(s.end)}</span>`)
            : !off && !d.holiday ? html`<span class="muted small">${d.base === 0 ? 'Repos' : d.isFuture ? '' : 'Aucune heure'}</span>` : ''}
        </div>
      </div>
      <div class="day-figures">
        <div class="day-worked">${d.worked > 0 ? formatDuration(d.worked) : '—'}<small> / ${formatDuration(d.expected)}</small></div>
        <div class="mini-progress"><span style="width:${pct(d.worked, d.expected)}%"></span></div>
      </div>
      <div class="day-delta">
        ${showDelta ? (d.delta > 0 ? html`<span class="week-bar-extra is-supp day-tag" data-tip="Heures supp">${icon('trendUp', { size: 12 })}${formatDuration(d.delta, { signed: true })}<span class="sr-only"> d'heures supp</span></span>`
          : d.delta < 0 ? html`<span class="week-bar-extra is-missing day-tag" data-tip="Manque par rapport à l'objectif">${icon('trendDown', { size: 12 })}${formatDuration(d.delta, { signed: true })}<span class="sr-only"> manquantes</span></span>`
          : html`<span class="delta-chip">${formatDuration(0)}</span>`) : ''}
      </div>
      <span class="day-edit">${icon('edit', { size: 16 })}</span>
    </button>
  `;
}

/** Rafraîchit la vue chaque minute (pour suivre un pointage en cours). */
export function tick(container, ctx) {
  if (ctx.now.getSeconds() === 0 && !document.querySelector('.modal-backdrop')) render(container, ctx);
}
