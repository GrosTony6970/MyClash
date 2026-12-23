/**
 * What waits for a decision, in the ops run (ops dashboard slice 7, rulings 1614-1620): the
 * snapshot's part, the sentences the page and the email share, the email's section, and the read in
 * the round. "Nothing waits" is said only of a list that was read.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { HEALTH_READS } from '../.claude/skills/myclash-ops/door.mjs';
import { readRunFiles } from '../.claude/skills/myclash-ops/dashboard-snapshot.mjs';
import {
  LATE_AFTER_DAYS,
  LISTS,
  decisionLines,
  isLateLine,
  waitingHeadline,
  waitingPart,
} from '../.claude/skills/myclash-ops/dashboard-waiting.mjs';
import { renderReportHtml } from '../.claude/skills/myclash-ops/report-html.mjs';
import { DOMAIN, publicNames } from '../.claude/skills/myclash-ops/outside-view.mjs';
import { ROUND, TOPOLOGY, snapshotOf } from './lib/ops-dashboard-page-harness.mjs';
import { WAITING, WAITING_AT, daysAgo, waitingAnswer } from './lib/ops-waiting-fixture.mjs';

const SITE = 'https://admin.example.test';
const part = (filled) => waitingPart(waitingAnswer(filled), SITE);
const lines = (filled) => decisionLines(part(filled));
const SKILL = readFileSync('.claude/skills/myclash-ops/SKILL.md', 'utf8');
const API = readFileSync('apps/api/src/modules/admin/waiting-work.service.ts', 'utf8');
const ALL = Object.fromEntries(LISTS.map(({ id }) => [id, null]));

describe('the snapshot’s part', () => {
  it('puts the longest wait first, each with its words, its reader and its page', () => {
    const got = waitingPart(WAITING, SITE);
    assert.deepEqual(
      got.rows.map((row) => [row.label, row.count, row.days, row.late, row.who, row.page]),
      [
        ['Fighter profile claims', 2, 5, true, 'You', 'Profile claims'],
        ['FightBook safety reports', 1, 4, true, 'You, or the club’s admins', 'Safety reports'],
        ['New clubs', 1, 0, false, 'You', 'Review queue'],
      ],
    );
    assert.equal(got.rows[0].href, `${SITE}/admin/global-persons/pending-claims`);
    assert.equal(got.findingsHref, `${SITE}/admin/data-quality`);
    assert.deepEqual(
      [got.read, got.generatedAt, got.count, got.days, got.late, got.lateCount, got.findings],
      ['ok', WAITING_AT, 4, 5, true, 2, 18],
    );
    assert.deepEqual(got.notRead, []);
    assert.deepEqual(got.empty, [
      'Deletion requests',
      'Exchange corrections',
      'Tournaments asking to join a League',
      'Organizations asking to join a League',
      'Penalty rulesets to share',
      'Scoring rulesets to share',
    ]);
  });

  it('knows the API’s lists, by the same names and in the same order, and its 3 days', () => {
    const ids = [...API.match(/WAITING_LISTS = \[([^\]]+)\]/u)[1].matchAll(/'(\w+)'/gu)];
    assert.deepEqual(
      ids.map((hit) => hit[1]),
      [...LISTS.map(({ id }) => id), 'dataFindings'],
    );
    assert.equal(Number(API.match(/LATE_AFTER_DAYS = (\d+);/u)[1]), LATE_AFTER_DAYS);
  });

  it('each link is a page of the console', () => {
    const paths = [...LISTS.map((one) => one.path), '/admin/data-quality'];
    for (const one of paths) readFileSync(`apps/web-admin/app${one}/page.tsx`);
  });

  it('is late at 3 full days, not one minute before', () => {
    const at = (oldest) =>
      waitingPart(
        {
          generatedAt: WAITING_AT,
          lists: [{ id: 'clubs', count: 1, oldest, late: 0, marker: 1 }],
        },
        SITE,
      ).rows[0];
    assert.deepEqual([at(daysAgo(3)).days, at(daysAgo(3)).late], [3, true]);
    assert.deepEqual([at(daysAgo(3, -60_000)).days, at(daysAgo(3, -60_000)).late], [2, false]);
    // A clock a little ahead of the server's is "today", and a field the door adds never passes.
    assert.equal(at(daysAgo(-1)).days, 0);
    assert.equal('marker' in at(daysAgo(3)), false);
  });

  it('a list with no number is named as not read, and is not in "nothing waits in"', () => {
    const got = part({ profileClaims: null, dataFindings: null, clubs: [1, 1] });
    assert.deepEqual(got.notRead, ['Fighter profile claims']);
    assert.equal(got.empty.includes('Fighter profile claims'), false);
    assert.deepEqual([got.count, got.findings], [1, null]);
    // The door leaves a list out, or a number is not one: the same.
    const short = { generatedAt: WAITING_AT, lists: [{ id: 'clubs', count: 0 }, null] };
    assert.equal(waitingPart(short, SITE).notRead.length, 8);
    const odd = { generatedAt: WAITING_AT, lists: [{ id: 'clubs', count: '2' }] };
    assert.deepEqual(waitingPart(odd, SITE), { read: 'failed' });
  });

  it('a list whose date was not read still counts, last, and is not late', () => {
    const got = part({ clubs: [2, undefined], deletions: [1, 1] });
    assert.deepEqual(
      got.rows.map((row) => [row.id, row.days, row.late]),
      [
        ['deletions', 1, false],
        ['clubs', null, false],
      ],
    );
    assert.equal(decisionLines(part({ clubs: [2, undefined] }))[0], '2 wait.');
  });

  it('how many are late is not known when one list does not say', () => {
    const answer = waitingAnswer({ clubs: [2, 4, 2], deletions: [2, 5, null] });
    assert.equal(waitingPart(answer, SITE).lateCount, null);
    assert.equal(part({ clubs: [2, 4, 2], deletions: [2, 5, 1] }).lateCount, 3);
  });

  it('no answer, one of another shape, or no list read, is a failed read', () => {
    for (const bad of [
      undefined,
      null,
      [],
      'x',
      {},
      { lists: [] },
      { generatedAt: 'never', lists: WAITING.lists },
      { generatedAt: WAITING_AT },
      waitingAnswer({ ...ALL, dataFindings: [3] }),
    ])
      assert.deepEqual(waitingPart(bad, SITE), { read: 'failed' });
  });
});

describe('the sentences', () => {
  it('the mockup’s morning', () => {
    assert.equal(
      waitingHeadline(part({ profileClaims: [4, 5] })),
      '4 decisions wait, the oldest for 5 days',
    );
    assert.deepEqual(decisionLines(waitingPart(WAITING, SITE)), [
      '4 wait, the oldest for 5 days.',
      '2 Fighter profile claims, 1 FightBook safety report, 1 new club.',
      'Data findings to look at: 18.',
    ]);
  });

  it('one person, one day, less than a day', () => {
    assert.equal(waitingHeadline(part({ clubs: [1, 5] })), '1 decision waits, for 5 days');
    assert.deepEqual(lines({ clubs: [1, 1] }), ['1 waits, for 1 day.', '1 new club.']);
    assert.deepEqual(lines({ clubs: [1, 0] }), ['1 waits, for less than a day.', '1 new club.']);
    assert.deepEqual(lines({ clubs: [3, 0] }), [
      '3 wait, the oldest for less than a day.',
      '3 new clubs.',
    ]);
  });

  it('a quiet morning says so, and findings alone leave it quiet (ruling 1620)', () => {
    assert.equal(waitingHeadline(part({})), 'Nothing waits for a decision');
    assert.deepEqual(lines({}), ['Nothing waits.']);
    const findings = part({ dataFindings: [18] });
    assert.deepEqual([findings.count, findings.late, findings.days], [0, false, null]);
    assert.deepEqual(decisionLines(findings), ['Nothing waits.', 'Data findings to look at: 18.']);
  });

  it('a list not read is named, and "nothing waits" is said only of the others', () => {
    assert.equal(
      waitingHeadline(part({ profileClaims: null })),
      'Nothing waits in the lists that were read',
    );
    assert.deepEqual(lines({ profileClaims: null }), [
      'Nothing waits in the lists that were read.',
      'Not read: Fighter profile claims.',
    ]);
    assert.deepEqual(lines({ clubs: [1, 4], safetyReports: null, dataFindings: null }), [
      '1 waits, for 4 days.',
      '1 new club.',
      'Not read: FightBook safety reports.',
      'Data findings: not read.',
    ]);
  });

  it('findings that were not read leave the number sure: they are never in it', () => {
    assert.equal(waitingHeadline(part({ dataFindings: null })), 'Nothing waits for a decision');
    assert.deepEqual(lines({ dataFindings: null }), ['Nothing waits.', 'Data findings: not read.']);
  });

  it('a failed read is "Not read", never "Nothing waits"', () => {
    assert.equal(waitingHeadline({ read: 'failed' }), 'Not read');
    assert.deepEqual(decisionLines({ read: 'failed' }), ['Not read.']);
  });
});

describe('the email', () => {
  const run = (...args) =>
    spawnSync(process.execPath, ['.claude/skills/myclash-ops/decisions.mjs', ...args], {
      encoding: 'utf8',
    });

  it('decisions.mjs prints the section’s lines from the round’s file', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'decisions-'));
    writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify(WAITING));
    const { status, stdout } = run(dir);
    assert.equal(status, 0);
    assert.equal(stdout, `${decisionLines(waitingPart(WAITING, '')).join('\n')}\n`);
  });

  it('prints "Not read." for a file that is missing or cut, and for a missing folder', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'decisions-'));
    writeFileSync(path.join(dir, 'waiting.json'), '{"generatedAt":');
    for (const where of [dir, path.join(dir, 'gone')])
      assert.deepEqual([run(where).status, run(where).stdout], [0, 'Not read.\n']);
    assert.equal(run().status, 2);
  });

  it('only a wait of 3 days or more is a late line', () => {
    for (const late of ['4 wait, the oldest for 3 days.', '1 waits, for 12 days.'])
      assert.equal(isLateLine(late), true, late);
    for (const fine of [
      '4 wait, the oldest for 2 days.',
      '1 waits, for 1 day.',
      '3 wait, the oldest for less than a day.',
      'Nothing waits.',
      'Data findings to look at: 18.',
      'The backup is 9 days old.',
    ])
      assert.equal(isLateLine(fine), false, fine);
  });

  it('the sender colours a late line orange, in the Decisions section alone', () => {
    const late = '4 wait, the oldest for 5 days.';
    const colour = (text) =>
      renderReportHtml('MyClash ops · daily · all good', text).includes(
        `color:#a24b08;font-weight:bold;padding:2px 0">${late}`,
      );
    assert.equal(colour(`Verdict\nall good\nDecisions\n${late}`), true);
    assert.equal(colour(`Verdict\nall good\nNotes\n${late}`), false);
    const quiet = renderReportHtml('s', 'Decisions\n4 wait, the oldest for 2 days.');
    assert.equal(quiet.includes('#a24b08'), false);
  });
});

describe('the read in the run', () => {
  it('is a health read, saved as waiting.json, and becomes the snapshot’s part', () => {
    assert.equal(HEALTH_READS.includes('waiting'), true);
    const dir = mkdtempSync(path.join(tmpdir(), 'decisions-'));
    writeFileSync(path.join(dir, 'waiting.json'), JSON.stringify(WAITING));
    const files = readRunFiles(dir);
    const snapshot = snapshotOf({ ...ROUND, ...files });
    assert.equal(snapshot.waiting.count, 4);
    // The console's address is the one of the map's own box.
    const site = publicNames(TOPOLOGY, DOMAIN).find(({ box }) => box === 'web-admin').name;
    assert.equal(new URL(snapshot.waiting.rows[0].href).host, site);
    assert.match(
      snapshot.waiting.rows[0].href,
      /^https:\/\/admin\.[a-z.]+\/admin\/global-persons\//u,
    );
    assert.deepEqual(snapshotOf({ ...ROUND, 'waiting.json': undefined }).waiting, {
      read: 'failed',
    });
  });

  it('the skill tells the run to copy the lines, and that a wait is never a problem', () => {
    assert.match(SKILL, /node \.claude\/skills\/myclash-ops\/decisions\.mjs \/tmp\/myclash-ops/u);
    assert.match(SKILL, /3\. \*\*Verdict\*\*[^\n]*\n4\. \*\*Decisions\*\*/u);
    assert.match(SKILL.replace(/\s+/gu, ' '), /fails or prints nothing, write `Not read\.`/u);
    assert.match(SKILL, /somebody who waits is never a problem/iu);
  });
});
