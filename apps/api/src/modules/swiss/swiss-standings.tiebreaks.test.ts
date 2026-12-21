/**
 * The tiebreaks that count something of the fighter alone (ruling 1071): each one an organiser may
 * choose separates two fighters who are level, whatever columns the ruleset shows.
 */
import { describe, expect, it } from 'vitest';

import { swissConfig } from './swiss.fixtures';
import { bout, build, points, standingsEntrant } from './swiss-standings.fixtures';

describe('SwissStandingsService — the tiebreaks an organiser chooses', () => {
  it('"Ruleset chain" stands for the ruleset\'s keys: it is no number of a fighter', async () => {
    const { rows, tiebreakChain } = await build().service.getSwissStandings('t1');
    expect(tiebreakChain).toContain('rulesetChain');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(Object.keys(row.stats)).not.toContain('rulesetChain');
  });

  // Two bouts at once: r1 and r2 are level on 3 points, and only the named number separates them.
  // The ruleset here (a points cap) has no column of doubles nor of hits received.
  it.each([
    // r1: three draws. r2: one win, two losses.
    [
      'wins',
      [
        ['r1', 'r3', null],
        ['r1', 'r4', null],
        ['r1', 'r5', null],
        ['r2', 'r3', 'r2'],
        ['r2', 'r4', 'r4'],
        ['r2', 'r5', 'r5'],
      ],
      [],
      { r1: 0, r2: 1 },
    ],
    // One win each; r1 had two doubles, r2 none.
    [
      'doubles',
      [
        ['r1', 'r3', 'r1'],
        ['r2', 'r4', 'r2'],
      ],
      [
        { match: 'm1', type: 'double' },
        { match: 'm1', type: 'double' },
      ],
      { r1: 2, r2: 0 },
    ],
    // One win each; r1 was hit once, r2 never.
    [
      'hitsReceived',
      [
        ['r1', 'r3', 'r1'],
        ['r2', 'r4', 'r2'],
      ],
      [{ match: 'm1', type: 'clean', striker: 'blue' }],
      { r1: 1, r2: 0 },
    ],
  ] as const)('the tiebreak "%s" counts, and ranks', async (key, bouts, hits, counted) => {
    const { service } = build({
      phases: {
        rows: [
          {
            id: 'p1',
            type: 'swiss',
            tournament_id: 't1',
            config_json: { ...swissConfig(), tiebreakChain: [key] },
          },
        ],
      },
      swiss_entrants: {
        rows: ['Ada', 'Grace', 'Alan', 'Edsger', 'Kurt'].map((name, n) =>
          standingsEntrant(`r${n + 1}`, name),
        ),
      },
      matches: {
        rows: bouts.map(([red, blue, winner], n) =>
          bout(`m${n + 1}`, 'sr1', red, blue, { winner_registration_id: winner, blue_score: 5 }),
        ),
      },
      exchanges: {
        rows: hits.map((hit, n) => ({
          id: `x${n}`,
          match_id: hit.match,
          type: hit.type,
          first_striker_color: 'striker' in hit ? hit.striker : null,
          first_strike_value: 1,
          afterblow_value: null,
          voided: false,
          sequence: n + 1,
        })),
      },
    });

    const { rows, columns } = await service.getSwissStandings('t1');

    const both = rows.filter((row) => ['r1', 'r2'].includes(row.entrantId));
    expect(points(both)).toEqual({ r1: 3, r2: 3 });
    expect(Object.fromEntries(both.map((row) => [row.entrantId, row.stats[key]]))).toEqual(counted);
    // Ada comes before Grace by name: only the tiebreak puts Grace first.
    expect(both.map((row) => row.entrantId)).toEqual(['r2', 'r1']);
    // In one column of the table: the wins in the one every ruleset has.
    const keys = columns.map((column) => column.key);
    expect(keys.filter((k) => k === key || (key === 'wins' && k === 'W'))).toHaveLength(1);
  });
});
