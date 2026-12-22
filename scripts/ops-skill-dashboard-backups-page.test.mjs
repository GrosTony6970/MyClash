/**
 * The Backups page, its count in the menu and its word on the Overview (ops dashboard spec, slice 5,
 * rulings 1601-1605), through the shared harness: a bar per due backup, the ones to look at, and
 * every one in a folded table.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { ALL_ON, badge, calm, toneOf } from './lib/ops-dashboard-overview-fixture.mjs';
import { CVE, DIR, open, snapshotOf, text } from './lib/ops-dashboard-page-harness.mjs';
import {
  NONE,
  SCHEDULE,
  at,
  backupsAnswer,
  byHand,
  missed,
  night,
  set,
} from './lib/ops-backups-fixture.mjs';

const FAILED_RUN = { status: 'failed' };
/** The mockup's week: the 18th missed for a deploy, the 15th repaired, the 20th with no bucket copy. */
const ROUGH = {
  runs: {
    15: [night(15, FAILED_RUN), byHand(15)],
    18: [missed(18, 'scheduled_backup_missed_deploy')],
    20: [night(20, FAILED_RUN)],
  },
  sets: { 15: [set(15, {}, '05:06:00')], 18: [], 20: [set(20, { bucket: NONE })] },
};
/** The page over a calm round, its backup history replaced (`null`: none), and `change` applied. */
const page = (hash, answer = backupsAnswer(), change = () => {}) => {
  const round = calm(change);
  if (answer) round['backup-history.json'] = answer;
  return open(hash, { snapshot: snapshotOf(round, ALL_ON), cve: CVE });
};
const backups = (options, change) =>
  page('backups', options === null ? null : backupsAnswer(options), change);
const cells = ({ document }) =>
  [...document.querySelectorAll('#mc-night-cells .mc-cell')].map((c) => [
    text(c.querySelector('.mc-big')),
    text(c.querySelector('.mc-cell-text')),
  ]);
const rows = ({ document }, id) =>
  [...document.querySelectorAll(`#${id} tbody tr`)].map((tr) => [...tr.cells].map(text));
const lookAt = (p) => rows(p, 'mc-nights-look');
const menu = (p) => text(p.$('#mc-nav a[href="#backups"] .mc-badge'));

