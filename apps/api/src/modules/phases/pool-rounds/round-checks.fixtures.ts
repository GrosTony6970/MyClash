/**
 * One Tournament read by a pool round's check and written by its write (`round-checks.ts`; slice
 * S7): the same tables for both, so a test compares what the check says with what the write sends.
 * Round 1 is over, its entrants `e-01`, `e-02`, … best first in Pools 1 to 4. Made-up entrants.
 */
import { HttpException } from '@nestjs/common';
import { expect } from 'vitest';
import { bergerSchedule } from '@myclash/rules/scheduling';
import type { PoolTier } from '@myclash/types/tournament-format';
import { mockSupabase, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { PrepareRoundService } from './prepare-round.service';
import type { RoundWrites } from './plan-round-writes';

export const T = 't-1';

/** A Pool of a later round: its bouts as `bergerSchedule` labels them, the first `placed` placed. */
export interface PoolSeed {
  number: number;
  size: number;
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
  /** Round 3, prepared. */
  round3?: PoolSeed[];
  /** Round 1 has no Pools yet. */
  noRound1?: boolean;
}

/** `e-01`, `e-02`, …: the entrants of round 1, best first. */
export const entrantIds = (count: number): string[] =>
  Array.from({ length: count }, (_, i) => `e-${String(i + 1).padStart(2, '0')}`);

/** A Pool's row with its bouts: the odd placed ones have a time, the even ones a piste. */
function poolRow(phaseId: string, { number, size, tier, placed = 0 }: PoolSeed): SupabaseRow {
  const bouts = bergerSchedule(size, { liceLabel: '1', poolLabel: String(number) });
  return {
    id: `pool-${number}`,
    phase_id: phaseId,
    sort_order: number - 1,
    name: `Pool ${number}`,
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

/** An entrant's row: a Registration with its Fighter's club, or a team. */
const entrantRow = (id: string, out: boolean): SupabaseRow => ({
  id,
  tournament_id: T,
  status: out ? 'withdrawn' : 'registered',
  out_status: out ? 'withdrawn' : null,
  out_since: out ? '2026-12-18T20:00:00Z' : null,
  persons: { club_id: `c-${id}`, clubs: { name: `Club of ${id}` } },
});

/** The tables of `w`. The rows are live: `prepare_pool_round` adds the round it makes to them. */
export function checkTables(w: CheckWorld) {
  const round2 = w.round2;
  const phases = [
    ...(w.noRound1 ? [] : [phaseRow(1, null)]),
    ...(round2
      ? [phaseRow(2, round2.drawnAt ?? null, round2.stored ? { draw: round2.stored } : {})]
      : []),
    ...(w.round3 ? [phaseRow(3, null)] : []),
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
      status: 'scheduled',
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
    entrants: entrantIds(w.entrants).map((id) => entrantRow(id, (w.out ?? []).includes(id))),
  };
}

/** What each database function was sent by a write. */
export interface Sent {
  prepared: Array<{ name: string; sort_order: number; labels: string[]; tier: PoolTier | null }>;
  writes: RoundWrites[];
  draws: Array<{ field: string[]; tiers?: { upper: string[]; lower: string[] } }>;
}

/** The database of `w`, what it was sent, and the real `PrepareRoundService` over it. */
export function checkDb(w: CheckWorld) {
  const tables = checkTables(w);
  const sent: Sent = { prepared: [], writes: [], draws: [] };
  const seed = (rows: SupabaseRow[]) => ({ rows });
  const db = mockSupabase(
    {
      tournaments: seed(tables.tournaments),
      phases: seed(tables.phases),
      pools: seed(tables.pools),
      matches: seed(tables.matches),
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
        sent.writes.push(args['p_writes'] as RoundWrites);
        if (args['p_draw']) sent.draws.push(args['p_draw'] as Sent['draws'][number]);
        return { data: 'done', error: null };
      },
    },
  );
  return { db, tables, sent, prepare: new PrepareRoundService(db as never) };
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
