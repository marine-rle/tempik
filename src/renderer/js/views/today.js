/**
 * Vue "Aujourd'hui" : gros bouton de pointage, progression du jour, de la semaine, crédit d'heures.
 */
import {
  DAY_SHORT, formatClock, formatDuration, formatLongDate, formatSeniority, formatTimer, isAnniversary, minutesBetween, seniority, todayISO,
} from '../../../shared/dates.js';
import {
  DAY_OFF_TYPES, averageDailyTarget, computeBalance, estimateTargetReachedAt, getRunningSession, segmentsOnDay, weekSummary,
} from '../../../shared/timesheet.js';
import { expectedRange, rangeItems, renderTimeline, timelineFacts, timelineRange } from '../ui/timeline.js';
import { openDayEditor, openDayView } from '../ui/day-editor.js';
import { deltaClass, html, mount, setLive } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openRecupDialog } from './absences.js';
import { openStartDialog } from '../ui/start-dialog.js';
import { api } from '../api.js';

function model(ctx) {
  const { state, now } = ctx;
  const date = todayISO(now);
  const running = getRunningSession(state.sessions);
  const week = weekSummary(state, date, now);
  const today = week.days.find((d) => d.isToday);
  const balance = computeBalance(state, now);
  return {
    date,
    running,
    week,
    today,
    balance,
    segments: segmentsOnDay(state.sessions, date, now),
    sessionElapsed: running ? minutesBetween(new Date(running.start), now) : 0,
    reachedAt: estimateTargetReachedAt(state, now),
    avgDay: averageDailyTarget(state.settings),
  };
}

const pct = (a, b) => (b > 0 ? Math.min(100, (a / b) * 100) : a > 0 ? 100 : 0);

function greeting(now) {
  const h = now.getHours();
  return h < 5 ? 'Bonsoir' : h < 18 ? 'Bonjour' : 'Bonsoir';
}

/** Part de l'objectif couverte par une absence ce jour (récup 0h10, demi-journée…) — hors école (déjà comptée en travail). */
function offPart(m) {
  const t = m.today;
  if (!t.dayOff || DAY_OFF_TYPES[t.dayOff.type]?.school) return null;
  const minutes = Math.max(0, (t.base || 0) - t.expected);
  if (minutes <= 0) return null;
  const type = DAY_OFF_TYPES[t.dayOff.type];
  return { minutes, label: type?.short ?? type?.label ?? 'Absence', long: (type?.label ?? 'absence').toLowerCase(), type: t.dayOff.type };
}

/** Échelle d'une barre : l'objectif à 80 %, agrandie si travail + absence dépassent (la récup hachurée reste toujours visible). */
function barScale(d) {
  return Math.max(Math.max(d.base, 1) * 1.25, d.worked + dayOffPart(d));
}

/** Heures supp d'un jour : travaillé au-delà de l'objectif (jours passés ou aujourd'hui, hors école). */
function suppPart(d) {
  if (d.isFuture || DAY_OFF_TYPES[d.dayOff?.type]?.school) return 0;
  return Math.max(0, d.worked - d.expected);
}

/** Temps manquant d'un jour terminé (sous l'objectif), hors école. */
function missingPart(d) {
  if (!d.isPast || DAY_OFF_TYPES[d.dayOff?.type]?.school || d.expected <= 0) return 0;
  return Math.max(0, d.expected - d.worked);
}

/** Résumé lu par les lecteurs d'écran pour un jour de la semaine. */
function dayAria(d) {
  const parts = [formatLongDate(d.date), `${formatDuration(d.worked)} travaillées`];
  if (dayOffPart(d)) parts.push(`${formatDuration(dayOffPart(d))} de ${DAY_OFF_TYPES[d.dayOff.type].label.toLowerCase()}`);
  else if (d.dayOff) parts.push(DAY_OFF_TYPES[d.dayOff.type].label);
  if (suppPart(d)) parts.push(`${formatDuration(suppPart(d))} d'heures supp`);
  if (missingPart(d)) parts.push(`${formatDuration(missingPart(d))} manquantes`);
  return parts.join(', ');
}

