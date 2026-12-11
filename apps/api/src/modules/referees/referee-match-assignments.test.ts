import { describe, expect, it } from 'vitest';
import {
  toRefereeMatchAssignments,
  toRegistrationPersons,
  toSidePeople,
  type RawRefereeAssignmentRow,
  type RawRegistrationRow,
} from './referee-match-assignments';

/** A Match-scoped row of Ada's on m-1 unless the case says otherwise. */
function row(over: Partial<RawRefereeAssignmentRow> = {}): RawRefereeAssignmentRow {
  return {
    scope_type: 'match',
    match_id: 'm-1',
    pool_id: null,
    role: 'head',
    conflicts_jsonb: [],
    global_persons: { id: 'gp-1', given_name: 'Ada', family_name: 'Lovelace' },
    ...over,
  };
}

const ADA_ON_M1 = {
  scopeType: 'match',
  matchId: 'm-1',
  poolId: null,
  personId: 'gp-1',
  personName: 'Ada Lovelace',
  role: 'head',
  confirmedReasons: [],
};

describe('toRefereeMatchAssignments', () => {
  it('projects a Match-scoped duty with the global person id', () => {
    expect(toRefereeMatchAssignments([row()])).toEqual([ADA_ON_M1]);
  });

  it('projects a Pool-scoped duty with its Pool and what was confirmed over', () => {
    const pool = row({
      scope_type: 'pool',
      match_id: null,
      pool_id: 'pool-a',
      conflicts_jsonb: [
        { code: 'own_pool', label: 'Longsword · A' },
        { code: 'bogus', label: 'x' },
      ],
    });
    expect(toRefereeMatchAssignments([pool])).toEqual([
      {
        ...ADA_ON_M1,
        scopeType: 'pool',
        matchId: null,
        poolId: 'pool-a',
        confirmedReasons: [{ code: 'own_pool', label: 'Longsword · A' }],
      },
    ]);
  });

  it('prefers a display name over the given/family pair', () => {
    const named = row({
      global_persons: {
        id: 'gp-1',
        given_name: 'Ada',
        family_name: 'Lovelace',
        display_name: 'A. Lovelace',
      },
    });
    expect(toRefereeMatchAssignments([named])[0]?.personName).toBe('A. Lovelace');
  });

  /** PostgREST returns a to-one embed as an object, or as a one-element array
   *  when it resolves through a unique constraint. Both reach this code. */
  it('reads the person embed whether it arrives as an object or a one-element array', () => {
    const asArray = row({
      global_persons: [{ id: 'gp-1', given_name: 'Ada', family_name: 'Lovelace' }],
    });
    expect(toRefereeMatchAssignments([asArray])).toEqual([ADA_ON_M1]);
  });

  /**
   * THE RULE. Emitting an unresolvable row under `''` would collapse every such
   * row onto one key, and the checker keys its commitments by person — so an
   * unidentified referee would "match" every unidentified fighter and the board
   * would raise a conflict for two people it cannot even name.
   */
  it('drops a row it cannot resolve to a person rather than keying it under an empty id', () => {
    expect(
      toRefereeMatchAssignments([
        row({ global_persons: null }),
        row({ global_persons: { given_name: 'No', family_name: 'Id' } }),
        row({ global_persons: undefined }),
      ]),
    ).toEqual([]);
  });

  it("drops a row with no role, or missing its own scope's target, or of a piste", () => {
    expect(
      toRefereeMatchAssignments([
        row({ role: null }),
        row({ match_id: null }),
        row({ scope_type: 'pool', match_id: null, pool_id: null }),
        row({ scope_type: 'pool', match_id: 'm-1', pool_id: null }),
        row({ scope_type: 'lice', match_id: null }),
      ]),
    ).toEqual([]);
  });

  it('keeps one row per role when a bout has a crew', () => {
    const crew = [
      row(),
      row({ role: 'side', global_persons: { id: 'gp-2', given_name: 'Grace' } }),
    ];
    expect(toRefereeMatchAssignments(crew)).toHaveLength(2);
  });
});

