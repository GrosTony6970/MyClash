/**
 * How many entrants a bracket counts as still in (G1, ruling 1145; ruling 1373): every active
 * Registration, past PostgREST's cut of 1000, and a refused read is a fault: it never counts as
 * "no entrants". The bracket page reads the same count through `bracketEntrantsOf` (Call 10).
 */
import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { bracketEntrantsOf, countBracketEntrants } from './entrant-reads';

beforeEach(quietFailedCalls);

const clientOf = (supabase: ReturnType<typeof mockSupabase>) => supabase.service as never;

describe('countBracketEntrants, individual Tournament', () => {
  it('counts the 1001st active Registration too, and not a withdrawn one', async () => {
    const rows = Array.from({ length: 1002 }, (_, i) => ({
      id: `r-${String(i).padStart(4, '0')}`,
      tournament_id: 't-1',
      status: i === 0 ? 'withdrawn' : 'registered',
    }));
    const supabase = mockSupabase({ registrations: { rows, maxRows: 1000 } });

    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'individual')).toBe(1001);
    expect(filtersFor(supabase.from, 'registrations', 'in')[0]).toEqual([
      'status',
      ['registered', 'checked_in'],
    ]);
  });

  it('a refused read is a fault, not zero entrants', async () => {
    const supabase = mockSupabase({
      registrations: { data: null, error: { message: 'boom', code: '57014' } as never },
    });

    const error = await countBracketEntrants(clientOf(supabase), 't-1', 'individual').catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('a paged read of the entrants: query_canceled (57014)');
  });
});

describe('bracketEntrantsOf, the bracket page’s count (Call 10)', () => {
  const registration = (id: string, status: string, tournamentId = 't-1') => ({
    id,
    tournament_id: tournamentId,
    status,
  });

  it('counts the active Registrations of an individual Tournament, by its stored kind', async () => {
    const supabase = mockSupabase({
      tournaments: { rows: [{ id: 't-1', entrant_kind: 'individual' }] },
      registrations: {
        rows: [
          ...['r1', 'r2', 'r3', 'r4', 'r5'].map((id) => registration(id, 'registered')),
          registration('r6', 'checked_in'),
          registration('r7', 'withdrawn'),
          registration('r8', 'registered', 't-2'),
        ],
      },
    });

    expect(await bracketEntrantsOf(clientOf(supabase), 't-1')).toBe(6);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['entrant_kind']);
    expect(filtersFor(supabase.from, 'tournaments', 'eq')).toEqual([['id', 't-1']]);
    // Two pages: the six rows, then the empty page that ends the paged read.
    expect(selectsFor(supabase.from, 'registrations')).toEqual(['id', 'id']);
    expect(filtersFor(supabase.from, 'registrations', 'eq')).toEqual([
      ['tournament_id', 't-1'],
      ['tournament_id', 't-1'],
    ]);
    expect(filtersFor(supabase.from, 'registrations', 'in')).toEqual([
      ['status', ['registered', 'checked_in']],
      ['status', ['registered', 'checked_in']],
    ]);
  });

  it('counts the teams still in of a team Tournament (ruling 1338)', async () => {
    const team = (id: string, out: string | null) => ({
      id,
      tournament_id: 't-1',
      seed: null,
      created_at: '2026-01-01T00:00:00Z',
      out_status: out,
    });
    const supabase = mockSupabase({
      tournaments: { rows: [{ id: 't-1', entrant_kind: 'team' }] },
      teams: {
        rows: [team('tm1', null), team('tm2', null), team('tm3', null), team('tm4', 'out')],
      },
    });

    expect(await bracketEntrantsOf(clientOf(supabase), 't-1')).toBe(3);
    expect(selectsFor(supabase.from, 'teams')).toEqual([
      'id, seed, created_at',
      'id, seed, created_at',
    ]);
    expect(filtersFor(supabase.from, 'teams', 'is')).toEqual([
      ['out_status', null],
      ['out_status', null],
    ]);
  });

  it('answers 404 for a Tournament that does not exist, and counts nothing', async () => {
    const supabase = mockSupabase({ tournaments: { rows: [] } });

    await expect(bracketEntrantsOf(clientOf(supabase), 't-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('a refused read of the kind is a fault through databaseFailed, and counts nothing', async () => {
    const supabase = mockSupabase({
      tournaments: { data: null, error: { message: 'boom', code: '57014' } as never },
    });

    const error = await bracketEntrantsOf(clientOf(supabase), 't-1').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('the read of tournaments: query_canceled (57014)');
  });
});
