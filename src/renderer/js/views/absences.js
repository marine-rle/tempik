/**
 * Vue "Congés & récup" : poser une absence sur une journée OU une période (du … au …),
 * modifier / supprimer une période, voir l'à-venir et l'historique.
 */
import { addDays, parseISODate, parseSignedDuration, formatDuration, formatLongDate, formatShortDate, todayISO } from '../../../shared/dates.js';
import {
  DAY_OFF_TYPES, rttLedger, paidLeaveBalance, paidLeaveLedger, dayOffTypesFor, isScheduledWorkday, averageDailyTarget, baseTarget, computeBalance, countDays, dayOffFor, groupDayOffs, periodDays, recupCost,
  periodKey,
} from '../../../shared/timesheet.js';
import { api } from '../api.js';
import { deltaClass, html, mount } from '../ui/dom.js';
import { confirmDialog, openModal, toast } from '../ui/feedback.js';
import { icon } from '../ui/icons.js';
import { createRangePicker } from '../ui/range-picker.js';
import { holidayName, holidaysOf } from '../../../shared/holidays.js';
import { rememberAgendaType } from './agenda.js';

/** Onglet affiché (gardé entre deux rendus) et listes « tout afficher » dépliées. */
let pageTab = 'apercu';
const showAll = {};
/** Volets « détail » ouverts (gardés entre deux rendus). */
const openDetails = new Set();

/** Regroupe le registre par année civile (la plus récente d'abord) avec ses totaux. */
const MONTH_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/** Mois regroupés par période de référence (année civile si elle commence en janvier), la plus récente d'abord. */
function yearsOf(L) {
  const sm = L.startMonth ?? 0;
  const by = new Map();
  for (const m of L.months) {
    const k = periodKey(m.end, sm);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(m);
  }
  const years = [...by.entries()].map(([k, months]) => {
    const rel = k - L.currentPeriod;
    return {
      year: String(k),
      label: sm === 0 ? String(k) : `${cap(MONTH_FR[sm])} ${k} → ${MONTH_FR[(sm + 11) % 12]} ${k + 1}`,
      tag: rel === 0 ? 'N' : rel < 0 ? `N${rel}` : `N+${rel}`,
      current: rel === 0,
      months: [...months].reverse(),
      acquired: Math.round(months.reduce((x, m) => x + m.acquired + m.adjustment, 0) * 100) / 100,
      taken: Math.round(months.reduce((x, m) => x + m.taken, 0) * 100) / 100,
      balance: months[months.length - 1].balance,
      future: months[months.length - 1].future,
    };
  });
  if (years.length) years[0].first = true;
  return years.reverse();
}
const monthLabel = (m) => { const t = new Date(+m.slice(0, 4), +m.slice(5) - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); return t[0].toUpperCase() + t.slice(1); };

const daysBetweenISO = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 86400000);
const cap = (s) => s.replace(/^./, (c) => c.toUpperCase());
const fmtDays = (n) => `${n.toLocaleString('fr-FR')} jour${n > 1 ? 's' : ''}`;

/** Type proposé par « Poser une absence » selon l’onglet ouvert. */
const TAB_TYPE = { calendrier: 'conge', apercu: 'conge', conges: 'conge', rtt: 'rtt', heures: 'recup', autres: 'autre', ecole: 'ecole' };
/** Bouton d’ajout propre à chaque onglet : [type, libellé]. */
const TAB_ADD = { conges: ['conge', 'Poser un congé'], rtt: ['rtt', 'Poser un RTT'], heures: ['recup', 'Poser une récupération'], autres: ['autre', 'Poser une autre absence'], ecole: ['ecole', 'Ajouter école'] };