describe('toRegistrationPersons', () => {
  /**
   * `persons.global_person_id`, never `persons.id`. The two are different id
   * spaces; projecting the per-event one produces a map that matches no referee
   * assignment at all, so the board stays silent and looks healthy.
   */
  it('keys on the global person id, not the per-event person id', () => {
    const rows: RawRegistrationRow[] = [
      {
        id: 'reg-1',
        persons: {
          id: 'person-local-1',
          global_person_id: 'gp-1',
          given_name: 'Ada',
          family_name: 'Lovelace',
        },
      },
    ];

    expect(toRegistrationPersons(rows)).toEqual([
      { registrationId: 'reg-1', personId: 'gp-1', personName: 'Ada Lovelace' },
    ]);
  });

  it('reads the person embed whether it arrives as an object or a one-element array', () => {
    const rows: RawRegistrationRow[] = [
      { id: 'reg-1', persons: [{ id: 'person-local-1', global_person_id: 'gp-1' }] },
    ];

    expect(toRegistrationPersons(rows)[0]?.personId).toBe('gp-1');
  });

  /** Same rule as the assignments side, and the reason it matters is the same:
   *  two unlinked fighters must not collapse onto one key. */
  it('drops a registration whose person has no global identity', () => {
    const rows: RawRegistrationRow[] = [
      { id: 'reg-1', persons: { id: 'person-local-1', global_person_id: null } },
      { id: 'reg-2', persons: { id: 'person-local-2' } },
      { id: 'reg-3', persons: null },
    ];

    expect(toRegistrationPersons(rows)).toEqual([]);
  });

  /**
   * The false alarm this prevents, stated end to end: two people with no global
   * identity must not end up sharing a key, because the detector would then read
   * them as the same body.
   */
  it('never produces two rows that share an id when neither person is linked', () => {
    const rows: RawRegistrationRow[] = [
      { id: 'reg-1', persons: { id: 'person-local-1', global_person_id: null } },
      { id: 'reg-2', persons: { id: 'person-local-2', global_person_id: null } },
    ];

    const ids = toRegistrationPersons(rows).map((r) => r.personId);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('carries an empty name through rather than dropping an identified person', () => {
    const rows: RawRegistrationRow[] = [{ id: 'reg-1', persons: { global_person_id: 'gp-1' } }];

    expect(toRegistrationPersons(rows)).toEqual([
      { registrationId: 'reg-1', personId: 'gp-1', personName: '' },
    ]);
  });
});

describe('toSidePeople', () => {
  const member = (personId: string, name: string, position: number | null) => ({
    teamSlotId: `slot-${personId}`,
    personId,
    position,
    captain: false,
    name,
    globalPersonId: null,
    hemaRatingsId: null,
  });
  const roster = (teamId: string, members: ReturnType<typeof member>[]) => ({
    teamId,
    tournamentId: 't-1',
    name: teamId,
    slug: teamId,
    size: 3,
    seed: null,
    color: null,
    logoUrl: null,
    outStatus: null,
    members,
  });

  /**
   * The board's person check keys a human by the Person of the Event, `persons.id`: a Person with
   * no Global Person is still somebody. The referee lists stay on the Global Person.
   */
  it('names a Fighter by her Person of the Event, a Global Person or not', () => {
    const rows: RawRegistrationRow[] = [
      { id: 'reg-1', persons: { id: 'p-ada', global_person_id: 'gp-ada', given_name: 'Ada' } },
      { id: 'reg-2', persons: [{ id: 'p-bea', global_person_id: null, given_name: 'Bea' }] },
    ];

    expect(toSidePeople(rows, [])).toEqual([
      { sideId: 'reg-1', people: [{ personId: 'p-ada', personName: 'Ada' }] },
      { sideId: 'reg-2', people: [{ personId: 'p-bea', personName: 'Bea' }] },
    ]);
  });

  /** A Slot holder and a Reserve fight the whole team Match (ruling 1106). */
  it("names a team's Slot holders and Reserves", () => {
    const rosters = [
      roster('team-lyon', [member('p-ann', 'Ann', 1), member('p-res', 'Res', null)]),
    ];

    expect(toSidePeople([], rosters)).toEqual([
      {
        sideId: 'team-lyon',
        people: [
          { personId: 'p-ann', personName: 'Ann' },
          { personId: 'p-res', personName: 'Res' },
        ],
      },
    ]);
  });

  /**
   * Every side is listed, a team with nobody named too. Left out, its key would stay unknown to
   * the board, which would then ask again and again for a list that never names it.
   */
  it('lists a team with nobody named, with no people', () => {
    expect(toSidePeople([], [roster('team-empty', [])])).toEqual([
      { sideId: 'team-empty', people: [] },
    ]);
  });

  /** A Registration whose Person cannot be read names nobody, never a person under ''. */
  it('lists a Registration whose Person was not read, with no people', () => {
    const rows: RawRegistrationRow[] = [
      { id: 'reg-1', persons: null },
      { id: 'reg-2', persons: { given_name: 'No id' } },
    ];

    expect(toSidePeople(rows, [])).toEqual([
      { sideId: 'reg-1', people: [] },
      { sideId: 'reg-2', people: [] },
    ]);
  });
});
