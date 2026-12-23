import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addDays, dayIndex, formatDuration, isoWeekNumber, parseSignedDuration, roundDate, startOfWeek,
} from '../src/shared/dates.js';
import { DEFAULT_SETTINGS, distributeWeeklyHours, normalizeSettings } from '../src/shared/settings.js';
import {
  buildWorkedIndex, computeBalance, estimateTargetReachedAt, expectedMinutes, findOverlap, weekSummary,
} from '../src/shared/timesheet.js';

/** Fabrique une session à partir de dates/heures locales. */
const at = (date, hm) => new Date(`${date}T${hm}:00`).toISOString();
const session = (date, from, to, id = `${date}-${from}`) => ({ id, start: at(date, from), end: to ? at(date, to) : null });

function makeState(partial = {}) {
  return {
    sessions: [],
    dayOffs: [],
    ...partial,
    settings: normalizeSettings({ trackingStart: '2026-11-16', ...(partial.settings ?? {}) }),
  };
}

test('dates : semaines et formats', () => {
  assert.equal(dayIndex('2026-11-23'), 0); // lundi
  assert.equal(dayIndex('2026-11-29'), 6); // dimanche
  assert.equal(startOfWeek('2026-11-26'), '2026-11-23');
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(isoWeekNumber('2026-11-23'), 48);
  assert.equal(isoWeekNumber('2027-01-01'), 53);
  assert.equal(formatDuration(468), '7h48');
  assert.equal(formatDuration(-30), '-0h30');
  assert.equal(formatDuration(65, { signed: true }), '+1h05');
  assert.equal(formatDuration(-0.2, { signed: true }), '0h00');
});

test('dates : saisie de durées signées', () => {
  assert.equal(parseSignedDuration('+2h30'), 150);
  assert.equal(parseSignedDuration('-1:15'), -75);
  assert.equal(parseSignedDuration('3.5'), 210);
  assert.equal(parseSignedDuration('-0,5'), -30);
  assert.equal(parseSignedDuration('45m'), 45);
  assert.equal(parseSignedDuration('2h'), 120);
  assert.equal(parseSignedDuration(''), 0);
  assert.equal(parseSignedDuration('abc'), null);
  assert.equal(parseSignedDuration('1h75'), null);
});

test('dates : arrondi des pointages', () => {
  const d = new Date(2026, 10, 23, 8, 53, 40);
  assert.equal(roundDate(d, 15).getMinutes(), 0);
  assert.equal(roundDate(d, 15).getHours(), 9);
  assert.equal(roundDate(d, 5).getMinutes(), 55);
  assert.equal(roundDate(d, 0).getSeconds(), 0);
});

test('paramètres : 39h sur 5 jours = 7h48', () => {
  assert.deepEqual(DEFAULT_SETTINGS.dailyTargets, [468, 468, 468, 468, 468, 0, 0]);
  assert.deepEqual(distributeWeeklyHours(39, [1, 1, 1, 1, 1, 0, 0]), [468, 468, 468, 468, 468, 0, 0]);
  const four = distributeWeeklyHours(35, [1, 1, 1, 1, 0, 0, 0]);
  assert.equal(four.reduce((a, b) => a + b), 35 * 60);
  assert.equal(normalizeSettings({ theme: 'rose', roundingMinutes: 7 }).theme, 'system');
  assert.equal(normalizeSettings({ roundingMinutes: 7 }).roundingMinutes, 0);
});

test('session à cheval sur minuit répartie sur deux jours', () => {
  const s = { id: 'x', start: at('2026-11-23', '22:00'), end: at('2026-11-24', '01:30') };
  const index = buildWorkedIndex([s], new Date());
  assert.equal(index.get('2026-11-23'), 120);
  assert.equal(index.get('2026-11-24'), 90);
});

test('session en cours comptée jusqu’à maintenant', () => {
  const now = new Date(2026, 10, 23, 11, 0);
  const index = buildWorkedIndex([session('2026-11-23', '09:00', null)], now);
  assert.equal(index.get('2026-11-23'), 120);
});

