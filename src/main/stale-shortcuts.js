/**
 * Supprime les anciens raccourcis « Pointeuse » cassés (cible introuvable) du menu Démarrer et du bureau.
 * Ils partagent l'identifiant Windows de Tempik : la barre des tâches prenait leur icône vide.
 */
import fs from 'node:fs';
import path from 'node:path';
import { shell } from 'electron';

export function removeStaleShortcuts(app) {
  if (process.platform !== 'win32') return;
  const places = [
    path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Pointeuse.lnk'),
    path.join(app.getPath('desktop'), 'Pointeuse.lnk'),
  ];
  for (const lnk of places) {
    try {
      if (!fs.existsSync(lnk)) continue;
      const { target } = shell.readShortcutLink(lnk);
      if (target && !fs.existsSync(target)) fs.unlinkSync(lnk);
    } catch { /* raccourci illisible : on n'y touche pas */ }
  }
}
