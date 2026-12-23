/**
 * Notifications Windows, vérifiées toutes les minutes :
 *  - objectif du jour atteint pendant un pointage
 *  - "as-tu oublié de dépointer ?" après N heures continues
 *  - rappel de pointage à une heure donnée si rien n'a été pointé un jour travaillé
 * Chaque rappel n'est envoyé qu'une fois (clé mémorisée en mémoire vive).
 */
import { Notification } from 'electron';
import { formatClock, formatDuration, minutesBetween, parseHM, todayISO } from '../shared/dates.js';
import { daySummary, getRunningSession } from '../shared/timesheet.js';

export function startReminders({ service, onClick }) {
  const sent = new Set();

  function notify(key, title, body) {
    if (sent.has(key) || !Notification.isSupported()) return;
    sent.add(key);
    const n = new Notification({ title, body, silent: false });
    n.on('click', onClick);
    n.show();
  }

  function check() {
    const state = service.getState();
    const s = state.settings;
    const now = new Date();
    const date = todayISO(now);
    const running = getRunningSession(state.sessions);
    const today = daySummary(state, date, now);

    if (s.notifyTargetReached && running && today.expected > 0 && today.worked >= today.expected) {
      notify(`target:${date}`, 'Objectif du jour atteint 🎉', `Tu as fait ${formatDuration(today.worked)} aujourd'hui. Tout ce qui suit part dans ton crédit d'heures.`);
    }

    if (s.forgotReminderHours > 0 && running) {
      const elapsed = minutesBetween(new Date(running.start), now);
      if (elapsed >= s.forgotReminderHours * 60) {
        notify(`forgot:${running.id}`, 'Toujours au travail ?', `Pointage en cours depuis ${formatClock(new Date(running.start))} (${formatDuration(elapsed)}). As-tu oublié de dépointer ?`);
      }
    }

    const reminderAt = parseHM(s.startReminderTime);
    if (reminderAt !== null && !running && today.base > 0 && !today.dayOff && today.worked === 0) {
      const minutesNow = now.getHours() * 60 + now.getMinutes();
      if (minutesNow >= reminderAt && minutesNow < reminderAt + 120) {
        notify(`start:${date}`, 'Pense à pointer', "Tu n'as pas encore commencé ta journée dans Tempik.");
      }
    }
  }

  const timer = setInterval(check, 60_000);
  service.on('change', check);
  check();
  return () => clearInterval(timer);
}