test('semaine de 39h pile => écart nul', () => {
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
  const sessions = days.flatMap((d) => [session(d, '08:30', '12:30'), session(d, '13:30', '17:18')]);
  const state = makeState({ sessions });
  const now = new Date(2026, 10, 23, 8, 0);
  const week = weekSummary(state, '2026-11-18', now);
  assert.equal(week.expected, 39 * 60);
  assert.equal(week.worked, 39 * 60);
  assert.equal(week.delta, 0);
  assert.equal(computeBalance(state, now).closed, 0);
});

test('heures sup => crédit, récup => consomme le crédit', () => {
  const days = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20'];
  // 9h par jour => +1h12 par jour => +6h00 sur la semaine
  const sessions = days.map((d) => session(d, '08:00', '17:00'));
  const state = makeState({ sessions });
  const monday = new Date(2026, 10, 23, 8, 0);
  assert.equal(computeBalance(state, monday).closed, 360);

  // On pose une récup le mardi 24 : elle est "réservée" tant que le jour n'est pas passé…
  state.dayOffs = [{ id: 'r', date: '2026-11-24', type: 'recup', portion: 'full' }];
  let b = computeBalance(state, monday);
  assert.equal(b.planned, 468);
  assert.equal(b.available, 360 - 468);

  // …puis consommée une fois le jour passé (objectif maintenu, 0h travaillée)
  state.sessions.push(session('2026-11-23', '08:00', '15:48')); // lundi pile 7h48
  const wednesday = new Date(2026, 10, 25, 8, 0);
  b = computeBalance(state, wednesday);
  assert.equal(b.closed, 360 - 468);
  assert.equal(b.planned, 0);
});

test('congé et demi-journée réduisent l’objectif sans toucher au crédit', () => {
  const state = makeState({
    dayOffs: [
      { id: 'a', date: '2026-11-16', type: 'conge', portion: 'full' },
      { id: 'b', date: '2026-11-17', type: 'ferie', portion: 'half' },
      { id: 'c', date: '2026-11-18', type: 'recup', portion: 'half' },
    ],
  });
  assert.equal(expectedMinutes(state.settings, state.dayOffs, '2026-11-16'), 0);
  assert.equal(expectedMinutes(state.settings, state.dayOffs, '2026-11-17'), 234);
  // Récup : l'objectif du jour est réduit aussi, mais le crédit est débité (cf. computeBalance).
  assert.equal(expectedMinutes(state.settings, state.dayOffs, '2026-11-18'), 234);
});

test('solde initial et date de début', () => {
  const state = makeState({ settings: { trackingStart: '2026-11-20', initialBalance: 90 } });
  // Vendredi 20 non travaillé => -7h48 ; week-end neutre
  const b = computeBalance(state, new Date(2026, 10, 23, 8, 0));
  assert.equal(b.closed, 90 - 468);
});

test('détection des chevauchements', () => {
  const a = session('2026-11-23', '08:00', '12:00', 'a');
  const b = session('2026-11-23', '11:30', '13:00', 'b');
  const c = session('2026-11-23', '13:00', '17:00', 'c');
  assert.deepEqual(findOverlap([a, b]).map((s) => s.id), ['a', 'b']);
  assert.equal(findOverlap([a, c]), null);
});

test('heure estimée d’atteinte de l’objectif', () => {
  const state = makeState({ sessions: [session('2026-11-23', '08:00', null)] });
  const reached = estimateTargetReachedAt(state, new Date(2026, 10, 23, 10, 0));
  assert.equal(reached.getHours(), 15);
  assert.equal(reached.getMinutes(), 48);
});

/* ------------------------------------------------------------ v2 : plages, arrivée, périodes */

import { formatSeniority, isAnniversary, seniority } from '../src/shared/dates.js';
import { scheduleFromTargets, scheduleMinutes } from '../src/shared/settings.js';
import { baseTarget, groupDayOffs, periodDays, plannedRange } from '../src/shared/timesheet.js';

