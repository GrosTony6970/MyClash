/**
 * One Tournament read by a pool round's check and written by its write (`round-checks.ts`; slice
 * S7): the same tables for both, so a test compares what the check says with what the write sends.
 * Round 1 is over, its entrants `e-01`, `e-02`, … best first in Pools 1 to 4. Made-up entrants.
 */
import { ForbiddenException, HttpException } from '@nestjs/common';
import { expect, vi } from 'vitest';
import { bergerSchedule } from '@myclash/rules/scheduling';
import type { PoolTier } from '@myclash/types/tournament-format';
import { mockSupabase, type SupabaseRow } from '../../../common/testing/supabase-chain';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { oneRoundAfter } from '../ranking-after.fixtures';
import { DrawRoundService } from './draw-round.service';
import { PrepareRoundService } from './prepare-round.service';
import type { RoundWrites } from './plan-round-writes';
import { sameDrawnAt } from './round-checks';

export const T = 't-1';

/** A Pool of a later round: its bouts as `bergerSchedule` labels them, the first `placed` placed. */
export interface PoolSeed {
  number: number;
  size: number;
  /** Renamed on the Pools page; left out: "Pool 5". */
  name?: string;
  tier?: PoolTier;
  placed?: number;
}

export interface CheckWorld {
  entrants: number;
  kind?: 'team';
  /** The cuts of the format, as it stores them: as many rounds as cuts, and one. */
  cuts: unknown[];
  /** Entrants out of the Tournament since round 1. */
  out?: string[];
  /** Round 2, prepared or drawn; left out: missing. */
  round2?: { pools: PoolSeed[]; drawnAt?: string; stored?: Record<string, unknown> };
  /** Round 3, prepared, or drawn at `round3DrawnAt`. */
  round3?: PoolSeed[];
  round3DrawnAt?: string;
  /** Registered since round 1: in no Pool of it, so not in its ranking. */
  late?: string[];
  /** Those level with the one above them in the ranking after round 1. */
  level?: string[];
  /** Entrants whose name is not the one their id gives them (`nameOf`). */
  names?: Record<string, string>;
  /** Round 1 still has a bout to fight. */
  round1Open?: boolean;
  /** The status of round 2's bouts that are not scheduled. */
  fought?: Record<string, string>;
  /** The referee duties on round 2, each on a Pool (`pool-5`) or on a bout (`p5-b1`). */
  duties?: Array<{ pool_id: string; status?: string } | { match_id: string; status?: string }>;
  /** Round 1 has no Pools yet. */
  noRound1?: boolean;
}

/** `e-01`, `e-02`, …: the entrants of round 1, best first. */
export const entrantIds = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `e-${String(i + 1).padStart(2, '0')}`);

/** A Pool's row with its bouts: the odd placed ones have a time, the even ones a piste. */
function poolRow(phaseId: string, pool: PoolSeed): SupabaseRow {
  const { number, size, tier, placed = 0 } = pool;
  const bouts = bergerSchedule(size, { liceLabel: '1', poolLabel: String(number) });
  return {
    id: `pool-${number}`,
    phase_id: phaseId,
    sort_order: number - 1,
    name: pool.name ?? `Pool ${number}`,
    tier: tier ?? null,
    matches: bouts.map((bout, i) => ({
      id: `p${number}-b${i + 1}`,
      match_number_label: bout.label,
      scheduled_at: i < placed && i % 2 === 0 ? '2026-12-19T13:00:00Z' : null,
      lice_id: i < placed && i % 2 === 1 ? 'piste-1' : null,
    })),
  };
}

const phaseRow = (round: number, drawnAt: string | null, config = {}): SupabaseRow => ({
  id: `r${round}`,
  tournament_id: T,
  type: 'pool',
  round,
  drawn_at: drawnAt,
  config_json: config,
});

/** An entrant's row: a Registration, or a team. */
const entrantRow = (id: string, out: boolean): SupabaseRow => ({
  id,
  tournament_id: T,
  status: out ? 'withdrawn' : 'registered',
  out_status: out ? 'withdrawn' : null,
  out_since: out ? '2026-12-18T20:00:00Z' : null,
  persons: { club_id: `c-${id}` },
});

