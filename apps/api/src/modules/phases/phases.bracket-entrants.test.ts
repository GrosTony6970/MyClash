/**
 * How many entrants a bracket counts as still in (G1, ruling 1145; ruling 1373): every active
 * Registration, past PostgREST's cut of 1000, and a refused read is a fault: it never counts as
 * "no entrants". The bracket page reads the same count through `bracketEntrantsOf` (Call 10).
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { refuseBracketAboveEntrants } from './bracket-shape';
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
    const supabase = mockSupabase({
      registrations: { rows, maxRows: 1000 },
      tournaments: { rows: [{ id: 't-1', format_json: null }] },
    });

    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'individual')).toBe(1001);
    expect(filtersFor(supabase.from, 'registrations', 'in')[0]).toEqual([
      'status',
      ['registered', 'checked_in'],
    ]);
  });

  it('a refused read is a fault, not zero entrants', async () => {
    const supabase = mockSupabase({
      registrations: { data: null, error: { message: 'boom', code: '57014' } as never },
      tournaments: { rows: [{ id: 't-1', format_json: null }] },
    });

    const error = await countBracketEntrants(clientOf(supabase), 't-1', 'individual').catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('a paged read of the entrants: query_canceled (57014)');
  });
});

describe('countBracketEntrants with several pool rounds (spec, call 11)', () => {
  // 40 Fighters; 24 go on after round 1 of 2.
  const FORTY = Array.from({ length: 40 }, (_, i) => ({
    id: `r-${String(i).padStart(2, '0')}`,
    tournament_id: 't-1',
    status: 'registered',
  }));
  const FORMAT = {
    poolRounds: 2,
    cuts: [{ goOn: 24, by: 'overall' }],
    ranking: 'last-round',
  };
  const phase = (id: string, round: number, drawn_at: string | null) => ({
    id,
    tournament_id: 't-1',
    type: 'pool',
    round,
    drawn_at,
    config_json: {},
  });
  const world = (phases: SupabaseRow[]) =>
    mockSupabase({
      registrations: { rows: FORTY },
      tournaments: { rows: [{ id: 't-1', entrant_kind: 'individual', format_json: FORMAT }] },
      phases: { rows: phases },
    });

  it('round 2 not made: the 24 who go on, so a bracket qualifying 32 is refused', async () => {
    const supabase = world([phase('p1', 1, null)]);
    const entrants = await countBracketEntrants(clientOf(supabase), 't-1', 'individual');
    expect(entrants).toBe(24);
    const ask = { qualifyCount: 32, bracketSize: 32 };
    expect(() => refuseBracketAboveEntrants(ask, entrants, 'fighters')).toThrow(
      BadRequestException,
    );
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['format_json']);
  });

  it('round 2 drawn: its Fighters still in, one of them withdrawn since', async () => {
    const seated = FORTY.slice(0, 24).map((row) => ({ registration_id: row.id }));
    const supabase = mockSupabase({
      registrations: {
        rows: FORTY.map((row, i) => (i === 0 ? { ...row, status: 'withdrawn' } : row)),
      },
      tournaments: { rows: [{ id: 't-1', entrant_kind: 'individual', format_json: FORMAT }] },
      phases: { rows: [phase('p1', 1, null), phase('p2', 2, '2026-12-15T13:00:00Z')] },
      pools: { rows: [{ id: 'pool-5', phase_id: 'p2', pool_members: seated }] },
    });
    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'individual')).toBe(23);
    expect(selectsFor(supabase.from, 'pools')).toEqual([
      'tier, pool_members(registration_id, team_id)',
    ]);
    expect(filtersFor(supabase.from, 'pools', 'eq')).toEqual([['phase_id', 'p2']]);
  });

  it('a team Tournament, round 2 drawn: its teams still in, one out since (ruling 1427)', async () => {
    const teams = Array.from({ length: 8 }, (_, i) => ({
      id: `tm-${i}`,
      tournament_id: 't-1',
      seed: i + 1,
      created_at: '2026-01-01T00:00:00Z',
      out_status: i === 0 ? 'withdrawn' : null,
    }));
    const seated = teams.slice(0, 4).map((team) => ({ registration_id: null, team_id: team.id }));
    const twoForTeams = { ...FORMAT, cuts: [{ goOn: 4, by: 'overall' }] };
    const supabase = mockSupabase({
      teams: { rows: teams },
      tournaments: { rows: [{ id: 't-1', entrant_kind: 'team', format_json: twoForTeams }] },
      phases: { rows: [phase('p1', 1, null), phase('p2', 2, '2026-12-15T13:00:00Z')] },
      pools: { rows: [{ id: 'pool-3', phase_id: 'p2', pool_members: seated }] },
    });
    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'team')).toBe(3);
  });

  // S2 part 3, Task 10: after round 1, 16 go Upper, 16 Lower; the way back decides who may seed.
  const tiered = (way: string, extra: object = {}) => ({
    ...FORMAT,
    cuts: [{ goOn: 16, by: 'overall', tiers: { lower: 16, back: { way, ...extra } } }],
  });

  it.each([
    ['places only: the Upper 16', 'places', {}, 16],
    ['seats: Upper and Lower, 32', 'seats', { seats: 2 }, 32],
    ['one common table: Upper and Lower, 32', 'common', {}, 32],
  ])('round 2 not made, %s', async (_, way, extra, count) => {
    const supabase = mockSupabase({
      registrations: { rows: FORTY },
      tournaments: { rows: [{ id: 't-1', format_json: tiered(way, extra) }] },
      phases: { rows: [phase('p1', 1, null)] },
    });
    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'individual')).toBe(count);
  });

  it('round 2 drawn with places only: its Upper Fighters still in, never a Lower one', async () => {
    const seats = (from: number, to: number) =>
      FORTY.slice(from, to).map((row) => ({ registration_id: row.id }));
    const supabase = mockSupabase({
      registrations: { rows: FORTY },
      tournaments: { rows: [{ id: 't-1', format_json: tiered('places') }] },
      phases: { rows: [phase('p1', 1, null), phase('p2', 2, '2026-12-15T13:00:00Z')] },
      pools: {
        rows: [
          { id: 'pool-5', phase_id: 'p2', tier: 'upper', pool_members: seats(0, 16) },
          { id: 'pool-6', phase_id: 'p2', tier: 'lower', pool_members: seats(16, 32) },
        ],
      },
    });
    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'individual')).toBe(16);
    expect(selectsFor(supabase.from, 'pools')).toEqual([
      'tier, pool_members(registration_id, team_id)',
    ]);
  });

  it('everyone goes on: those still in', async () => {
    const supabase = mockSupabase({
      registrations: { rows: FORTY },
      tournaments: {
        rows: [{ id: 't-1', format_json: { ...FORMAT, cuts: [{ goOn: null, by: 'overall' }] } }],
      },
      phases: { rows: [phase('p1', 1, null)] },
    });
    expect(await countBracketEntrants(clientOf(supabase), 't-1', 'individual')).toBe(40);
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
    // The kind, then the format: one pool round, so every active Registration.
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['entrant_kind', 'format_json']);
    expect(filtersFor(supabase.from, 'tournaments', 'eq')).toEqual([
      ['id', 't-1'],
      ['id', 't-1'],
    ]);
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