describe('the Backups page', () => {
  it('a good week: covered, the next one, what each place keeps, and nothing to look at', () => {
    const p = backups();
    assert.deepEqual(cells(p), [
      ['10 / 10', 'Of the last due backups'],
      ['Wed 04:00', '23 Dec · every day'],
      ['10', 'Keeps the last 14 · 64 MB'],
      ['10', 'Keeps the last 60 · 64 MB'],
    ]);
    assert.deepEqual(lookAt(p), [['Nothing to look at: every due backup worked.']]);
    assert.equal(rows(p, 'mc-nights-table').length, 10);
    assert.deepEqual(rows(p, 'mc-nights-table')[0], [
      'Tue 22 Dec, 04:00',
      'worked',
      '—',
      'yes',
      'yes',
      '6.4 MB',
    ]);
    assert.equal(menu(p), '');
    assert.deepEqual(p.errors, []);
  });

  it('a rough week: only the bad ones to look at, newest first, each with its story', () => {
    const p = backups(ROUGH);
    assert.equal(cells(p)[0][0], '9 / 10');
    assert.deepEqual(lookAt(p), [
      [
        'Sun 20 Dec, 04:00',
        'no copy in the bucket',
        'the backup is whole on the VPS, its upload failed',
        'yes',
        'no',
        '6.4 MB',
      ],
      [
        'Fri 18 Dec, 04:00',
        'missed',
        'a deploy was running until the next one was due',
        'no',
        'no',
        '—',
      ],
      [
        'Tue 15 Dec, 04:00',
        'made good',
        'the backup failed; one worked at Tue 15 Dec, 06:06',
        'yes',
        'yes',
        '6.4 MB',
      ],
    ]);
    const pills = [...p.document.querySelectorAll('#mc-nights-look .mc-pill')];
    assert.deepEqual(
      pills.map((pill) => pill.className),
      ['mc-pill mc-warn', 'mc-pill mc-bad', 'mc-pill mc-warn'],
    );
  });

  it('a bar per due backup, the oldest on the left, in the colour of its result', () => {
    const p = backups(ROUGH);
    const bars = [...p.document.querySelectorAll('#backups .mc-hist-slot')];
    assert.equal(bars.length, 10);
    const tones = bars.map((b) => /mc-(ok|warn|bad)/u.exec(b.className)?.[1]);
    assert.deepEqual(tones, ['ok', 'ok', 'warn', 'ok', 'ok', 'bad', 'ok', 'warn', 'ok', 'ok']);
    assert.equal(bars[5].title, 'Fri 18 Dec, 04:00: missed');
    assert.equal(
      p.$('#backups .mc-hist-slots').getAttribute('aria-label'),
      '10 due backups, the oldest first: 9 covered, 3 to look at',
    );
  });

  it('a backup running now has no colour and is not counted', () => {
    const p = backups({
      runs: { 22: [] },
      sets: { 22: [] },
      running: { startedAt: at(22, '05:04:00.000') },
    });
    assert.equal(cells(p)[0][0], '9 / 9');
    assert.deepEqual(lookAt(p), [['Nothing to look at: every due backup worked.']]);
    const last = [...p.document.querySelectorAll('#backups .mc-hist-slot')].at(-1);
    assert.ok(last.classList.contains('mc-hist-slot-empty'));
  });

  it('a bucket not read, or not used, says so in place of a count', () => {
    assert.deepEqual(cells(backups({ cloudRead: 'failed' }))[3], [
      'not read',
      'The bucket did not answer',
    ]);
    assert.deepEqual(cells(backups({ cloudRead: 'off', cloudConfigured: false }))[3], [
      'not used',
      'No bucket is configured',
    ]);
  });

  it('no record yet, or one the server cannot read: never "every backup worked"', () => {
    const empty = { history: [], schedule: { ...SCHEDULE, timingSince: null } };
    const sets = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [13 + i, []]));
    const none = backups({ ...empty, sets, historyRead: 'none' });
    assert.equal(cells(none)[0][0], '—');
    assert.deepEqual(lookAt(none), [['No backup is recorded yet.']]);
    // The schedule's date is known: its slots must not all read as "not run".
    const torn = backups({ history: [], sets, historyRead: 'failed' });
    assert.equal(cells(torn)[0][0], '—');
    assert.deepEqual(lookAt(torn), [['The server could not read its own record of the backups.']]);
  });

  it('since when it can judge, only when older nights show', () => {
    const note = (p) => text(p.$('#backups [data-draw="nights-note"]'));
    assert.equal(note(backups()), '');
    const changed = { ...SCHEDULE, timingSince: at(18, '10:00:00.000') };
    assert.equal(
      note(backups({ schedule: changed })),
      'The schedule was saved on Fri 18 Dec, 11:00: before that, only the backups the server recorded show.',
    );
    const off = backups({ schedule: { ...changed, enabled: false }, nextRunAt: null });
    assert.equal(note(off), 'The schedule is off since Fri 18 Dec, 11:00: no backup is due.');
    assert.deepEqual(cells(off)[1], ['schedule off', 'No backup is due']);
  });

  it('a schedule at 23:30 UTC is the next day in Paris, and summer time moves the hour', () => {
    const answer = backupsAnswer({
      history: [
        night(14, { dueAt: at(14, '23:30:00.000'), startedAt: at(14, '23:30:01.000') }),
        night(1, { dueAt: '2026-07-01T03:00:00.000Z', startedAt: '2026-07-01T03:00:01.000Z' }),
      ],
      schedule: { ...SCHEDULE, enabled: false },
    });
    const due = rows(page('backups', answer), 'mc-nights-table').map((r) => r[0]);
    assert.deepEqual(due, ['Tue 15 Dec, 00:30', 'Wed 1 Jul, 05:00']);
  });

  it('with no backup history: one sentence, the last backup still there, nothing else', () => {
    const p = backups(null);
    const shown = [...p.document.querySelectorAll('[data-nights-when]')].filter((el) => !el.hidden);
    assert.deepEqual(
      shown.map((el) => el.dataset.nightsWhen),
      ['failed'],
    );
    assert.ok(p.$('#backups .mc-nights').hidden);
    assert.equal(rows(p, 'mc-backups-table')[0][0], 'Last backup');
    assert.equal(menu(p), '');
    assert.deepEqual(p.errors, []);
    // A snapshot from before this slice has no such part at all.
    const { backupNights: _gone, ...old } = snapshotOf(calm(), ALL_ON);
    const before = open('backups', { snapshot: old, cve: CVE });
    assert.ok(!before.$('[data-nights-when="missing"]').hidden);
    assert.equal(badge(open('overview', { snapshot: old, cve: CVE })).word, 'Healthy');
  });

  it('a wide table scrolls in its box: the main column never grows with it', () => {
    // jsdom has no layout. Measured at 420 px: without this, six pages were wider than a phone.
    const css = readFileSync(`${DIR}/mc.css`, 'utf8');
    assert.match(css, /\.mc-main \{[^}]*grid-template-columns: minmax\(0, 1fr\);/u);
  });

  it('no drawing of the page sits inside another', () => {
    const { document } = backups();
    assert.equal(document.querySelectorAll('#backups [data-draw] [data-draw]').length, 0);
  });
});

