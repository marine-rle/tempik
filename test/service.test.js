import { test } from 'node:test';
import assert from 'node:assert/strict';

import { emptyState, migrate } from '../src/main/store.js';
import { TimesheetService } from '../src/main/timesheet-service.js';

function makeService(state = emptyState()) {
  state.settings.trackingStart = '2026-11-02';
  let saved = null;
  return new TimesheetService({ load: () => state, save: (s) => { saved = s; } });
}

test('service : poser, modifier et supprimer une période', () => {
  const service = makeService();
  service.setDayOffPeriod({ from: '2026-11-26', to: '2026-12-01', type: 'conge', endHalf: true, note: 'Vacances' });
  let offs = service.getState().dayOffs;
  assert.equal(offs.length, 4);
  assert.equal(new Set(offs.map((d) => d.groupId)).size, 1);
  assert.equal(offs.find((d) => d.date === '2026-12-01').portion, 'half');

  // Modification : on raccourcit la période et on change le type
  const ids = offs.map((d) => d.id);
  service.setDayOffPeriod({ from: '2026-11-26', to: '2026-11-27', type: 'recup', replaceIds: ids });
  offs = service.getState().dayOffs;
  assert.deepEqual(offs.map((d) => d.date).sort(), ['2026-11-26', '2026-11-27']);
  assert.ok(offs.every((d) => d.type === 'recup'));

  service.removeDayOffs(offs.map((d) => d.id));
  assert.equal(service.getState().dayOffs.length, 0);
});

test('service : une période remplace les absences déjà posées sur ses jours', () => {
  const service = makeService();
  service.setDayOff('2026-11-27', { type: 'rtt', portion: 'full' });
  service.setDayOffPeriod({ from: '2026-11-26', to: '2026-11-27', type: 'conge' });
  const offs = service.getState().dayOffs;
  assert.equal(offs.length, 2);
  assert.ok(offs.every((d) => d.type === 'conge'));
});

test('service : erreurs de période', () => {
  const service = makeService();
  assert.throws(() => service.setDayOffPeriod({ from: '2026-11-28', to: '2026-11-29', type: 'conge' }), /Aucun jour travaillé/);
  assert.throws(() => service.setDayOffPeriod({ from: '2026-11-27', to: '2026-11-26', type: 'conge' }), /avant/);
  assert.throws(() => service.setDayOffPeriod({ from: '2026-11-26', to: '2026-11-26', type: 'xx' }), /inconnu/);
});

test('service : corriger les heures d’un jour garde l’absence dans sa période', () => {
  const service = makeService();
  service.setDayOffPeriod({ from: '2026-11-26', to: '2026-11-27', type: 'conge', startHalf: true });
  const before = service.getState().dayOffs.find((d) => d.date === '2026-11-26');
  service.saveDay('2026-11-26', { sessions: [], dayOff: { type: 'conge', portion: 'half' } });
  const after = service.getState().dayOffs.find((d) => d.date === '2026-11-26');
  assert.equal(after.groupId, before.groupId);
});

test('migration : un fichier v1 se lit, le groupId est conservé', () => {
  const data = migrate({
    version: 1,
    sessions: [],
    dayOffs: [{ id: 'a', date: '2026-11-26', type: 'conge', portion: 'full', groupId: 'g' }],
    settings: { dailyTargets: [420, 420, 420, 420, 420, 0, 0] },
  });
  assert.equal(data.version, 2);
  assert.equal(data.dayOffs[0].groupId, 'g');
  assert.equal(data.settings.schedule[0].end, '16:30');
});

test('service : demi-journée matin / après-midi conservée', async () => {
  const { groupDayOffs } = await import('../src/shared/timesheet.js');
  const service = makeService();
  service.setDayOffPeriod({ from: '2026-11-26', to: '2026-11-26', type: 'recup', portion: 'half', halfPart: 'pm' });
  const off = service.getState().dayOffs[0];
  assert.equal(off.portion, 'half');
  assert.equal(off.halfPart, 'pm');
  assert.equal(groupDayOffs(service.getState().dayOffs)[0].halfPart, 'pm');
  assert.equal(migrate(structuredClone(service.getState())).dayOffs[0].halfPart, 'pm');
});

