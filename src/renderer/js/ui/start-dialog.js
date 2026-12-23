/**
 * « Point de départ » : à partir de quand Tempik compte, et avec quels soldes (repris du bulletin de paie).
 * - Depuis mon arrivée : tout part de 0 à la date d'arrivée.
 * - À partir d'une date : soldes de la veille (heures supp, congés N-1 / N, RTT), lus sur le dernier bulletin.
 */
import { addDays, formatDuration, formatLongDate, parseSignedDuration, todayISO } from '../../../shared/dates.js';
import { api } from '../api.js';
import { html } from './dom.js';
import { openModal, toast } from './feedback.js';

const firstOfMonth = () => `${todayISO().slice(0, 7)}-01`;
const num = (v) => (v === null || v === undefined || v === 0 ? '' : String(v).replace('.', ','));

/** Mode actuel déduit des réglages. */
export function startMode(s) {
  return s.hireDate && s.trackingStart && s.trackingStart <= s.hireDate && !s.initialBalance && !s.paidLeaveBalance && !s.paidLeaveN && !s.rttDate ? 'arrivee' : 'date';
}

/** Phrase courte qui résume le point de départ. */
export function startSummary(s) {
  if (!s.trackingStart) return 'Pas encore choisi.';
  if (startMode(s) === 'arrivee') return `Depuis ton arrivée, le ${formatLongDate(s.hireDate)} : tout part de 0.`;
  const bits = [`heures supp ${formatDuration(s.initialBalance || 0, { signed: true })}`];
  if (s.paidLeaveBalance !== null) bits.push(`congés ${num(s.paidLeaveBalance) || 0} j (N-1) + ${num(s.paidLeaveN) || 0} j (N)`);
  if (s.rttMode !== 'none') bits.push(`RTT ${num(s.rttBalance) || 0} j`);
  return `À partir du ${formatLongDate(s.trackingStart)}, avec ${bits.join(', ')}.`;
}

export function openStartDialog(ctx) {
  const s = ctx.state.settings;
  let mode = s.startConfigured || s.hireDate ? startMode(s) : 'date';
  const hasRtt = s.rttMode !== 'none';

  const body = html`
    <div class="start-dlg">
      <div class="segmented start-modes" role="radiogroup" aria-label="Point de départ">
        <button type="button" role="radio" data-start-mode="arrivee">Depuis mon arrivée</button>
        <button type="button" role="radio" data-start-mode="date">À partir d'une date</button>
      </div>
      <p class="hint" data-start-hint></p>

      <label class="field">
        <span class="field-label">Date d'arrivée dans l'entreprise</span>
        <input type="date" class="input" name="hireDate" value="${s.hireDate ?? ''}" />
      </label>

      <div data-start-date-only>
        <label class="field">
          <span class="field-label">Je commence à compter le</span>
          <input type="date" class="input" name="from" value="${s.trackingStart && startMode(s) === 'date' ? s.trackingStart : firstOfMonth()}" />
        </label>
        <h3 class="start-sub">Mes compteurs au <span data-start-eve></span> <span class="muted">(sur mon bulletin de paie)</span></h3>
        <div class="form-grid">
          <label class="field">
            <span class="field-label">Heures supp (ou à rattraper)</span>
            <input type="text" class="input" name="initialBalance" placeholder="ex. +12h30 ou -2h" value="${s.initialBalance ? formatDuration(s.initialBalance, { signed: true }) : ''}" />
          </label>
          <label class="field">
            <span class="field-label">RTT restants${hasRtt ? '' : ' (RTT non activés)'}</span>
            <input type="text" inputmode="decimal" class="input" name="rttBalance" placeholder="0" value="${num(s.rttBalance)}" ${hasRtt ? '' : 'disabled'} />
          </label>
          <label class="field">
            <span class="field-label">Congés N-1 restants</span>
            <input type="text" inputmode="decimal" class="input" name="cpOld" placeholder="0" value="${num(s.paidLeaveBalance)}" />
          </label>
          <label class="field">
            <span class="field-label">Congés N acquis</span>
            <input type="text" inputmode="decimal" class="input" name="cpN" placeholder="0" value="${num(s.paidLeaveN)}" />
          </label>
        </div>
        <p class="hint">Congés : colonnes « Solde » N-1 et N du bulletin. Laisse vide ce que tu n'as pas.</p>
      </div>
    </div>`;

  openModal({
    title: 'Point de départ',
    subtitle: 'À partir de quand Tempik compte tes heures, congés et RTT.',
    body,
    width: 560,
    footer: html`<button class="btn btn-ghost" data-modal-close>Annuler</button><button class="btn btn-primary" data-start-save>Enregistrer</button>`,
    onMount(el, close) {
      const $ = (n) => el.querySelector(`[name="${n}"]`);
      const sync = () => {
        el.querySelectorAll('[data-start-mode]').forEach((b) => {
          const on = b.dataset.startMode === mode;
          b.classList.toggle('is-selected', on);
          b.setAttribute('aria-checked', on);
        });
        el.querySelector('[data-start-date-only]').hidden = mode !== 'date';
        el.querySelector('[data-start-hint]').textContent = mode === 'arrivee'
          ? 'Tout est calculé depuis ton premier jour : 0 heure supp, 0 congé au départ, puis acquisition chaque mois.'
          : 'Idéal si tu es dans l’entreprise depuis longtemps : reprends les soldes de ton dernier bulletin, Tempik continue à partir de là.';
        const from = $('from').value;
        el.querySelector('[data-start-eve]').textContent = from ? formatLongDate(addDays(from, -1)) : '…';
      };
      el.querySelectorAll('[data-start-mode]').forEach((b) => b.addEventListener('click', () => { mode = b.dataset.startMode; sync(); }));
      $('from').addEventListener('input', sync);
      sync();

      el.querySelector('[data-start-save]').addEventListener('click', async () => {
        const hireDate = $('hireDate').value || null;
        const days = (n) => {
          const v = $(n).value.trim();
          const x = v === '' ? 0 : Number(v.replace(',', '.'));
          return Number.isFinite(x) && x >= -400 && x <= 400 ? x : NaN;
        };
        let patch;
        if (mode === 'arrivee') {
          if (!hireDate) return toast('Indique ta date d’arrivée.', 'error');
          if (hireDate > todayISO()) return toast('La date d’arrivée est dans le futur.', 'error');
          patch = { hireDate, trackingStart: hireDate, initialBalance: 0, paidLeaveBalance: 0, paidLeaveN: 0, paidLeaveDate: addDays(hireDate, -1), rttDate: null, rttBalance: 0 };
        } else {
          const from = $('from').value;
          if (!from) return toast('Indique la date de début.', 'error');
          const initialBalance = parseSignedDuration($('initialBalance').value);
          if (initialBalance === null) return toast('Heures supp : format non reconnu (ex. +12h30, -2h, 3.5).', 'error', 3500);
          const cpOld = days('cpOld'); const cpN = days('cpN'); const rtt = hasRtt ? days('rttBalance') : 0;
          if ([cpOld, cpN, rtt].some(Number.isNaN)) return toast('Nombre de jours invalide.', 'error');
          const eve = addDays(from, -1);
          patch = { hireDate, trackingStart: from, initialBalance, paidLeaveBalance: cpOld, paidLeaveN: cpN, paidLeaveDate: eve, ...(hasRtt ? { rttDate: eve, rttBalance: rtt } : {}) };
        }
        try {
          ctx.refreshState(await api.updateSettings({ ...patch, startConfigured: true }));
          close();
          toast('Point de départ enregistré');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    },
  });
}