test('plage de travail : l’objectif est déduit des horaires', () => {
  assert.equal(scheduleMinutes({ start: '08:30', end: '17:18', breakMinutes: 60 }), 468);
  const s = normalizeSettings({ schedule: [{ start: '09:00', end: '18:00', breakMinutes: 90 }, null, null, null, null, null, null] });
  assert.deepEqual(s.dailyTargets, [450, 0, 0, 0, 0, 0, 0]);
  // Ancien fichier sans plage : on la reconstruit à partir des objectifs (08:30 + 1h de pause)
  const legacy = normalizeSettings({ dailyTargets: [420, 420, 420, 420, 420, 0, 0] });
  assert.deepEqual(legacy.schedule[0], { start: '08:30', end: '16:30', breakMinutes: 60 });
  assert.equal(legacy.schedule[5], null);
  // Répartition : on garde début + pause, on décale la fin
  const next = scheduleFromTargets([480, 0, 0, 0, 0, 0, 0], legacy.schedule);
  assert.equal(next[0].end, '17:30');
});

test('date d’arrivée : aucun objectif avant, ancienneté', () => {
  const settings = normalizeSettings({ hireDate: '2026-11-18' });
  assert.equal(baseTarget(settings, '2026-11-17'), 0);
  assert.equal(baseTarget(settings, '2026-11-18'), 468);
  assert.equal(normalizeSettings({ hireDate: '2026-02-31' }).hireDate, null);
  assert.deepEqual(seniority('2023-09-15', '2026-12-22'), { years: 3, months: 3, days: 7, totalDays: 1194 });
  assert.equal(formatSeniority(seniority('2023-09-15', '2026-12-22')), '3 ans et 3 mois');
  assert.equal(formatSeniority(seniority('2026-12-10', '2026-12-22')), '12 jours');
  assert.equal(isAnniversary('2023-12-22', '2026-12-22'), true);
  assert.equal(isAnniversary('2026-12-22', '2026-12-22'), false);
});

test('période d’absence : seuls les jours travaillés, demi-journées aux bornes', () => {
  const settings = normalizeSettings();
  // Du jeudi 26 au mardi 1er décembre : jeu, ven, lun, mar (le week-end est ignoré)
  const days = periodDays(settings, { from: '2026-11-26', to: '2026-12-01', startHalf: true, endHalf: true });
  assert.deepEqual(days.map((d) => d.date), ['2026-11-26', '2026-11-27', '2026-11-30', '2026-12-01']);
  assert.deepEqual(days.map((d) => d.portion), ['half', 'full', 'full', 'half']);
  assert.deepEqual(periodDays(settings, { from: '2026-11-28', to: '2026-11-29' }), []);
  assert.equal(periodDays(settings, { from: '2026-11-26', to: '2026-11-26', portion: 'half' })[0].portion, 'half');
});

test('regroupement des absences en périodes', () => {
  const dayOffs = [
    { id: 'b', date: '2026-11-27', type: 'conge', portion: 'full', groupId: 'g1' },
    { id: 'a', date: '2026-11-26', type: 'conge', portion: 'half', groupId: 'g1' },
    { id: 'c', date: '2026-12-01', type: 'recup', portion: 'full' },
  ];
  const periods = groupDayOffs(dayOffs);
  assert.equal(periods.length, 2);
  assert.equal(periods[0].from, '2026-11-26');
  assert.equal(periods[0].to, '2026-11-27');
  assert.equal(periods[0].count, 1.5);
  assert.equal(periods[0].startHalf, true);
  assert.deepEqual(periods[1].ids, ['c']);
});

test('plage prévue du jour, supprimée par une absence d’une journée', () => {
  const settings = normalizeSettings({ trackingStart: '2026-11-16' });
  assert.deepEqual(plannedRange(settings, [], '2026-11-23'), { start: 510, end: 1038, breakMinutes: 60, half: false });
  assert.equal(plannedRange(settings, [], '2026-11-28'), null); // samedi
  assert.equal(plannedRange(settings, [{ id: 'x', date: '2026-11-23', type: 'conge', portion: 'full' }], '2026-11-23'), null);
  assert.equal(plannedRange(settings, [{ id: 'x', date: '2026-11-23', type: 'conge', portion: 'half' }], '2026-11-23').half, true);
});

