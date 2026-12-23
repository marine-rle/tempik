/**
 * Sélecteur de plage de dates en UN seul champ (deux mois côte à côte).
 *  - 1er clic : choisit le début (= une seule journée, déjà valide) ;
 *  - 2e clic  : choisit la fin (re-cliquer le même jour = une seule journée) et referme.
 * Les jours `isDimmed(date)` (week-ends, jours non travaillés) restent cliquables mais estompés.
 * Aucune dépendance : le calendrier est un popover en position fixe ajouté à <body>.
 */
import { addDays, dayIndex, parseISODate, toISODate, todayISO } from '../../../shared/dates.js';
import { html, mount } from './dom.js';
import { icon } from './icons.js';

const MONTHS = new Intl.DateTimeFormat('fr-FR', { month: 'long' });
const WEEK = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];

/** 'YYYY-MM-DD' -> '23/12/2026' */
export const formatFR = (d) => (d ? d.split('-').reverse().join('/') : '');

export function rangeLabel(from, to) {
  if (!from) return '';
  return !to || to === from ? formatFR(from) : `${formatFR(from)} au ${formatFR(to)}`;
}

/**
 * @param {HTMLElement} field  bouton qui sert de champ
 * @param {{ from: string, to: string, isDimmed?: (d: string) => boolean, onChange: (from: string, to: string) => void }} opts
 */
