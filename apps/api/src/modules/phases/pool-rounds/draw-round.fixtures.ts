/**
 * The draw's world (`draw-round.service.ts`; S2 part 2, Task 11), shared by its test files: round 1
 * over, Ann, Ben, Cleo and Dan best first in Pool 1; round 2 prepared as Pool 2. Each test file
 * mocks the message at the draw (`pool-round-notice.ts`) itself: a mock is the file's.
 */
import { ConflictException } from '@nestjs/common';
import { expect, vi } from 'vitest';
import {
  mockSupabase,
  type ChainResult,
  type SupabaseRow,
} from '../../../common/testing/supabase-chain';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { DrawRoundService } from './draw-round.service';
import type { RoundWrites } from './plan-round-writes';

export const T = 't-1';
export const FIELD = ['ann', 'ben', 'cleo', 'dan'];
export const format = (goOn: number, tiers: { lower: number | null } | null = null) => ({
  poolRounds: 2,
  cuts: [{ goOn, by: 'overall', tiers: tiers && { ...tiers, back: { way: 'places' } } }],
  ranking: 'last-round',
});
export const DRAWN_AT = '2026-12-19T13:00:00Z';
export const ASK = { how: 'balanced' as const, keepMetApart: true, keepClubsApart: false };

export interface World {
  goOn?: number;
  roundOver?: boolean;
  level?: boolean;
  round2?: { drawn_at: string | null } | null;
  /** What each send of the write answers, in order: a word, or a whole answer (a fault). */
  answers?: Array<string | ChainResult>;
  out?: string[];
  /** Round 2 prepared as two Pools, Pool 2 and Pool 3, each one bout with nobody. */
  twoPrepared?: boolean;
  /** S2 part 3: the cut after round 1 has levels, its Lower number (null: everyone else). */
  tiers?: { lower: number | null };
  /** Round 2's prepared Pools instead of Pool 2 (and Pool 3). */
  prepared?: SupabaseRow[];
  /** Those level with the one above them in the ranking after round 1. */
  levels?: string[];
  /** A team Tournament: Ann, Ben, Cleo and Dan are teams (ruling 1427). */
  kind?: 'team';
  /** Round 2's stored draw, for a draw again (ruling 1436). */
  stored?: Record<string, unknown>;
}

/** A prepared Pool of round 2: one bout with nobody, its level. */
export const preparedPool = (n: number, tier: string | null) => ({
  id: `pool-${n}`,
  phase_id: 'r2',
  sort_order: n - 1,
  name: `Pool ${n}`,
  tier,
  matches: [{ id: `b${n}`, match_number_label: `L1-P${n}-M1` }],
});

export const pool3 = (w: World) =>
  w.twoPrepared
    ? [
        {
          id: 'pool-3',
          phase_id: 'r2',
          sort_order: 2,
          name: 'Pool 3',
          matches: [{ id: 'b2', match_number_label: 'L1-P3-M1' }],
        },
      ]
    : [];

/** The Tournament, its format as `w` asks. */
export const tournamentRow = (w: World) => ({
  id: T,
  format_json: format(w.goOn ?? 2, w.tiers ?? null),
  entrant_kind: w.kind ?? 'individual',
  events: { organization_id: 'org-1' },
});

/** Round 1, and round 2 as `w` asks, with the draw it stored. */
function phaseRows(w: World): SupabaseRow[] {
  const round2 = w.round2 === undefined ? { drawn_at: null } : w.round2;
  const r1 = {
    id: 'r1',
    tournament_id: T,
    type: 'pool',
    round: 1,
    drawn_at: null,
    config_json: {},
  };
  if (!round2) return [r1];
  const config_json = w.stored ? { draw: w.stored } : {};
  return [r1, { id: 'r2', tournament_id: T, type: 'pool', round: 2, config_json, ...round2 }];
}