test('saisie libre des heures', async () => {
  const { parseTimeInput } = await import('../src/shared/dates.js');
  const cases = { '9': '09:00', '09': '09:00', '17': '17:00', '930': '09:30', '0930': '09:30', '1730': '17:30',
    '9h': '09:00', '9h30': '09:30', '9:30': '09:30', '09:05': '09:05', '9.3': '09:30', ' 8 h 15 ': '08:15', '0': '00:00' };
  for (const [input, out] of Object.entries(cases)) assert.equal(parseTimeInput(input), out, input);
  for (const bad of ['', '24', '960', '2500', 'abc', '9:75', '12345']) assert.equal(parseTimeInput(bad), null, bad);
});

test('jours fériés automatiques', async () => {
  const { holidayName } = await import('../src/shared/holidays.js');
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  assert.equal(holidayName('2026-04-06'), 'Lundi de Pâques');
  assert.equal(holidayName('2026-05-14'), 'Ascension');
  assert.equal(holidayName('2026-05-25'), 'Lundi de Pentecôte');
  assert.equal(holidayName('2027-03-29'), 'Lundi de Pâques');
  assert.equal(holidayName('2027-05-06'), 'Ascension');
  assert.equal(holidayName('2026-12-25'), 'Noël');
  assert.equal(holidayName('2026-12-24'), null);
  const s = normalizeSettings({});
  assert.equal(s.autoHolidays, true);
  assert.equal(ts.baseTarget(s, '2026-12-25'), 0);
  assert.equal(ts.baseTarget(s, '2026-12-24'), 468);
  // Congé du 21 au 25/12 : le 25 (férié) est sauté → 4 jours
  assert.equal(ts.periodDays(s, { from: '2026-12-21', to: '2026-12-25' }).length, 4);
  const off = normalizeSettings({ autoHolidays: false });
  assert.equal(ts.baseTarget(off, '2026-12-25'), 468);
});

test('alternance : un jour d’école remplit l’objectif, même après l’alternance', async () => {
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  const settings = normalizeSettings({ apprentice: true, trackingStart: '2026-11-02' });
  const state = { sessions: [], dayOffs: [
    { id: 'a', date: '2026-11-02', type: 'ecole', portion: 'full' },
    { id: 'b', date: '2026-11-03', type: 'ecole', portion: 'half' },
  ], settings };
  const now = new Date(2026, 10, 5, 12);
  const d = ts.daySummary(state, '2026-11-02', now);
  assert.equal(d.school, 468);
  assert.equal(d.worked, 468);
  assert.equal(d.delta, 0); // objectif rempli
  assert.equal(ts.daySummary(state, '2026-11-03', now).worked, 234);
  // Solde : 0 (école) + (234 - 468) (demi-journée) + (0 - 468) le 4/11
  assert.equal(ts.computeBalance(state, now).closed, (234 - 468) - 468);
  // Plus alternant : les jours déjà marqués restent comptés, mais le type n'est plus proposé
  const after = { ...state, settings: normalizeSettings({ ...settings, apprentice: false }) };
  assert.equal(ts.daySummary(after, '2026-11-02', now).worked, 468);
  assert.equal(ts.dayOffTypesFor(after.settings).some(([k]) => k === 'ecole'), false);
  assert.ok(ts.dayOffTypesFor(settings).some(([k]) => k === 'ecole'));
});
test('récup d’une durée libre (10 min) : objectif réduit et crédit débité', async () => {
  const { TimesheetService } = await import('../src/main/timesheet-service.js');
  const { emptyState } = await import('../src/main/store.js');
  const st = emptyState();
  st.settings.trackingStart = '2026-11-23';
  const service = new TimesheetService({ load: () => st, save: () => {} });
  service.setDayOffPeriod({ from: '2026-11-23', to: '2026-11-23', type: 'recup', portion: 'custom', minutes: 10 });
  const state = service.getState();
  assert.equal(state.dayOffs[0].portion, 'custom');
  assert.equal(state.dayOffs[0].minutes, 10);
  assert.equal(expectedMinutes(state.settings, state.dayOffs, '2026-11-23'), 458);
  // Journée faite pile à 7h38 (= objectif réduit) : le crédit baisse des 10 min de récup
  state.sessions = [session('2026-11-23', '08:00', '15:38', 'x')];
  assert.equal(computeBalance(state, new Date(2026, 10, 24, 8)).closed, -10);
  // Ce jour-là : solde « en direct »
  assert.equal(computeBalance(state, new Date(2026, 10, 23, 16)).live, -10);
  assert.throws(() => service.setDayOffPeriod({ from: '2026-11-24', to: '2026-11-24', type: 'conge', portion: 'custom', minutes: 10 }));
});

