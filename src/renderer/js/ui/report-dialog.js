/**
 * Export du relevé d'heures en PDF (pièce justificative à s'envoyer par mail).
 */
import { addDays, formatShortDate, startOfWeek, todayISO, toISODate } from '../../../shared/dates.js';
import { trackingStartDate } from '../../../shared/timesheet.js';
import { api } from '../api.js';
import { html, mount } from './dom.js';
import { openModal, toast } from './feedback.js';
import { icon } from './icons.js';

function presets(anchor, ctx) {
  const now = new Date();
  const monday = startOfWeek(anchor);
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const prevFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevLast = new Date(now.getFullYear(), now.getMonth(), 0);
  const today = todayISO(now);
  return [
    ['week', 'Semaine affichée', monday, addDays(monday, 6)],
    ['prev-week', 'Semaine d’avant', addDays(monday, -7), addDays(monday, -1)],
    ['month', 'Ce mois-ci', toISODate(first), today],
    ['prev-month', 'Mois dernier', toISODate(prevFirst), toISODate(prevLast)],
    ['all', 'Depuis le début', trackingStartDate(ctx.state, now), today],
  ];
}

export function openReportDialog(ctx, anchor = todayISO()) {
  const list = presets(anchor, ctx);
  let choice = 'week';
  let result = null;
  const current = () => list.find((p) => p[0] === choice);

  const view = () => (result
    ? html`
        <div class="report-done">
          <span class="report-ok">${icon('download', { size: 20 })}</span>
          <div><strong>Relevé enregistré</strong><p class="muted small">${result.path}</p></div>
        </div>
        <p class="hint">Astuce : envoie-le toi par mail chaque semaine. La date d’envoi, enregistrée par ta messagerie, prouve que le relevé existait à ce moment-là.</p>
        <div class="btn-group" style="margin-top:12px">
          <button class="btn btn-primary" data-mail>Envoyer par mail</button>
          <button class="btn btn-ghost" data-reveal>Ouvrir le dossier</button>
        </div>`
    : html`
        <p class="muted small" style="margin-top:0">Le PDF reprend tes plages jour par jour (pointées en direct ou ajoutées à la main), tes absences, tes heures supp et l’historique des modifications.</p>
        <div class="chip-group" role="radiogroup">
          ${list.map(([k, label, from, to]) => html`<button class="chip-option ${choice === k ? 'is-selected' : ''}" data-preset="${k}" title="${formatShortDate(from)} → ${formatShortDate(to)}">${label}</button>`)}
        </div>
        <p class="hint">Du <strong>${formatShortDate(current()[2])}</strong> au <strong>${formatShortDate(current()[3])}</strong></p>`);

  openModal({
    title: 'Relevé d’heures (PDF)',
    width: 520,
    body: html`<div data-region="report"></div>`,
    footer: html`<button class="btn btn-ghost" data-modal-close>Fermer</button><button class="btn btn-primary" data-generate>${icon('download', { size: 16 })} Générer le PDF</button>`,
    onMount(el) {
      const region = el.querySelector('[data-region="report"]');
      const gen = el.querySelector('[data-generate]');
      const paint = () => { mount(region, view()); gen.hidden = Boolean(result); };
      paint();
      region.addEventListener('click', async (e) => {
        const p = e.target.closest('[data-preset]');
        if (p) { choice = p.dataset.preset; paint(); }
        if (e.target.closest('[data-reveal]')) api.revealFile(result.path).catch(() => {});
        if (e.target.closest('[data-mail]')) {
          const [, , from, to] = current();
          try { await api.mailReport({ path: result.path, from, to }); toast('Joins le PDF au mail (le dossier est ouvert)'); }
          catch (err) { toast(err.message, 'error', 4000); }
        }
      });
      gen.addEventListener('click', async () => {
        const [, , from, to] = current();
        gen.disabled = true;
        try {
          const res = await api.exportReport({ from, to });
          if (res) { result = res; paint(); }
        } catch (err) {
          toast(err.message, 'error', 4000);
        } finally {
          gen.disabled = false;
        }
      });
    },
  });
}
