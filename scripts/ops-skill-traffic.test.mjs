/**
 * How busy MyClash was, for the ops email and the dashboard (ops dashboard spec, slice 8, rulings
 * 1633-1640): the figures, every sentence, and when a strain is a problem of the run.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  trafficPart,
  trafficProblems,
  trafficWords,
} from '../.claude/skills/myclash-ops/dashboard-traffic.mjs';
import {
  PEAK,
  STRAIN,
  calmAnswer,
  hourAgo,
  sitesOf,
  trafficAnswer,
} from './lib/ops-traffic-fixture.mjs';

const SKILL = '.claude/skills/myclash-ops';
const words = (answer) => trafficWords(trafficPart(answer));
const strain = (more) => ({ ...STRAIN, ...more });

describe('the figures', () => {
  it('are the last 7 days by hour, one line per day, and the sites', () => {
    const part = trafficPart(trafficAnswer());
    assert.equal(part.hours.length, 168);
    assert.deepEqual([part.hours[0].hour, part.hours.at(-1).hour], [hourAgo(167), hourAgo(0)]);
    assert.deepEqual(part.peak, {
      hour: PEAK,
      read: 60,
      marked: 0,
      requests: 9000,
      slowPercent: 5,
      errors: 3,
      cpu: 91,
      memory: 58,
      strained: true,
    });
    assert.equal(part.hours.filter((row) => row.strained).length, 1);
    // 167 hours of 600 and one of 9,000: two thirds on the public site.
    assert.deepEqual(part.sites.slice(0, 3), [
      { site: 'Public site', requests: 72_800, slowPercent: 0.6, errors: 3 },
      { site: 'API', requests: 36_400, slowPercent: 0, errors: 0 },
      { site: 'Admin', requests: 0, slowPercent: null, errors: 0 },
    ]);
    assert.deepEqual(
      part.days.map((day) => [day.day, day.peakRequests, day.slowPercent, day.strained]),
      [
        ['2026-11-14', 4100, 0.1, 0],
        ['2026-12-18', 900, 0.1, 0],
        ['2026-12-19', 9000, 1, 12],
        ['2026-12-20', 600, 0, 0],
      ],
    );
  });

  it('an hour with no minute read has no requests, never 0', () => {
    for (const change of [{ read: 0 }, { sites: null }]) {
      const part = trafficPart(calmAnswer((a) => Object.assign(a.hours.at(-1), change)));
      assert.deepEqual([part.hours.at(-1).requests, part.hours.at(-1).errors], [null, null]);
    }
  });

  it('a strain over midnight marks both hours, and both days', () => {
    const late = strain({ from: '2026-12-19T22:50:00.000Z', to: '2026-12-19T23:05:00.000Z' });
    const part = trafficPart(trafficAnswer((a) => (a.strains = [late])));
    assert.equal(part.hours.filter((row) => row.strained).length, 2);
    // 22:50 to 23:05 UTC is 23:50 to 00:05 in Paris: neither day "coped".
    assert.deepEqual(
      part.days.map((day) => day.strained),
      [0, 0, 10, 5],
    );
  });

  it('a strain that ends at midnight is not the next day’s, and calm minutes in it are not strained', () => {
    const evening = strain({
      from: '2026-12-19T22:00:00.000Z',
      to: '2026-12-19T23:00:00.000Z',
      minutes: 35,
    });
    const part = trafficPart(trafficAnswer((a) => (a.strains = [evening])));
    assert.deepEqual(
      part.days.map((day) => day.strained),
      [0, 0, 35, 0],
    );
  });

  it('the share of slow answers is of the reads, not of the uploads too', () => {
    const part = trafficPart(
      calmAnswer((a) => {
        a.hours.at(-1).sites = sitesOf(0);
        a.hours.at(-1).sites.api = { requests: 1000, gets: 100, slow: 10, errors: 0 };
      }),
    );
    assert.equal(part.hours.at(-1).slowPercent, 10);
  });

  it('a day whose requests were never read has no counts, never 0', () => {
    const part = trafficPart(
      calmAnswer((a) => Object.assign(a.days[1], { read: 0, peakHour: null })),
    );
    const { requests, errors, peakRequests, slowPercent, cpu } = part.days[1];
    assert.deepEqual([requests, errors, peakRequests, cpu], [null, null, null, 15]);
    assert.equal(slowPercent, 0.1);
  });

  it('nothing read is `failed`', () => {
    for (const answer of [null, {}, [], { read: 'failed', generatedAt: '2026-12-20T05:05:00Z' }])
      assert.deepEqual(trafficPart(answer), { read: 'failed' });
  });
});

describe('the page’s sentences', () => {
  it('say the busiest hour, and the strain with its reason', () => {
    assert.deepEqual(words(trafficAnswer()), {
      lead: 'Busiest hour: Saturday at 10:00, 9\u202f000 requests.',
      tone: 'warn',
      verdict: 'Strained for 12 minutes, Saturday at 10:21: the processor stayed above 85 %.',
      since: '',
      nearest: '',
    });
  });

  it('judge the whole week: a strain outside the busiest hour is no "coped"', () => {
    const tuesday = strain({
      from: '2026-12-15T13:05:00.000Z',
      to: '2026-12-15T13:30:00.000Z',
      minutes: 25,
      reasons: ['slow', 'errors'],
    });
    const { tone, verdict } = words(trafficAnswer((a) => a.strains.unshift(tuesday)));
    assert.equal(tone, 'warn');
    assert.equal(
      verdict,
      'Strained for 25 minutes, Tuesday at 14:05: more than 5 % of the answers took over a second, and more than 2 % of the requests ended in a server error. 1 other strain in these 7 days.',
    );
    // The longest is said, whichever came first.
    const after = strain({ from: hourAgo(2), to: hourAgo(1), minutes: 60, reasons: ['memory'] });
    assert.match(
      words(trafficAnswer((a) => a.strains.push(after))).verdict,
      /^Strained for 60 minutes, Sunday at 04:00: the memory/u,
    );
    const old = strain({ from: '2026-12-01T13:05:00.000Z', to: '2026-12-01T13:30:00.000Z' });
    assert.equal(words(calmAnswer((a) => (a.strains = [old]))).verdict, 'The server coped.');
  });

  it('never say "coped" of a week nobody looked at', () => {
    assert.deepEqual(
      [words(calmAnswer()).tone, words(calmAnswer()).verdict],
      ['ok', 'The server coped.'],
    );
    const blind = words(calmAnswer((a) => a.hours.forEach((row) => (row.cpu = null))));
    assert.deepEqual(
      [blind.tone, blind.verdict],
      ['neutral', 'Not known: the load of the server was not read.'],
    );
    // Read for 40 hours of the week; and for each of the 20 hours since it began to count.
    const some = words(calmAnswer((a) => (a.hours = a.hours.slice(-40))));
    assert.deepEqual(
      [some.tone, some.verdict],
      ['neutral', 'No strain in the 40 hours that were read, of 168.'],
    );
    const young = (n) =>
      words(
        calmAnswer((a) => {
          a.since = hourAgo(19);
          a.hours = a.hours.slice(-n);
        }),
      ).tone;
    assert.deepEqual([young(20), young(18), young(17)], ['ok', 'ok', 'neutral']);
    const first = words(calmAnswer((a) => (a.hours = [])));
    assert.equal(first.lead, 'No request was counted yet.');
  });

  it('say since when it counts, in the first week only', () => {
    const since = (time) => words(calmAnswer((a) => (a.since = time))).since;
    assert.equal(since('2026-12-18T17:00:00.000Z'), 'Counting since Friday, 18 Dec, 18:00.');
    assert.equal(since('2026-12-13T05:00:00.000Z'), '');
  });

  it('name a container at its own limit, above 85 %', () => {
    const near = (percent) =>
      words(
        calmAnswer((a) => {
          a.hours.at(-1).nearest = { service: 'web-public', percent, processors: 1 };
        }),
      ).nearest;
    assert.equal(near(85), '');
    assert.equal(
      near(96),
      'The public site used 96 % of the 1 processor it may use for 10 minutes, Sunday after 06:00. A bigger server alone would not help it.',
    );
  });

  it('count requests, never people', () => {
    const all = JSON.stringify([words(trafficAnswer()), trafficPart(trafficAnswer())]);
    assert.doesNotMatch(all, /visitor|reader|people|person|audience/iu);
  });
});

describe('the email', () => {
  const said = (answer, options) => trafficProblems(trafficPart(answer), options);
  const LINE =
    'The server was strained from 19 Dec, 10:21 (Paris) until 10:33, and it is over: the processor stayed above 85 %. In the hour of 10:00: 9\u202f000 requests, processor 91 %, memory 58 %, slow answers 5 %, errors 3.';

  it('says a strain he was not told of, once', () => {
    assert.deepEqual(said(trafficAnswer()), [LINE]);
    const told = trafficAnswer((a) => (a.strains[0].told = true));
    assert.deepEqual([said(told), said(told, { woken: true })], [[], [LINE]]);
    assert.deepEqual(said(calmAnswer()), []);
  });

  it('is silent about one that is older than 26 hours', () => {
    const at = (time) =>
      said(trafficAnswer((a) => (a.strains = [strain({ from: time, to: time })]))).length;
    assert.deepEqual([at('2026-12-19T03:04:00.000Z'), at('2026-12-19T03:06:00.000Z')], [0, 1]);
  });

  it('says that it still goes on', () => {
    const now = trafficAnswer(
      (a) =>
        (a.strains = [
          strain({ from: '2026-12-20T04:50:00.000Z', to: '2026-12-20T05:04:00.000Z' }),
        ]),
    );
    assert.match(said(now, { woken: true })[0], /05:50 \(Paris\) and it still goes on: the pro/u);
  });

  it('a run woken for a strain says one line of the strains he knows, and all the others', () => {
    const earlier = strain({ from: '2026-12-19T07:00:00.000Z', to: '2026-12-19T07:20:00.000Z' });
    const both = (told) =>
      said(
        trafficAnswer((a) => (a.strains = [{ ...earlier, told }, strain({ told: true })])),
        { woken: true },
      ).length;
    assert.deepEqual([both(true), both(false)], [1, 2]);
  });

  it('a run woken for a strain it cannot read, or find, says so', () => {
    assert.deepEqual(said(null, { woken: true }), [
      'The server was strained, and this run could not read how.',
    ]);
    assert.deepEqual(said(null), []);
    assert.deepEqual(said(calmAnswer(), { woken: true }), [
      'The server was strained a few minutes ago, and this run found no trace of it.',
    ]);
  });

  it('says a figure that was not read', () => {
    const blind = trafficAnswer((a) =>
      Object.assign(
        a.hours.find((row) => row.hour === PEAK),
        { sites: null, memory: null },
      ),
    );
    assert.match(said(blind)[0], /: not read, processor 91 %, memory not read, slow answers not/u);
  });
});

describe('traffic-lines.mjs', () => {
  const run = (answer, ...args) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'lines-'));
    if (answer) writeFileSync(path.join(dir, 'traffic.json'), JSON.stringify(answer));
    const { status, stdout } = spawnSync(
      process.execPath,
      [`${SKILL}/traffic-lines.mjs`, dir, ...args],
      {
        encoding: 'utf8',
      },
    );
    return [status, stdout.trim()];
  };

  it('prints a problem and exits 3, or `none` and exits 0', () => {
    const [status, line] = run(trafficAnswer());
    assert.equal(status, 3);
    assert.match(line, /^problem: The server was strained from 19 Dec, 10:21/u);
    assert.deepEqual(run(calmAnswer()), [0, 'none']);
    assert.deepEqual(run(null), [0, 'none']);
    assert.equal(run(null, 'traffic')[0], 3);
    assert.equal(run(null, 'other')[0], 2);
  });

  it('is what the skill tells the run to do, with the worker’s own word', () => {
    const skill = readFileSync(`${SKILL}/SKILL.md`, 'utf8');
    assert.ok(
      skill.includes('node .claude/skills/myclash-ops/traffic-lines.mjs /tmp/myclash-ops\n'),
    );
    assert.ok(skill.includes('… traffic-lines.mjs /tmp/myclash-ops traffic`'));
    const watch = readFileSync('apps/api/src/workers/traffic-watch.ts', 'utf8');
    const [, text] = /TRAFFIC_WAKE_TEXT = '([^']+)'/u.exec(watch);
    assert.equal(text, 'alert traffic');
    assert.ok(skill.replace(/\s+/gu, ' ').includes('(`alert traffic`)'));
    assert.match(skill, /`traffic` \(how busy/u);
  });
});