test('RTT acquis séparés des heures supp, heures supp payées', async () => {
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  // Contrat 39 h, RTT au-delà de 35 h ; une semaine travaillée pile + 1h32 de plus le vendredi
  const settings = normalizeSettings({ trackingStart: '2026-11-02', weeklyHours: 39, rttThreshold: 35, rttMode: 'contrat' });
  const sessions = ['02', '03', '04', '05'].map((d, i) => session(`2026-11-${d}`, '08:00', '15:48', `s${i}`))
    .concat(session('2026-11-06', '08:00', '17:20', 's5'));
  const state = { sessions, dayOffs: [], overtimePaid: [], settings };
  const now = new Date(2026, 10, 9, 8);
  assert.equal(ts.computeBalance(state, now).closed, 92); // 1h32 d'heures supp, pas des RTT
  // Novembre : 20 jours ouvrés (11/11 férié) × 4/39 de journée = 2,05 j de RTT, acquis fin novembre
  const dec = new Date(2026, 11, 1, 8);
  assert.equal(ts.rttLedger(state, now).acquired, 0);
  assert.equal(ts.rttLedger(state, dec).months[0].acquired, 2.05);
  // RTT posé : décompté des RTT, pas des heures supp
  state.dayOffs = [{ id: 'r', date: '2026-11-10', type: 'rtt', portion: 'full' }];
  assert.equal(ts.rttLedger(state, dec).available, 1.05);
  assert.equal(ts.computeBalance(state, now).available, 92);
  // Heures supp payées
  state.overtimePaid = [{ id: 'p', date: '2026-11-09', minutes: 60 }];
  assert.equal(ts.computeBalance(state, now).available, 92); // option désactivée : ignoré
  state.settings = normalizeSettings({ ...settings, overtimePayable: true });
  assert.equal(ts.computeBalance(state, now).available, 32);
});

test('RTT au forfait depuis un bulletin + ajustement', async () => {
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  const settings = normalizeSettings({ rttMode: 'forfait', rttPerYear: 12, rttBalance: 2, rttDate: '2026-01-31' });
  const state = { sessions: [], settings, dayOffs: [{ id: 'r', date: '2026-04-20', type: 'rtt', portion: 'full' }],
    leaveAdjustments: [{ id: 'a', date: '2026-03-10', counter: 'rtt', days: 0.5, note: 'correction' }] };
  const r = ts.rttLedger(state, new Date(2026, 3, 10, 12));
  assert.equal(r.acquired, 2); // fin février + fin mars
  assert.equal(r.available, 2 + 2 + 0.5 - 1);
  assert.deepEqual(r.payslip.n, { acquired: 2.5, taken: 0, balance: 2.5 });
  assert.equal(r.payslip.after, 1);
  assert.equal(ts.rttLedger({ ...state, settings: normalizeSettings({}) }, new Date()), null);
});

