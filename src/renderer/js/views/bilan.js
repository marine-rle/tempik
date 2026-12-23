/**
 * Vue « Bilan » : l'année mois par mois (heures supp, manque, récup, cumul).
 */
import { formatDuration } from '../../../shared/dates.js';
import { MONTH_LONG, yearSummary } from '../../../shared/yearly.js';
import { deltaClass, html, mount } from '../ui/dom.js';
import { icon } from '../ui/icons.js';

const tag = (kind, ic, text, tip) => html`<span class="week-bar-extra ${kind}" data-tip="${tip}">${icon(ic, { size: 11 })}${text}<span class="sr-only"> ${tip}</span></span>`;

export function render(container, ctx) {
  const year = ctx.params.year ?? ctx.now.getFullYear();
  const y = yearSummary(ctx.state, year, ctx.now);
  const max = Math.max(1, ...y.months.map((m) => Math.max(m.worked + m.recup, m.expected)));
  const isCurrent = year === ctx.now.getFullYear();

  mount(
    container,
    html`
      <header class="page-head">
        <div>
          <p class="eyebrow">Bilan</p>
          <h1 class="page-title">Année ${year}</h1>
        </div>
        <div class="btn-group">
          <button class="icon-btn icon-btn-lg" data-year="${year - 1}" title="Année précédente" aria-label="Année précédente">${icon('chevronLeft')}</button>
          <button class="btn btn-ghost" data-year="${ctx.now.getFullYear()}" ${isCurrent ? 'disabled' : ''}>Cette année</button>
          <button class="icon-btn icon-btn-lg" data-year="${year + 1}" title="Année suivante" aria-label="Année suivante" ${isCurrent ? 'disabled' : ''}>${icon('chevronRight')}</button>
        </div>
      </header>

      <section class="summary-strip">
        <div class="summary-item"><span class="summary-label">Travaillé</span><span class="summary-value">${formatDuration(y.worked)}</span></div>
        <div class="summary-item"><span class="summary-label">Heures supp</span><span class="summary-value is-positive">+${formatDuration(y.supp)}</span></div>
        <div class="summary-item"><span class="summary-label">Récup prise</span><span class="summary-value bilan-recup">${formatDuration(y.recup)}</span></div>
        <div class="summary-item"><span class="summary-label">Écart de l'année</span><span class="summary-value ${deltaClass(y.delta)}">${formatDuration(y.delta, { signed: true })}</span></div>
      </section>

      <section class="card bilan-card">
        <h2 class="card-title">${icon('chart', { size: 18 })} Mois par mois</h2>
        <div class="bilan-chart" role="img" aria-label="Graphique des heures travaillées par mois en ${year}. Le détail chiffré est dans le tableau ci-dessous.">
          ${y.months.map((m) => html`
            <div class="bilan-col ${!m.worked && !m.expected ? 'is-future' : ''}">
              <div class="bilan-track">
                ${m.recup ? html`<span class="week-bar-off" data-type="recup" style="height:${(m.recup / max) * 100}%"></span>` : ''}
                ${m.worked > m.expected && m.expected ? html`<span class="week-bar-supp" style="height:${((m.worked - m.expected) / max) * 100}%"></span>` : ''}
                <span class="week-bar-fill" style="height:${(Math.min(m.worked, m.expected || m.worked) / max) * 100}%"></span>
                ${m.expected ? html`<span class="week-bar-target" style="bottom:${(m.expected / max) * 100}%"></span>` : ''}
              </div>
              <span class="bilan-month">${m.label}</span>
            </div>`)}
        </div>
        <p class="hint">Violet : temps travaillé · vert : dépassement de l'objectif du mois · points dorés : récup prise · trait : objectif du mois. Le détail jour par jour (heures supp et manque) est dans le tableau.</p>
      </section>

      <section class="card bilan-card">
        <h2 class="card-title">${icon('calendar', { size: 18 })} Détail</h2>
        <div class="bilan-table-wrap">
          <table class="bilan-table">
            <caption class="sr-only">Détail des heures par mois en ${year}</caption>
            <thead><tr><th scope="col">Mois</th><th scope="col">Travaillé</th><th scope="col">Objectif</th><th scope="col">Supp · manque · récup</th><th scope="col">Écart</th><th scope="col">Cumul</th></tr></thead>
            <tbody>
              ${y.months.filter((m) => m.worked || m.expected).map((m) => html`
                <tr>
                  <th scope="row">${MONTH_LONG[m.month]}</th>
                  <td>${formatDuration(m.worked)}</td>
                  <td>${formatDuration(m.expected)}</td>
                  <td><div class="bilan-tags">
                    ${m.supp ? tag('is-supp', 'trendUp', `+${formatDuration(m.supp)}`, "d'heures supp") : ''}
                    ${m.missing ? tag('is-missing', 'trendDown', `−${formatDuration(m.missing)}`, 'manquantes') : ''}
                    ${m.recup ? html`<span class="week-bar-extra is-off" data-type="recup" data-tip="Récupération">${icon('rotate', { size: 11 })}${formatDuration(m.recup)}<span class="sr-only"> de récupération</span></span>` : ''}
                  </div></td>
                  <td class="${deltaClass(m.delta)}">${formatDuration(m.delta, { signed: true })}</td>
                  <td class="${deltaClass(m.cumul)}">${formatDuration(m.cumul, { signed: true })}</td>
                </tr>`)}
            </tbody>
          </table>
          ${y.months.some((m) => m.worked || m.expected) ? '' : html`<p class="muted">Aucune donnée pour ${year}.</p>`}
        </div>
        <p class="hint">L'écart compte uniquement les jours terminés. La récup est déjà déduite de l'objectif des jours où tu l'as prise.</p>
      </section>
    `,
  );

  container.onclick = (e) => {
    const b = e.target.closest('[data-year]');
    if (b && !b.disabled) ctx.navigate('bilan', { year: Number(b.dataset.year) });
  };
}
