/**
 * Preload (CommonJS obligatoire en mode sandbox).
 * Expose à l'interface une API minimale et sûre : window.pointeuse.
 * L'interface n'a AUCUN accès direct à Node.js ni au disque.
 */
const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('pointeuse', {
  getState: () => invoke('state:get'),
  togglePunch: () => invoke('punch:toggle'),
  saveDay: (date, payload) => invoke('day:save', date, payload),
  setDayOff: (date, dayOff) => invoke('dayoff:set', date, dayOff),
  removeDayOff: (id) => invoke('dayoff:remove', id),
  setDayOffPeriod: (period) => invoke('dayoff:set-period', period),
  removeDayOffs: (ids) => invoke('dayoff:remove-many', ids),
  payOvertime: (payment) => invoke('overtime:pay', payment),
  removeOvertimePayment: (id) => invoke('overtime:remove', id),
  addLeaveAdjustment: (a) => invoke('adjust:add', a),
  removeLeaveAdjustment: (id) => invoke('adjust:remove', id),
  updateSettings: (patch) => invoke('settings:update', patch),
  appInfo: () => invoke('app:info'),
  exportData: () => invoke('data:export'),
  importData: () => invoke('data:import'),
  openDataFolder: () => invoke('data:open-folder'),
  checkUpdate: () => invoke('app:check-update'),
  openUrl: (url) => invoke('app:open-url', url),
  exportReport: (period) => invoke('report:pdf', period),
  revealFile: (p) => invoke('report:reveal', p),
  mailReport: (info) => invoke('report:mail', info),

  /** Abonnement aux changements d'état (pointage depuis l'icône de notification, etc.). */
  onStateChanged: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('state:changed', listener);
    return () => ipcRenderer.removeListener('state:changed', listener);
  },
});
