/**
 * Icône dans la zone de notification (à côté de l'horloge Windows) :
 *  - clic gauche : ouvrir la fenêtre
 *  - menu : démarrer/arrêter le travail, ouvrir, quitter
 *  - infobulle : état du pointage + temps du jour
 */
import path from 'node:path';
import { Menu, Tray, nativeImage } from 'electron';
import { formatDuration, todayISO } from '../shared/dates.js';
import { daySummary, getRunningSession } from '../shared/timesheet.js';

export function createTray({ assetsDir, service, showWindow, quit }) {
  const icons = {
    idle: nativeImage.createFromPath(path.join(assetsDir, 'tray-idle.png')),
    running: nativeImage.createFromPath(path.join(assetsDir, 'tray-running.png')),
  };
  const tray = new Tray(icons.idle);

  function refresh() {
    const state = service.getState();
    const now = new Date();
    const running = getRunningSession(state.sessions);
    const today = daySummary(state, todayISO(now), now);

    tray.setImage(running ? icons.running : icons.idle);
    tray.setToolTip(
      `Tempik — ${running ? 'travail en cours' : 'en pause'}\n` +
        `Aujourd'hui : ${formatDuration(today.worked)} / ${formatDuration(today.expected)}`,
    );
    tray.setContextMenu(
      Menu.buildFromTemplate([
        {
          label: running ? '■  Arrêter le travail' : '▶  Commencer le travail',
          click: () => service.toggle(),
        },
        { type: 'separator' },
        { label: 'Ouvrir Tempik', click: showWindow },
        { type: 'separator' },
        { label: 'Quitter', click: quit },
      ]),
    );
  }

  tray.on('click', showWindow);
  service.on('change', refresh);
  const timer = setInterval(refresh, 60_000);
  refresh();

  return {
    tray,
    refresh,
    destroy() {
      clearInterval(timer);
      tray.destroy();
    },
  };
}