/** The tables of `w`. The rows are live: `prepare_pool_round` adds the round it makes to them. */
export function checkTables(w: CheckWorld) {
  const round2 = w.round2;
  const phases = [
    ...(w.noRound1 ? [] : [phaseRow(1, null)]),
    ...(round2
      ? [phaseRow(2, round2.drawnAt ?? null, round2.stored ? { draw: round2.stored } : {})]
      : []),
    ...(w.round3 ? [phaseRow(3, w.round3DrawnAt ?? null)] : []),
  ];
  const round1 = [1, 2, 3, 4].map((number) => poolRow('r1', { number, size: 2 }));
  const pools = [
    ...(w.noRound1 ? [] : round1),
    ...(round2?.pools ?? []).map((pool) => poolRow('r2', pool)),
    ...(w.round3 ?? []).map((pool) => poolRow('r3', pool)),
  ];
  const bouts = pools.flatMap((pool) =>
    (pool['matches'] as SupabaseRow[]).map((bout) => ({
      ...bout,
      phase_id: pool['phase_id'],
      status: w.fought?.[String(bout['id'])] ?? 'scheduled',
    })),
  );
  return {
    tournaments: [
      {
        id: T,
        format_json: { poolRounds: w.cuts.length + 1, cuts: w.cuts, ranking: 'last-round' },
        entrant_kind: w.kind ?? 'individual',
        events: { organization_id: 'org-1' },
      },
    ] as SupabaseRow[],
    phases,
    pools,
    matches: bouts as SupabaseRow[],
    duties: (w.duties ?? []).map((duty, i): SupabaseRow => ({
      id: `duty-${i}`,
      pool_id: null,
      match_id: null,
      status: 'assigned',
      ...duty,
    })),
    entrants: [...entrantIds(w.entrants), ...(w.late ?? [])].map((id) =>
      entrantRow(id, (w.out ?? []).includes(id)),
    ),
  };
}

/** What each database function was sent by a write. */
export interface Sent {
  prepared: Array<{ name: string; sort_order: number; labels: string[]; tier: PoolTier | null }>;
  writes: RoundWrites[];
  draws: Array<{ field: string[]; tiers?: { upper: string[]; lower: string[] } }>;
  /** The `drawn_at` each write expects. */
  seen: unknown[];
}

/**
 * Two of the four questions `write_pool_round` asks under its lock before it writes (0327): the
 * `drawn_at` seen, then the count of bouts started, ended or forfeited. The round before is over and
 * no Pool changes here, so its `not_over` and `stale` are never the answer.
 */
function writerAnswer(tables: ReturnType<typeof checkTables>, args: Record<string, unknown>) {
  const phase = tables.phases.find((row) => row['id'] === args['p_phase'])!;
  const [stored, seen] = [phase['drawn_at'], args['p_seen_drawn_at']] as Array<string | null>;
  if (!sameDrawnAt(stored!, seen!)) return 'already_drawn';
  const fought = tables.matches.filter(
    (bout) =>
      bout['phase_id'] === args['p_phase'] &&
      ['running', 'paused', 'completed'].includes(String(bout['status'])),
  );
  return fought.length === (args['p_discard'] ?? 0) ? 'done' : 'count_changed';
}

