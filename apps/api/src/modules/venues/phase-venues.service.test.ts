/**
 * A Tournament's phase venues, one per pool round (migration 0314; S2 part 2, Task 7). Round 1 is
 * in Hall A, round 2 in Hall B. Every answer of the database is read: before this, a refused upsert
 * or delete said "saved" over nothing stored, and the new unique key would have made that likely.
 */
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import {
  filtersFor,
  mockSupabase,
  writesTo,
  type ChainResult,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { writePhaseVenue } from './phase-venue-writes';
import { VenuesService } from './venues.service';

beforeEach(quietFailedCalls);

const T = 't-1';
const hall = (id: string, name: string): SupabaseRow => ({
  id,
  name,
  organization_id: 'org-1',
  // No catalogue to seed pistes from: the save writes the venue and its link only.
  hosts_tournament: false,
});
const stored = (kind: string, round: number, venue: SupabaseRow | null): SupabaseRow => ({
  tournament_id: T,
  phase_kind: kind,
  round,
  venue_id: venue?.['id'] ?? null,
  venues: venue ? { id: venue['id'], name: venue['name'] } : null,
});
const HALL_A = hall('v-a', 'Hall A');
const HALL_B = hall('v-b', 'Hall B');

function world(seed: Record<string, TableSeed> = {}) {
  const supabase = mockSupabase({
    tournaments: { rows: [{ id: T, event_id: 'e-1' }] },
    events: { rows: [{ id: 'e-1', organization_id: 'org-1' }] },
    venues: { rows: [HALL_A, HALL_B] },
    event_venues: { rows: [{ id: 'ev-1', event_id: 'e-1', venue_id: 'v-a' }] },
    tournament_phase_venues: { rows: [stored('pool', 2, HALL_B), stored('pool', 1, HALL_A)] },
    ...seed,
  });
  const matchAlerts = { refresh: vi.fn(() => Promise.resolve()) };
  const service = new VenuesService(
    supabase as never,
    { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
    matchAlerts as never,
  );
  return { supabase, service, matchAlerts };
}

describe('the phase venues, one per pool round', () => {
  it('reads each round with its venue, by round', async () => {
    const { service } = world();
    expect(await service.setTournamentPhaseVenues(T, {}, 'u-1')).toEqual({
      pools: [
        { round: 1, venue: { id: 'v-a', name: 'Hall A' } },
        { round: 2, venue: { id: 'v-b', name: 'Hall B' } },
      ],
      swiss: null,
      bracket: null,
    });
  });

  it('writes two rounds, each with its round', async () => {
    const { supabase, service } = world();
    await service.setTournamentPhaseVenues(
      T,
      {
        pools: [
          { round: 1, venueId: 'v-a' },
          { round: 2, venueId: 'v-b' },
        ],
      },
      'u-1',
    );
    const upserts = writesTo(supabase, 'tournament_phase_venues').map((w) => w.row);
    expect(upserts).toMatchObject([
      { tournament_id: T, phase_kind: 'pool', round: 1, venue_id: 'v-a' },
      { tournament_id: T, phase_kind: 'pool', round: 2, venue_id: 'v-b' },
    ]);
  });

  it('clears one round and leaves the other: the delete names its round', async () => {
    const { supabase, service } = world();
    await service.setTournamentPhaseVenues(T, { pools: [{ round: 2, venueId: null }] }, 'u-1');
    const [cleared, ...rest] = writesTo(supabase, 'tournament_phase_venues');
    expect(rest).toEqual([]);
    expect(cleared!.op).toBe('delete');
    expect(cleared!.filters.map((f) => f.args)).toEqual([
      ['tournament_id', T],
      ['phase_kind', 'pool'],
      ['round', 2],
    ]);
  });

  it('a refused write is a fault, never "saved"', async () => {
    const refused: ChainResult = { data: null, error: { message: 'no', code: '42P10' } };
    const { service } = world({ tournament_phase_venues: [refused] });
    const error = await service
      .setTournamentPhaseVenues(T, { pools: [{ round: 1, venueId: 'v-a' }] }, 'u-1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toContain('the write of tournament_phase_venues');
  });

  it('the upsert names its conflict on the kind AND the round (0314)', async () => {
    const upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    const db = { from: vi.fn(() => ({ upsert })) };
    await writePhaseVenue(db as never, T, { kind: 'pool', round: 2, venueId: 'v-b' });
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ round: 2 }), {
      onConflict: 'tournament_id,phase_kind,round',
    });
  });
});

describe('Move now, for one pool round', () => {
  const phase = (id: string, round: number) => ({
    id,
    tournament_id: T,
    type: 'pool',
    round,
    drawn_at: null,
    config_json: {},
  });
  const bout = (id: string, phaseId: string, liceId: string, status = 'scheduled') => ({
    id,
    status,
    phase_id: phaseId,
    lice_id: liceId,
    scheduled_at: '2026-12-19T13:30:00Z',
  });

  it("moves round 2's bouts to Hall B's pistes, and leaves round 1's", async () => {
    const { supabase, service, matchAlerts } = world({
      phases: { rows: [phase('r1', 1), phase('r2', 2)] },
      lices: { rows: [{ id: 'piste-b1', event_id: 'e-1', venue_id: 'v-b', sort_order: 0 }] },
      matches: {
        rows: [
          bout('m-1', 'r1', 'piste-a1'),
          bout('m-2', 'r2', 'piste-a1'),
          // It has started: it stays on its piste.
          bout('m-3', 'r2', 'piste-a1', 'running'),
        ],
      },
    });

    expect(await service.applyTournamentPhaseVenue(T, 'pool', 'u-1', 2)).toEqual({
      moved: 1,
      venueId: 'v-b',
    });
    const [moved] = writesTo(supabase, 'matches');
    expect(moved!.row).toEqual({ lice_id: 'piste-b1' });
    expect(moved!.filters[0]!.args).toEqual(['id', ['m-2']]);
    expect(filtersFor(supabase.from, 'tournament_phase_venues', 'eq')).toContainEqual(['round', 2]);
    expect(matchAlerts.refresh).toHaveBeenCalledWith(['m-2']);
  });

  it('a round with no venue of its own is refused, as before', async () => {
    const { service } = world({ phases: { rows: [phase('r1', 1), phase('r3', 3)] } });
    await expect(service.applyTournamentPhaseVenue(T, 'pool', 'u-1', 3)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });
});
