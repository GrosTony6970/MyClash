/**
 * A failed HEMA Ratings snapshot read stops a "by rating" draw (G1, ruling 1145). It used to read
 * as "nobody is rated", so the Pools or the bracket came out in seed order and the organiser was
 * told nothing. Driven through the real ratings service over a snapshot read that fails, so the
 * throw is proved at the door the draw uses, not at a mock of it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { PhasesService } from '../phases/phases.service';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { HemaRatingsService } from './hema-ratings.service';

beforeEach(quietFailedCalls);

const PERSON = { hema_ratings_id: 'hA', global_persons: null };
const TOURNAMENT: SupabaseRow = {
  id: 'tournament-1',
  entrant_kind: 'individual',
  weapon: 'longsword',
  event_id: 'event-1',
  events: { organization_id: 'org-1' },
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
};
const registration = (id: string, seed: number): SupabaseRow => ({
  id,
  seed,
  bib_number: null,
  tournament_id: 'tournament-1',
  status: 'registered',
  persons: { club_id: null, ...PERSON },
});

function makeService(seed: Parameters<typeof withStampedRules>[0]) {
  const supabase = mockSupabase(
    ...withStampedRules({
      ...seed,
      hema_ratings_snapshots: { data: null, error: { message: 'secret db text', code: '57014' } },
    }),
  );
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    new HemaRatingsService(supabase as never),
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
  );
  return { service, supabase };
}

const FAULT = 'the read of hema_ratings_snapshots: query_canceled (57014)';

describe('a "by rating" draw whose ratings snapshot read fails', () => {
  it('a Pool draw refuses, and writes nothing', async () => {
    const { service, supabase } = makeService({
      phases: { rows: [], returning: { id: 'phase-new' } },
      tournaments: { rows: [TOURNAMENT] },
      registrations: { rows: [registration('rA', 1), registration('rB', 2)] },
      pools: { rows: [], returning: { id: 'pool-new' } },
      pool_members: { rows: [] },
      matches: { rows: [] },
    });

    const error = await service
      .generatePools('tournament-1', { poolCount: 2 }, false)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(FAULT);
    expect(supabase.writes).toEqual([]);
  });

  it('a reseed by rating refuses, and writes nothing', async () => {
    const { service, supabase } = makeService({
      phases: {
        rows: [
          {
            id: 'phase-1',
            type: 'single_elim',
            tournament_id: 'tournament-1',
            tournaments: {
              event_id: 'event-1',
              entrant_kind: 'individual',
              events: { organization_id: 'org-1' },
              ruleset_code: 'TF_v1',
              ruleset_version: '1.1.0',
            },
            config_json: {},
          },
        ],
      },
      bracket_slots: {
        rows: [
          {
            id: 'slot-1',
            phase_id: 'phase-1',
            round: 1,
            position: 1,
            source_a_ref: 'seed 1',
            source_b_ref: 'seed 2',
            registration_a_id: null,
            registration_b_id: null,
          },
        ],
      },
      registrations: { rows: [registration('r1', 1), registration('r2', 2)] },
      tournaments: { rows: [TOURNAMENT] },
      matches: { data: [], error: null },
      audit_log: { rows: [] },
    });

    const error = await service
      .reseedBracketRoundOne('phase-1', 'actor-1', { strategy: 'by-rating' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(FAULT);
    expect(writesTo(supabase, 'bracket_slots')).toEqual([]);
    expect(supabase.writes).toEqual([]);
  });

  it('a team Pool draw spread by rating refuses, and writes nothing', async () => {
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
    const team = (id: string, seed: number, who: string): SupabaseRow => ({
      id,
      seed,
      created_at: '2026-11-01T10:00:00.000Z',
      tournament_id: 't-team',
      name: id,
      slug: id,
      size: 3,
      color: null,
      logo_url: null,
      team_slots: [slot(who, 1)],
    });
    const { service, supabase } = makeService({
      tournaments: { rows: [{ ...TOURNAMENT, id: 't-team', entrant_kind: 'team' }] },
      teams: { rows: [team('team-a', 1, 'anna'), team('team-b', 2, 'ben')] },
      phases: { rows: [], returning: { id: 'phase-new' } },
      pools: { rows: [], returning: { id: 'pool-new' } },
      pool_members: { rows: [] },
      matches: { rows: [] },
      audit_log: { rows: [] },
    });

    const error = await service
      .generatePools('t-team', { poolCount: 2, teamSpread: 'rating' })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(FAULT);
    expect(supabase.writes).toEqual([]);
  });
});
