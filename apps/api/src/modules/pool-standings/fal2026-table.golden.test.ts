/**
 * FAL 2026, from the exchanges of the bouts to the published table: score, figures and ORDER.
 *
 * `packages/rulesets/test/tf_v1.fal2026.test.ts` holds the formula (hard rule 2): it hands each
 * Fighter's four figures to `computeScore`. How exchanges are counted, and in what order Fighters are
 * ranked, could change and leave it green. Here the same published figures are fought: each Fighter gets
 * bouts whose exchanges add up to them, and the standings of the product rank them
 * (`computeStandingsRows`, what a Pool page shows).
 *
 * The exchanges are made up, the published ones are not known (O-102); the fixture is read, never
 * written. If this test fails, fix the engine.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TF_v1, TF_v1_1_0_0, TFv1DefaultConfig, type Exchange } from '@myclash/rulesets';
import { describe, expect, it } from 'vitest';
import { computeStandingsRows } from './compute-rows';
import type { CompletedBout, StandingsMember } from './pool-rows';

interface Published {
  rank: number;
  name: string;
  wins: number;
  pts_plus: number;
  pts_minus: number;
  doubles: number;
  /** The formula's, to one decimal. */
  score: number;
  /** The page's own, on the two rows where it differs: it rounded to two decimals, then to one. */
  _published_score?: number;
}

/**
 * The one pair the page has the other way round, by rank. The second's score is exactly 1.125: the page
 * put it below 1.13. Here it is rounded to 1.13, the two are level, and fewer doubles go first.
 */
const HALF = { longsword: [33, 34], sidesword: [] } as const;

const fixture = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../../packages/rulesets/test/fixtures/fal2026.json'),
    'utf8',
  ),
) as Record<'longsword' | 'sidesword', { pool_standings: Published[] }>;

const BOUTS = 5;
type Hit = Pick<
  Exchange,
  'type' | 'firstStrikerColor' | 'firstStrikeValue' | 'afterblowValue' | 'voided'
>;

const member = (id: string): StandingsMember =>
  ({
    registration_id: id,
    registrations: { id, persons: { id, given_name: '', family_name: id, clubs: null } },
  }) as unknown as StandingsMember;

/**
 * The exchanges of a Fighter, on side `mine`, that add up to the published figures: hits of 3, 2 and 1,
 * one afterblow (2 answered by 1 is 1 point, and a hit taken), the hits taken, the doubles, and one
 * voided hit that must count for nobody.
 */
function exchangesOf(row: Published, mine: (n: number) => 'red' | 'blue'): Hit[] {
  const hits: Hit[] = [];
  const add = (
    type: Hit['type'],
    by: 'me' | 'them' | null,
    first = 0,
    after = 0,
    voided = false,
  ) => {
    const side = mine(hits.length);
    const other = side === 'red' ? 'blue' : 'red';
    hits.push({
      type,
      firstStrikerColor: by === null ? null : by === 'me' ? side : other,
      firstStrikeValue: by === null ? null : first,
      afterblowValue: type === 'afterblow' ? after : null,
      voided,
    });
  };
  let points = row.pts_plus;
  let taken = row.pts_minus;
  add('afterblow', 'me', 2, 1);
  points -= 1;
  taken -= 1;
  for (let value = 3; points > 0; value = value === 1 ? 3 : value - 1) {
    const worth = Math.min(value, points);
    add('clean', 'me', worth);
    points -= worth;
  }
  for (; taken > 0; taken -= 1) add('clean', 'them', 1);
  for (let n = 0; n < row.doubles; n += 1) add('double', null);
  add('clean', 'me', 3, 0, true);
  return hits;
}

/** Each Fighter's five bouts, against five partners of their own who are ranked with everybody. */
function fight(rows: Published[]) {
  const members: StandingsMember[] = [];
  const completedMatches: CompletedBout[] = [];
  const exchangesByMatch = new Map<string, Exchange[]>();
  for (const row of rows) {
    // Red in one bout, blue in the next: a count that knows one side only goes wrong.
    const colour = (bout: number) => (bout % 2 === 0 ? 'red' : 'blue');
    const hits = exchangesOf(row, (n) => colour(n % BOUTS));
    members.push(member(row.name));
    for (let bout = 0; bout < BOUTS; bout += 1) {
      const partner = `partner ${bout} of ${row.name}`;
      const id = `${row.name}/${bout}`;
      members.push(member(partner));
      completedMatches.push({
        id,
        red_registration_id: colour(bout) === 'red' ? row.name : partner,
        blue_registration_id: colour(bout) === 'red' ? partner : row.name,
        red_score: 0,
        blue_score: 0,
        winner_registration_id: bout < row.wins ? row.name : partner,
        end_reason: 'points',
      });
      exchangesByMatch.set(
        id,
        hits
          .filter((_, n) => n % BOUTS === bout)
          .map((hit, n) => ({ ...hit, id: `${id}/${n}`, sequence: n + 1 }) as unknown as Exchange),
      );
    }
  }
  return { members, completedMatches, exchangesByMatch };
}

describe.each([TF_v1, TF_v1_1_0_0])('FAL 2026 fought under TF_v1 $version', (ruleset) => {
  describe.each(['longsword', 'sidesword'] as const)('%s', (weapon) => {
    const published = fixture[weapon].pool_standings;
    const names = new Set(published.map((row) => row.name));
    const table = computeStandingsRows({
      // Handed over upside down: the order must come from the ranking, not from the input.
      ...fight([...published].reverse()),
      columns: ruleset.standingsColumns,
      rankingChain: ruleset.rankingChain,
      status: 'completed',
      forfeitCountByReg: new Map(),
      ruleset,
      runtimeConfig: TFv1DefaultConfig,
      afterblowMode: 'deductive',
      duels: false,
    }).filter((row) => names.has(row.entrantId));

    it('gives every Fighter the published figures and score', () => {
      const figures = table.map(({ entrantId, stats }) => ({
        name: entrantId,
        wins: stats['W'],
        pts_plus: stats['hitsGiven'],
        pts_minus: stats['hitsReceived'],
        doubles: stats['doubles'],
        score: Math.round(Number(stats['score']) * 10) / 10,
      }));
      const byName = <T extends { name: string }>(rows: T[]) =>
        [...rows].sort((a, b) => (a.name < b.name ? -1 : 1));
      expect(byName(figures)).toEqual(
        byName(
          published.map((row) => ({
            name: row.name,
            wins: row.wins,
            pts_plus: row.pts_plus,
            pts_minus: row.pts_minus,
            doubles: row.doubles,
            score: row._published_score ?? row.score,
          })),
        ),
      );
    });

    it('ranks them in the published order', () => {
      const [first, second] = HALF[weapon];
      const place = (rank: number) => (rank === first ? second : rank === second ? first : rank);
      expect(table.map((row) => row.entrantId)).toEqual(
        [...published].sort((a, b) => place(a.rank)! - place(b.rank)!).map((row) => row.name),
      );
    });
  });
});