test('congés payés : reprise d’un bulletin (30 ans d’ancienneté) en jours ouvrables', async () => {
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  // Installation en décembre 2026 : bulletin de novembre = N-1 solde 8, N acquis 15 ; 2,5 j ouvrables / mois ; +2 j d'ancienneté
  const settings = normalizeSettings({ paidLeaveBalance: 8, paidLeaveN: 15, paidLeaveDate: '2026-11-30', paidLeaveMonthly: 2.5, paidLeaveUnit: 'ouvrables' });
  const state = { sessions: [], settings,
    dayOffs: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-11-20'].map((date, i) => ({ id: 'c' + i, date, type: 'conge', portion: 'full' })),
    leaveAdjustments: [{ id: 'x', date: '2026-12-01', counter: 'cp', days: 2, note: 'ancienneté' }] };
  const now = new Date(2027, 0, 5, 12);
  const cp = ts.paidLeaveLedger(state, now);
  assert.equal(cp.taken, 6); // lun→ven + le samedi (ouvrables) ; le 20/11 est avant le bulletin
  assert.equal(cp.available, 8 + 15 + 2.5 + 2 - 6);
  assert.deepEqual(cp.payslip.n1, { acquired: 8, taken: 6, balance: 2 }); // bulletin de décembre
  assert.deepEqual(cp.payslip.n, { acquired: 19.5, taken: 0, balance: 19.5 });
});
test('congés payés : solde du bulletin + acquis mensuel − posés', async () => {
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  const settings = normalizeSettings({ paidLeaveBalance: 12.5, paidLeaveDate: '2026-10-31', paidLeaveMonthly: 2.08 });
  const state = { sessions: [], dayOffs: [
    { id: 'a', date: '2026-10-20', type: 'conge', portion: 'full' }, // avant le bulletin : déjà déduit
    { id: 'b', date: '2026-12-28', type: 'conge', portion: 'full' },
    { id: 'c', date: '2026-12-29', type: 'conge', portion: 'half' },
    { id: 'd', date: '2026-12-30', type: 'rtt', portion: 'full' },  // pas un congé payé
  ], settings };
  const cp = ts.paidLeaveBalance(state, new Date(2026, 11, 22, 12));
  assert.equal(cp.acquired, 2.08); // fin novembre seulement
  assert.equal(cp.taken, 1.5);
  assert.equal(cp.available, 13.08);
  assert.equal(ts.paidLeaveBalance({ ...state, settings: normalizeSettings({}) }, new Date()), null);
});

test('congés payés depuis l’arrivée : prorata du 1er mois et périodes N / N-1', async () => {
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  const settings = normalizeSettings({ hireDate: '2025-09-15', paidLeaveBalance: 0, paidLeaveDate: '2025-09-14', paidLeaveMonthly: 2.08 });
  const state = { sessions: [], dayOffs: [
    { id: 'a', date: '2025-11-10', type: 'conge', portion: 'full' },
    { id: 'b', date: '2026-12-14', type: 'conge', portion: 'full' },
  ], settings };
  const cp = ts.paidLeaveLedger(state, new Date(2026, 11, 22, 12));
  assert.equal(cp.months[0].month, '2025-09');
  assert.equal(cp.months[0].acquired, 1.11); // 16/30 × 2,08
  assert.equal(cp.acquired, 18 + round(2.08 * 6)); // période 2025-26 arrondie à 18 j + juin → nov. 2026
  assert.deepEqual(cp.payslip.n1, { acquired: 18, taken: 1, balance: 17 }); // bulletin de novembre 2026
  assert.deepEqual(cp.payslip.n, { acquired: 12.48, taken: 0, balance: 12.48 });
  assert.equal(cp.payslip.after, 1);
  assert.equal(cp.available, round(18 + 2.08 * 6 - 2));
  function round(x) { return Math.round(x * 100) / 100; }
});

test('congés payés : bulletins de mai et juin 2026', async () => {
  const { normalizeSettings } = await import('../src/shared/settings.js');
  const ts = await import('../src/shared/timesheet.js');
  const settings = normalizeSettings({ hireDate: '2025-09-15', paidLeaveBalance: 0, paidLeaveDate: '2025-09-14', paidLeaveMonthly: 2.08 });
  const dayOffs = ['2025-11-10', '2026-01-02', '2026-05-15'].map((date, i) => ({ id: 'c' + i, date, type: 'conge', portion: 'full' }));
  const state = { sessions: [], dayOffs, settings };
  // Septembre 2025 : 1,11 acquis
  assert.deepEqual(ts.paidLeaveLedger(state, new Date(2025, 9, 5, 12)).payslip.n, { acquired: 1.11, taken: 0, balance: 1.11 });
  // Mai 2026 : N = 17,75 acquis, 3 pris, 14,75
  const may = ts.paidLeaveLedger(state, new Date(2026, 5, 10, 12)).payslip;
  assert.deepEqual(may.n, { acquired: 17.75, taken: 3, balance: 14.75 });
  // Juin 2026 : N-1 = 18 (arrondi), 3 pris, 15 ; N = 2,08
  const june = ts.paidLeaveLedger(state, new Date(2026, 6, 10, 12)).payslip;
  assert.deepEqual(june.n1, { acquired: 18, taken: 3, balance: 15 });
  assert.deepEqual(june.n, { acquired: 2.08, taken: 0, balance: 2.08 });
});