/** The database of `w`, what it was sent, and the real `PrepareRoundService` over it. */
export function checkDb(w: CheckWorld) {
  const tables = checkTables(w);
  const sent: Sent = { prepared: [], writes: [], draws: [], seen: [] };
  const seed = (rows: SupabaseRow[]) => ({ rows });
  const db = mockSupabase(
    {
      tournaments: seed(tables.tournaments),
      phases: seed(tables.phases),
      pools: seed(tables.pools),
      matches: seed(tables.matches),
      referee_assignments: seed(tables.duties),
      [w.kind === 'team' ? 'teams' : 'registrations']: seed(tables.entrants),
      audit_log: seed([]),
    },
    {
      stamp_match_rules: () => ({ data: 'copy-1', error: null }),
      prepare_pool_round: (args) => {
        const made = args['p_pools'] as Sent['prepared'];
        sent.prepared.push(...made);
        tables.phases.push(phaseRow(args['p_round'] as number, null));
        tables.pools.push(
          ...made.map(({ name, sort_order, labels, tier }) => ({
            id: `new-${sort_order + 1}`,
            phase_id: `r${args['p_round']}`,
            name,
            sort_order,
            tier,
            matches: labels.map((label) => ({ id: label, match_number_label: label })),
          })),
        );
        return { data: { phaseId: `r${args['p_round']}`, poolIds: [] }, error: null };
      },
      write_pool_round: (args) => {
        const answer = writerAnswer(tables, args);
        if (answer !== 'done') return { data: answer, error: null };
        sent.writes.push(args['p_writes'] as RoundWrites);
        sent.seen.push(args['p_seen_drawn_at']);
        if (args['p_draw']) sent.draws.push(args['p_draw'] as Sent['draws'][number]);
        return { data: 'done', error: null };
      },
    },
  );
  return { db, tables, sent, prepare: new PrepareRoundService(db as never) };
}

/** The ranking after round 1 of `w`: every entrant of round 1 best first, with a name to show. */
function rankingOf(w: CheckWorld): RankingAfter {
  const ids = entrantIds(w.entrants);
  const after = oneRoundAfter(ids, [{ poolId: 'pool-1', ids }]);
  const rows = after.rows.map((row) => ({
    ...row,
    displayName: w.names?.[row.entrantId] ?? nameOf(row.entrantId),
    club:
      w.kind === 'team'
        ? null
        : { id: `c-${row.entrantId}`, name: `Club of ${row.entrantId}`, abbreviation: 'CLB' },
    levelWithAbove: (w.level ?? []).includes(row.entrantId),
  }));
  return { ...after, rows, commonRows: rows, roundOver: !w.round1Open };
}

/** An entrant as the ranking shows it. */
export const nameOf = (id: string): string => `Entrant ${id.slice(2)}`;

/** `checkDb` with the real draw over it. `u-owner` owns the club; anybody else does not. */
export function drawDb(w: CheckWorld) {
  const world = checkDb(w);
  const orgs = {
    assertOrgRole: vi.fn(async (_org: string, userId: string) => {
      if (userId !== 'u-owner') throw new ForbiddenException();
    }),
  };
  const rankingAfter = vi.fn(async () => rankingOf(w));
  const draw = new DrawRoundService(
    world.db as never,
    { rankingAfter } as never,
    world.prepare,
    orgs as never,
  );
  return { ...world, draw, rankingAfter };
}

/** A check wrote nothing: no database function (the rules' stamp is one), no row. */
export function expectNothingSent(db: ReturnType<typeof mockSupabase>): void {
  expect(db.rpc.mock.calls).toEqual([]);
  expect(db.writes).toEqual([]);
}

/** A refusal's status and body, to compare a check's with its write's. */
export async function refusalOf(promise: Promise<unknown>) {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(HttpException);
  const refused = error as HttpException;
  return { status: refused.getStatus(), body: refused.getResponse() as { code: string } };
}

/** The bouts of `w`'s round 2 that `writes` deletes and that had a time or a piste. */
export function placedBoutsDeleted(tables: ReturnType<typeof checkTables>, writes: RoundWrites) {
  const bouts = new Set(writes.pools.flatMap((pool) => pool.removeBouts));
  return tables.pools
    .filter((pool) => pool['phase_id'] === 'r2')
    .flatMap((pool) =>
      (pool['matches'] as SupabaseRow[]).filter(
        (bout) =>
          writes.removePools.includes(pool['id'] as string) || bouts.has(String(bout['id'])),
      ),
    )
    .filter((bout) => bout['scheduled_at'] !== null || bout['lice_id'] !== null).length;
}

/** The seats a round robin of `bouts` bouts was made for. */
export const seatsFor = (bouts: number): number => (1 + Math.sqrt(1 + 8 * bouts)) / 2;
