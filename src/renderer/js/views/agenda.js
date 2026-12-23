/**
 * Onglet « Calendrier » de Congés & récup, façon agenda :
 * les absences sont des barres sur la grille du mois (ou des cases colorées en vue année).
 * Glisser sur des jours ouvre la fenêtre « Poser une absence » sur cette période,
 * cliquer une barre ouvre son détail (modifier / supprimer), glisser une barre la déplace.
 */
import { addDays, formatLongDate, parseISODate, todayISO } from '../../../shared/dates.js';
import { DAY_OFF_TYPES, dayOffTypesFor, groupDayOffs } from '../../../shared/timesheet.js';
import { holidayName } from '../../../shared/holidays.js';
import { api } from '../api.js';
import { html } from '../ui/dom.js';
import { toast } from '../ui/feedback.js';
import { icon } from '../ui/icons.js';

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const WD = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'];
const MAX_LANES = 3;

/** État de l'onglet, gardé entre deux rendus. */
const ag = { month: null, view: 'month', hidden: new Set(), pop: null, focus: null, lastType: 'conge' };

const diff = (a, b) => Math.round((parseISODate(b) - parseISODate(a)) / 86400000);
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
const fmtDays = (n) => `${n.toLocaleString('fr-FR')} j`;
const ferie = (state, d) => (state.settings.autoHolidays === false ? null : holidayName(d));
const isWeekend = (d) => { const w = parseISODate(d).getDay(); return w === 0 || w === 6; };
const monthStart = (iso) => `${iso.slice(0, 7)}-01`;

function periods(state) {
  return groupDayOffs(state.dayOffs).filter((p) => !ag.hidden.has(p.type));
}

function typesShown(state) {
  const list = dayOffTypesFor(state.settings).map(([k]) => k);
  for (const d of state.dayOffs) if (!list.includes(d.type)) list.push(d.type);
  return list;
}

function barLabel(p) {
  const t = DAY_OFF_TYPES[p.type]?.label ?? p.type;
  if (p.portion === 'custom') return t;
  return p.days.length === 1 && p.portion === 'half' ? `${t} · ½` : t;
}

function periodAria(p, now) {
  const when = p.from === p.to ? formatLongDate(p.from, now) : `du ${formatLongDate(p.from, now)} au ${formatLongDate(p.to, now)}`;
  return `${DAY_OFF_TYPES[p.type]?.label ?? p.type}, ${when}, ${fmtDays(p.count)}`;
}

/* ------------------------------------------------------------------ vue mois */

