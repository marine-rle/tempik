/**
 * Éditeur d'une journée (modale) : plages horaires + absence éventuelle.
 * Sert à corriger un oubli de pointage ou à saisir des heures déjà faites les jours précédents.
 */
import { parseSignedDuration, addDays, combineDateTime, formatClock, formatDuration, formatHM, formatLongDate, formatShortDate, minutesBetween, parseHM, parseTimeInput, todayISO } from '../../../shared/dates.js';
import { DAY_OFF_TYPES, dayOffFor, dayOffTypesFor, daySummary, periodOf, sessionsStartingOn } from '../../../shared/timesheet.js';
import { openDayOffDialog } from '../views/absences.js';
import { api } from '../api.js';
import { describeChange, stamp } from '../../../shared/report.js';
import { html, mount } from './dom.js';
import { openModal, toast } from './feedback.js';
import { icon } from './icons.js';
import { attachTimeMask } from './time-mask.js';

export function openDayEditor(ctx, date) {
  const now = new Date();
  const isFuture = date > todayISO(now);
  const summary = daySummary(ctx.state, date, now);
  const existingOff = dayOffFor(ctx.state.dayOffs, date);

  /** Lignes éditables : { id, start: 'HH:MM', end: 'HH:MM' | null (en cours) } */
  let rows = sessionsStartingOn(ctx.state.sessions, date).map((s) => ({
    id: s.id,
    start: formatClock(new Date(s.start)),
    end: s.end ? formatClock(new Date(s.end)) : null,
  }));
  let dayOff = existingOff ? { type: existingOff.type, portion: existingOff.portion, minutes: existingOff.minutes } : null;
  const period = periodOf(ctx.state.dayOffs, existingOff);
  const toSessions = () =>
    rows.map((r) => {
      const start = combineDateTime(date, r.start);
      let end = r.end === null ? null : combineDateTime(date, r.end);
      if (end && end <= start) end = combineDateTime(addDays(date, 1), r.end); // passe minuit
      return { id: r.id, start: start.toISOString(), end: end ? end.toISOString() : null };
    });

  /** Minutes de l'objectif couvertes par l'absence choisie (récup 0h10, demi-journée…), hors école. */
  const offMinutes = () => {
    if (!dayOff || DAY_OFF_TYPES[dayOff.type]?.school) return 0;
    if (dayOff.portion === 'custom') return Math.min(summary.base, Math.max(0, dayOff.minutes || 0));
    return dayOff.portion === 'half' ? Math.round(summary.base / 2) : summary.base;
  };
  const offName = () => (DAY_OFF_TYPES[dayOff?.type]?.short ?? '').toLowerCase();

  const rowDuration = (r) => {
    if (!r.start) return 0;
    const s = combineDateTime(date, r.start);
    let e = r.end === null ? now : combineDateTime(date, r.end);
    if (r.end !== null && e <= s) e = combineDateTime(addDays(date, 1), r.end);
    return Math.max(0, minutesBetween(s, e));
  };

  function rowsTemplate() {
    if (isFuture) {
      return html`<p class="muted small">Jour à venir : tu peux seulement y poser une absence.</p>`;
    }
    const total = rows.reduce((a, r) => a + rowDuration(r), 0);
    return html`
      <div class="slot-list">
        ${rows.length === 0 ? html`<p class="empty-line">Aucune plage horaire ce jour-là.</p>` : ''}
        ${rows.map(
          (r, i) => html`
            ${i > 0 && rows[i - 1].end && r.start && parseHM(r.start) > parseHM(rows[i - 1].end)
              ? html`<div class="slot-pause">${icon('coffee', { size: 14 })} Pause ${formatDuration(parseHM(r.start) - parseHM(rows[i - 1].end))}</div>`
              : ''}
            <div class="slot-row">
              <span class="slot-index">${i + 1}</span>
              <input type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="__:__" class="input input-time input-clock" value="${r.start}" data-row="${i}" data-field="start" data-focus-key="s${i}" />
              <span class="slot-arrow">→</span>
              ${r.end === null
                ? html`<span class="chip chip-live"><span class="dot"></span>en cours</span>`
                : html`<input type="text" inputmode="numeric" autocomplete="off" maxlength="5" placeholder="__:__" class="input input-time input-clock" value="${r.end}" data-row="${i}" data-field="end" data-focus-key="e${i}" />`}
              <span class="slot-duration">${formatDuration(rowDuration(r))}</span>
              <button class="icon-btn icon-btn-danger" tabindex="-1" data-remove="${i}" title="Supprimer cette plage">${icon('trash', { size: 16 })}</button>
            </div>
          `,
        )}
      </div>
      <div class="slot-footer">
        <div class="btn-group">
          <button class="btn btn-soft btn-sm" data-add>${icon('plus', { size: 16 })} Ajouter une plage</button>
        </div>
        <span class="slot-total">Total : <strong>${formatDuration(total)}</strong> / ${formatDuration(summary.base - offMinutes())}${offMinutes() > 0 ? html` <span class="slot-off" data-type="${dayOff.type}">+ ${formatDuration(offMinutes())} de ${offName()}</span>` : ''}</span>
      </div>
    `;
  }

  function absenceTemplate() {
    return html`
      ${period && period.days.length > 1
        ? html`<div class="banner banner-type" data-type="${period?.type}">${icon('calendar', { size: 16 })}
            <span>Ce jour fait partie d’une période (${DAY_OFF_TYPES[period.type]?.label}, du ${formatShortDate(period.from)} au ${formatShortDate(period.to)}).</span>
            <button class="link-btn" data-edit-period>Modifier la période</button></div>`
        : ''}
      <div class="chip-group" role="radiogroup">
        <button class="chip-option ${!dayOff ? 'is-selected' : ''}" data-off="">Aucune</button>
        ${dayOffTypesFor(ctx.state.settings).concat(dayOff && DAY_OFF_TYPES[dayOff.type]?.school && !ctx.state.settings.apprentice ? [[dayOff.type, DAY_OFF_TYPES[dayOff.type]]] : []).map(
          ([key, t]) => html`<button class="chip-option chip-type ${dayOff?.type === key ? 'is-selected' : ''}" data-type="${key}" data-off="${key}" title="${t.hint}">${t.label}</button>`,
        )}
      </div>
      ${dayOff
        ? html`
            <div class="segmented" style="margin-top:12px">
              <button class="${dayOff.portion === 'full' || !dayOff.portion ? 'is-selected' : ''}" data-portion="full">Journée entière</button>
              <button class="${dayOff.portion === 'half' ? 'is-selected' : ''}" data-portion="half">Demi-journée</button>
              ${DAY_OFF_TYPES[dayOff.type].byDuration ? html`<button class="${dayOff.portion === 'custom' ? 'is-selected' : ''}" data-portion="custom">Durée</button>` : ''}
            </div>
            ${dayOff.portion === 'custom' ? html`<label class="field" style="margin-top:10px;max-width:220px">
              <span class="field-label">Durée ${DAY_OFF_TYPES[dayOff.type].usesCredit ? 'de la récup' : 'de l’absence'}</span>
              <input type="text" class="input" data-off-minutes value="${formatDuration(dayOff.minutes || 0)}" placeholder="ex : 10m, 0h30, 1h" data-focus-key="off-minutes" />
            </label>` : ''}
            <p class="hint">${DAY_OFF_TYPES[dayOff.type].school
              ? 'Journée d’école : l’objectif du jour est rempli, comme si tu avais travaillé.'
              : DAY_OFF_TYPES[dayOff.type].usesCredit
              ? (offMinutes() >= summary.base
                ? `Journée de récup : ${formatDuration(offMinutes())} pris sur ton crédit d'heures, rien à travailler ce jour-là.`
                : `${formatDuration(offMinutes())} de récup pris sur ton crédit d'heures : il reste ${formatDuration(summary.base - offMinutes())} à travailler ce jour-là.`)
              : dayOff.portion === 'custom'
              ? `${formatDuration(offMinutes())} d'absence : il reste ${formatDuration(Math.max(0, summary.base - offMinutes()))} à travailler ce jour-là, ton crédit n'est pas touché.`
              : "L'objectif du jour est réduit d'autant, ton crédit n'est pas touché."}</p>
          `
        : ''}
    `;
  }

  openModal({
    title: formatLongDate(date, now).replace(/^./, (c) => c.toUpperCase()),
    subtitle: summary.holiday ? `Jour férié : ${summary.holiday} · pas d’objectif` : `Objectif du jour : ${formatDuration(summary.base)}`,
    width: 600,
    body: html`
      <section class="modal-section">
        <h3 class="section-label">${icon('clock', { size: 16 })} Plages travaillées</h3>
        <div data-region="rows"></div>
      </section>
      <section class="modal-section">
        <h3 class="section-label">${icon('flag', { size: 16 })} Absence</h3>
        <div data-region="absence"></div>
      </section>
    `,
    footer: html`
      <button class="btn btn-ghost" data-modal-close>Annuler</button>
      <button class="btn btn-primary" data-save>Enregistrer</button>
    `,
    onMount(el, close) {
      const rowsEl = el.querySelector('[data-region="rows"]');
      const absEl = el.querySelector('[data-region="absence"]');
      const paintRows = () => mount(rowsEl, rowsTemplate());
      const paintAbs = () => mount(absEl, absenceTemplate());
      paintRows();
      paintAbs();

      rowsEl.addEventListener('change', (e) => {
        const input = e.target.closest('[data-row]');
        if (!input) return;
        const value = parseTimeInput(input.value);
        if (!value) toast('Heure non reconnue. Exemples : 9, 930, 9h30, 17:45', 'error', 3500);
        else rows[Number(input.dataset.row)][input.dataset.field] = value;
        // Redessin après le déplacement du focus (Tab / Entrée), sinon il resterait sur l'ancien champ.
        setTimeout(paintRows);
      });
      // Champ d'heure masqué (13:5_), Entrée = champ suivant.
      attachTimeMask(rowsEl);
      rowsEl.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || !e.target.matches?.('.input-clock')) return;
        e.preventDefault();
        const fields = [...rowsEl.querySelectorAll('.input-clock')];
        const next = fields[fields.indexOf(e.target) + 1];
        if (next) next.focus();
        else e.target.blur();
      });
      rowsEl.addEventListener('click', (e) => {
        if (e.target.closest('[data-add]')) {
          const last = rows.at(-1);
          const start = last?.end ?? (rows.length ? '13:30' : '08:30');
          const [h, m] = start.split(':').map(Number);
          const endH = Math.min(23, h + 4);
          rows.push({ id: null, start, end: `${String(endH).padStart(2, '0')}:${String(endH === 23 ? 59 : m).padStart(2, '0')}` });
          paintRows();
        }
        const rm = e.target.closest('[data-remove]');
        if (rm) {
          rows.splice(Number(rm.dataset.remove), 1);
          paintRows();
        }
      });
      absEl.addEventListener('input', (e) => {
        if (!e.target.matches('[data-off-minutes]') || !dayOff) return;
        const m = parseSignedDuration(e.target.value);
        if (Number.isFinite(m) && m > 0) { dayOff.minutes = m; paintRows(); }
      });
      absEl.addEventListener('change', (e) => { if (e.target.matches('[data-off-minutes]')) paintAbs(); });
      absEl.addEventListener('click', (e) => {
        if (e.target.closest('[data-edit-period]')) {
          close();
          openDayOffDialog(ctx, { period });
          return;
        }
        const off = e.target.closest('[data-off]');
        if (off) {
          const keepCustom = dayOff?.portion === 'custom' && DAY_OFF_TYPES[off.dataset.off]?.byDuration;
          queueMicrotask(paintRows);
          dayOff = off.dataset.off ? { type: off.dataset.off, portion: keepCustom ? 'custom' : dayOff?.portion === 'half' ? 'half' : 'full', minutes: keepCustom ? dayOff.minutes : undefined } : null;
          paintAbs();
        }
        const portion = e.target.closest('[data-portion]');
        if (portion && dayOff) {
          dayOff.portion = portion.dataset.portion;
          if (dayOff.portion === 'custom' && !(dayOff.minutes > 0)) dayOff.minutes = 30;
          paintRows();
          paintAbs();
        }
      });

      el.querySelector('[data-save]').addEventListener('click', async () => {
        if (rows.some((r) => !r.start || r.end === '')) {
          toast('Renseigne une heure de début et de fin pour chaque plage.', 'error');
          return;
        }
        try {
          const state = await api.saveDay(date, { sessions: isFuture ? [] : toSessions(), dayOff });
          ctx.refreshState(state);
          toast('Journée enregistrée');
          close();
        } catch (err) {
          toast(err.message, 'error', 4000);
        }
      });
    },
  });
}

