/**
 * Which HEMA Ratings id an Event's readers rate or submit a fighter by.
 *
 * The roster row's, else the linked global profile's (operator rulings 39 and
 * 42, 2026-09-22). Since ruling 35 an entry no longer copies the id the
 * organiser typed onto the shared profile, so the seeding readers, which read
 * the profile alone, would seed that fighter as unrated; the public list and
 * the export read the roster row alone and missed an id set on the profile.
 * Driven through each reader, since each must select both columns and hand
 * its row to `eventHemaRatingsId`.
 *
 * Three fighters tell the rule from its neighbours: A has an id on the roster
 * row only, B a blank one there and an id on the profile, C an id on both that
 * differ — the roster row's wins. Pool generation and bracket seeding use A
 * alone; the rest use all three.
 */
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { EventsService } from '../events/events.service';
import { ExportsService } from '../exports/exports.service';
import { toSubmissionFighter } from '../exports/hema-ratings-rows';
import { PhasesService } from '../phases/phases.service';
import { SwissSeedingService } from '../swiss/swiss-seeding.service';
import { eventHemaRatingsId } from './event-hema-ratings-id';
import { normalizePersonName } from './weapon-rating';
import { generatePoolsDouble } from '../../common/testing/generate-pools-double';
import { withStampedRules } from '../phases/match-rules.fixtures';

const RATINGS = new Map([
  ['hA', 1500],
  ['hB', 1400],
  ['hC', 1300],
  // C's profile id: rating by it would be the wrong fighter's rank.
  ['hX', 1999],
]);

const PERSON_A = { hema_ratings_id: 'hA', global_persons: null };
const PERSON_B = { hema_ratings_id: '  ', global_persons: { hema_ratings_id: 'hB' } };
const PERSON_C = { hema_ratings_id: 'hC', global_persons: { hema_ratings_id: 'hX' } };
const UNRATED = { hema_ratings_id: null, global_persons: null };
const NAMED = { given_name: 'F', family_name: 'Fighter', clubs: null };

/** What the ratings lookup is asked, and the embed every rating reader selects. */
const RATED_EMBED = 'hema_ratings_id, global_persons(hema_ratings_id)';
let resolveWeightedRatings: Mock;
const BEST = { bestEffort: true };
beforeEach(() => {
  resolveWeightedRatings = vi.fn(
    async (ids: string[]) =>
      new Map(ids.flatMap((id) => (RATINGS.has(id) ? [[id, RATINGS.get(id)!]] : []))),
  );
});

function makeService(seed: Record<string, TableSeed>) {
  const generated = generatePoolsDouble();
  const [tables, stamp] = withStampedRules(seed);
  const supabase = mockSupabase(tables, { ...stamp, ...generated.answers });
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn(() => Promise.resolve()) } as never,
    { resolveWeightedRatings } as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
  );
  return { service, supabase, generated };
}

const LONGSWORD: SupabaseRow = {
  id: 'tournament-1',
  entrant_kind: 'individual',
  weapon: 'longsword',
  event_id: 'event-1',
  events: { organization_id: 'org-1' },
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
};

