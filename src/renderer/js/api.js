/**
 * Accès au process principal. Déballe { ok, data, error } et lève une Error en cas d'échec,
 * pour pouvoir écrire `try { await api.saveDay(...) } catch (e) { toast(e.message, 'error') }`.
 */
const bridge = window.pointeuse;

async function call(method, ...args) {
  const res = await bridge[method](...args);
  if (!res.ok) throw new Error(res.error || 'Erreur inconnue');
  return res.data;
}

export const api = {
  getState: () => call('getState'),
  togglePunch: () => call('togglePunch'),
  saveDay: (date, payload) => call('saveDay', date, payload),
  setDayOff: (date, dayOff) => call('setDayOff', date, dayOff),
  removeDayOff: (id) => call('removeDayOff', id),
  setDayOffPeriod: (period) => call('setDayOffPeriod', period),
  removeDayOffs: (ids) => call('removeDayOffs', ids),
  payOvertime: (payment) => call('payOvertime', payment),
  removeOvertimePayment: (id) => call('removeOvertimePayment', id),
  addLeaveAdjustment: (a) => call('addLeaveAdjustment', a),
  removeLeaveAdjustment: (id) => call('removeLeaveAdjustment', id),
  updateSettings: (patch) => call('updateSettings', patch),
  appInfo: () => call('appInfo'),
  exportData: () => call('exportData'),
  checkUpdate: () => call('checkUpdate'),
  openUrl: (url) => call('openUrl', url),
  exportReport: (period) => call('exportReport', period),
  revealFile: (p) => call('revealFile', p),
  mailReport: (info) => call('mailReport', info),
  importData: () => call('importData'),
  openDataFolder: () => call('openDataFolder'),
  onStateChanged: (cb) => bridge.onStateChanged(cb),
};