/**
 * Consultation d'une journée (lecture seule) : plages, pauses, absence et bilan.
 * Un bouton discret « Modifier » ouvre l'éditeur.
 */
export function openDayView(ctx, date) {
  const now = new Date();
  const summary = daySummary(ctx.state, date, now);
  const off = dayOffFor(ctx.state.dayOffs, date);
  const type = off ? DAY_OFF_TYPES[off.type] : null;
  const sessions = sessionsStartingOn(ctx.state.sessions, date)
    .map((s) => ({ start: new Date(s.start), end: s.end ? new Date(s.end) : null, source: s.source, createdAt: s.createdAt, editedAt: s.editedAt }))
    .sort((a, b) => a.start - b.start);
  const dur = (s) => Math.max(0, minutesBetween(s.start, s.end ?? now));
  const offMin = off && !type?.school ? Math.max(0, summary.base - summary.expected) : 0;
  const offLabel = !off ? '' : off.portion === 'custom' ? formatDuration(off.minutes) : off.portion === 'half' ? 'demi-journée' : 'journée entière';

  const body = html`
    ${summary.holiday ? html`<div class="banner banner-type" data-type="ferie">${icon('flag', { size: 16 })}<span>Jour férié : ${summary.holiday}</span></div>` : ''}
    <section class="modal-section">
      <h3 class="section-label">${icon('clock', { size: 16 })} Plages travaillées</h3>
      ${sessions.length
        ? html`<ul class="dv-slots">${sessions.map((s, i) => html`
            ${i > 0 && sessions[i - 1].end ? html`<li class="dv-pause">${icon('coffee', { size: 13 })} Pause ${formatDuration(Math.max(0, minutesBetween(sessions[i - 1].end, s.start)))}</li>` : ''}
            <li class="dv-slot"><span>${formatClock(s.start)} → ${s.end ? formatClock(s.end) : html`<em>en cours</em>`}${provenance(s)}</span><strong>${formatDuration(dur(s))}</strong></li>`)}</ul>`
        : html`<p class="muted small">Aucune plage pointée ce jour-là.</p>`}
    </section>
    ${off
      ? html`<section class="modal-section">
          <h3 class="section-label">${icon('flag', { size: 16 })} Absence</h3>
          <p class="dv-off"><span class="type-pill" data-type="${off.type}">${type?.label ?? off.type}</span> ${offLabel}${off.note ? ` · ${off.note}` : ''}</p>
        </section>`
      : ''}
    <section class="modal-section">
      <div class="dv-sum">
        <div><small>Travaillé</small><strong>${formatDuration(summary.worked)}</strong></div>
        ${offMin > 0 ? html`<div class="dv-sum-off" data-type="${off.type}"><small>${type?.short}</small><strong>${formatDuration(offMin)}</strong></div>` : ''}
        <div><small>Objectif</small><strong>${formatDuration(summary.base)}</strong></div>
        <div class="${summary.delta > 0 ? 'is-pos' : summary.delta < 0 ? 'is-neg' : ''}"><small>Écart</small><strong>${formatDuration(summary.delta, { signed: true })}</strong></div>
      </div>
    </section>
  `;

  const history = (ctx.state.history ?? []).filter((h) => h.date === date).sort((a, b) => b.at.localeCompare(a.at));
  const journal = history.length
    ? html`<details class="dv-history">
        <summary>${icon('clock', { size: 13 })} Historique des modifications (${history.length})</summary>
        <ul class="dv-journal">${history.map((h) => html`<li><span class="dv-when">${stampLabel(h.at)}</span> ${describe(h)}</li>`)}</ul>
      </details>`
    : '';

  openModal({
    title: formatLongDate(date, now).replace(/^./, (c) => c.toUpperCase()),
    subtitle: summary.holiday ? `Jour férié · pas d’objectif` : `Objectif du jour : ${formatDuration(summary.base)}`,
    width: 520,
    body: html`${body}${journal}`,
    actions: html`<button class="icon-btn dv-edit" data-edit title="Modifier la journée" aria-label="Modifier la journée">${icon('edit', { size: 16 })}</button>`,
    onMount(el, close) {
      el.querySelector('[data-edit]').addEventListener('click', () => {
        close();
        setTimeout(() => openDayEditor(ctx, date), 120);
      });
    },
  });
}

/* ------------------------------------------------------------ preuve / journal */

const stampLabel = stamp;

/** Petites icônes à côté de l'horaire (détail au survol) : pointée en direct, ajoutée à la main, modifiée. */
function provenance(s) {
  const marks = [];
  if (s.source === 'live') marks.push(html`<span class="dv-mark is-live" title="Pointée en direct avec le bouton"></span>`);
  if (s.source === 'manual') marks.push(html`<span class="dv-mark is-manual" title="Ajoutée à la main le ${stampLabel(s.createdAt)}">${icon('edit', { size: 11 })}</span>`);
  if (s.editedAt) marks.push(html`<span class="dv-mark is-edited" title="Modifiée le ${stampLabel(s.editedAt)} (voir l'historique)">*</span>`);
  return marks.length ? html`<span class="dv-marks">${marks}</span>` : '';
}

const describe = describeChange;
