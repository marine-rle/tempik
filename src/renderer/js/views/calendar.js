/**
 * Page « Calendrier » : les absences façon agenda (voir agenda.js).
 */
import { groupDayOffs } from '../../../shared/timesheet.js';
import { api } from '../api.js';
import { html, mount } from '../ui/dom.js';
import { confirmDialog, toast } from '../ui/feedback.js';
import { agendaPanel, bindAgenda } from './agenda.js';
import { openDayOffDialog } from './absences.js';

export function render(container, ctx) {
  mount(
    container,
    html`
      <header class="page-head">
        <div>
          <p class="eyebrow">Absences</p>
          <h1 class="page-title">Calendrier</h1>
        </div>
      </header>
      ${agendaPanel(ctx)}
    `,
  );
  container.__agCtx = ctx;
  bindAgenda(container, () => container.__agCtx, (opts) => openDayOffDialog(container.__agCtx, opts), () => render(container, container.__agCtx));

  container.onclick = async (e) => {
    const find = (key) => groupDayOffs(ctx.state.dayOffs).find((p) => p.key === key);
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const p = find(edit.dataset.edit);
      if (p) openDayOffDialog(ctx, { period: p });
      return;
    }
    const del = e.target.closest('[data-delete]');
    if (!del) return;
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
  };
}
