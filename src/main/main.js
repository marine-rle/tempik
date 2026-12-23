/**
 * Point d'entrée Electron (process principal).
 * Assemble : stockage -> service -> IPC -> fenêtre + icône de notification + rappels.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BrowserWindow, Menu, app, nativeTheme, globalShortcut } from 'electron';
import { applyAutoStart, launchedAtLogin } from './autostart.js';
import { registerIpc } from './ipc.js';
import { startReminders } from './reminders.js';
import { createStore } from './store.js';
import { importPreviousData } from './import-test.js';
import { TimesheetService } from './timesheet-service.js';
import { createTray } from './tray.js';
import { createShortcut } from './shortcut.js';
import { startUpdateChecks } from './updates.js';
import { removeStaleShortcuts } from './stale-shortcuts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const ASSETS = path.join(ROOT, 'assets');
const IS_DEV = process.argv.includes('--dev');

/** Couleurs de la barre de titre (doivent correspondre à --bg dans styles/main.css). */
const TITLEBAR = {
  light: { color: '#f4f5fa', symbolColor: '#1d2033' },
  dark: { color: '#0e1016', symbolColor: '#e6e8f2' },
};

app.setAppUserModelId('fr.pointeuse.app'); // nécessaire aux notifications Windows
app.commandLine.appendSwitch('lang', 'fr-FR'); // champs heure en 24h, dates en français

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let mainWindow = null;
  let trayHandle = null;
  let isQuitting = false;

  importPreviousData(app.getPath('userData'), app.getPath('appData'));
  const store = createStore(app.getPath('userData'));
  const service = new TimesheetService(store);

  function titleBarColors() {
    return nativeTheme.shouldUseDarkColors ? TITLEBAR.dark : TITLEBAR.light;
  }

  function createWindow({ show }) {
    mainWindow = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 380,
      minHeight: 520,
      show: false,
      title: 'Tempik',
      icon: path.join(ASSETS, 'icon.png'),
      backgroundColor: titleBarColors().color,
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...titleBarColors(), height: 40 },
      webPreferences: {
        preload: path.join(ROOT, 'src/preload/preload.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        devTools: IS_DEV || !app.isPackaged,
      },
    });

    mainWindow.loadFile(path.join(ROOT, 'src/renderer/index.html'));
    mainWindow.once('ready-to-show', () => {
      if (show) mainWindow.show();
      if (IS_DEV) mainWindow.webContents.openDevTools({ mode: 'detach' });
    });

    mainWindow.on('close', (event) => {
      if (!isQuitting && service.getState().settings.closeToTray) {
        event.preventDefault();
        mainWindow.hide();
      }
    });
    mainWindow.on('closed', () => {
      mainWindow = null;
    });

    // Les liens externes éventuels ne s'ouvrent jamais dans l'application.
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  }

  function showWindow() {
    if (!mainWindow) createWindow({ show: true });
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }

  function quit() {
    isQuitting = true;
    app.quit();
  }

  function applyTheme() {
    nativeTheme.themeSource = service.getState().settings.theme;
  }

  app.on('second-instance', showWindow);
  app.on('before-quit', () => {
    isQuitting = true;
  });

  app.whenReady().then(() => {
    removeStaleShortcuts(app);
    Menu.setApplicationMenu(null);
    applyTheme();
    registerIpc({ service, store });

    const settings = service.getState().settings;
    applyAutoStart(settings.launchAtStartup); // resynchronise le registre (chemin de l'exe)

    const startHidden = launchedAtLogin() && settings.startMinimized;
    createWindow({ show: !startHidden });

    trayHandle = createTray({ assetsDir: ASSETS, service, showWindow, quit });
    startReminders({ service, onClick: showWindow });
    startUpdateChecks({ service });
    const shortcut = createShortcut({ service, onClick: showWindow });
    shortcut.apply(service.getState().settings.globalShortcut);

    service.on('change', (state) => {
      applyTheme();
      shortcut.apply(state.settings.globalShortcut);
      mainWindow?.webContents.send('state:changed', state);
    });
    nativeTheme.on('updated', () => {
      if (mainWindow && process.platform === 'win32') mainWindow.setTitleBarOverlay(titleBarColors());
    });
  });

  // L'application reste vivante dans la zone de notification quand la fenêtre est fermée.
  app.on('window-all-closed', () => {
    if (!service.getState().settings.closeToTray) quit();
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    trayHandle?.destroy();
  });
}