describe("the Pool readers rate a fighter by the roster row's id first", () => {
  it('the Pools list', async () => {
    const member = (registrationId: string, person: SupabaseRow) => ({
      registration_id: registrationId,
      seed: 1,
      registrations: { id: registrationId, persons: { ...NAMED, ...person } },
    });
    const { service, supabase } = makeService({
      phases: {
        rows: [
          {
            id: 'phase-1',
            tournament_id: 'tournament-1',
            type: 'pool',
          },
        ],
      },
      pools: {
        data: [
          {
            id: 'pool-1',
            name: 'Pool 1',
            sort_order: 0,
            pool_members: [member('rA', PERSON_A), member('rB', PERSON_B), member('rC', PERSON_C)],
          },
        ],
        error: null,
      },
      tournaments: { rows: [LONGSWORD] },
      registrations: {
        rows: [
          { id: 'rA', tournament_id: 'tournament-1', persons: PERSON_A },
          { id: 'rB', tournament_id: 'tournament-1', persons: PERSON_B },
          { id: 'rC', tournament_id: 'tournament-1', persons: PERSON_C },
        ],
      },
    });

    const result = await service.listTournamentPools('tournament-1');

    expect(result.pools[0]?.members.map((m) => m.hemaWeightedRating)).toEqual([1500, 1400, 1300]);
    expect(resolveWeightedRatings).toHaveBeenCalledWith(['hA', 'hB', 'hC'], 'longsword', BEST);
    expect(selectsFor(supabase.from, 'pools')[0]).toContain(`clubs(name), ${RATED_EMBED}`);
    // Paged by id (`readRatedRegistrations`): the page, then the empty one after it.
    expect(selectsFor(supabase.from, 'registrations')).toEqual([
      `id, persons(${RATED_EMBED})`,
      `id, persons(${RATED_EMBED})`,
    ]);
  });

  it('the fighters not yet in a Pool', async () => {
    const { service, supabase } = makeService({
      // The panel's own read and the ratings read both read these rows.
      registrations: {
        rows: ['rA', 'rB', 'rC'].map((id, i) => ({
          id,
          tournament_id: 'tournament-1',
          status: 'registered',
          persons: { ...NAMED, ...[PERSON_A, PERSON_B, PERSON_C][i] },
        })),
      },
      pool_members: { data: [], error: null },
      tournaments: { rows: [LONGSWORD] },
    });

    const fighters = await service.listUnassignedFighters('tournament-1');

    expect(fighters.map((f) => f.hemaWeightedRating)).toEqual([1500, 1400, 1300]);
    expect(selectsFor(supabase.from, 'registrations')).toEqual([
      `id, persons(given_name, family_name, clubs(name), ${RATED_EMBED})`,
      `id, persons(${RATED_EMBED})`,
      `id, persons(${RATED_EMBED})`,
    ]);
  });

  it('Pool generation', async () => {
    const reg = (id: string, seed: number, person: SupabaseRow): SupabaseRow => ({
      id,
      seed,
      bib_number: null,
      tournament_id: 'tournament-1',
      status: 'registered',
      persons: { club_id: null, ...person },
    });
    const { service, supabase, generated } = makeService({
      phases: { rows: [] },
      tournaments: { rows: [LONGSWORD] },
      registrations: {
        rows: [reg('rA', 1, PERSON_A), ...[2, 3, 4].map((seed) => reg(`rN${seed}`, seed, UNRATED))],
      },
    });

    await service.generatePools('tournament-1', { poolCount: 2 }, false);

    expect(resolveWeightedRatings).toHaveBeenCalledWith(['hA'], 'longsword');
    // Two fighters per Pool: A's 1500 in one, nobody rated in the other. Rated by the profile
    // alone, all four are unrated and the Pools cannot differ in skill at all.
    const { costReport } = generated.calls[0]!.p_config as {
      costReport: { skillVariance: number };
    };
    expect(costReport.skillVariance).toBeGreaterThan(0);
    expect(selectsFor(supabase.from, 'registrations')[0]).toBe(
      `id, seed, bib_number, persons(club_id, ${RATED_EMBED})`,
    );
  });
});

describe("bracket seeding by rating rates a fighter by the roster row's id first", () => {
  const bracketOf = (tournaments: TableSeed): Record<string, TableSeed> => ({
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
    // The seedable read and the ratings read both read these rows.
    // Seed order alone would put r1 first.
    registrations: {
      rows: [
        { id: 'r1', seed: 1, bib_number: null, persons: UNRATED },
        { id: 'r2', seed: 2, bib_number: null, persons: PERSON_A },
      ].map((row) => ({ ...row, tournament_id: 'tournament-1', status: 'registered' })),
    },
    tournaments,
    matches: { rows: [] },
    audit_log: { rows: [] },
  });

  it('puts the fighter rated only on the roster row in seed 1', async () => {
    const { service, supabase } = makeService(bracketOf({ rows: [LONGSWORD] }));

    await service.reseedBracketRoundOne('phase-1', 'actor-1', { strategy: 'by-rating' });

    const [filled] = writesTo(supabase, 'bracket_slots');
    expect(filled?.row).toEqual({
      registration_a_id: 'r2',
      team_a_id: null,
      registration_b_id: 'r1',
      team_b_id: null,
    });
  });

  it('fails when the weapon read is refused: never seed order as "by rating"', async () => {
    quietFailedCalls();
    const refused = { data: null, error: { message: 'weapon read refused' } as never };
    const { service, supabase } = makeService(bracketOf(refused));
    const reseed = service.reseedBracketRoundOne('phase-1', 'actor-1', { strategy: 'by-rating' });
    await expect(reseed).rejects.toThrow('the read of tournaments: no code');
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['weapon']);
    expect(resolveWeightedRatings).not.toHaveBeenCalled();
    expect(supabase.writes).toEqual([]);
  });
});

describe("Swiss seeding rates a fighter by the roster row's id first", () => {
  it('the registrations it seeds', async () => {
    const supabase = mockSupabase({
      registrations: {
        data: [
          { id: 'rA', persons: PERSON_A },
          { id: 'rB', persons: PERSON_B },
          { id: 'rC', persons: PERSON_C },
        ],
        error: null,
      },
    });
    const seeding = new SwissSeedingService(supabase as never, {} as never);
    const regs = await seeding.loadRegistrations('tournament-1');

    expect(regs.map((r) => r.hemaRatingsId)).toEqual(['hA', 'hB', 'hC']);
    expect(selectsFor(supabase.from, 'registrations')).toEqual([
      `id, seed, bib_number, persons(club_id, ${RATED_EMBED})`,
    ]);
  });
});

