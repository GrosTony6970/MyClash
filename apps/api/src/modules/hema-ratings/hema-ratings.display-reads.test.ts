/**
 * Screens that only PAINT a rating on a row still answer when the ratings snapshot cannot be read
 * (G1 fix round 1, ruling 1145): everyone shows unrated and the reason is logged in words. A draw or
 * a seeding does not (`hema-ratings.snapshot-fault.test.ts`). Driven through the real ratings
 * service over a snapshot read that fails, so the best-effort read is proved at the door the
 * screen uses.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { EventsService } from '../events/events.service';
import { PhasesService } from '../phases/phases.service';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { HemaRatingsService } from './hema-ratings.service';

/** What the ratings service warned of: the snapshot alone, never a table the test left out. */
let warnings: () => string[];
beforeEach(() => {
  warnings = warningsOf(HemaRatingsService.name);
});
const SNAPSHOT_WARNING =
  'ratings shown unrated, the snapshot could not be read: the read of hema_ratings_snapshots: query_canceled (57014)';

const FAILED = { data: null, error: { message: 'secret db text', code: '57014' } };
const PERSON = { hema_ratings_id: 'hA', global_persons: null };
const NAMED = { given_name: 'F', family_name: 'Fighter', clubs: null };
const TF = { ruleset_code: 'TF_v1', ruleset_version: '1.1.0' };
const SNAPSHOT_SELECT = 'fighters, synced_at';
const WEAPONS = { rows: [{ name: 'Longsword', hema_ratings_names: ['Longsword'] }] };

/** A PhasesService whose ratings service is the real one over a failing snapshot read. */
function phasesOver(seed: Record<string, TableSeed>) {
  const supabase = mockSupabase(
    ...withStampedRules({ hema_ratings_snapshots: FAILED, weapon_catalog: WEAPONS, ...seed }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    new HemaRatingsService(supabase as never),
    { assertOrgRole: vi.fn() } as never,
  );
  return { service, supabase };
}

describe('a failed ratings snapshot read, on a screen that only paints ratings', () => {
  it('the Pools page of Fighters answers, unrated, and says why in the log', async () => {
    const member = {
      registration_id: 'rA',
      seed: 1,
      registrations: { id: 'rA', persons: { ...NAMED, ...PERSON } },
    };
    const { service, supabase } = phasesOver({
      phases: { rows: [{ id: 'phase-1', tournament_id: 'tournament-1', type: 'pool' }] },
      pools: {
        data: [{ id: 'pool-1', name: 'Pool 1', sort_order: 0, pool_members: [member] }],
        error: null,
      },
      tournaments: {
        rows: [{ id: 'tournament-1', entrant_kind: 'individual', weapon: 'longsword', ...TF }],
      },
      registrations: {
        rows: [{ id: 'rA', tournament_id: 'tournament-1', persons: PERSON, status: 'registered' }],
      },
    });

    const result = await service.listTournamentPools('tournament-1');

    expect(result.pools[0]?.members.map((m) => m.hemaWeightedRating)).toEqual([null]);
    expect(selectsFor(supabase.from, 'hema_ratings_snapshots')).toEqual([SNAPSHOT_SELECT]);
    expect(warnings()).toEqual([SNAPSHOT_WARNING]);
  });

  it('the unassigned Fighters panel answers, unrated', async () => {
    const { service } = phasesOver({
      registrations: {
        rows: ['rA', 'rB'].map((id) => ({
          id,
          tournament_id: 'tournament-1',
          status: 'registered',
          persons: { ...NAMED, ...PERSON },
        })),
      },
      pool_members: { data: [], error: null },
      tournaments: {
        rows: [{ id: 'tournament-1', entrant_kind: 'individual', weapon: 'longsword', ...TF }],
      },
    });

    const fighters = await service.listUnassignedFighters('tournament-1');

    expect(fighters.map((f) => f.hemaWeightedRating)).toEqual([null, null]);
    expect(warnings()).toEqual([SNAPSHOT_WARNING]);
  });

  const slot = (name: string, position: number) => ({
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
  const LYON: SupabaseRow = {
    id: 'team-lyon',
    name: 'Lyon Blades',
    color: null,
    logo_url: null,
    tournament_id: 't-team',
    slug: 'lyon',
    size: 3,
    seed: 1,
    team_slots: [slot('anna', 1)],
  };
  const TEAM_TOURNAMENT: SupabaseRow = {
    id: 't-team',
    weapon: 'longsword',
    entrant_kind: 'team',
    ...TF,
  };

  it('the Pools page of a team seat answers, unrated', async () => {
    const { service } = phasesOver({
      tournaments: { rows: [TEAM_TOURNAMENT] },
      teams: { rows: [LYON] },
      phases: { rows: [{ id: 'phase-1', tournament_id: 't-team', type: 'pool' }] },
      pools: {
        rows: [
          {
            id: 'pool-1',
            name: 'Pool 1',
            sort_order: 0,
            phase_id: 'phase-1',
            pool_members: [
              {
                registration_id: null,
                team_id: 'team-lyon',
                seed: 1,
                registrations: null,
                teams: { id: 'team-lyon', name: 'Lyon Blades', color: null, logo_url: null },
              },
            ],
          },
        ],
      },
      registrations: { rows: [] },
    });

    const result = await service.listTournamentPools('t-team');

    expect(result.pools[0]?.members.map((m) => [m.sideId, m.hemaWeightedRating])).toEqual([
      ['team-lyon', null],
    ]);
    expect(warnings()).toEqual([SNAPSHOT_WARNING]);
  });

  it('the unassigned teams panel answers, unrated', async () => {
    const { service } = phasesOver({
      tournaments: { rows: [TEAM_TOURNAMENT] },
      teams: { rows: [LYON] },
      pool_members: { rows: [] },
    });

    const result = await service.listUnassignedEntrants('t-team');

    expect(result.map((s) => [s.sideId, s.hemaWeightedRating])).toEqual([['team-lyon', null]]);
    expect(warnings()).toEqual([SNAPSHOT_WARNING]);
  });

  it('the public participants list answers, unrated', async () => {
    const person = (id: string) => ({
      id,
      ...NAMED,
      club_id: null,
      global_person_id: `g-${id}`,
      ...PERSON,
    });
    const supabase = mockSupabase({
      hema_ratings_snapshots: FAILED,
      weapon_catalog: WEAPONS,
      events: {
        data: { id: 'event-1', slug: 'fal', status: 'published', organization_id: 'org-1' },
        error: null,
      },
      tournaments: {
        data: [
          {
            id: 't1',
            slug: 'ls',
            name: 'Longsword',
            color: null,
            weapon: 'longsword',
            status: 'published',
          },
        ],
        error: null,
      },
      registrations: {
        data: ['pA', 'pB'].map((id) => ({
          tournament_id: 't1',
          person_id: id,
          status: 'registered',
          waitlist_position: null,
        })),
        error: null,
      },
      persons: { data: [person('pA'), person('pB')], error: null },
      clubs: { data: [], error: null },
      event_referees: { data: [], error: null },
      event_instructors: { data: [], error: null },
    });
    const events = new EventsService(
      supabase as never,
      { assertOrgRole: vi.fn() } as never,
      {} as never,
      {} as never,
      undefined,
      undefined,
      new HemaRatingsService(supabase as never) as never,
    );

    const rows = await events.listPublicParticipants('fal', { userId: 'anonymous', staff: null });

    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.tournaments[0]?.hemaRating ?? null)).toEqual([null, null]);
    expect(warnings()).toEqual([SNAPSHOT_WARNING]);
  });
});