function monthView(ctx) {
  const { state, now } = ctx;
  const today = todayISO(now);
  const first = parseISODate(ag.month);
  const lead = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const start = addDays(ag.month, -lead);
  const weeks = Math.ceil((lead + daysInMonth) / 7);
  const all = periods(state);
  const focus = ag.focus && ag.focus.slice(0, 7) === ag.month.slice(0, 7) ? ag.focus : (today.slice(0, 7) === ag.month.slice(0, 7) ? today : ag.month);

  const rows = [];
  for (let w = 0; w < weeks; w++) {
    const ws = addDays(start, w * 7);
    const we = addDays(ws, 6);
    const cells = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      const f = ferie(state, d);
      const out = d.slice(0, 7) !== ag.month.slice(0, 7);
      const dd = parseISODate(d).getDate();
      cells.push(html`<div class="ag-cell ${i >= 5 ? 'is-weekend' : ''} ${out ? 'is-out' : ''} ${d === today ? 'is-today' : ''} ${f ? 'is-ferie' : ''}"
        data-ag-day="${d}" role="gridcell" tabindex="${d === focus ? 0 : -1}" aria-label="${cap(formatLongDate(d, now))}${f ? `, férié : ${f}` : ''}">
        <span class="ag-num">${dd === 1 ? `${dd} ${MONTHS[parseISODate(d).getMonth()].slice(0, 4)}.` : dd}</span>${f ? html`<span class="ag-ferie">${f}</span>` : ''}
      </div>`);
    }
    // Barres de la semaine, réparties en couloirs.
    const items = all.filter((p) => p.from <= we && p.to >= ws);
    const lanes = [];
    const hidden = {};
    const bars = [];
    for (const p of items) {
      const a = Math.max(0, diff(ws, p.from));
      const b = Math.min(6, diff(ws, p.to));
      let lane = lanes.findIndex((end) => end < a);
      if (lane < 0) { lane = lanes.length; lanes.push(-1); }
      lanes[lane] = b;
      if (lane >= MAX_LANES) { for (let i = a; i <= b; i++) hidden[i] = (hidden[i] ?? 0) + 1; continue; }
      const half = p.portion === 'half' || p.startHalf || p.endHalf;
      bars.push(html`<button type="button" class="ag-bar ${half ? 'is-half' : ''} ${p.from < ws ? 'cut-l' : ''} ${p.to > we ? 'cut-r' : ''}" data-type="${p.type}" data-ag-bar="${p.key}"
        style="--a:${a};--span:${b - a + 1};--lane:${lane}" aria-label="${periodAria(p, now)}" title="${periodAria(p, now)}">
        <span class="ag-bar-text">${barLabel(p)}</span>${b - a >= 1 && p.portion !== 'custom' ? html`<span class="ag-bar-count">${fmtDays(p.count)}</span>` : ''}
      </button>`);
    }
    for (const [i, n] of Object.entries(hidden)) {
      bars.push(html`<button type="button" class="ag-more" data-ag-more="${addDays(ws, Number(i))}" style="--a:${i}">+${n}</button>`);
    }
    rows.push(html`<div class="ag-week" role="row">${cells}${bars}</div>`);
  }
  return html`
    <div class="ag-wdays" aria-hidden="true">${WD.map((w) => html`<div>${w}</div>`)}</div>
    <div class="ag-month" role="grid" aria-label="${MONTHS[first.getMonth()]} ${first.getFullYear()}">${rows}</div>`;
}

/* ------------------------------------------------------------------ vue année */

