/**
 * Pont IPC entre l'interface (renderer) et le service.
 * Chaque canal renvoie { ok: true, data } ou { ok: false, error } : le renderer n'a jamais
 * à gérer d'exception Electron brute (voir src/renderer/js/api.js).
 *
 * Pour ajouter une action : 1) méthode dans TimesheetService, 2) handle() ici,
 * 3) exposition dans src/preload/preload.cjs, 4) appel via api.js.
 */
import fs from 'node:fs';
import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron';
import { createHash } from 'node:crypto';
import { isValidISODate, todayISO } from '../shared/dates.js';
import { reportHtml, reportRows } from '../shared/report.js';
import { checkForUpdate } from './updates.js';
import { applyAutoStart, isAutoStartSupported } from './autostart.js';

export function registerIpc({ service, store }) {
  const handle = (channel, fn) =>
    ipcMain.handle(channel, async (_event, ...args) => {
      try {
        return { ok: true, data: await fn(...args) };
      } catch (err) {
        console.error(`[ipc] ${channel}`, err);
        return { ok: false, error: err?.message ?? String(err) };
      }
    });

  handle('state:get', () => service.getState());
  handle('punch:toggle', () => service.toggle());
  handle('day:save', (date, payload) => service.saveDay(date, payload));
  handle('dayoff:set', (date, dayOff) => service.setDayOff(date, dayOff));
  handle('dayoff:remove', (id) => service.removeDayOff(id));
  handle('dayoff:set-period', (period) => service.setDayOffPeriod(period));
  handle('dayoff:remove-many', (ids) => service.removeDayOffs(ids));
  handle('overtime:pay', (payment) => service.payOvertime(payment));
  handle('overtime:remove', (id) => service.removeOvertimePayment(id));
  handle('adjust:add', (a) => service.addLeaveAdjustment(a));
  handle('adjust:remove', (id) => service.removeLeaveAdjustment(id));

  handle('settings:update', (patch) => {
    const state = service.updateSettings(patch);
    if ('launchAtStartup' in patch) applyAutoStart(state.settings.launchAtStartup);
    return state;
  });

  handle('app:info', () => ({
    version: app.getVersion(),
    name: app.getName(),
    dataFile: store.file,
    autoStartSupported: isAutoStartSupported(),
    isPackaged: app.isPackaged,
  }));

  handle('data:open-folder', () => shell.openPath(store.dir));
  handle('app:check-update', () => checkForUpdate());
  handle('app:open-url', (url) => { if (/^https:\/\/([a-z0-9-]+\.)*github\.(com|io)\//i.test(String(url))) shell.openExternal(String(url)); });

  /** Relevé d'heures en PDF (pièce justificative). */
  handle('report:pdf', async ({ from, to }) => {
    if (!isValidISODate(from) || !isValidISODate(to) || to < from) throw new Error('Période invalide.');
    const generatedAt = new Date().toISOString();
    const data = reportRows(service.getState(), { from, to }, new Date());
    const hash = createHash('sha256').update(JSON.stringify({ ...data, generatedAt })).digest('hex');
    const html = reportHtml(data, { generatedAt, version: app.getVersion(), hash });
    const pdfWin = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
    try {
      await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const pdf = await pdfWin.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
      const win = BrowserWindow.getFocusedWindow();
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Enregistrer le relevé d’heures',
        defaultPath: `releve-heures-${from}_au_${to}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (canceled || !filePath) return null;
      fs.writeFileSync(filePath, pdf);
      return { path: filePath, hash };
    } finally {
      pdfWin.destroy();
    }
  });
  handle('report:reveal', (filePath) => shell.showItemInFolder(String(filePath)));
  /** Ouvre la messagerie (le fichier est à joindre : mailto ne permet pas les pièces jointes). */
  handle('report:mail', async ({ path: filePath, from, to }) => {
    const subject = `Relevé d'heures du ${from} au ${to}`;
    const body = `Relevé d'heures généré par Tempik (en pièce jointe).\n\nFichier : ${filePath}`;
    shell.showItemInFolder(String(filePath));
    await shell.openExternal(`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
    return true;
  });

  handle('data:export', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Exporter mes données',
      defaultPath: `pointeuse-sauvegarde-${todayISO()}.json`,
      filters: [{ name: 'Sauvegarde Tempik', extensions: ['json'] }],
    });
    if (canceled || !filePath) return null;
    fs.writeFileSync(filePath, JSON.stringify(service.getState(), null, 2), 'utf8');
    return filePath;
  });

  handle('data:import', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Importer une sauvegarde',
      properties: ['openFile'],
      filters: [{ name: 'Sauvegarde Tempik', extensions: ['json'] }],
    });
    if (canceled || !filePaths?.length) return null;
    const raw = JSON.parse(fs.readFileSync(filePaths[0], 'utf8'));
    // Filet de sécurité : on garde les données actuelles avant de les remplacer.
    if (fs.existsSync(store.file)) fs.copyFileSync(store.file, store.file.replace(/\.json$/, `.before-import-${Date.now()}.json`));
    const state = service.replaceAll(raw);
    applyAutoStart(state.settings.launchAtStartup);
    return state;
  });
}
