import { BadRequestException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { existingPhase } from './existing-phase';

const PHASES = [
  { id: 'bracket-elsewhere', tournament_id: 'other', type: 'single_elim' },
  { id: 'bracket-here', tournament_id: 't-1', type: 'single_elim' },
  { id: 'pool-here', tournament_id: 't-1', type: 'pool' },
];

const db = (seed: Parameters<typeof mockSupabase>[0]) => mockSupabase(seed);

afterEach(() => vi.restoreAllMocks());

describe('existingPhase', () => {
  it("finds the Tournament's bracket of the type asked, and asks for its id only", async () => {
    const supabase = db({ phases: { rows: PHASES } });
    const found = await existingPhase(supabase.service as unknown as SupabaseClient, 't-1', [
      'single_elim',
    ]);
    expect(found?.id).toBe('bracket-here');
    expect(selectsFor(supabase.from, 'phases')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'phases', 'eq')).toEqual([['tournament_id', 't-1']]);
    expect(filtersFor(supabase.from, 'phases', 'in')).toEqual([['type', ['single_elim']]]);
  });

  it('finds a bracket of either elimination type', async () => {
    const supabase = db({ phases: { rows: PHASES } });
    const found = await existingPhase(supabase.service as unknown as SupabaseClient, 't-1', [
      'single_elim',
      'double_elim',
    ]);
    expect(found?.id).toBe('bracket-here');
  });

  it('answers null when the Tournament has none', async () => {
    const supabase = db({ phases: { rows: PHASES } });
    const found = await existingPhase(supabase.service as unknown as SupabaseClient, 'other', [
      'double_elim',
    ]);
    expect(found).toBeNull();
  });

  // The database's text can repeat a value the read was given: the code in words only.
  it('throws on a failed read, never "none", and logs it in our words', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const failed = { message: 'reset near lea@example.com', code: '08006' };
    const supabase = db({ phases: { data: null, error: failed } });
    const fault = await existingPhase(supabase.service as unknown as SupabaseClient, 't-1', [
      'single_elim',
    ]).catch((e: unknown) => e);
    expect(fault).toBeInstanceOf(OwnWordsError);
    expect((fault as Error).message).toBe('the read of phases: connection_failure (08006)');
    expect(error.mock.calls).toEqual([['the read of phases failed: connection_failure (08006)']]);
  });

  // Two bracket phases (PGRST116 on the one-row read): the answer the other one-row reads give.
  it('answers two phases with the 400 database_refused, as the other reads of the phase do', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const twoRows = { message: 'multiple rows', code: 'PGRST116' };
    const supabase = db({ phases: { data: null, error: twoRows } });
    const refused = await existingPhase(supabase.service as unknown as SupabaseClient, 't-1', [
      'single_elim',
    ]).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as BadRequestException).getResponse()).toMatchObject({
      code: 'database_refused',
    });
  });
});
