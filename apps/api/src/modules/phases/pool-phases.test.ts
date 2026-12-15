/**
 * The one reader of a Tournament's Pool phases (`pool-phases.ts`, 0313). The story: Marie's
 * Longsword has round 1 (Pools 1 to 4), round 2 prepared (Pools 5 to 8) and round 3 not made.
 */
import { BadRequestException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  isDrawn,
  poolPhasesOf,
  poolRoundOfQuery,
  poolsBefore,
  shownRound,
  type PoolPhase,
} from './pool-phases';

const PHASES = [
  { id: 'r2', tournament_id: 't1', type: 'pool', round: 2, drawn_at: null, config_json: null },
  { id: 'r1', tournament_id: 't1', type: 'pool', round: 1, drawn_at: null, config_json: {} },
  { id: 'bracket', tournament_id: 't1', type: 'single_elim', round: 1, drawn_at: null },
  { id: 'elsewhere', tournament_id: 't9', type: 'pool', round: 1, drawn_at: null },
];
const pool = (n: number, phase: string) => ({ id: `p${n}`, phase_id: phase, sort_order: n - 1 });
const POOLS = [
  ...[1, 2, 3, 4].map((n) => pool(n, 'r1')),
  ...[5, 6, 7, 8].map((n) => pool(n, 'r2')),
  { ...pool(30, 'elsewhere'), id: 'other' },
];

const db = (seed: Parameters<typeof mockSupabase>[0]) => mockSupabase(seed);
const client = (supabase: ReturnType<typeof db>) => supabase.service as unknown as SupabaseClient;
const phase = (round: 1 | 2 | 3, drawnAt: string | null): PoolPhase => ({
  id: `r${round}`,
  round,
  drawnAt,
  config: {},
});

afterEach(() => vi.restoreAllMocks());

describe('poolPhasesOf', () => {
  it("reads this Tournament's Pool phases, by round, with what a reader needs", async () => {
    const supabase = db({ phases: { rows: PHASES } });

    const phases = await poolPhasesOf(client(supabase), 't1');

    expect(phases).toEqual([
      { id: 'r1', round: 1, drawnAt: null, config: {} },
      { id: 'r2', round: 2, drawnAt: null, config: {} },
    ]);
    expect(selectsFor(supabase.from, 'phases')).toEqual(['id, round, drawn_at, config_json']);
    expect(filtersFor(supabase.from, 'phases', 'eq')).toEqual([
      ['tournament_id', 't1'],
      ['type', 'pool'],
    ]);
  });

  it('reads a phase with no round, as a row before 0313, as round 1', async () => {
    const supabase = db({ phases: { rows: [{ id: 'old', tournament_id: 't1', type: 'pool' }] } });
    expect((await poolPhasesOf(client(supabase), 't1')).map((p) => p.round)).toEqual([1]);
  });

  it('throws on a failed read, never "no Pools"', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const supabase = db({ phases: { data: null, error: { message: 'reset', code: '08006' } } });
    await expect(poolPhasesOf(client(supabase), 't1')).rejects.toThrow(
      'the read of phases: connection_failure (08006)',
    );
  });
});

describe('which round is drawn, and which a reader is shown', () => {
  it('round 1 always has its Fighters; a later round once drawn', () => {
    expect(isDrawn(phase(1, null))).toBe(true);
    expect(isDrawn(phase(2, null))).toBe(false);
    expect(isDrawn(phase(2, '2026-12-15T13:00:00Z'))).toBe(true);
  });

  it('shows the last drawn round, else round 1', () => {
    expect(shownRound([])).toBe(1);
    expect(shownRound([phase(1, null), phase(2, null)])).toBe(1);
    expect(shownRound([phase(1, null), phase(2, 'drawn'), phase(3, null)])).toBe(2);
    expect(shownRound([phase(1, null), phase(2, 'drawn'), phase(3, 'drawn')])).toBe(3);
  });
});

describe('poolsBefore', () => {
  it("round 2 starts after round 1's four Pools", async () => {
    const supabase = db({ phases: { rows: PHASES }, pools: { rows: POOLS } });

    expect(await poolsBefore(client(supabase), 't1', 1)).toBe(0);
    expect(await poolsBefore(client(supabase), 't1', 2)).toBe(4);
    expect(await poolsBefore(client(supabase), 't1', 3)).toBe(8);
  });

  it('counts none when there is no round before', async () => {
    const supabase = db({ phases: { rows: [] }, pools: { rows: POOLS } });
    expect(await poolsBefore(client(supabase), 't1', 2)).toBe(0);
  });

  it('goes on after the highest number before, never into a gap a deleted Pool left', async () => {
    // Pool 2 of round 1 was deleted: Pools 1, 3 and 4 remain, so round 2 still starts at Pool 5.
    const gap = POOLS.filter((row) => row.id !== 'p2');
    const supabase = db({ phases: { rows: PHASES }, pools: { rows: gap } });
    expect(await poolsBefore(client(supabase), 't1', 2)).toBe(4);
  });
});

describe('poolRoundOfQuery', () => {
  it('reads 1, 2 or 3, and none when left out', () => {
    expect(['1', '2', '3', undefined].map(poolRoundOfQuery)).toEqual([1, 2, 3, undefined]);
  });

  it.each(['0', '4', 'two', ''])('refuses %j with a 400', (raw) => {
    expect(() => poolRoundOfQuery(raw)).toThrow(BadRequestException);
  });
});