describe('the count in the menu (ruling 1603)', () => {
  it('counts the bad ones of the last 7 days, by the list’s own rule, without a colour', () => {
    // Read on the 22nd at 05:05 UTC: the 15th at 03:00 is just past 7 days.
    const p = backups(ROUGH);
    assert.equal(menu(p), '2');
    assert.ok(!p.$('#mc-nav a[href="#backups"] .mc-badge').classList.contains('mc-act'));
    const exact = backups({ ...ROUGH, generatedAt: at(22) });
    assert.equal(menu(exact), '3', '7 days exactly');
  });

  it('an older bad night changes nothing on the Overview', () => {
    const p = page('overview', backupsAnswer(ROUGH));
    assert.equal(toneOf(p, 'tile-backup'), 'ok');
    assert.equal(text(p.$('#tile-backup .mc-big')), 'success');
    assert.equal(badge(p).word, 'Healthy');
    assert.equal(menu(p), '2');
  });
});

describe('the Overview’s word (rulings 1604, 1605)', () => {
  const failed = (r) => {
    r['backups.json'].lastBackup.status = 'failed';
    r['backups.json'].lastBackup.cloudAvailable = false;
  };
  const word = (p) => [text(p.$('#tile-backup .mc-big')), toneOf(p, 'tile-backup'), badge(p).why];
  const off = { schedule: { ...SCHEDULE, enabled: false }, nextRunAt: null };
  const last = { 22: [night(22, FAILED_RUN)] };

  it('a schedule that is off is orange at once, though the last backup worked', () => {
    const p = page('overview', backupsAnswer(off));
    assert.deepEqual(word(p), ['schedule off', 'warn', 'the backup schedule is off']);
    assert.equal(badge(p).word, 'Degraded');
  });

  it('off and a failed last backup: the failure is the word, both are reasons', () => {
    const p = page('overview', backupsAnswer({ ...off, runs: last, sets: { 22: [] } }), failed);
    assert.deepEqual(word(p), [
      'failed',
      'bad',
      'the last backup: failed · the backup schedule is off',
    ]);
  });

  it('a failed upload whose files are whole on the VPS says "no copy", as the page does', () => {
    const upload = backupsAnswer({ runs: last, sets: { 22: [set(22, { bucket: NONE })] } });
    const p = page('overview', upload, failed);
    assert.deepEqual(word(p), ['no copy', 'warn', 'the last backup: no copy']);
    const bucket = p.data('mapBoxes').data.find((b) => b.id === 'backup-bucket');
    assert.equal(bucket.state, 'no copy');
    // The bucket still down in the morning: the same word, and what was not read.
    const down = page('overview', { ...upload, cloudRead: 'failed' }, (r) => {
      failed(r);
      Object.assign(r['backups.json'], { cloudRead: 'failed' });
      r['backups.json'].lastBackup.cloudAvailable = null;
    });
    assert.deepEqual(word(down).slice(0, 2), ['no copy', 'warn']);
    const lost = page('overview', backupsAnswer({ runs: last, sets: { 22: [] } }), failed);
    assert.deepEqual(word(lost).slice(0, 2), ['failed', 'bad']);
  });
});