test('preuve : provenance des plages et journal des modifications', () => {
  const service = makeService();
  service.start(new Date('2026-11-24T08:30:00'));
  service.stop(new Date('2026-11-24T12:00:00'));
  let s = service.getState().sessions[0];
  assert.equal(s.source, 'live');
  assert.ok(s.createdAt);

  const iso = (t) => new Date(`2026-11-24T${t}:00`).toISOString();
  // Même heure à la minute près : rien n'est tracé, la plage reste « pointée en direct ».
  service.saveDay('2026-11-24', { sessions: [{ id: s.id, start: iso('08:30'), end: iso('12:00') }] });
  assert.equal(service.getState().history.length, 0);

  // Correction + ajout après coup
  service.saveDay('2026-11-24', { sessions: [
    { id: s.id, start: iso('08:30'), end: iso('12:15') },
    { start: iso('13:00'), end: iso('17:00') },
  ] });
  const st = service.getState();
  s = st.sessions.find((x) => x.id === s.id);
  assert.equal(s.source, 'live');
  assert.ok(s.editedAt);
  assert.equal(st.sessions.find((x) => x.id !== s.id).source, 'manual');
  assert.deepEqual(st.history.map((h) => h.kind), ['edit', 'add']);
  assert.equal(st.history[0].before.end, iso('12:00'));

  // Suppression + absence : tracées aussi, et le journal survit à la migration
  service.saveDay('2026-11-24', { sessions: [], dayOff: { type: 'recup', portion: 'custom', minutes: 10 } });
  const kinds = service.getState().history.map((h) => h.kind);
  assert.deepEqual(kinds, ['edit', 'add', 'delete', 'delete', 'absence']);
  assert.equal(migrate(JSON.parse(JSON.stringify(service.getState()))).history.length, 5);
});

test('relevé PDF : lignes, provenance et historique de la période', async () => {
  const { reportRows, reportHtml } = await import('../src/shared/report.js');
  const service = makeService();
  service.start(new Date('2026-11-24T08:30:00'));
  service.stop(new Date('2026-11-24T12:00:00'));
  const iso = (t) => new Date(`2026-11-24T${t}:00`).toISOString();
  service.saveDay('2026-11-24', { sessions: [{ id: service.getState().sessions[0].id, start: iso('08:00'), end: iso('12:00') }] });
  const data = reportRows(service.getState(), { from: '2026-11-23', to: '2026-11-29' }, new Date('2026-11-30T09:00:00'));
  const day = data.rows.find((r) => r.date === '2026-11-24');
  assert.equal(day.worked, 240);
  assert.equal(day.sessions[0].source, 'live');
  assert.ok(day.sessions[0].editedAt);
  assert.equal(data.history.length, 1);
  const out = reportHtml(data, { generatedAt: new Date().toISOString(), version: '2.0.0', hash: 'abc' });
  assert.match(out, /Plage modifiée : 08:30 → 12:00 devient 08:00 → 12:00/);
  assert.match(out, /Empreinte SHA-256 du contenu : abc/);
});

test('autre absence : durée libre réduit l’objectif sans toucher au crédit', () => {
  const service = makeService();
  service.setDayOffPeriod({ from: '2026-11-24', to: '2026-11-24', type: 'autre', portion: 'custom', minutes: 90 });
  const off = service.getState().dayOffs.find((d) => d.date === '2026-11-24');
  assert.equal(off.portion, 'custom');
  assert.equal(off.minutes, 90);
});

test('bilan annuel : heures supp, manque et récup par mois', async () => {
  const { yearSummary } = await import('../src/shared/yearly.js');
  const service = makeService();
  service.updateSettings({ trackingStart: '2026-11-02' });
  service.start(new Date('2026-11-02T08:00:00'));
  service.stop(new Date('2026-11-02T17:00:00')); // 9h pour 7h48 → +1h12
  service.setDayOffPeriod({ from: '2026-11-03', to: '2026-11-03', type: 'recup', portion: 'custom', minutes: 30 });
  const y = yearSummary(service.getState(), 2026, new Date('2026-11-04T09:00:00'));
  const nov = y.months[10];
  assert.equal(nov.supp, 72);
  assert.equal(nov.recup, 30);
  assert.ok(nov.missing > 0);
  assert.equal(nov.cumul, nov.supp - nov.missing);
});

test('reprise des données après renommage : Test prioritaire sauf si Pointeuse l’a déjà reprise', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { importPreviousData } = await import('../src/main/import-test.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tempik-'));
  const put = (dir, v) => { fs.mkdirSync(path.join(root, dir), { recursive: true }); fs.writeFileSync(path.join(root, dir, 'data.json'), JSON.stringify({ v })); };
  put('Pointeuse', 'base');
  put('Pointeuse Test', 'test');
  const dest = path.join(root, 'Tempik');
  assert.equal(importPreviousData(dest, root), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dest, 'data.json'), 'utf8')).v, 'test');
  assert.equal(importPreviousData(dest, root), false); // une seule fois
  fs.rmSync(dest, { recursive: true });
  fs.writeFileSync(path.join(root, 'Pointeuse', 'reprise-test.ok'), 'ok');
  importPreviousData(dest, root);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dest, 'data.json'), 'utf8')).v, 'base');
  fs.rmSync(root, { recursive: true });
});

test('comparaison des versions pour les mises à jour', async () => {
  const { compareVersions } = await import('../src/shared/release.js');
  assert.ok(compareVersions('v2.1.0', '2.0.9') > 0);
  assert.equal(compareVersions('2.0.0', 'v2.0.0'), 0);
  assert.ok(compareVersions('2.0.0', '2.0.1') < 0);
  assert.ok(compareVersions('10.0.0', '9.9.9') > 0);
});
