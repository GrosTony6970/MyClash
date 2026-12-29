/**
 * Pools of different sizes (`comparePerBout`): Anna won her 5 bouts in a Pool of 6, Ben his 4 in a
 * Pool of 5. By the totals Anna leads; per bout they are level, and the next key parts them.
 */
import { describe, expect, it } from 'vitest';
import {
  createFormulaRuleset,
  DEFAULT_FORMULA_CONSTANTS,
  Generic_PointsCap,
  TF_v1,
  Wessex_League,
  Wessex_League_Wins,
  type Ruleset,
} from '@myclash/rulesets';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { formulaInWords, poolRanking } from './per-bout';
import { PoolStandingsService } from './pool-standings.service';

/** A club formula: 3 points a win, then the wins. */
const CLUB: Ruleset = createFormulaRuleset(
  'custom_club',
  '1.0.0',
  'House',
  {
    scoreFormula: {
      type: 'binop',
      op: '*',
      left: { type: 'var', name: 'victories' },
      right: { type: 'literal', value: 3 },
    },
    constants: DEFAULT_FORMULA_CONSTANTS,
    tiebreakers: [{ variable: 'victories', direction: 'desc' }],
  },
  '2026-10',
);

const ON = { comparePerBout: true };
const keys = (list: ReadonlyArray<{ key: string }>) => list.map(({ key }) => key);

describe('poolRanking', () => {
  it.each([
    ['nothing stored', {}],
    ['a switch off', { comparePerBout: false }],
    ['no settings', null],
  ])("answers the ruleset's own columns and chain with %s", (_what, config) => {
    const { columns, rankingChain, perBout } = poolRanking(Wessex_League, config);
    expect(columns).toBe(Wessex_League.standingsColumns);
    expect(rankingChain).toBe(Wessex_League.rankingChain);
    expect(perBout).toBe(false);
  });

  it('keeps the chain of a ruleset led by its score, which then shows its decimals', () => {
    const { columns, rankingChain, perBout } = poolRanking(Wessex_League, ON);
    expect(perBout).toBe(true);
    expect(rankingChain).toEqual(Wessex_League.rankingChain);
    expect(columns[0]).toEqual({ ...Wessex_League.standingsColumns[0], decimals: 4 });
    expect(columns.slice(1)).toEqual(Wessex_League.standingsColumns.slice(1));
  });

  it('leads a ruleset ranked by the wins with a column of its own, the plain wins out', () => {
    const { columns, rankingChain } = poolRanking(Generic_PointsCap, ON);
    expect(columns[0]).toEqual({
      key: 'winsPerBout',
      label: 'Wins per bout',
      type: 'number',
      sortDesc: true,
      decimals: 4,
    });
    expect(columns.slice(1)).toEqual(Generic_PointsCap.standingsColumns);
    expect(rankingChain.map((r) => `${r.key} ${r.direction}`)).toEqual([
      'winsPerBout desc',
      'diff desc',
      'ptsScored desc',
    ]);
  });

  it('ignores a switch stored on TF_v1, which has none', () => {
    expect(poolRanking(TF_v1, ON)).toEqual({
      columns: TF_v1.standingsColumns,
      rankingChain: TF_v1.rankingChain,
      perBout: false,
    });
  });
});

describe('formulaInWords', () => {
  it('says the division, and only with the switch on', () => {
    expect(formulaInWords(Wessex_League_Wins, false)).toBe('score = wins');
    expect(formulaInWords(Wessex_League, true)).toBe('score = (3 × wins + draws) / bouts');
    const own = CLUB.metadata!.scoreFormula!;
    expect(formulaInWords(CLUB, true)).toBe(`(${own}) / bouts`);
    expect(formulaInWords(Generic_PointsCap, true)).toBeNull();
  });
});

/** A bout red won; `over` for one that ended another way. */
let made = 0;
function won(pool: string, red: string, blue: string, over: SupabaseRow = {}): SupabaseRow {
  made += 1;
  return {
    ...{ id: `m-${made}`, phase_id: 'ph-1', pool_id: pool, status: 'completed' },
    ...{ red_registration_id: red, blue_registration_id: blue, red_team_id: null },
    ...{ blue_team_id: null, red_score: 5, blue_score: 2, winner_registration_id: red },
    ...{ winner_team_id: null, end_reason: null, rounds_json: null, current_round: 1 },
    ...over,
  };
}
const pool = (id: string, seats: string[]): SupabaseRow => ({
  id,
  name: id,
  tier: null,
  phase_id: 'ph-1',
  sort_order: 0,
  pool_members: seats.map((seat) => ({
    registration_id: seat,
    team_id: null,
    registrations: {
      id: seat,
      persons: { id: `p-${seat}`, given_name: seat, family_name: '', clubs: null },
    },
    teams: null,
  })),
});