export function createRangePicker(field, { from, to, isDimmed = () => false, titleOf = () => '', onChange }) {
  let range = { from, to: to ?? from };
  let picking = false; // true après le 1er clic : on attend la date de fin
  let hover = null;
  let view = parseISODate(range.from ?? todayISO()); // 1er mois affiché
  view.setDate(1);
  let pop = null;

  const paintField = () => {
    mount(field, html`${icon('calendar', { size: 16 })}<span class="rp-value">${rangeLabel(range.from, range.to) || 'Choisir une date'}</span>`);
  };

  /** Listes déroulantes mois / année (sur le 1er mois affiché) pour sauter loin d'un coup. */
  function monthYearPicker(first) {
    const y = first.getFullYear();
    const thisYear = new Date().getFullYear();
    const years = [];
    for (let v = Math.min(y, thisYear - 6); v <= Math.max(y, thisYear + 3); v++) years.push(v);
    return html`
      <select class="rp-select" data-pick="month" aria-label="Mois">
        ${Array.from({ length: 12 }, (_, i) => html`<option value="${i}" ${i === first.getMonth() ? 'selected' : ''}>${MONTHS.format(new Date(2000, i, 1))}</option>`)}
      </select>
      <select class="rp-select" data-pick="year" aria-label="Année">
        ${years.map((v) => html`<option value="${v}" ${v === y ? 'selected' : ''}>${v}</option>`)}
      </select>
    `;
  }

  function monthGrid(first, withPicker = false) {
    const y = first.getFullYear();
    const m = first.getMonth();
    const start = toISODate(first);
    const lead = dayIndex(start);
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    // Plage affichée : la plage en cours de sélection (survol) ou la plage choisie.
    let a = range.from;
    let b = range.to;
    if (picking && hover) [a, b] = hover < range.from ? [hover, range.from] : [range.from, hover];
    const today = todayISO();
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push(html`<span class="rp-empty"></span>`);
    for (let n = 0; n < daysInMonth; n++) {
      const d = addDays(start, n);
      const inRange = a && b && d >= a && d <= b;
      const cls = [
        'rp-day',
        inRange ? 'is-in' : '',
        d === a ? 'is-start' : '',
        d === b ? 'is-end' : '',
        d === today ? 'is-today' : '',
        isDimmed(d) ? 'is-dim' : '',
        titleOf(d) ? 'is-holiday' : '',
        (dayIndex(d) === 0 || n === 0) ? 'is-row-start' : '',
        (dayIndex(d) === 6 || n === daysInMonth - 1) ? 'is-row-end' : '',
      ].join(' ');
      cells.push(html`<button type="button" class="${cls}" data-day="${d}" title="${titleOf(d)}">${n + 1}</button>`);
    }
    return html`
      <div class="rp-month">
        <div class="rp-title">${withPicker ? monthYearPicker(first) : html`<strong>${MONTHS.format(first)}</strong> ${y}`}</div>
        <div class="rp-grid">
          ${WEEK.map((w) => html`<span class="rp-wd">${w}</span>`)}
          ${cells}
        </div>
      </div>
    `;
  }

  function paintPop() {
    if (!pop) return;
    const second = new Date(view.getFullYear(), view.getMonth() + 1, 1);
    mount(pop, html`
      <button type="button" class="rp-nav rp-prev" data-nav="-1" title="Mois précédent">${icon('chevronLeft', { size: 18 })}</button>
      <button type="button" class="rp-nav rp-next" data-nav="1" title="Mois suivant">${icon('chevronRight', { size: 18 })}</button>
      <div class="rp-months">${monthGrid(view, true)}${window.innerWidth >= 700 ? monthGrid(second) : ''}</div>
      <div class="rp-foot">
        <span>${picking ? 'Choisis le dernier jour (ou re-clique le même jour)' : rangeLabel(range.from, range.to).replace(' au ', ' - ')}</span>
        <button type="button" class="link-btn" data-today>Aujourd’hui</button>
      </div>
    `);
  }

  function place() {
    const r = field.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    let left = Math.min(r.left, window.innerWidth - w - 12);
    let top = r.bottom + 8;
    if (top + h > window.innerHeight - 12) top = Math.max(12, r.top - h - 8); // pas la place en dessous
    pop.style.left = `${Math.max(12, left)}px`;
    pop.style.top = `${top}px`;
  }

  function open() {
    if (pop) return;
    picking = false;
    hover = null;
    view = parseISODate(range.from ?? todayISO());
    view.setDate(1);
    pop = document.createElement('div');
    pop.className = 'rp-pop';
    pop.addEventListener('mousedown', (e) => {
      if (!e.target.closest('select')) e.preventDefault(); // garde le focus sur le champ (sauf listes mois/année)
    });
    pop.addEventListener('change', (e) => {
      const pick = e.target.dataset?.pick;
      if (!pick) return;
      const v = Number(e.target.value);
      view = pick === 'month' ? new Date(view.getFullYear(), v, 1) : new Date(v, view.getMonth(), 1);
      paintPop();
    });
    pop.addEventListener('click', onClick);
    pop.addEventListener('mouseover', (e) => {
      const d = e.target.closest('[data-day]')?.dataset.day ?? null;
      if (picking && d !== hover) {
        hover = d;
        paintPop();
      }
    });
    document.body.appendChild(pop);
    paintPop();
    place();
    field.classList.add('is-open');
    document.addEventListener('mousedown', onOutside, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    pop.classList.toggle('is-single', window.innerWidth < 700);
    field.closest('.modal-body')?.addEventListener('scroll', close, { once: true });
  }

  function close() {
    if (!pop) return;
    pop.remove();
    pop = null;
    picking = false;
    field.classList.remove('is-open');
    document.removeEventListener('mousedown', onOutside, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', close);
  }

  function commit(a, b) {
    range = { from: a, to: b };
    paintField();
    onChange(a, b);
  }

  function onClick(e) {
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      view = new Date(view.getFullYear(), view.getMonth() + Number(nav.dataset.nav), 1);
      return paintPop();
    }
    if (e.target.closest('[data-today]')) {
      const t = todayISO();
      commit(t, t);
      return close();
    }
    const d = e.target.closest('[data-day]')?.dataset.day;
    if (!d) return;
    if (!picking) {
      picking = true;
      hover = d;
      commit(d, d); // une seule journée est déjà une sélection valide
      paintPop();
    } else {
      const [a, b] = d < range.from ? [d, range.from] : [range.from, d];
      commit(a, b);
      close();
    }
  }

  function onOutside(e) {
    if (pop && !pop.contains(e.target) && !field.contains(e.target)) close();
  }

  function onKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation(); // ferme le calendrier, pas la modale
      close();
    }
  }

  field.addEventListener('click', () => (pop ? close() : open()));
  paintField();

  return {
    /** Fixe la plage depuis l'extérieur (raccourcis « 1 semaine »…). */
    set(a, b) {
      range = { from: a, to: b };
      paintField();
      paintPop();
    },
    close,
  };
}
