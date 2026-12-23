/**
 * Lancement au démarrage de Windows (clé "Run" du registre utilisateur, gérée par Electron).
 * L'argument --autostart permet de savoir au lancement qu'on vient d'une ouverture de session
 * (et donc de démarrer réduit si l'utilisateur l'a demandé).
 */
import path from 'node:path';
import { app } from 'electron';

export const AUTOSTART_FLAG = '--autostart';

export function isAutoStartSupported() {
  return process.platform === 'win32' || process.platform === 'darwin';
}

export function applyAutoStart(enabled) {
  if (!isAutoStartSupported()) return;
  const options = { openAtLogin: Boolean(enabled), args: [AUTOSTART_FLAG] };
  if (!app.isPackaged) {
    // En développement (npm start), il faut lancer electron.exe avec le chemin du projet.
    options.path = process.execPath;
    options.args = [path.resolve(app.getAppPath()), AUTOSTART_FLAG];
  }
  app.setLoginItemSettings(options);
}

export function launchedAtLogin() {
  return process.argv.includes(AUTOSTART_FLAG) || app.getLoginItemSettings().wasOpenedAtLogin === true;
}