export function render(container, ctx) {
  const { state, now } = ctx;
  const today = todayISO(now);
  const year = String(now.getFullYear());
  const balance = computeBalance(state, now);
  const cp = paidLeaveLedger(state, now);
  const rtt = rttLedger(state, now);
  const n = (x) => x.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  const payable = state.settings.overtimePayable;
  const payments = !payable ? [] : [...(state.overtimePaid ?? [])].sort((a, b) => b.date.localeCompare(a.date));
  const isSchool = (d) => DAY_OFF_TYPES[d.type]?.school;
  const schoolPeriods = groupDayOffs(state.dayOffs.filter(isSchool));
  const showSchool = state.settings.apprentice || schoolPeriods.length > 0;
  const hasRtt = !!rtt || state.dayOffs.some((d) => d.type === 'rtt');
  const OTHER = (d) => !['conge', 'rtt', 'recup'].includes(d.type) && !isSchool(d);
  const upCount = (filter) => groupDayOffs(state.dayOffs.filter((d) => d.date >= today && filter(d))).length;
  const tabs = [
    ['apercu', 'Aperçu', 'home', upCount((d) => !isSchool(d))],
    ['conges', 'Congés payés', 'sun', upCount((d) => d.type === 'conge')],
    ...(hasRtt ? [['rtt', 'RTT', 'sparkles', upCount((d) => d.type === 'rtt')]] : []),
    ['heures', 'Heures supp & récup', 'piggy', upCount((d) => d.type === 'recup')],
    ['autres', 'Autres absences', 'flag', upCount((d) => !['conge', 'rtt', 'recup'].includes(d.type) && !isSchool(d))],
    ...(showSchool ? [['ecole', 'École', 'briefcase', upCount(isSchool)]] : []),
  ];
  if (!tabs.some(([k]) => k === pageTab)) pageTab = 'apercu';

  // Récupération en heures (une récup de 10 min ne compte pas comme « 1 jour »).
  const recups = state.dayOffs.filter((d) => d.type === 'recup');
  const recupYear = recups.filter((d) => d.date.startsWith(year) && d.date <= today).reduce((a, d) => a + recupCost(state.settings, d), 0);
  const upcomingAll = groupDayOffs(state.dayOffs.filter((d) => !isSchool(d) && d.date >= today));
  const nextHolidays = state.settings.autoHolidays === false ? [] : [...holidaysOf(now.getFullYear()), ...holidaysOf(now.getFullYear() + 1)]
    .filter(([d]) => d >= today).sort(([a], [b]) => a.localeCompare(b)).slice(0, 6);
  const adjustments = (counter) => (state.leaveAdjustments ?? []).filter((a) => a.counter === counter).sort((a, b) => b.date.localeCompare(a.date));

  /** Liste « À venir » + « Passées » d'un filtre d'absences. */
  const lists = (filter, emptyLabel) => {
    const periods = groupDayOffs(state.dayOffs.filter(filter));
    const up = periods.filter((p) => p.to >= today);
    const past = periods.filter((p) => p.to < today).reverse();
    const shown = showAll[pageTab] ? past : past.slice(0, 10);
    return html`
      <p class="hint hist-sub">À venir</p>
      ${up.length ? html`<ul class="off-list">${up.map((p) => periodItem(p, state, now))}</ul>` : html`<p class="empty-line">Rien de prévu.</p>`}
      <p class="hint hist-sub">Passées</p>
      ${past.length ? html`<ul class="off-list">${shown.map((p) => periodItem(p, state, now))}</ul>` : html`<p class="empty-line">${emptyLabel}</p>`}
      ${past.length > shown.length ? html`<button class="link-btn show-more" data-show-all>Afficher les ${past.length - shown.length} plus anciennes</button>` : ''}
    `;
  };

  /** Carte compteur façon bulletin (congés payés / RTT). */
  const ledgerCard = (L, { title, iconName, counter, nNote }) => html`
    <section class="card">
      <header class="card-head">
        <h2 class="card-title">${icon(iconName, { size: 18 })} ${title}</h2>
        <button class="btn btn-soft btn-sm" data-adjust="${counter}">${icon('plus', { size: 14 })} Ajustement</button>
      </header>
      <p class="hint hist-sub">Comme sur ton bulletin de ${monthLabel(L.payslip.cutoff.slice(0, 7)).toLowerCase()}</p>
      <div class="table-scroll"><table class="cp-table cp-slip">
        <thead><tr><th></th><th>N-1</th><th>N</th></tr></thead>
        <tbody>
          <tr><td>Acquis</td><td>${n(L.payslip.n1.acquired)}</td><td>${n(L.payslip.n.acquired)}</td></tr>
          <tr><td>Pris</td><td>${L.payslip.n1.taken ? n(L.payslip.n1.taken) : '—'}</td><td>${L.payslip.n.taken ? n(L.payslip.n.taken) : '—'}</td></tr>
          <tr><td><strong>Solde</strong></td><td><strong>${n(L.payslip.n1.balance)}</strong></td><td><strong>${n(L.payslip.n.balance)}</strong></td></tr>
        </tbody>
      </table></div>
      <div class="cp-periods" style="margin-top:12px">
        <div><span>Posés après ce bulletin</span><strong>${n(L.payslip.after)} j</strong></div>
        <div><span>Restant aujourd’hui (posés à venir déduits)</span><strong class="${deltaClass(L.available)}">${n(L.available)} j</strong></div>
      </div>
      <p class="hint" style="margin:8px 4px 0">${nNote}</p>
      ${adjustments(counter).length ? html`
        <p class="hint hist-sub">Ajustements</p>
        <ul class="off-list">${adjustments(counter).map((a) => html`
          <li class="off-item">
            <span class="date-tile" data-type="ajust">${icon('wand', { size: 18 })}</span>
            <span class="off-main"><strong>${a.days > 0 ? '+' : ''}${n(a.days)} j${a.note ? ` · ${a.note}` : ''}</strong><span class="muted small">${cap(formatLongDate(a.date, now))}</span></span>
            <span class="off-cost"></span>
            <div class="off-actions"><button class="icon-btn icon-btn-danger" data-delete-adjust="${a.id}" title="Supprimer">${icon('trash', { size: 16 })}</button></div>
          </li>`)}</ul>` : ''}
      <details class="cp-details" data-details="${counter}" ${openDetails.has(counter) ? 'open' : ''}>
        <summary>Détail par période et par mois</summary>
        ${yearsOf(L).map((y) => html`
          <details class="cp-year" data-details="${counter}-${y.year}" ${openDetails.has(`${counter}-${y.year}`) || (!openDetails.has(`${counter}-init`) && y.current) ? 'open' : ''}>
            <summary>
              <span class="cp-year-name"><span class="cp-period-tag ${y.current ? 'is-current' : ''}">${y.tag}</span>${y.label}</span>
              <span class="cp-year-stat"><small>Acquis</small>+${n(y.acquired)}</span>
              <span class="cp-year-stat"><small>Pris</small>${y.taken ? '−' + n(y.taken) : '—'}</span>
              <span class="cp-year-stat"><small>Solde fin ${y.future ? 'prévu' : ''}</small><strong>${n(y.balance)}</strong></span>
            </summary>
            <div class="table-scroll"><table class="cp-table">
              <thead><tr><th>Mois</th><th>Acquis</th><th>Pris</th><th>Solde fin de mois</th></tr></thead>
              <tbody>
                ${y.months.map((m) => html`<tr class="${m.future ? 'is-future' : ''}">
                  <td>${monthLabel(m.month)}${m.future ? ' · à venir' : ''}</td>
                  <td>${m.acquired || m.adjustment ? '+' + n(m.acquired + m.adjustment) : '—'}${m.rounding ? html`<span class="muted small"> dont +${n(m.rounding)} arrondi</span>` : ''}${m.adjustment ? html`<span class="muted small"> dont ${n(m.adjustment)} ajust.</span>` : ''}</td>
                  <td>${m.taken ? '−' + n(m.taken) : '—'}</td>
                  <td><strong>${n(m.balance)}</strong></td>
                </tr>`)}
                ${y.first ? html`<tr class="cp-start"><td>Départ (${formatShortDate(L.from)})</td><td></td><td></td><td>${n(L.start)}</td></tr>` : ''}
              </tbody>
            </table></div>
          </details>`)}
      </details>
    </section>`;

  const addBtn = (tab) => html`<button class="btn btn-sm btn-type" data-type="${TAB_ADD[tab][0]}" data-add-type="${TAB_ADD[tab][0]}">${icon('plus', { size: 14 })} ${TAB_ADD[tab][1]}</button>`;
  const setupCard = (text) => html`<p class="setup-hint">${icon('settings', { size: 14 })}<span>${text}</span> <button class="link-btn" data-action="open-settings">Paramétrer</button></p>`;

  const panels = {
    apercu: () => html`
      <section class="card">
        <header class="card-head"><h2 class="card-title">${icon('calendar', { size: 18 })} À venir</h2><button class="btn btn-primary btn-sm" data-action="new">${icon('plus', { size: 14 })} Poser une absence</button></header>
        ${upcomingAll.length ? html`<ul class="off-list">${upcomingAll.map((p) => periodItem(p, state, now))}</ul>` : html`<div class="empty-state">${icon('calendar', { size: 26 })}<p>Rien de prévu pour l’instant.</p></div>`}
      </section>
      ${nextHolidays.length ? html`<section class="card">
        <header class="card-head"><h2 class="card-title">${icon('flag', { size: 18 })} Prochains jours fériés</h2><span class="muted small">notés automatiquement</span></header>
        <div class="holiday-grid">${nextHolidays.map(([d, name]) => {
          const x = parseISODate(d);
          const inDays = Math.round((x - parseISODate(today)) / 86400000);
          return html`<div class="holiday-tile ${inDays <= 7 ? 'is-soon' : ''}">
            <span class="cal-sheet"><small>${x.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</small><b>${x.getDate()}</b></span>
            <span class="holiday-text">
              <strong>${name}</strong>
              <small>${cap(x.toLocaleDateString('fr-FR', { weekday: 'long' }))}${x.getFullYear() !== now.getFullYear() ? ` ${x.getFullYear()}` : ''}</small>
            </span>
            <span class="holiday-in">${inDays === 0 ? 'aujourd’hui' : inDays === 1 ? 'demain' : `dans ${inDays} j`}</span>
          </div>`;
        })}</div>
      </section>` : ''}`,
    conges: () => html`
      ${cp
        ? ledgerCard(cp, { title: 'Compteur de congés payés', iconName: 'sun', counter: 'cp',
            nNote: `N = période en cours (depuis le 1er ${MONTH_FR[state.settings.paidLeaveStartMonth ?? 5]}), N-1 = périodes précédentes ; les jours pris sont retirés d’abord de N-1. Décompte en jours ${state.settings.paidLeaveUnit === 'ouvrables' ? 'ouvrables' : 'ouvrés'}, acquis en fin de mois, arrondi au jour supérieur au 1er ${MONTH_FR[state.settings.paidLeaveStartMonth ?? 5]}.` })
        : setupCard('Tes congés payés ne sont pas encore suivis. Paramètres › Congés payés : depuis ton arrivée, ou depuis ton dernier bulletin si tu es là depuis longtemps.')}
      <section class="card">
        <header class="card-head"><h2 class="card-title">${icon('calendar', { size: 18 })} Congés payés posés</h2>${addBtn('conges')}</header>
        ${lists((d) => d.type === 'conge', 'Aucun congé payé passé.')}
      </section>`,
    rtt: () => html`
      ${rtt
        ? ledgerCard(rtt, { title: 'Compteur de RTT', iconName: 'sparkles', counter: 'rtt',
            nNote: 'N = année civile en cours, N-1 = années précédentes. Acquis à chaque fin de mois.' })
        : setupCard('Tu as posé des RTT mais leur acquisition n’est pas paramétrée (Paramètres › RTT).')}
      <section class="card">
        <header class="card-head"><h2 class="card-title">${icon('calendar', { size: 18 })} RTT posés</h2>${addBtn('rtt')}</header>
        ${lists((d) => d.type === 'rtt', 'Aucun RTT passé.')}
      </section>`,
    heures: () => html`
      <section class="card">
        <header class="card-head">
          <h2 class="card-title">${icon('piggy', { size: 18 })} Heures supp</h2>
          ${payable ? html`<button class="btn btn-soft btn-sm" data-action="pay">Déclarer des heures payées</button>` : ''}
        </header>
        <div class="cp-periods">
          <div><span>Disponibles</span><strong class="${deltaClass(balance.available)}">${formatDuration(balance.available, { signed: true })}</strong></div>
          <div><span>Récup posées à venir</span><strong>${formatDuration(balance.planned)}</strong></div>
          <div><span>Récup prises en ${year}</span><strong>${formatDuration(recupYear)}</strong></div>
          ${payable ? html`<div><span>Payées (total)</span><strong>${formatDuration(balance.paid)}</strong></div>` : ''}
        </div>
        <p class="hint" style="margin:10px 4px">Ce ne sont pas des congés : tu peux les récupérer (« Poser une absence » › Récupération, en journée, demi-journée ou minutes)${payable ? ', te les faire payer' : ''} ou simplement équilibrer ta semaine.</p>
        ${payments.length
          ? html`<p class="hint hist-sub">Heures payées</p><ul class="off-list">${payments.map((p) => html`
              <li class="off-item">
                <span class="date-tile" data-type="recup">${icon('piggy', { size: 18 })}</span>
                <span class="off-main"><strong>${formatDuration(p.minutes)} payées</strong><span class="muted small">${cap(formatLongDate(p.date, now))}${p.note ? ` · ${p.note}` : ''}</span></span>
                <span class="off-cost">-${formatDuration(p.minutes)}</span>
                <div class="off-actions"><button class="icon-btn icon-btn-danger" data-delete-pay="${p.id}" title="Supprimer">${icon('trash', { size: 16 })}</button></div>
              </li>`)}</ul>`
          : ''}
      </section>
      <section class="card">
        <header class="card-head"><h2 class="card-title">${icon('calendar', { size: 18 })} Récupérations</h2>${addBtn('heures')}</header>
        ${lists((d) => d.type === 'recup', 'Aucune récupération passée.')}
      </section>`,
    autres: () => html`
      <section class="card">
        <header class="card-head"><h2 class="card-title">${icon('calendar', { size: 18 })} Maladie, sans solde, fériés posés…</h2>${addBtn('autres')}</header>
        ${lists(OTHER, 'Aucune autre absence passée.')}
      </section>`,
    ecole: () => html`
      <section class="card">
        <header class="card-head"><h2 class="card-title">${icon('calendar', { size: 18 })} Périodes d’école</h2><div class="card-head-end"><span class="muted small">objectif du jour rempli</span>${addBtn('ecole')}</div></header>
        ${lists(isSchool, 'Aucune période d’école passée.')}
      </section>`,
  };

  mount(
    container,
    html`
      <header class="page-head">
        <div>
          <p class="eyebrow">Absences</p>
          <h1 class="page-title">Congés & récupération</h1>
        </div>
      </header>

      <section class="counter-grid">
        ${counterCard({ tab: 'conges', tone: 'cp', ic: 'sun', label: 'Congés payés',
          value: cp ? `${n(cp.available)} j` : '—', cls: cp ? deltaClass(cp.available) : '',
          sub: cp ? `restants${cp.planned ? ` · ${n(cp.planned)} j déjà posés à venir` : ''}` : 'à paramétrer',
          cta: cp ? ['conge', 'Poser un congé'] : null })}
        ${rtt ? counterCard({ tab: 'rtt', tone: 'rtt', ic: 'sparkles', label: 'RTT', value: `${n(rtt.available)} j`, cls: deltaClass(rtt.available),
          sub: `restants${rtt.planned ? ` · ${n(rtt.planned)} j déjà posés à venir` : ''}`, cta: ['rtt', 'Poser un RTT'] }) : ''}
        ${counterCard({ tab: 'heures', tone: 'hs', ic: 'piggy', label: 'Heures supp', value: formatDuration(balance.available, { signed: true }), cls: deltaClass(balance.available),
          sub: balance.planned ? `après ${formatDuration(balance.planned)} de récup posées` : 'à récupérer ou à équilibrer', cta: ['recup', 'Poser une récup'] })}
      </section>

      <nav class="tabbar" role="tablist">
        ${tabs.map(([k, l, ic, count]) => html`<button type="button" role="tab" class="tab ${pageTab === k ? 'is-selected' : ''}" data-page-tab="${k}" aria-selected="${pageTab === k}">${icon(ic, { size: 15 })}<span>${l}</span>${count ? html`<span class="tab-count" title="à venir">${count}</span>` : ''}</button>`)}
      </nav>

      ${panels[pageTab]()}
    `,
  );

  if (!container.__detailsBound) {
    container.__detailsBound = true;
    container.addEventListener('toggle', (e) => {
      const key = e.target.dataset?.details;
      if (!key) return;
      openDetails.add(`${key.split('-')[0]}-init`);
      if (e.target.open) openDetails.add(key); else openDetails.delete(key);
    }, true);
  }

  container.onclick = async (e) => {
    const cta = e.target.closest('[data-cta]');
    if (cta) return openDayOffDialog(ctx, { type: cta.dataset.cta, date: cta.dataset.cta === 'recup' ? todayISO(new Date()) : null });
    const addBtn = e.target.closest('[data-add-type]');
    if (addBtn) return openDayOffDialog(ctx, { type: addBtn.dataset.addType, date: addBtn.dataset.addType === 'recup' ? todayISO(new Date()) : null });
    if (e.target.closest('[data-action="new"]')) return openDayOffDialog(ctx, { type: TAB_TYPE[pageTab] ?? 'conge' });
    if (e.target.closest('[data-action="pay"]')) return openPayDialog(ctx);
    if (e.target.closest('[data-action="open-settings"]')) return ctx.navigate?.('settings');
    const tabBtn = e.target.closest('[data-page-tab], [data-tab-link]');
    if (tabBtn) {
      pageTab = tabBtn.dataset.pageTab ?? tabBtn.dataset.tabLink;
      return render(container, ctx);
    }
    if (e.target.closest('[data-show-all]')) {
      showAll[pageTab] = true;
      return render(container, ctx);
    }
    const adj = e.target.closest('[data-adjust]');
    if (adj) return openAdjustDialog(ctx, adj.dataset.adjust);
    const delAdj = e.target.closest('[data-delete-adjust]');
    if (delAdj) {
      const ok = await confirmDialog({ title: 'Supprimer cet ajustement ?', message: 'Le compteur est recalculé sans lui.', confirmLabel: 'Supprimer', danger: true });
      if (!ok) return;
      try {
        ctx.refreshState(await api.removeLeaveAdjustment(delAdj.dataset.deleteAdjust));
        toast('Ajustement supprimé');
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }
    const delPay = e.target.closest('[data-delete-pay]');
    if (delPay) {
      const ok = await confirmDialog({ title: 'Supprimer ce paiement ?', message: 'Ces heures reviennent dans tes heures supp.', confirmLabel: 'Supprimer', danger: true });
      if (!ok) return;
      try {
        ctx.refreshState(await api.removeOvertimePayment(delPay.dataset.deletePay));
        toast('Paiement supprimé');
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }
    const find = (key) => groupDayOffs(ctx.state.dayOffs).find((p) => p.key === key); // toutes (école comprise)
    const del = e.target.closest('[data-delete]');
    if (del) {
      const p = find(del.dataset.delete);
      if (!p) return;
      const ok = await confirmDialog({
        title: 'Supprimer cette absence ?',
        message: p.days.length > 1 ? `Les ${p.days.length} jours de la période redeviennent des jours travaillés normaux.` : 'Le jour redevient un jour travaillé normal.',
        confirmLabel: 'Supprimer',
        danger: true,
      });
      if (!ok) return;
      try {
        ctx.refreshState(await api.removeDayOffs(p.ids));
        toast('Absence supprimée');
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const p = find(edit.dataset.edit);
      if (p) openDayOffDialog(ctx, { period: p });
    }
  };
}

/** Carte compteur cliquable (ouvre son onglet) avec un bouton d'action rapide. */
function counterCard({ tab, tone, ic, label, value, cls, sub, cta }) {
  return html`<div class="counter-card tone-${tone}" data-tab-link="${tab}">
    <span class="counter-icon">${icon(ic, { size: 20 })}</span>
    <div class="counter-body">
      <span class="summary-label">${label}</span>
      <span class="counter-value ${cls}">${value}</span>
      <span class="summary-sub">${sub}</span>
    </div>
    ${cta ? html`<button class="btn btn-soft btn-sm counter-cta" data-cta="${cta[0]}">${icon('plus', { size: 14 })} ${cta[1]}</button>` : ''}
  </div>`;
}

function periodLabel(p, now) {
  if (p.from === p.to) return cap(formatLongDate(p.from, now));
  return `Du ${formatLongDate(p.from, now)} au ${formatLongDate(p.to, now)}`;
}

function periodItem(p, state, now) {
  const t = DAY_OFF_TYPES[p.type] ?? { label: p.type, usesCredit: false };
  const cost = p.days.reduce((a, d) => a + recupCost(state.settings, d), 0);
  const halfInfo = p.days.length === 1
    ? (p.portion === 'half' ? (p.halfPart === 'pm' ? ' · après-midi' : ' · matin') : p.portion === 'custom' ? ` · ${formatDuration(p.minutes)}` : '')
    : `${p.startHalf ? ' · début l’après-midi' : ''}${p.endHalf ? ' · fin à midi' : ''}`;
  const d = parseISODate(p.from);
  return html`
    <li class="off-item" data-type="${p.type}">
      <span class="date-tile"><b>${d.getDate()}</b><small>${d.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</small></span>
      <button class="off-main off-main-btn" data-edit="${p.key}" title="Modifier">
        <strong>${periodLabel(p, now)}</strong>
        <span class="off-meta"><span class="type-pill">${t.label}</span>${p.portion === 'custom' ? '' : ` ${fmtDays(p.count)}`}${halfInfo}${p.note ? ` · ${p.note}` : ''}</span>
      </button>
      <span class="off-cost">${t.usesCredit ? `-${formatDuration(cost)}` : ''}</span>
      <div class="off-actions">
        <button class="icon-btn" data-edit="${p.key}" title="Modifier">${icon('edit', { size: 16 })}</button>
        <button class="icon-btn icon-btn-danger" data-delete="${p.key}" title="Supprimer">${icon('trash', { size: 16 })}</button>
      </div>
    </li>
  `;
}

/** Prochain jour travaillé sans absence, à partir de demain. */
function nextWorkday(state, from) {
  let d = addDays(from, 1);
  for (let i = 0; i < 30; i++, d = addDays(d, 1)) {
    if (baseTarget(state.settings, d) > 0 && !dayOffFor(state.dayOffs, d)) return d;
  }
  return addDays(from, 1);
}

/**
 * Modale "Poser / modifier une absence" (utilisable depuis n'importe quelle vue).
 * Version simple : date ou période (un seul champ), type, journée entière / demi-journée.
 * @param {object} ctx
 * @param {{ type?: string, period?: object, date?: string }} opts  period = période à modifier (groupDayOffs)
 */
export function openDayOffDialog(ctx, { type = 'recup', period = null, date = null, from = null, to = null } = {}) {
  const now = new Date();
  const start = from ?? date ?? nextWorkday(ctx.state, todayISO(now));
  const form = period
    ? {
        from: period.from, to: period.to, type: period.type, note: period.note,
        portion: period.from === period.to ? period.portion : (period.startHalf || period.endHalf ? 'half' : 'full'),
        halfPart: period.halfPart ?? 'am',
        minutesText: period.portion === 'custom' ? formatDuration(period.minutes) : '',
        // Période : 'start' = 1er jour l'après-midi seulement, 'end' = dernier jour le matin seulement, 'both'
        halfEdge: period.startHalf && period.endHalf ? 'both' : period.endHalf ? 'end' : 'start',
      }
    : { from: start, to: to ?? start, type, portion: 'full', halfPart: 'am', halfEdge: 'start', note: '', minutesText: '' };
  // Répétition (création seulement) : toutes les N semaines jusqu'au `until` inclus. 0 = pas de répétition.
  form.every = 0;
  form.until = addDays(form.from, 182);
  const replaceIds = period ? period.ids : [];

  const payload = () => {
    const single = form.from === form.to;
    const half = form.portion === 'half';
    const custom = single && form.portion === 'custom' && DAY_OFF_TYPES[form.type]?.byDuration;
    return {
      from: form.from, to: form.to, type: form.type, note: form.note.trim(), replaceIds,
      portion: custom ? 'custom' : single && half ? 'half' : 'full',
      minutes: custom ? parseSignedDuration(form.minutesText) : null,
      halfPart: form.halfPart,
      startHalf: !single && half && (form.halfEdge === 'start' || form.halfEdge === 'both'),
      endHalf: !single && half && (form.halfEdge === 'end' || form.halfEdge === 'both'),
    };
  };

  const seg = (name, value, options) => html`<div class="segmented">
    ${options.map(([v, l]) => html`<button type="button" class="${value === v ? 'is-selected' : ''}" data-seg="${name}" data-value="${v}">${l}</button>`)}
  </div>`;

  // « Durée » : récup d'une durée libre sur une seule journée (ex. partir 10 min plus tôt).
  const canCustom = () => form.from === form.to && DAY_OFF_TYPES[form.type]?.byDuration;
  const halfControls = () => html`
    ${seg('portion', form.portion === 'custom' && !canCustom() ? 'full' : form.portion,
      [['full', 'Journée entière'], ['half', 'Demi-journée'], ...(canCustom() ? [['custom', 'Durée']] : [])])}
    ${form.portion === 'custom' && canCustom()
      ? html`<label class="field" style="margin-top:10px;max-width:220px">
          <span class="field-label">Durée ${DAY_OFF_TYPES[form.type]?.usesCredit ? 'de la récup' : 'de l’absence'}</span>
          <input type="text" class="input" name="minutes" value="${form.minutesText}" placeholder="ex : 10m, 0h30, 1h" data-focus-key="recup-minutes" />
        </label>`
      : ''}
    ${form.portion === 'half'
      ? html`<div style="margin-top:10px">${form.from === form.to
          ? seg('halfPart', form.halfPart, [['am', 'Matin'], ['pm', 'Après-midi']])
          : seg('halfEdge', form.halfEdge, [['start', '1er jour (après-midi)'], ['end', 'Dernier jour (matin)'], ['both', 'Les deux']])}</div>`
      : ''}
  `;

  /** Dates de début de chaque répétition (la 1re incluse). */
  const occurrences = () => {
    if (!form.every || period) return [{ from: form.from, to: form.to }];
    const len = daysBetweenISO(form.from, form.to);
    const out = [];
    for (let d = form.from; d <= form.until && out.length < 60; d = addDays(d, form.every * 7)) out.push({ from: d, to: addDays(d, len) });
    return out;
  };

  const repeatControls = () => html`
    <div class="repeat-row">
      <label class="field">
        <span class="field-label">Répéter</span>
        <select class="input" name="every">
          ${[[0, 'Non'], [2, 'Une semaine sur 2'], [3, 'Une semaine sur 3'], [4, 'Une semaine sur 4']].map(([v, l]) => html`<option value="${v}" ${form.every === v ? 'selected' : ''}>${l}</option>`)}
        </select>
      </label>
      ${form.every ? html`<label class="field">
        <span class="field-label">Jusqu’au</span>
        <input type="date" class="input" name="until" value="${form.until}" min="${form.from}" />
      </label>` : ''}
    </div>
    ${form.every ? html`<p class="hint">${occurrences().length} fois : ${occurrences().slice(0, 4).map((o) => formatShortDate(o.from)).join(', ')}${occurrences().length > 4 ? '…' : ''}</p>` : ''}
  `;

  const preview = () => {
    const { state } = ctx;
    const t = DAY_OFF_TYPES[form.type];
    if (form.type === 'conge') {
      const cp = paidLeaveBalance(state, now);
      if (!cp) return '';
      const days = periodDays(state.settings, payload());
      const replaced = new Set(replaceIds);
      const dates = new Set(days.map((d) => d.date));
      // Les congés payés remplacés (modification / mêmes jours) sont rendus avant de déduire les nouveaux.
      const back = state.dayOffs.filter((d) => d.type === 'conge' && d.date > cp.from && (replaced.has(d.id) || dates.has(d.date)))
        .reduce((x, d) => x + (d.portion === 'half' ? 0.5 : 1), 0);
      const after = cp.available + back - countDays(days.filter((d) => d.date > cp.from));
      return html`
        <div class="credit-preview">
          <div><span>Congés payés restants</span><strong>${(cp.available + back).toLocaleString('fr-FR')} j</strong></div>
          <div><span>Ce congé</span><strong>-${countDays(days).toLocaleString('fr-FR')} j</strong></div>
          <div class="credit-preview-total"><span>Il restera</span><strong class="${deltaClass(after)}">${after.toLocaleString('fr-FR')} j</strong></div>
        </div>
        ${after < 0 ? html`<p class="hint warn">Attention : tu poses plus de congés payés que ton solde.</p>` : ''}
      `;
    }
    if (!t.usesCredit) return '';
    const days = periodDays(state.settings, payload());
    if (!days.length) return '';
    const replaced = new Set(replaceIds);
    const dates = new Set(days.map((d) => d.date));
    const balance = computeBalance(state, now);
    const today = todayISO(now);
    const already = state.dayOffs.filter((d) => replaced.has(d.id) || dates.has(d.date))
      .filter((d) => d.date >= today).reduce((a, d) => a + recupCost(state.settings, d), 0);
    const p = payload();
    const cost = p.portion === 'custom'
      ? (form.from >= today ? Math.min(baseTarget(state.settings, form.from), Math.max(0, p.minutes || 0)) : 0)
      : days.filter((d) => d.date >= today).reduce((a, d) => a + baseTarget(state.settings, d.date) * (d.portion === 'half' ? 0.5 : 1), 0);
    const after = balance.available + already - cost;
    return html`
      <div class="credit-preview">
        <div><span>Crédit disponible</span><strong class="${deltaClass(balance.available + already)}">${formatDuration(balance.available + already, { signed: true })}</strong></div>
        <div><span>Cette récup</span><strong>-${formatDuration(cost)}</strong></div>
        <div class="credit-preview-total"><span>Crédit restant</span><strong class="${deltaClass(after)}">${formatDuration(after, { signed: true })}</strong></div>
      </div>
      ${after < 0 ? html`<p class="hint warn">Attention : ton crédit passera en négatif, il faudra rattraper ces heures.</p>` : ''}
    `;
  };

  openModal({
    title: period ? 'Modifier l’absence' : 'Poser une absence',
    subtitle: 'Récupération sur ton crédit d’heures, congé, jour férié…',
    body: html`
      <div class="form-grid">
        <div class="field">
          <span class="field-label">Date ou période</span>
          <button type="button" class="input rp-field" data-range></button>
        </div>
        <label class="field">
          <span class="field-label">Type</span>
          <span class="type-select" data-type="${form.type}" data-type-wrap><select class="input" name="type">
            ${dayOffTypesFor(ctx.state.settings).concat(DAY_OFF_TYPES[form.type]?.school && !ctx.state.settings.apprentice ? [[form.type, DAY_OFF_TYPES[form.type]]] : [])
              .map(([k, t]) => html`<option value="${k}" ${form.type === k ? 'selected' : ''}>${t.label}</option>`)}
          </select></span>
        </label>
      </div>
      <div data-region="half" style="margin:16px 0"></div>
      ${period ? '' : html`<div data-region="repeat"></div>`}
      <label class="field">
        <span class="field-label">Note (facultatif)</span>
        <input type="text" class="input" name="note" maxlength="200" value="${form.note}" placeholder="ex : pont de l'Ascension" />
      </label>
      <div data-region="preview" style="margin-top:16px"></div>
    `,
    footer: html`
      <button class="btn btn-ghost" data-modal-close>Annuler</button>
      <button class="btn btn-primary" data-save>${period ? 'Enregistrer' : 'Valider'}</button>
    `,
    onMount(el, close) {
      const region = (n) => el.querySelector(`[data-region="${n}"]`);
      const paint = () => {
        mount(region('half'), halfControls());
        if (region('repeat')) mount(region('repeat'), repeatControls());
        mount(region('preview'), preview());
      };
      paint();
      const picker = createRangePicker(el.querySelector('[data-range]'), {
        from: form.from,
        to: form.to,
        isDimmed: (d) => !isScheduledWorkday(ctx.state.settings, d),
        titleOf: (d) => (ctx.state.settings.autoHolidays === false ? '' : holidayName(d) ?? ''),
        onChange(a, b) {
          form.from = a;
          form.to = b;
          paint();
        },
      });
      el.addEventListener('input', (e) => {
        if (e.target.name === 'note') form.note = e.target.value;
        if (e.target.name === 'minutes') {
          form.minutesText = e.target.value;
          mount(region('preview'), preview()); // seulement l'aperçu : on ne touche pas au champ en cours de saisie
        }
      });
      el.addEventListener('change', (e) => {
        if (e.target.name === 'type') { form.type = e.target.value; e.target.closest('[data-type-wrap]').dataset.type = form.type; paint(); }
        if (e.target.name === 'every') { form.every = Number(e.target.value); paint(); }
        if (e.target.name === 'until' && e.target.value) { form.until = e.target.value; paint(); }
      });
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-seg]');
        if (b) {
          form[b.dataset.seg] = b.dataset.value;
          // Récup en minutes : le plus souvent pour aujourd'hui.
          if (b.dataset.value === 'custom' && !period && form.from === start && form.to === start) {
            form.from = form.to = todayISO(now);
            picker.set(form.from, form.to);
          }
          paint();
        }
      });
      el.querySelectorAll('[data-modal-close]').forEach((btn) => btn.addEventListener('click', () => picker.close()));
      el.querySelector('[data-save]').addEventListener('click', async () => {
        picker.close();
        try {
          const pl = payload();
          if (pl.portion === 'custom' && !(pl.minutes > 0)) throw new Error('Durée non reconnue. Exemples : 10m, 0h30, 1h');
          const occ = occurrences();
          let state = null;
          for (const [i, o] of occ.entries()) {
            try {
              state = await api.setDayOffPeriod({ ...payload(), ...o, replaceIds: i === 0 ? replaceIds : [] });
            } catch (err) {
              if (occ.length === 1) throw err; // une semaine sans jour travaillé (fériés…) n'arrête pas la série
            }
          }
          if (!state) throw new Error('Aucun jour travaillé sur ces périodes.');
          ctx.refreshState(state);
          rememberAgendaType(form.type);
          const label = DAY_OFF_TYPES[form.type].label;
          if (occ.length > 1) toast(`${label} posée ${occ.length} fois (une semaine sur ${form.every}) ✓`);
          else toast(form.from === form.to ? `${label} : ${formatLongDate(form.from)} ✓` : `${label} du ${formatShortDate(form.from)} au ${formatShortDate(form.to)} ✓`);
          close();
        } catch (err) {
          toast(err.message, 'error', 4000);
        }
      });
    },
  });
}