describe('eventHemaRatingsId', () => {
  it('takes the roster row, else the profile; blank or missing counts as none', () => {
    expect([PERSON_A, PERSON_B, PERSON_C, UNRATED, null].map(eventHemaRatingsId)).toEqual([
      'hA',
      'hB',
      'hC',
      null,
      null,
    ]);
  });
});

/** The public participants list of one Longsword Tournament with these people on it. */
async function participantsOf(people: Record<string, SupabaseRow>, resolveWeaponRatings: unknown) {
  const ids = Object.keys(people);
  const table = (...data: SupabaseRow[]) => ({ data, error: null });
  const event = { id: 'event-1', slug: 'fal', status: 'published', organization_id: 'org-1' };
  const longsword = { id: 't1', slug: 'ls', name: 'Longsword', weapon: 'longsword' };
  const entry = { tournament_id: 't1', status: 'registered', waitlist_position: null };
  const supabase = mockSupabase({
    events: { data: event, error: null },
    tournaments: table({ ...longsword, color: null, status: 'published' }),
    registrations: table(...ids.map((id) => ({ ...entry, person_id: id }))),
    persons: table(
      ...ids.map((id) => ({
        id,
        ...NAMED,
        club_id: null,
        global_person_id: `g-${id}`,
        ...people[id],
      })),
    ),
    clubs: table(),
    event_referees: table(),
    event_instructors: table(),
  });
  const events = new EventsService(
    supabase as never,
    { assertOrgRole: vi.fn() } as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    { resolveWeaponRatings } as never,
  );
  const rows = await events.listPublicParticipants('fal', { userId: 'anonymous', staff: null });
  return { supabase, ratings: rows.map((row) => row.tournaments[0]?.hemaRating ?? null) };
}

describe("the public participants list and the HEMA Ratings export read the roster row's id first", () => {
  it('the public participants list', async () => {
    const resolveWeaponRatings = vi.fn(async (ids: string[]) => {
      const byId = new Map(
        ids.flatMap((id) =>
          RATINGS.has(id) ? [[id, { weightedRating: RATINGS.get(id)!, rank: null }]] : [],
        ),
      );
      return new Map([['longsword', { byId, byName: new Map() }]]);
    });

    const { supabase, ratings } = await participantsOf(
      { pA: PERSON_A, pB: PERSON_B, pC: PERSON_C },
      resolveWeaponRatings,
    );

    expect(ratings.map((rating) => rating?.weightedRating)).toEqual([1500, 1400, 1300]);
    expect(resolveWeaponRatings).toHaveBeenCalledWith(['hA', 'hB', 'hC'], [], ['longsword'], BEST);
    expect(selectsFor(supabase.from, 'persons')[0]).toContain(
      'hema_ratings_id, global_person_id, global_persons(hema_ratings_id)',
    );
  });

  // Two people have one name. One is linked and has no rating in this weapon: the rating found by the
  // name may be the other's (ruling 1509).
  it('the public participants list rates a linked person by the number, never by the name', async () => {
    const key = normalizePersonName(`${NAMED.given_name} ${NAMED.family_name}`);
    const found = { weightedRating: 1900, rank: 1 };

    const { ratings } = await participantsOf(
      { pA: PERSON_A, pU: UNRATED },
      async () => new Map([['longsword', { byId: new Map(), byName: new Map([[key, found]]) }]]),
    );

    expect(ratings).toEqual([null, found]);
  });

  it('the HEMA Ratings export', async () => {
    const row = (rated: SupabaseRow) => ({
      id: 'p',
      ...NAMED,
      club_id: null,
      gender_category: null,
      ...rated,
    });
    expect(
      [PERSON_A, PERSON_B, PERSON_C, UNRATED].map(
        (rated) => toSubmissionFighter(row(rated), new Map()).hemaRatingsId,
      ),
    ).toEqual(['hA', 'hB', 'hC', null]);

    const supabase = mockSupabase({
      persons: { data: [row(PERSON_A)], error: null },
      clubs: { data: [], error: null },
    });
    await (
      new ExportsService(supabase as never) as unknown as {
        fetchFightersAndClubs(ids: string[]): Promise<unknown>;
      }
    ).fetchFightersAndClubs(['p']);
    expect(selectsFor(supabase.from, 'persons')[0]).toMatch(
      /hema_ratings_id[\s\S]*global_persons \( country_code, hema_ratings_id \)/,
    );
  });
});