/** Anna's Pool of 6 and Ben's of 5; `idle` was in Ben's and fought nothing yet. */
const BOUTS = [
  ...['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => won('pool-a', 'anna', id)),
  // Ben's last win is a forfeit, on the lower score.
  ...['b1', 'b2', 'b3'].map((id) => won('pool-b', 'ben', id)),
  won('pool-b', 'ben', 'b4', { red_score: 0, blue_score: 1, end_reason: 'forfeit' }),
  // Two of Ben's opponents drew with each other.
  won('pool-b', 'b1', 'b2', { red_score: 3, blue_score: 3, winner_registration_id: null }),
];

async function overall(ruleset: Ruleset, settings: object) {
  const supabase = mockSupabase({
    tournaments: {
      rows: [
        {
          id: 't-1',
          ruleset_code: ruleset.code,
          ruleset_version: ruleset.version,
          ruleset_config: settings,
          scoring_config_json: null,
          ruleset_content_hash: null,
        },
      ],
    },
    phases: {
      rows: [{ id: 'ph-1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null }],
    },
    pools: {
      rows: [
        pool('pool-a', ['anna', 'a1', 'a2', 'a3', 'a4', 'a5']),
        pool('pool-b', ['ben', 'b1', 'b2', 'b3', 'b4', 'idle']),
      ],
    },
    matches: { rows: BOUTS },
    exchanges: {
      rows: [
        // Anna struck once: what parts her from Ben on the hit difference.
        {
          ...{ id: 'x-1', match_id: BOUTS[0]!['id'], type: 'clean', voided: false },
          ...{ first_striker_color: 'red', first_strike_value: 2, afterblow_value: null },
        },
      ],
    },
    match_forfeits: { rows: [] },
  });
  const service = new PoolStandingsService(
    supabase as never,
    { resolve: async () => ruleset } as never,
  );
  const table = await service.getPoolStandings('t-1', 'overall', 1);
  if (!('rows' in table)) throw new Error('no overall table');
  return { table, of: (id: string) => table.rows.find((row) => row.entrantId === id)! };
}

interface Story {
  ruleset: Ruleset;
  /** The leading column, the switch off then on, and the next key of the chain with it on. */
  offKey: string;
  onKey: string;
  next: string;
  /** What Anna and Ben show in it: with the switch off, then both with it on. */
  anna: number;
  ben: number;
  each: number;
}
const BY_SCORE = { offKey: 'score', onKey: 'score', anna: 15, ben: 12, each: 3 };
const STORIES: Array<[string, Story]> = [
  ['Wessex League', { ruleset: Wessex_League, ...BY_SCORE, next: 'hitDiff' }],
  [
    'Wins only',
    {
      ...{ ruleset: Generic_PointsCap, offKey: 'W', onKey: 'winsPerBout', next: 'diff' },
      ...{ anna: 5, ben: 4, each: 1 },
    },
  ],
  ['a club formula', { ruleset: CLUB, ...BY_SCORE, next: 'W' }],
];

describe.each(STORIES)('two Pools of different sizes on %s', (_name, story) => {
  const { ruleset, offKey, onKey, next, anna, ben, each } = story;

  it('off: the bigger Pool leads, on the first key', async () => {
    const { of, table } = await overall(ruleset, {});
    expect([of('anna').stats[offKey], of('ben').stats[offKey]]).toEqual([anna, ben]);
    expect([of('anna').rank, of('ben').rank]).toEqual([1, 2]);
    expect(of('ben').decidingTiebreak?.key).toBe(offKey);
    expect(keys(table.columns)).toEqual(keys(ruleset.standingsColumns));
  });

  it('on: both show the same number, and the next key of the chain parts them', async () => {
    const { of, table } = await overall(ruleset, ON);
    expect([of('anna').stats[onKey], of('ben').stats[onKey]]).toEqual([each, each]);
    expect([of('anna').rank, of('ben').rank]).toEqual([1, 2]);
    expect(of('ben').decidingTiebreak?.key).toBe(next);
    expect(table.columns[0]).toMatchObject({ key: onKey, decimals: 4 });
  });

  it('on: who has finished no bout shows 0, below every fighter who won one', async () => {
    const { of } = await overall(ruleset, ON);
    expect(of('idle').stats[onKey]).toBe(0);
    expect(of('idle').rank).toBeGreaterThan(2);
  });
});

it('on: a drawn bout is a finished one', async () => {
  const { of } = await overall(Wessex_League, ON);
  // Lost to Ben, drew with b2: 1 point in 2 bouts.
  expect(of('b1').stats).toMatchObject({ score: 0.5, L: 1, D: 1 });
});

it('on: the page says the formula is divided', async () => {
  const { table } = await overall(Wessex_League, ON);
  expect(table.ruleset.scoreFormula).toBe('score = (3 × wins + draws) / bouts');
});
