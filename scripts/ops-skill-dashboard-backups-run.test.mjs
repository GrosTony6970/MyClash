/**
 * The backup nights in the run (ops dashboard spec, slice 5): which of the run's files the snapshot
 * reads them from. A repair the run made this morning shows this morning.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { readRunFiles } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import { at, backupsAnswer, byHand, night, set } from './lib/ops-backups-fixture.mjs';
import { ROUND, snapshotOf } from './lib/ops-dashboard-page-harness.mjs';

const FAILED_RUN = { status: 'failed' };

describe('the nights in the run', () => {
  const failed = backupsAnswer({ runs: { 22: [night(22, FAILED_RUN)] }, sets: { 22: [] } });
  const repaired = backupsAnswer({
    runs: { 22: [night(22, FAILED_RUN), byHand(22, '05:06')] },
    sets: { 22: [set(22, {}, '05:06:00')] },
    generatedAt: at(22, '05:08:00.000'),
  });
  const state = (status) => ({
    ...ROUND['backups.json'],
    lastBackup: { ...ROUND['backups.json'].lastBackup, status },
  });
  const round = {
    ...ROUND,
    'backups.json': state('failed'),
    'backup-history.json': failed,
  };
  const both = (snap) => [snap.backups.last.status, snap.backupNights.due[0].result];

  it('this morning’s repair shows the same morning, in both parts', () => {
    assert.deepEqual(both(snapshotOf(round)), ['failed', 'failed']);
    const after = { 'backups-after.json': state('success'), 'backup-history-after.json': repaired };
    assert.deepEqual(both(snapshotOf({ ...round, ...after })), ['success', 'made good']);
  });

  it('one of the two second reads alone is not used: the parts would disagree', () => {
    for (const alone of [
      { 'backups-after.json': state('success') },
      { 'backup-history-after.json': repaired },
    ]) {
      assert.deepEqual(both(snapshotOf({ ...round, ...alone })), ['failed', 'failed']);
    }
  });

  it('readRunFiles reads the three files, and no answer is a failed part', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'backup-files-'));
    const names = ['backup-history', 'backups-after', 'backup-history-after'];
    for (const name of names) writeFileSync(path.join(dir, `${name}.json`), '{"a":1}');
    assert.deepEqual(Object.keys(readRunFiles(dir)).sort(), names.map((n) => `${n}.json`).sort());
    assert.deepEqual(snapshotOf(ROUND).backupNights, { read: 'failed' });
  });
});
