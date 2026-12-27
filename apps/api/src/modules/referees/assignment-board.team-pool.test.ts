import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor, type TableSeed } from '../../common/testing/supabase-chain';
import {
  LYON,
  PARIS_LINKED,
  makeService,
  seedWith,
  SEED,
  boardRows,
} from './assignment-board.team-pool.fixtures';

// The length helper has reads of its own and its own test: every bout is five minutes here.
vi.mock('../schedule/match-lengths', () => ({
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 5]))),
  ),
}));

/** The board of `assignment-board.team-pool.fixtures.ts`: a team Pool and bracket bout beside open ones. */
describe('the referee board — a team Pool', () => {
  it('lists the teams by side key with no Registration, and marks the team Pool only', async () => {
    const { service, supabase } = makeService(SEED);

    const rows = await boardRows(service);

    const team = rows.pools.find((p) => p.id === 'pool-team');
    const open = rows.pools.find((p) => p.id === 'pool-open');
    expect(team?.uncheckedFighters).toBe(true);
    expect(open).not.toHaveProperty('uncheckedFighters');
    expect(team?.members).toEqual([
      expect.objectContaining({
        sideId: 'team-lyon',
        registrationId: null,
        personId: null,
        personName: 'Lyon Blades',
      }),
      expect.objectContaining({ sideId: 'team-paris', registrationId: null }),
    ]);
    expect(open?.members).toEqual([
      expect.objectContaining({
        sideId: 'reg-anna',
        registrationId: 'reg-anna',
        personId: 'g-anna',
      }),
    ]);
    // A team's seat names no Person: the rule-8 map holds Anna only.
    expect([...rows.fighterRegistrationIdsByPerson]).toEqual([['g-anna', ['reg-anna']]]);
    expect(selectsFor(supabase.from, 'pools')).toEqual([
      'id, phase_id, name, tier, sort_order, pool_members(registration_id, team_id, registrations(id, person_id, persons(id, global_person_id, given_name, family_name, club_id, clubs(name))), teams(id, name, color, logo_url)), matches(id, phase_id, planned_duration_override_minutes, scheduled_at, lice_id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, status)',
    ]);
  });

  it("gives each seat its kind, and a team's seat its colour and logo (the shared seat type)", async () => {
    const { service } = makeService(SEED);

    const rows = await boardRows(service);

    expect(rows.pools.find((p) => p.id === 'pool-team')?.members[0]).toEqual({
      sideId: 'team-lyon',
      kind: 'team',
      registrationId: null,
      personId: null,
      personName: 'Lyon Blades',
      clubLabel: null,
      colour: 'green',
      logoUrl: 'https://cdn/lyon.png',
    });
    expect(rows.pools.find((p) => p.id === 'pool-open')?.members).toEqual([
      {
        sideId: 'reg-anna',
        kind: 'individual',
        registrationId: 'reg-anna',
        personId: 'g-anna',
        personName: 'Anna Martin',
        clubLabel: null,
        colour: null,
        logoUrl: null,
      },
    ]);
  });
});

