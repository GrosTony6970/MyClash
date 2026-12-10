import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  mockSupabase,
  selectsFor,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * A team seat on the Pools page carries the team's rating (ruling 1134): the average of its rated
 * Slot holders (ruling 1109). Lyon has Anna 1500 and Ben 1300 on seats 1 and 2 and Chloé 1700 as a
 * Reserve: 1400. Paris has Fanny, unrated, on seat 1: no rating, so no number.
 */

const TEAM_T = 't-team';
const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
const ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';

const slot = (name: string, position: number | null) => ({
  id: `slot-${name}`,
  position,
  person_id: `p-${name}`,
  is_captain: false,
  retired_at: null,
  persons: {
    given_name: name,
    family_name: 'X',
    global_person_id: `g-${name}`,
    hema_ratings_id: `h-${name}`,
  },
});
const team = (id: string, name: string, slots: unknown[]): SupabaseRow => ({
  id,
  name,
  color: null,
  logo_url: null,
  tournament_id: TEAM_T,
  slug: id,
  size: 3,
  seed: 1,
  team_slots: slots,
});
const LYON = team('team-lyon', 'Lyon Blades', [
  slot('anna', 1),
  slot('ben', 2),
  slot('chloe', null),
]);
const PARIS = team('team-paris', 'Paris Fers', [slot('fanny', 1)]);
const RATINGS = new Map([
  ['h-anna', 1500],
  ['h-ben', 1300],
  ['h-chloe', 1700],
]);

function makeService(weapon: string | null, seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(
    ...withStampedRules({
      tournaments: { rows: [{ id: TEAM_T, weapon, entrant_kind: 'team', ...TF }] },
      teams: { rows: [LYON, PARIS] },
      ...seed,
    }),
  );
  const hemaRatings = { resolveWeightedRatings: vi.fn(() => Promise.resolve(RATINGS)) };
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    hemaRatings as never,
  );
  return { service, supabase, hemaRatings };
}

const seat = (t: SupabaseRow, seed: number): SupabaseRow => ({
  registration_id: null,
  team_id: t['id'],
  seed,
  registrations: null,
  teams: { id: t['id'], name: t['name'], color: null, logo_url: null },
});
const POOLS: Record<string, TableSeed> = {
  phases: { rows: [{ id: 'phase-1', tournament_id: TEAM_T, type: 'pool' }] },
  pools: {
    rows: [
      {
        id: 'pool-1',
        name: 'Pool 1',
        sort_order: 0,
        phase_id: 'phase-1',
        pool_members: [seat(LYON, 1), seat(PARIS, 2)],
      },
    ],
  },
  registrations: { rows: [] },
};

describe('listTournamentPools — a team seat rating', () => {
  it("shows Lyon's average Slot-holder rating and Paris none", async () => {
    const { service, supabase, hemaRatings } = makeService('longsword', POOLS);

    const result = await service.listTournamentPools(TEAM_T);

    expect(result.pools[0]?.members.map((m) => [m.sideId, m.hemaWeightedRating])).toEqual([
      ['team-lyon', 1400],
      ['team-paris', null],
    ]);
    expect(hemaRatings.resolveWeightedRatings).toHaveBeenCalledWith(
      ['h-anna', 'h-ben', 'h-fanny'],
      'longsword',
      { bestEffort: true },
    );
    expect(selectsFor(supabase.from, 'teams')).toEqual([ROSTER_SELECT, ROSTER_SELECT]);
  });

  it('with no weapon shows no rating and reads no roster', async () => {
    const { service, supabase, hemaRatings } = makeService(null, POOLS);

    const result = await service.listTournamentPools(TEAM_T);

    expect(result.pools[0]?.members.map((m) => m.hemaWeightedRating)).toEqual([null, null]);
    expect(hemaRatings.resolveWeightedRatings).not.toHaveBeenCalled();
    expect(selectsFor(supabase.from, 'teams')).toEqual([]);
  });

  it('reads no roster for a Pool of Fighters', async () => {
    const { service, supabase } = makeService('longsword', {
      ...POOLS,
      pools: {
        rows: [
          {
            id: 'pool-1',
            name: 'Pool 1',
            sort_order: 0,
            phase_id: 'phase-1',
            pool_members: [
              {
                registration_id: 'reg-anna',
                team_id: null,
                seed: 1,
                registrations: {
                  id: 'reg-anna',
                  persons: { given_name: 'Anna', family_name: 'M' },
                },
                teams: null,
              },
            ],
          },
        ],
      },
    });

    await service.listTournamentPools(TEAM_T);

    expect(selectsFor(supabase.from, 'teams')).toEqual([]);
  });
});

describe('listUnassignedEntrants — a team seat rating', () => {
  it('shows the rating of a team waiting for a seat', async () => {
    const { service } = makeService('longsword', { pool_members: { rows: [] } });

    const result = await service.listUnassignedEntrants(TEAM_T);

    expect(result.map((s) => [s.sideId, s.hemaWeightedRating])).toEqual([
      ['team-lyon', 1400],
      ['team-paris', null],
    ]);
  });

  it('fails when the weapon read fails, rather than showing no rating', async () => {
    const { service } = makeService('longsword', { pool_members: { rows: [] } });
    const weapon = vi
      .spyOn(service as unknown as { ratingWeapon: () => Promise<string | null> }, 'ratingWeapon')
      .mockRejectedValue(new BadRequestException('boom'));

    await expect(service.listUnassignedEntrants(TEAM_T)).rejects.toThrow('boom');
    expect(weapon).toHaveBeenCalled();
  });
});
