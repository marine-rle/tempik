/**
 * Raccourci clavier global : pointe / dépointe même quand la fenêtre est cachée.
 * Une notification confirme l'action (on n'a pas la fenêtre sous les yeux).
 */
import { Notification, globalShortcut } from 'electron';
import { formatClock, formatDuration, minutesBetween } from '../shared/dates.js';
import { getRunningSession } from '../shared/timesheet.js';

export function createShortcut({ service, onClick }) {
  let current = null;

  function press() {
    const before = getRunningSession(service.getState().sessions);
    service.toggle();
    if (!Notification.isSupported()) return;
    const now = new Date();
    const n = before
      ? new Notification({ title: 'Pointage arrêté', body: `${formatClock(now)} · ${formatDuration(minutesBetween(new Date(before.start), now))} sur cette plage. Bonne pause !`, silent: true })
      : new Notification({ title: 'Pointage démarré', body: `${formatClock(now)} · bon courage !`, silent: true });
    n.on('click', onClick);
    n.show();
  }

  return {
    /** (Ré)enregistre le raccourci si le réglage a changé. Renvoie false s'il est déjà pris par une autre appli. */
    apply(accelerator) {
      if (accelerator === current) return true;
      if (current) globalShortcut.unregister(current);
      current = accelerator || null;
      if (!current) return true;
      const ok = globalShortcut.register(current, press);
      if (!ok) current = null;
      return ok;
    },
  };
}