/** Ajustement manuel d'un compteur (jours d'ancienneté, fractionnement, correction…). */
function openAdjustDialog(ctx, counter) {
  const now = new Date();
  const label = counter === 'rtt' ? 'RTT' : 'congés payés';
  openModal({
    title: `Ajustement des ${label}`,
    subtitle: 'Pour coller à ton bulletin : jours d’ancienneté, de fractionnement, congés exceptionnels, correction…',
    body: html`
      <div class="form-grid">
        <label class="field">
          <span class="field-label">Jours (négatif pour retirer)</span>
          <input type="text" inputmode="decimal" class="input" name="days" placeholder="ex : 2 ou -0,5" />
        </label>
        <label class="field">
          <span class="field-label">Date</span>
          <input type="date" class="input" name="date" value="${todayISO(now)}" />
        </label>
      </div>
      <label class="field" style="margin-top:14px">
        <span class="field-label">Motif</span>
        <input type="text" class="input" name="note" maxlength="200" placeholder="ex : jours d’ancienneté, fractionnement" />
      </label>
    `,
    footer: html`
      <button class="btn btn-ghost" data-modal-close>Annuler</button>
      <button class="btn btn-primary" data-save>Enregistrer</button>
    `,
    onMount(el, close) {
      el.querySelector('[data-save]').addEventListener('click', async () => {
        const val = (k) => el.querySelector(`[name="${k}"]`).value;
        const days = Number(val('days').replace(',', '.').trim());
        if (!Number.isFinite(days) || days === 0) return toast('Indique un nombre de jours (ex : 2 ou -0,5).', 'error');
        try {
          ctx.refreshState(await api.addLeaveAdjustment({ counter, days, date: val('date') || todayISO(now), note: val('note') }));
          toast('Ajustement enregistré ✓');
          close();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    },
  });
}

/** Fenêtre « Déclarer des heures supp payées » : elles sortent du crédit d'heures. */
function openPayDialog(ctx) {
  const now = new Date();
  const available = computeBalance(ctx.state, now).available;
  openModal({
    title: 'Heures supp payées',
    subtitle: 'Les heures payées par ton employeur sortent de tes heures supp.',
    body: html`
      <div class="form-grid">
        <label class="field">
          <span class="field-label">Nombre d’heures payées</span>
          <input type="text" class="input" name="minutes" value="${available > 0 ? formatDuration(available) : ''}" placeholder="ex : 1h32, 4h, 90m" />
        </label>
        <label class="field">
          <span class="field-label">Payées le</span>
          <input type="date" class="input" name="date" value="${todayISO(now)}" />
        </label>
      </div>
      <label class="field" style="margin-top:14px">
        <span class="field-label">Note (facultatif)</span>
        <input type="text" class="input" name="note" maxlength="200" placeholder="ex : paie de décembre" />
      </label>
      <p class="hint">Heures supp actuelles : <strong>${formatDuration(available, { signed: true })}</strong></p>
    `,
    footer: html`
      <button class="btn btn-ghost" data-modal-close>Annuler</button>
      <button class="btn btn-primary" data-save>Enregistrer</button>
    `,
    onMount(el, close) {
      el.querySelector('[data-save]').addEventListener('click', async () => {
        const val = (n) => el.querySelector(`[name="${n}"]`).value;
        const minutes = parseSignedDuration(val('minutes'));
        if (!(minutes > 0)) return toast('Durée non reconnue. Exemples : 1h32, 4h, 90m', 'error', 3500);
        try {
          ctx.refreshState(await api.payOvertime({ date: val('date') || todayISO(now), minutes, note: val('note') }));
          toast(`${formatDuration(minutes)} payées enregistrées ✓`);
          close();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    },
  });
}

/** Compatibilité : ancien nom utilisé par la vue Aujourd'hui. */
export const openRecupDialog = openDayOffDialog;