/** Minutes d'un jour de la semaine couvertes par une absence (récup, demi-journée…), hors école. */
function dayOffPart(d) {
  if (!d.dayOff || DAY_OFF_TYPES[d.dayOff.type]?.school) return 0;
  return Math.max(0, (d.base || 0) - d.expected);
}

/** Largeur de la barre « travaillé » : sur l'objectif complet si une absence en couvre une partie. */
function barWidth(m) {
  const part = offPart(m);
  if (!part) return pct(m.today.worked, m.today.expected);
  return Math.min(pct(m.today.worked, m.today.base), 100 - pct(part.minutes, m.today.base));
}

function todayStatusLine(m) {
  const t = m.today;
  const part = offPart(m);
  if (part && t.expected > 0) {
    if (t.worked >= t.expected) {
      const extra = t.worked - t.expected;
      return extra > 0
        ? `Objectif atteint · ${formatDuration(extra, { signed: true })} (${formatDuration(t.expected)} à travailler + ${formatDuration(part.minutes)} de ${part.long})`
        : `Objectif atteint : ${formatDuration(t.worked)} travaillées + ${formatDuration(part.minutes)} de ${part.long} = ${formatDuration(t.base)}`;
    }
    return `Reste ${formatDuration(t.expected - t.worked)} à travailler (${formatDuration(part.minutes)} en ${part.long})`;
  }
  if (t.holiday && !t.dayOff) return t.worked > 0 ? `Jour férié (${t.holiday}) — tout part en crédit` : `Jour férié (${t.holiday}), profite !`;
  if (t.expected <= 0 && !t.dayOff) return t.worked > 0 ? 'Jour non travaillé — tout part en crédit' : 'Jour non travaillé, profite !';
  if (t.worked >= t.expected) return `Objectif atteint · ${formatDuration(t.worked - t.expected, { signed: true })}`;
  if (m.reachedAt) return `Objectif atteint vers ${formatClock(m.reachedAt)}`;
  return `Reste ${formatDuration(t.expected - t.worked)} pour l'objectif`;
}