/** Ann, Ben, Cleo and Dan, those in `w.out` withdrawn. */
function entrantRows(w: World): SupabaseRow[] {
  const out = w.out ?? [];
  return FIELD.map((id) => ({
    id,
    tournament_id: T,
    status: out.includes(id) ? 'withdrawn' : 'registered',
    out_status: out.includes(id) ? 'withdrawn' : null,
    out_since: out.includes(id) ? DRAWN_AT : null,
    persons: { club_id: null },
  }));
}

/** Round 1 (Pool 1, Ann v Ben fought) and round 2 as `w` asks, its Pool 2 one bout with nobody. */
export function tables(w: World): Record<string, { rows: SupabaseRow[] }> {
  return {
    tournaments: { rows: [tournamentRow(w)] },
    phases: { rows: phaseRows(w) },
    // The four entrants as Registrations, or as teams in a team Tournament (ruling 1427).
    [w.kind === 'team' ? 'teams' : 'registrations']: { rows: entrantRows(w) },
    pools: {
      rows: [
        { id: 'pool-1', phase_id: 'r1', sort_order: 0, name: 'Pool 1', matches: [] },
        ...(w.prepared ?? [
          {
            id: 'pool-2',
            phase_id: 'r2',
            sort_order: 1,
            name: 'Pool 2',
            matches: [{ id: 'b1', match_number_label: 'L1-P2-M1' }],
          },
          ...pool3(w),
        ]),
      ],
    },
    matches: {
      rows: [
        w.kind === 'team'
          ? { id: 'm1', phase_id: 'r1', red_team_id: 'ann', blue_team_id: 'ben' }
          : { id: 'm1', phase_id: 'r1', red_registration_id: 'ann', blue_registration_id: 'ben' },
        { id: 'b1', phase_id: 'r2', status: 'scheduled' },
      ],
    },
    audit_log: { rows: [] },
  };
}

/** The ranking after round 1, Ben and Cleo level when `w.level`. */
export function rankingOf(w: World): RankingAfter {
  const after = oneRoundAfter(FIELD, [{ poolId: 'pool-1', ids: FIELD }]);
  return {
    ...after,
    roundOver: w.roundOver ?? true,
    rows: after.rows.map((row) => ({
      ...row,
      levelWithAbove:
        (Boolean(w.level) && row.entrantId === 'cleo') || (w.levels ?? []).includes(row.entrantId),
    })),
  };
}

export function world(w: World = {}) {
  const writes: Array<{
    writes: RoundWrites;
    draw: Record<string, unknown> | null;
    seen: unknown;
  }> = [];
  const answers = [...(w.answers ?? ['done'])];
  const supabase = mockSupabase(tables(w), {
    stamp_match_rules: () => ({ data: 'copy-1', error: null }),
    write_pool_round: (args) => {
      writes.push({
        writes: args['p_writes'] as RoundWrites,
        draw: args['p_draw'] as Record<string, unknown> | null,
        seen: args['p_seen_drawn_at'],
      });
      const answer = answers.shift() ?? 'done';
      return typeof answer === 'string' ? { data: answer, error: null } : answer;
    },
  });
  const ranking = rankingOf(w);
  const prepare = { prepareRound: vi.fn(async () => ({ phaseId: 'r2', pools: 1, fighters: 2 })) };
  const frozen = {
    pendingEditsOf: vi.fn(async () => [{ id: 'req-1', requested_by_user_id: 'u-9' }]),
    recordDeletedWithBouts: vi.fn(async () => undefined),
  };
  const service = new DrawRoundService(
    supabase as never,
    { rankingAfter: vi.fn(async () => ranking) } as never,
    prepare as never,
    { assertOrgRole: vi.fn(async () => undefined) } as never,
    frozen as never,
    { sendImmediateBulk: vi.fn() } as never,
  );
  return { service, writes, prepare, frozen, supabase };
}

export const codeOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as { code: string; ties?: unknown };
};