describe('the referee board — the members of a team (rule 8 by member, ruling 1106)', () => {
  it("reads the board's teams once, and maps each to its members' Global Persons", async () => {
    const { service, supabase } = makeService(SEED);

    const rows = await boardRows(service);

    // The Reserve is in; Eve, with no Global Person, is left out, never under ''.
    expect(rows.personIdsByTeam).toEqual(
      new Map([
        ['team-lyon', ['g-bruno', 'g-carl', 'g-chloe']],
        ['team-paris', ['g-dan']],
      ]),
    );
    // One read of the board's teams, paged by id: the first page, then the empty one after it.
    const ROSTER =
      'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
    expect(selectsFor(supabase.from, 'teams')).toEqual([ROSTER, ROSTER]);
    expect(filtersFor(supabase.from, 'teams', 'in')).toEqual([
      ['id', ['team-lyon', 'team-paris']],
      ['id', ['team-lyon', 'team-paris']],
    ]);
    const BRACKET =
      'id, phase_id, planned_duration_override_minutes, scheduled_at, lice_id, red_registration_id, blue_registration_id, bracket_slot_id, match_number_label, status, winner_registration_id, red_team_id, blue_team_id, winner_team_id, end_reason';
    expect(selectsFor(supabase.from, 'matches')).toEqual([BRACKET, BRACKET]);
  });

  it('marks the bracket bout of a team rule 8 cannot fully see', async () => {
    const { service } = makeService(SEED);

    const rows = await boardRows(service);

    expect(rows.pools.find((p) => p.id === 'match-tb-1')?.uncheckedFighters).toBe(true);
  });

  it('marks nothing when every team is named and linked', async () => {
    const { service } = makeService(seedWith(PARIS_LINKED));

    const rows = await boardRows(service);

    expect(rows.pools.filter((p) => p.uncheckedFighters).map((p) => p.id)).toEqual([]);
  });

  // Paris was deleted after the board read its Pool and bout: the roster read does not return it.
  it('marks the units of a team the roster read did not return, never as checked', async () => {
    const { service } = makeService({ ...seedWith(PARIS_LINKED), teams: { rows: [LYON] } });

    const rows = await boardRows(service);

    expect(rows.pools.filter((p) => p.uncheckedFighters).map((p) => p.id)).toEqual([
      'pool-team',
      'match-tb-1',
    ]);
  });

  const refusalOfChloe = async (matchId: string) => {
    const { service } = makeService(SEED);
    const error = await service
      .judgeWrite('event-1', {
        personId: 'g-chloe',
        role: 'arbitre_declarant',
        confirm: true,
        matchIds: [matchId],
      })
      .then(
        () => {
          throw new Error('expected a refusal');
        },
        (e: unknown) => e as ConflictException,
      );
    expect(error).toBeInstanceOf(ConflictException);
    return error.getResponse();
  };

  it("refuses the Reserve as referee elsewhere during her team's Pool bout: 409, fights_overlap", async () => {
    expect(await refusalOfChloe('m-a1')).toMatchObject({
      code: 'referee_impossible',
      reasons: [
        expect.objectContaining({
          code: 'fights_overlap',
          against: expect.objectContaining({ id: 'tm-1' }),
        }),
      ],
    });
  });

  it("refuses her elsewhere during her team's bracket bout: 409, fights_overlap", async () => {
    expect(await refusalOfChloe('ob-1')).toMatchObject({
      code: 'referee_impossible',
      reasons: [
        expect.objectContaining({
          code: 'fights_overlap',
          against: expect.objectContaining({ id: 'tb-1' }),
        }),
      ],
    });
  });
});

// The MCP door's notice (ruling 1126) reads the flag of the judged unit; the level is not looked at.
describe('the referee board — a judged write carries the unit flag (ruling 1126)', () => {
  type Write = { matchIds: string[] } | { poolId: string };
  const chloe = { personId: 'g-chloe', role: 'arbitre_declarant', confirm: false };
  const judged = (seed: Record<string, TableSeed>, write: Write) =>
    makeService(seed).service.judgeVerdict('event-1', { ...chloe, ...write });
  const LINKED = seedWith(PARIS_LINKED);
  it.each([
    ['a bracket bout of a team it cannot see', SEED, { matchIds: ['tb-1'] }, true],
    ['a bout of that team Pool', SEED, { matchIds: ['tm-1'] }, true],
    ['that team Pool as a whole', SEED, { poolId: 'pool-team' }, true],
    ['the bout once every team is named and linked', LINKED, { matchIds: ['tb-1'] }, false],
    ['a bout of two Fighters', SEED, { matchIds: ['m-a1'] }, false],
  ])('%s: uncheckedFighters %s', async (_label, seed, write, flag) => {
    expect((await judged(seed, write)).uncheckedFighters).toBe(flag);
  });
  it('throws when the roster read fails: never judged as checked', async () => {
    const teams = { data: null, error: { message: 'connection reset' } };
    await expect(judged({ ...SEED, teams }, { matchIds: ['tb-1'] })).rejects.toThrow();
  });
});