export function render(container, ctx) {
  const m = model(ctx);
  const { today, week, balance } = m;
  const off = today.dayOff ? DAY_OFF_TYPES[today.dayOff.type] : null;

  mount(
    container,
    html`
      <header class="page-head">
        <div>
          <p class="eyebrow">${formatLongDate(m.date, ctx.now)}</p>
          <h1 class="page-title">${greeting(ctx.now)} 👋</h1>
          ${seniorityChip(ctx.state.settings.hireDate, m.date)}
        </div>
      </header>

      ${ctx.state.settings.startConfigured ? '' : html`<div class="banner banner-accent start-banner">${icon('calendarDays', { size: 18 })}
        <span><strong>Depuis quand Tempik compte ?</strong> Depuis ton arrivée, ou à partir d’aujourd’hui avec les soldes de ton bulletin (heures supp, congés, RTT).</span>
        <span class="start-banner-actions"><button class="btn btn-primary btn-sm" data-action="start">Choisir</button><button class="link-btn" data-action="start-dismiss">Plus tard</button></span></div>`}

      ${off
        ? html`<div class="banner banner-type" data-type="${today.dayOff.type}">${icon('sun', { size: 18 })}
            <span><strong>${off.label}</strong>${today.dayOff.portion === 'half' ? ' (demi-journée)' : today.dayOff.portion === 'custom' ? ` (${formatDuration(today.dayOff.minutes)})` : ''} aujourd'hui. ${off.hint}.</span></div>`
        : ''}

      <section class="card hero ${m.running ? 'is-running' : ''}">
        <button class="icon-btn hero-edit" data-action="edit-today" title="Corriger ma journée" aria-label="Corriger ma journée">${icon('edit', { size: 16 })}</button>
        <button class="punch" data-action="toggle" aria-label="${m.running ? 'Arrêter le travail' : 'Commencer le travail'}">
          <span class="punch-glow"></span>
          <span class="punch-core">
            ${icon(m.running ? 'stop' : 'play', { size: 40 })}
            <span class="punch-label">${m.running ? 'Arrêter' : 'Commencer'}</span>
          </span>
        </button>

        <div class="hero-info">
          <div class="status-pill ${m.running ? 'is-running' : ''}">
            <span class="dot"></span>
            ${m.running
              ? html`Au travail depuis ${formatClock(new Date(m.running.start))} · <span data-live="session-timer">${formatTimer(m.sessionElapsed)}</span>`
              : today.worked > 0 ? 'En pause' : 'Pas encore commencé'}
          </div>

          <div class="hero-figure">
            <span class="hero-value ${offPart(m) ? 'is-split' : ''}" data-live="today-worked">${formatDuration(today.worked)}</span>
            ${offPart(m) ? html`<span class="hero-plus" data-type="${offPart(m).type}" title="${formatDuration(offPart(m).minutes)} de ${offPart(m).long}">+ ${formatDuration(offPart(m).minutes)}</span>` : ''}
            <span class="hero-target">/ ${formatDuration(offPart(m) ? today.base : today.expected)}</span>
          </div>

          <div class="progress progress-lg progress-split">
            <div class="progress-bar" data-live-width="today" style="width:${barWidth(m)}%"></div>
            ${offPart(m) ? html`<div class="progress-off" data-type="${offPart(m).type}" style="width:${pct(offPart(m).minutes, today.base)}%" title="${formatDuration(offPart(m).minutes)} de ${offPart(m).long}"></div>` : ''}
          </div>
          <p class="hero-foot" data-live="today-status">${todayStatusLine(m)}</p>

          ${dayTimeline(m, ctx.now)}
        </div>
      </section>

      <div class="grid-2">
        <section class="card">
          <header class="card-head">
            <h2 class="card-title">${icon('calendar', { size: 18 })} Semaine ${week.weekNumber}</h2>
            <button class="link-btn" data-action="open-week">Détail ${icon('chevronRight', { size: 14 })}</button>
          </header>
          <div class="stat-row">
            <div>
              <div class="stat-value"><span data-live="week-worked">${formatDuration(week.worked)}</span><small> / ${formatDuration(week.expected)}</small></div>
              <div class="stat-label" data-live="week-remaining">${week.remaining > 0 ? `Reste ${formatDuration(week.remaining)} cette semaine` : `Semaine bouclée · ${formatDuration(week.delta, { signed: true })}`}</div>
            </div>
            <span class="delta-chip ${deltaClass(week.closedDelta)}" title="Écart cumulé sur les jours terminés de la semaine">${formatDuration(week.closedDelta, { signed: true })}</span>
          </div>
          <div class="progress"><div class="progress-bar" data-live-width="week" style="width:${pct(week.worked, week.expected)}%"></div></div>
          <div class="week-bars">
            ${week.days.map(
              (d, i) => html`
                <button class="week-bar ${d.isToday ? 'is-today' : ''} ${d.base === 0 ? 'is-off' : ''}" data-day="${d.date}" title="Voir ${formatLongDate(d.date)}" aria-label="${dayAria(d)}">
                  <span class="week-bar-track">
                    ${dayOffPart(d) ? html`<span class="week-bar-off" data-type="${d.dayOff.type}" style="height:${pct(dayOffPart(d), barScale(d))}%"></span>` : ''}
                    ${suppPart(d) ? html`<span class="week-bar-supp" style="height:${pct(suppPart(d), barScale(d))}%"></span>` : ''}
                    <span class="week-bar-fill" style="height:${pct(d.worked - suppPart(d), barScale(d))}%"></span>
                    ${d.base > 0 ? html`<span class="week-bar-target" style="bottom:${(d.base / barScale(d)) * 100}%"></span>` : ''}
                  </span>
                  <span class="week-bar-label">${DAY_SHORT[i]}</span>
                  <span class="week-bar-value">${d.worked > 0 && !DAY_OFF_TYPES[d.dayOff?.type]?.school ? formatDuration(d.worked) : d.dayOff ? DAY_OFF_TYPES[d.dayOff.type].short : '—'}</span>
                  ${dayOffPart(d) && d.worked > 0 ? html`<span class="week-bar-extra is-off" data-type="${d.dayOff.type}" data-tip="${formatDuration(dayOffPart(d))} de ${DAY_OFF_TYPES[d.dayOff.type].label.toLowerCase()}">${icon(d.dayOff.type === 'recup' ? 'rotate' : 'calendar', { size: 11 })}${formatDuration(dayOffPart(d))}<span class="sr-only"> de ${DAY_OFF_TYPES[d.dayOff.type].label.toLowerCase()}</span></span>` : ''}
                  ${suppPart(d) ? html`<span class="week-bar-extra is-supp" data-tip="${formatDuration(suppPart(d))} d'heures supp">${icon('trendUp', { size: 11 })}+${formatDuration(suppPart(d))}<span class="sr-only"> d'heures supp</span></span>` : ''}
                  ${missingPart(d) ? html`<span class="week-bar-extra is-missing" data-tip="${formatDuration(missingPart(d))} manquantes par rapport à l'objectif">${icon('trendDown', { size: 11 })}−${formatDuration(missingPart(d))}<span class="sr-only"> manquantes</span></span>` : ''}
                </button>
              `,
            )}
          </div>
        </section>

        <section class="card credit-card">
          <header class="card-head">
            <h2 class="card-title">${icon('piggy', { size: 18 })} Heures supp</h2>
            <button class="link-btn" data-action="open-absences">Gérer ${icon('chevronRight', { size: 14 })}</button>
          </header>
          <div class="credit-value ${deltaClass(balance.available)}">${formatDuration(balance.available, { signed: true })}</div>
          <p class="stat-label">
            ${balance.available > 0
              ? 'Heures faites en plus de ton contrat : à récupérer, à te faire payer ou pour équilibrer ta semaine'
              : balance.available < 0 ? 'Heures à rattraper' : 'Tu es pile à jour'}
            ${balance.planned > 0 ? ' · après les récups déjà posées' : ''}
          </p>
          <ul class="credit-details">
            <li><span>Solde au soir d'hier</span><strong>${formatDuration(balance.closed, { signed: true })}</strong></li>
            ${balance.paid > 0 ? html`<li><span>Heures supp payées</span><strong>-${formatDuration(balance.paid)}</strong></li>` : ''}
            ${balance.planned > 0 ? html`<li><span>Récups déjà posées</span><strong>-${formatDuration(balance.planned)}</strong></li>` : ''}
            <li><span>Aujourd'hui (si tu t'arrêtes)</span><strong data-live="today-delta" class="${deltaClass(today.delta)}">${formatDuration(today.delta, { signed: true })}</strong></li>
          </ul>
          <button class="btn btn-soft btn-block" data-action="recup">${icon('sparkles', { size: 16 })} Poser une récup</button>
        </section>
      </div>
    `,
  );

  container.onclick = (e) => {
    const action = e.target.closest('[data-action]')?.dataset.action;
    const day = e.target.closest('[data-day]')?.dataset.day;
    if (action === 'toggle') ctx.togglePunch();
    else if (action === 'edit-today') openDayEditor(ctx, m.date);
    else if (action === 'open-week') ctx.navigate('week');
    else if (action === 'open-absences') ctx.navigate('absences');
    else if (action === 'recup') openRecupDialog(ctx);
    else if (action === 'start') openStartDialog(ctx);
    else if (action === 'start-dismiss') api.updateSettings({ startConfigured: true }).then(ctx.refreshState);
    else if (day) openDayView(ctx, day);
  };
}

function dayTimeline(m, now) {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const plan = expectedRange(m.segments, m.today.expected, nowMin);
  const o = { segments: m.segments, plan, nowMin, projectedEnd: m.reachedAt };
  const part = offPart(m);
  const facts = timelineFacts({ ...o, off: part, delta: m.today.expected > 0 ? m.today.worked - m.today.expected : null });
  return html`
    <div class="hero-timeline">
      ${renderTimeline({ ...o, range: timelineRange(rangeItems(o)) })}
      ${facts ? html`<div class="day-facts">
        ${facts.times.map((f) => html`<div class="fact fact-${f.key} ${f.pending ? 'is-pending' : ''} ${f.tone ? 'is-' + f.tone : ''}" ${f.type ? html`data-type="${f.type}"` : ''}><span class="fact-ic">${icon(f.icon, { size: 16 })}</span><span class="fact-txt"><small>${f.label}</small><strong>${f.value}</strong></span></div>`)}
        <span class="facts-sep" aria-hidden="true"></span>
        ${facts.durations.map((f) => html`<div class="fact fact-${f.key} ${f.pending ? 'is-pending' : ''} ${f.tone ? 'is-' + f.tone : ''}" ${f.type ? html`data-type="${f.type}"` : ''}><span class="fact-ic">${icon(f.icon, { size: 16 })}</span><span class="fact-txt"><small>${f.label}</small><strong>${f.value}</strong></span></div>`)}
      </div>` : ''}
    </div>
  `;
}

function seniorityChip(hireDate, date) {
  if (!hireDate) return '';
  if (date < hireDate) return html`<p class="seniority">${icon('briefcase', { size: 14 })} Arrivée prévue le ${formatLongDate(hireDate)}</p>`;
  const s = seniority(hireDate, date);
  if (isAnniversary(hireDate, date)) {
    return html`<p class="seniority is-party">${icon('cake', { size: 14 })} ${s.years} an${s.years > 1 ? 's' : ''} dans l’entreprise aujourd’hui, joyeux anniversaire ! 🎉</p>`;
  }
  return html`<p class="seniority">${icon('briefcase', { size: 14 })} ${formatSeniority(s)} dans l’entreprise</p>`;
}


/** Mise à jour chaque seconde, sans reconstruire la vue. */
export function tick(container, ctx) {
  const m = model(ctx);
  // Si l'état du pointage a changé ailleurs, render() aura déjà été appelé ; ici on ne touche qu'aux chiffres.
  setLive(container, 'session-timer', formatTimer(m.sessionElapsed));
  if (!m.running) return;
  setLive(container, 'today-worked', formatDuration(m.today.worked));
  setLive(container, 'today-status', todayStatusLine(m));
  setLive(container, 'today-delta', formatDuration(m.today.delta, { signed: true }));
  setLive(container, 'week-worked', formatDuration(m.week.worked));
  setLive(
    container,
    'week-remaining',
    m.week.remaining > 0 ? `Reste ${formatDuration(m.week.remaining)} cette semaine` : `Semaine bouclée · ${formatDuration(m.week.delta, { signed: true })}`,
  );
  const todayBar = container.querySelector('[data-live-width="today"]');
  if (todayBar) todayBar.style.width = `${barWidth(m)}%`;
  const weekBar = container.querySelector('[data-live-width="week"]');
  if (weekBar) weekBar.style.width = `${pct(m.week.worked, m.week.expected)}%`;
  // La frise et les barres journalières se rafraîchissent chaque minute (render complet).
  if (ctx.now.getSeconds() === 0) render(container, ctx);
}