function yearView(ctx) {
  const { state, now } = ctx;
  const today = todayISO(now);
  const y = Number(ag.month.slice(0, 4));
  const byDay = new Map();
  for (const p of periods(state)) for (const d of p.days) byDay.set(d.date, { type: p.type, half: d.portion !== 'full', key: p.key });
  return html`<div class="ag-year">${MONTHS.map((name, m) => {
    const first = new Date(y, m, 1);
    const lead = (first.getDay() + 6) % 7;
    const n = new Date(y, m + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(html`<span></span>`);
    for (let i = 1; i <= n; i++) {
      const d = `${y}-${String(m + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      const o = byDay.get(d);
      const f = ferie(state, d);
      const label = `${cap(formatLongDate(d, now))}${f ? `, férié : ${f}` : ''}${o ? `, ${DAY_OFF_TYPES[o.type]?.label ?? o.type}` : ''}`;
      cells.push(html`<button type="button" class="ag-yday ${isWeekend(d) || f ? 'is-off' : ''} ${d === today ? 'is-today' : ''} ${o ? 'is-set' : ''} ${o?.half ? 'is-half' : ''}"
        ${o ? html`data-type="${o.type}" data-ag-bar="${o.key}"` : html`data-ag-new="${d}"`} title="${label}" aria-label="${label}">${i}</button>`);
    }
    return html`<div class="ag-ymonth">
      <button type="button" class="ag-ytitle" data-ag-goto="${y}-${String(m + 1).padStart(2, '0')}-01">${cap(name)}</button>
      <div class="ag-ygrid"><b>L</b><b>M</b><b>M</b><b>J</b><b>V</b><b>S</b><b>D</b>${cells}</div>
    </div>`;
  })}</div>`;
}

/* ------------------------------------------------------------------ détail */

function popover(ctx) {
  if (!ag.pop) return '';
  const p = groupDayOffs(ctx.state.dayOffs).find((x) => x.key === ag.pop.key);
  if (!p) { ag.pop = null; return ''; }
  const { now } = ctx;
  const t = DAY_OFF_TYPES[p.type] ?? { label: p.type };
  const half = p.days.length === 1
    ? (p.portion === 'half' ? (p.halfPart === 'pm' ? 'Après-midi' : 'Matin') : '')
    : [p.startHalf ? 'début l’après-midi' : '', p.endHalf ? 'fin à midi' : ''].filter(Boolean).join(' · ');
  return html`<div class="ag-pop" role="dialog" aria-label="${t.label}" style="left:${ag.pop.x}px;top:${ag.pop.y}px" data-type="${p.type}">
    <div class="ag-pop-actions">
      <button type="button" class="icon-btn" data-edit="${p.key}" title="Modifier" aria-label="Modifier">${icon('edit', { size: 16 })}</button>
      <button type="button" class="icon-btn icon-btn-danger" data-delete="${p.key}" title="Supprimer" aria-label="Supprimer">${icon('trash', { size: 16 })}</button>
      <button type="button" class="icon-btn" data-ag-close title="Fermer" aria-label="Fermer">${icon('close', { size: 16 })}</button>
    </div>
    <h3 class="ag-pop-title"><span class="ag-pop-dot"></span>${t.label}</h3>
    <p class="ag-pop-when">${p.from === p.to ? cap(formatLongDate(p.from, now)) : html`Du ${formatLongDate(p.from, now)}<br />au ${formatLongDate(p.to, now)}`}</p>
    <p class="ag-pop-meta">${p.portion === 'custom' ? '' : html`<strong>${fmtDays(p.count)}</strong>`}${half ? ` · ${half}` : ''}${p.note ? html`<br />${p.note}` : ''}</p>
    <p class="ag-pop-hint">Astuce : glisse la barre pour la déplacer.</p>
  </div>`;
}

/* ------------------------------------------------------------------ panneau */

/** Années proposées : de l'embauche (ou la 1re absence) à 3 ans après aujourd'hui. */
function yearOptions(state, now, current) {
  const firsts = [state.settings.hireDate, state.dayOffs.map((d) => d.date).sort()[0]].filter(Boolean).map((d) => Number(d.slice(0, 4)));
  const from = Math.min(now.getFullYear() - 1, current, ...firsts);
  const to = Math.max(now.getFullYear() + 3, current);
  const out = [];
  for (let y = from; y <= to; y++) out.push(y);
  return out;
}

export function agendaPanel(ctx) {
  const { state, now } = ctx;
  if (!ag.month) ag.month = monthStart(todayISO(now));
  const first = parseISODate(ag.month);
  const y = String(first.getFullYear());
  const totals = {};
  for (const p of groupDayOffs(state.dayOffs)) {
    for (const d of p.days) if (d.date.startsWith(y) && d.portion !== 'custom') totals[p.type] = (totals[p.type] ?? 0) + (d.portion === 'half' ? 0.5 : 1);
  }
  return html`<section class="card ag-card" data-agenda>
    <header class="ag-head">
      <button type="button" class="btn btn-ghost btn-sm" data-ag-today>Aujourd’hui</button>
      <button type="button" class="icon-btn" data-ag-step="-1" aria-label="${ag.view === 'year' ? 'Année précédente' : 'Mois précédent'}">${icon('chevronLeft', { size: 18 })}</button>
      <button type="button" class="icon-btn" data-ag-step="1" aria-label="${ag.view === 'year' ? 'Année suivante' : 'Mois suivant'}">${icon('chevronRight', { size: 18 })}</button>
      <h2 class="sr-only" aria-live="polite">${ag.view === 'year' ? y : `${cap(MONTHS[first.getMonth()])} ${y}`}</h2>
      <div class="ag-jump">
        ${ag.view === 'year' ? '' : html`<select class="input ag-select" data-ag-month aria-label="Mois">${MONTHS.map((m, i) => html`<option value="${i}" ${i === first.getMonth() ? 'selected' : ''}>${cap(m)}</option>`)}</select>`}
        <select class="input ag-select" data-ag-year aria-label="Année">${yearOptions(state, now, first.getFullYear()).map((v) => html`<option value="${v}" ${v === first.getFullYear() ? 'selected' : ''}>${v}</option>`)}</select>
      </div>
      <div class="segmented ag-views" role="group" aria-label="Vue">
        <button type="button" class="${ag.view === 'month' ? 'is-selected' : ''}" data-ag-view="month" aria-pressed="${ag.view === 'month'}">Mois</button>
        <button type="button" class="${ag.view === 'year' ? 'is-selected' : ''}" data-ag-view="year" aria-pressed="${ag.view === 'year'}">Année</button>
      </div>
    </header>
    <div class="ag-filters" role="group" aria-label="Afficher">
      ${(() => { const types = typesShown(state); const n = types.filter((k) => !ag.hidden.has(k)).length; const st = n === types.length ? 'all' : n === 0 ? 'none' : 'some';
        return html`<button type="button" class="ag-filter ag-filter-all is-${st}" data-ag-all="${st === 'all' ? 'off' : 'on'}" aria-pressed="${st === 'all' ? 'true' : st === 'none' ? 'false' : 'mixed'}" title="${st === 'all' ? 'Tout masquer' : 'Tout afficher'}">
          <span class="ag-check" aria-hidden="true">${st === 'all' ? icon('check', { size: 12 }) : st === 'some' ? html`<span class="ag-dash"></span>` : ''}</span>Tous<span class="ag-total">${n}/${types.length}</span>
        </button>`; })()}
      <span class="ag-filters-sep" aria-hidden="true"></span>
      ${typesShown(state).map((k) => html`<button type="button" class="ag-filter ${ag.hidden.has(k) ? '' : 'is-on'}" data-type="${k}" data-ag-filter="${k}" aria-pressed="${!ag.hidden.has(k)}">
        <span class="ag-check" aria-hidden="true">${ag.hidden.has(k) ? '' : icon('check', { size: 12 })}</span>${DAY_OFF_TYPES[k]?.label ?? k}${totals[k] ? html`<span class="ag-total">${fmtDays(totals[k])}</span>` : ''}
      </button>`)}
    </div>
    <p class="ag-help muted small">Glisse sur des jours pour poser une absence · clique une barre pour la voir ou la modifier · glisse une barre pour la déplacer.</p>
    <div class="ag-body">${ag.view === 'year' ? yearView(ctx) : monthView(ctx)}${popover(ctx)}</div>
  </section>`;
}

/* ------------------------------------------------------------------ interactions */

/**
 * Branche les interactions (une seule fois par conteneur).
 * @param {HTMLElement} container
 * @param {() => object} getCtx  contexte courant
 * @param {(opts: object) => void} openDialog  ouvre « Poser une absence » ({ type, from, to })
 * @param {() => void} rerender
 */
export function bindAgenda(container, getCtx, openDialog, rerender) {
  if (container.__agendaBound) return;
  container.__agendaBound = true;
  let sel = null; // { anchor, from, to }
  let move = null; // { key, start, delta, moved }

  const cellAt = (x, y) => document.elementsFromPoint(x, y).find((n) => n.dataset?.agDay)?.dataset.agDay;
  const paintSel = (from, to) => container.querySelectorAll('[data-ag-day]').forEach((c) => {
    const d = c.dataset.agDay;
    c.classList.toggle('is-selected', !!from && d >= from && d <= to);
  });
  const openNew = (from, to) => {
    ag.pop = null;
    openDialog({ type: ag.lastType, from, to });
  };

  container.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !e.target.closest('[data-agenda]')) return;
    const bar = e.target.closest('.ag-month [data-ag-bar]');
    if (bar) { move = { key: bar.dataset.agBar, start: cellAt(e.clientX, e.clientY), delta: 0, moved: false, el: bar }; e.preventDefault(); return; }
    const cell = e.target.closest('[data-ag-day]');
    if (!cell) return;
    e.preventDefault();
    cell.focus({ preventScroll: true });
    const d = cell.dataset.agDay;
    sel = { anchor: d, from: d, to: d };
    if (ag.pop) { ag.pop = null; container.querySelector('.ag-pop')?.remove(); }
    paintSel(d, d);
  });

  container.addEventListener('pointermove', (e) => {
    if (sel) {
      const d = cellAt(e.clientX, e.clientY);
      if (!d) return;
      [sel.from, sel.to] = d < sel.anchor ? [d, sel.anchor] : [sel.anchor, d];
      paintSel(sel.from, sel.to);
    } else if (move && move.start) {
      const d = cellAt(e.clientX, e.clientY);
      if (!d) return;
      const delta = diff(move.start, d);
      if (delta === move.delta) return;
      move.delta = delta;
      move.moved = true;
      const p = groupDayOffs(getCtx().state.dayOffs).find((x) => x.key === move.key);
      if (!p) return;
      move.el.classList.add('is-moving');
      paintSel(addDays(p.from, delta), addDays(p.to, delta));
    }
  });

  document.addEventListener('pointerup', async (e) => {
    if (sel) {
      const { from, to } = sel;
      sel = null;
      paintSel(null);
      openNew(from, to);
      return;
    }
    if (!move) return;
    const m = move;
    move = null;
    paintSel(null);
    m.el.classList.remove('is-moving');
    const ctx = getCtx();
    const p = groupDayOffs(ctx.state.dayOffs).find((x) => x.key === m.key);
    if (!p) return;
    if (m.moved && m.delta) {
      try {
        const state = await api.setDayOffPeriod({
          from: addDays(p.from, m.delta), to: addDays(p.to, m.delta), type: p.type, note: p.note, replaceIds: p.ids,
          portion: p.days.length === 1 ? p.portion : 'full', minutes: p.minutes, halfPart: p.halfPart ?? 'am',
          startHalf: p.startHalf, endHalf: p.endHalf,
        });
        ctx.refreshState(state);
        toast(`${DAY_OFF_TYPES[p.type]?.label ?? p.type} déplacé${p.type === 'rtt' || p.type === 'recup' ? 'e' : ''} au ${formatLongDate(addDays(p.from, m.delta), ctx.now)} ✓`);
      } catch (err) {
        toast(err.message, 'error', 4000);
      }
      return;
    }
    showPop(m.key, m.el);
  });

  function showPop(key, el) {
    const body = container.querySelector('.ag-body');
    if (!body || !el) return;
    const r = el.getBoundingClientRect();
    const b = body.getBoundingClientRect();
    const w = 300;
    let x = r.left - b.left;
    if (x + w > b.width) x = Math.max(0, b.width - w);
    ag.pop = { key, x, y: r.bottom - b.top + 6 };
    rerender();
    container.querySelector('.ag-pop [data-edit]')?.focus();
  }

  container.addEventListener('click', (e) => {
    if (!e.target.closest('[data-agenda]')) {
      return;
    }
    const t = e.target;
    if (t.closest('[data-ag-close]')) { ag.pop = null; rerender(); return; }
    if (t.closest('[data-edit],[data-delete]')) { ag.pop = null; return; } // géré par la vue (fenêtre / confirmation)
    const ctx = getCtx();
    const step = t.closest('[data-ag-step]');
    if (step) {
      const d = parseISODate(ag.month);
      if (ag.view === 'year') d.setFullYear(d.getFullYear() + Number(step.dataset.agStep));
      else d.setMonth(d.getMonth() + Number(step.dataset.agStep));
      ag.month = monthStart(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
      ag.pop = null;
      return rerender();
    }
    if (t.closest('[data-ag-today]')) { ag.month = monthStart(todayISO(ctx.now)); ag.focus = todayISO(ctx.now); ag.pop = null; return rerender(); }
    const v = t.closest('[data-ag-view]');
    if (v) { ag.view = v.dataset.agView; ag.pop = null; return rerender(); }
    const all = t.closest('[data-ag-all]');
    if (all) { ag.hidden = all.dataset.agAll === 'on' ? new Set() : new Set(typesShown(ctx.state)); ag.pop = null; return rerender(); }
    const f = t.closest('[data-ag-filter]');
    if (f) { const k = f.dataset.agFilter; if (ag.hidden.has(k)) ag.hidden.delete(k); else ag.hidden.add(k); ag.pop = null; return rerender(); }
    const g = t.closest('[data-ag-goto]');
    if (g) { ag.month = g.dataset.agGoto; ag.view = 'month'; return rerender(); }
    const more = t.closest('[data-ag-more]');
    if (more) { ag.focus = more.dataset.agMore; return; }
    const n = t.closest('[data-ag-new]');
    if (n) return openNew(n.dataset.agNew, n.dataset.agNew);
    const yb = t.closest('.ag-year [data-ag-bar]');
    if (yb) return showPop(yb.dataset.agBar, yb);
    if (ag.pop && !t.closest('.ag-pop')) { ag.pop = null; container.querySelector('.ag-pop')?.remove(); }
  });

  container.addEventListener('change', (e) => {
    const m = e.target.closest?.('[data-ag-month],[data-ag-year]');
    if (!m || !e.target.closest('[data-agenda]')) return;
    const d = parseISODate(ag.month);
    if (m.dataset.agMonth !== undefined) d.setMonth(Number(m.value));
    else d.setFullYear(Number(m.value));
    ag.month = monthStart(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`);
    ag.pop = null;
    rerender();
    container.querySelector(m.dataset.agMonth !== undefined ? '[data-ag-month]' : '[data-ag-year]')?.focus();
  });

  container.addEventListener('keydown', (e) => {
    if (!e.target.closest?.('[data-agenda]')) return;
    if (e.key === 'Escape' && ag.pop) { const key = ag.pop.key; ag.pop = null; rerender(); container.querySelector(`[data-ag-bar="${key}"]`)?.focus(); return; }
    const cell = e.target.closest('[data-ag-day]');
    if (!cell) return;
    const stepBy = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const d = cell.dataset.agDay;
    if (stepBy) {
      e.preventDefault();
      const next = addDays(d, stepBy);
      if (e.shiftKey) {
        const anchor = container.__agAnchor ?? d;
        container.__agAnchor = anchor;
        const [a, b] = next < anchor ? [next, anchor] : [anchor, next];
        container.__agSel = [a, b];
      } else { container.__agAnchor = null; container.__agSel = null; }
      ag.focus = next;
      if (next.slice(0, 7) !== ag.month.slice(0, 7)) { ag.month = monthStart(next); rerender(); }
      const el = container.querySelector(`[data-ag-day="${next}"]`);
      container.querySelectorAll('[data-ag-day]').forEach((c) => { c.tabIndex = -1; });
      if (el) { el.tabIndex = 0; el.focus(); }
      paintSel(...(container.__agSel ?? [null]));
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const [a, b] = container.__agSel ?? [d, d];
      container.__agSel = null; container.__agAnchor = null;
      paintSel(null);
      openNew(a, b);
    }
  });
}

/** Mémorise le dernier type posé depuis le calendrier (proposé la fois suivante). */
export function rememberAgendaType(type) {
  ag.lastType = type;
}

