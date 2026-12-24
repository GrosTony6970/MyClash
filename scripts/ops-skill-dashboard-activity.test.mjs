/**
 * The Activity page's part of the ops dashboard's snapshot (slice 6, rulings 1606-1613), and both of
 * the slice's reads in the run: the round, the files, the skill's words.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HEALTH_READS } from '../.claude/skills/myclash-ops/door.mjs';
import { activityPart } from '../.claude/skills/myclash-ops/dashboard-activity.mjs';
import { readRunFiles } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import { ACTIVITY, GATES, activityWith, ciAnswer, weeks } from './lib/ops-activity-fixture.mjs';
import { ROUND, snapshotOf } from './lib/ops-dashboard-page-harness.mjs';

describe('the use figures', () => {
  it('pass by name, whole', () => {
    assert.deepEqual(activityPart(ACTIVITY), { read: 'ok', ...ACTIVITY });
  });

  it('pass no field they do not name, at any depth', () => {
    const more = activityWith((a) => {
      a.marker = 1;
      a.weeks.marker = weeks();
      a.announcements.marker = 1;
      a.ai.marker = {};
      a.ai.platform.marker = 1;
      a.totals.marker = 1;
    });
    assert.deepEqual(activityPart(more), activityPart(ACTIVITY));
  });

  it('a figure that is missing is null, never 0', () => {
    const part = activityPart({ generatedAt: ACTIVITY.generatedAt, weeks: {} });
    assert.equal(part.read, 'ok');
    assert.equal(part.since, null);
    assert.equal(part.activePeople, null);
    assert.deepEqual(Object.values(part.weeks), Array(7).fill(null));
    assert.deepEqual(Object.values(part.totals), Array(5).fill(null));
    assert.deepEqual(part.announcements, { recipients: null, undelivered: null });
    assert.deepEqual(part.ai.others, { costEur: null, calls: null, failedCalls: null });
  });

  it('a week list that is short, or holds a hole, is null', () => {
    for (const bad of [
      weeks().slice(1),
      [...weeks(), 0],
      weeks({ 3: null }),
      weeks({ 3: -1 }),
      'x',
    ]) {
      const part = activityPart(activityWith((a) => (a.weeks.matches = bad)));
      assert.deepEqual(
        [part.weeks.matches, part.weeks.events],
        [bad.length === 12 && bad[3] === 0 ? bad : null, ACTIVITY.weeks.events],
      );
    }
  });

  it('no answer, or one of another shape, is a failed read', () => {
    for (const answer of [undefined, null, [], {}, 'x', { generatedAt: 'x' }]) {
      assert.deepEqual(activityPart(answer), { read: 'failed' });
    }
  });
});

describe('both reads in the run', () => {
  const round = { ...ROUND, 'activity.json': ACTIVITY, 'ci.json': ciAnswer() };

  it('buildSnapshot carries them, and a run without them says so', () => {
    const snap = snapshotOf(round, { checksAt: () => GATES });
    assert.equal(snap.activity.activePeople, 18);
    assert.deepEqual([snap.ci.main.state, snap.ci.production.red], ['green', 1]);
    const none = snapshotOf(ROUND);
    assert.deepEqual([none.activity, none.ci], [{ read: 'failed' }, { read: 'failed' }]);
  });

  it("readRunFiles reads the round's two files", () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'activity-files-'));
    writeFileSync(path.join(dir, 'activity.json'), JSON.stringify(ACTIVITY));
    writeFileSync(path.join(dir, 'ci.json'), JSON.stringify(ciAnswer()));
    const files = readRunFiles(dir);
    assert.deepEqual(files['activity.json'], ACTIVITY);
    assert.deepEqual(files['ci.json'], ciAnswer());
  });

  it('the round reads them last of the health reads: what repairs need comes first', () => {
    assert.deepEqual(HEALTH_READS.slice(-6), [
      'backup-history',
      'activity',
      'ci',
      'waiting',
      'server',
      'traffic',
    ]);
  });

  it('SKILL.md names both reads, a failed one as a note, and a red CI as nothing to report', () => {
    const skill = readFileSync('.claude/skills/myclash-ops/SKILL.md', 'utf8').replace(/\s+/gu, ' ');
    assert.ok(skill.includes('`activity` (how much MyClash is used'));
    assert.ok(skill.includes('`ci` (the CI runs of `main` and of the commit production runs'));
    assert.ok(
      skill.includes(
        '`backup-history`, `activity`, `ci`, `waiting`, `server`, `traffic` or a log read',
      ),
    );
    assert.ok(
      skill.includes('Never report a red check of `ci.json` or a quiet week of `activity.json`'),
    );
  });
});
