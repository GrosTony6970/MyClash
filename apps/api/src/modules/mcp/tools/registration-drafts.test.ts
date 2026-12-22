import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../../common/testing/supabase-chain';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  id,
  OTHER_EVENT,
  resetWorld,
  savedDraft,
  sealedIn,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftRegistrations, type DraftRegistrationsArgs } from './registration-drafts';

/**
 * `draft_registrations` (slice S6; rulings 1049, 1050, 1061). Marie asks Claude to register three
 * people of FAL 2026 in the Longsword Open. The tool saves ONE draft and answers it in words; nobody is
 * registered before her "yes".
 */
const [LEA, TOM, PAUL, ANA] = [201, 202, 203, 204].map(id) as [string, string, string, string];
const onRoster = (pid: string, given: string, family: string, club?: string): SupabaseRow => ({
  id: pid,
  event_id: EVENT,
  given_name: given,
  family_name: family,
  clubs: club ? { name: club } : null,
});
const ROSTER = [
  onRoster(LEA, 'Léa', 'Martin', 'Lyon AMHE'),
  onRoster(TOM, 'Tom', 'Roux'),
  onRoster(PAUL, 'Paul', 'Petit'),
  onRoster(ANA, 'Ana', 'Costa'),
];
const entry = (n: number, person_id: string, status: string, seed: number | null = null) => ({
  id: id(n),
  tournament_id: TOURNAMENT,
  person_id,
  status,
  seed,
});
const named = (...names: string[]) => names.map((name) => ({ name }));

function run(people: DraftRegistrationsArgs['people'], over: object = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', people, ...over };
  return { h, result: draftRegistrations(args, caller, h.deps) };
}

/** The tool's refusal, checked to hold neither an id nor an address, with nothing saved. */
async function refused(people: DraftRegistrationsArgs['people'], over: object = {}) {
  const { h, result } = run(people, over);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

beforeEach(() => {
  resetWorld();
  world.persons = [
    ...ROSTER,
    { ...onRoster(id(205), 'Nils', 'Berg'), event_id: OTHER_EVENT },
  ] as SupabaseRow[];
  world.tournamentColumns = { max_participants: 8 };
});

describe('draft_registrations saves one draft', () => {
  it('of who is registered, who is left out and the places left, with its confirmation', async () => {
    world.registrations = [entry(301, PAUL, 'withdrawn'), entry(302, ANA, 'checked_in')];
    world.poolSeats = [{ id: id(310) }];
    // The world's own decoys hold a bracket of this Tournament.
    const readable = [{ kind: 'register', entrants: [], skipped: [] }];
    createDraftFromAction.mockResolvedValue(
      savedDraft({ draftType: 'registrations_add', readable }),
    );

    const { h, result } = run([
      { name: 'martin lea', seed: 3 },
      { name: 'Tom Roux' },
      { name: 'Paul Petit' },
      { name: 'Ana Costa' },
      { name: 'Roux Tom' },
    ]);
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'register',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          entrants: [
            { personId: LEA, name: 'Léa Martin', seed: 3 },
            { personId: TOM, name: 'Tom Roux' },
          ],
          skipped: [
            { name: 'Paul Petit', reason: 'withdrawn' },
            { name: 'Ana Costa', reason: 'checked_in' },
            { name: 'Tom Roux', reason: 'repeated_in_list' },
          ],
          placesLeft: 7,
          poolsMade: true,
          bracketMade: true,
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: readable, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ eventId: EVENT });
    expect(filtersFor(h.supabase.from, 'persons', 'eq')[0]).toEqual(['event_id', EVENT]);
    expect(selectsFor(h.supabase.from, 'tournaments')).toContain('id, name, status, entrant_kind');
    expect(filtersFor(h.supabase.from, 'phases', 'eq')).toEqual([['tournament_id', TOURNAMENT]]);
    expect(filtersFor(h.supabase.from, 'phases', 'in')).toEqual([
      ['type', ['single_elim', 'double_elim']],
    ]);
  });

  // Another person of the Event has the name: the club is what says which one. One of them is in.
  it('of two people of one name, each with their club', async () => {
    world.persons = [
      ...ROSTER,
      onRoster(id(206), 'Jean', 'Martin', 'Lyon AMHE'),
      onRoster(id(207), 'Martin', 'Jean'),
      onRoster(id(208), 'Jean', 'Martin', 'Salle Test'),
    ];
    world.registrations = [entry(301, id(208), 'waitlist')];
    await run([
      { name: 'Jean Martin', club: 'lyon amhe' },
      { name: 'Jean Martin', club: 'no club' },
      { name: 'Jean Martin', club: 'Salle Test' },
      { name: 'Tom Roux' },
    ]).result;

    expect(createDraftFromAction.mock.calls[0]?.[2]).toMatchObject([
      {
        entrants: [
          { personId: id(206), name: 'Jean Martin', club: 'Lyon AMHE' },
          { personId: id(207), name: 'Martin Jean', club: null },
          { personId: TOM, name: 'Tom Roux' },
        ],
        skipped: [{ name: 'Jean Martin', club: 'Salle Test', reason: 'waitlist' }],
      },
    ]);
    const [action] = createDraftFromAction.mock.calls[0]![2] as { entrants: object[] }[];
    expect(action!.entrants[2]).not.toHaveProperty('club');
  });

  it('says a seed somebody in the Tournament has, and takes it', async () => {
    world.registrations = [
      entry(301, PAUL, 'registered', 2),
      entry(302, ANA, 'withdrawn', 3),
    ] as SupabaseRow[];
    const { h, result } = run([
      { name: 'Tom Roux', seed: 2 },
      { name: 'Léa Martin', seed: 3 },
    ]);
    await result;
    expect(createDraftFromAction.mock.calls[0]?.[2]).toMatchObject([
      {
        entrants: [
          { personId: TOM, name: 'Tom Roux', seed: 2, seedTaken: true },
          { personId: LEA, name: 'Léa Martin', seed: 3 },
        ],
      },
    ]);
    const [action] = createDraftFromAction.mock.calls[0]![2] as { entrants: object[] }[];
    expect(action!.entrants[1]).not.toHaveProperty('seedTaken');
    expect(selectsFor(h.supabase.from, 'registrations')).toContain('id, person_id, status, seed');
  });

  it('says no limit when the Tournament has none', async () => {
    world.tournamentColumns = { max_participants: null };
    world.decoys = [{ id: id(6), tournament_id: TOURNAMENT, type: 'pool' }];
    await run(named('Tom Roux')).result;
    expect(createDraftFromAction.mock.calls[0]?.[2]).toMatchObject([
      { placesLeft: null, poolsMade: false, bracketMade: false },
    ]);
  });

  it('takes a list that fills the Tournament exactly', async () => {
    world.tournamentColumns = { max_participants: 2 };
    await run(named('Tom Roux', 'Léa Martin')).result;
    expect(createDraftFromAction).toHaveBeenCalledOnce();
  });
});

describe('draft_registrations refuses, and saves nothing', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run(named('Tom Roux'));
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });

  it('a caller who is no admin, an Event that is over, and a Tournament it cannot find', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused(named('Tom Roux'))).toBe(
      "Only the organisation's admins can make drafts at FAL 2026.",
    );
    expect(await refused(named('Tom Roux'), { tournament: 'sabre-open' })).toBe(
      'No Tournament "sabre-open" at FAL 2026 that you can see.',
    );
    world.eventStatus = 'completed';
    expect(await refused(named('Tom Roux'))).toBe(
      'FAL 2026 is over: nothing there can change now.',
    );
  });

  it('a team Tournament, and one that is over, before it reads anybody', async () => {
    world.entrantKind = 'team';
    expect(await refused(named('Tom Roux'))).toBe(
      'Longsword Open is a team Tournament: put people on its teams, or take them off, with draft_teams; a whole team goes out with draft_team_out.',
    );
    world.entrantKind = 'individual';
    for (const status of ['completed', 'archived']) {
      world.tournamentStatus = status;
      const { h, result } = run(named('Tom Roux'));
      expect(await result).toEqual({
        refusal: 'This Tournament has ended or been archived: nobody can be registered in it.',
      });
      expect(queriedTables(h.supabase.from)).not.toContain('persons');
    }
  });

  // One refusal, so Claude corrects the list once.
  it('every problem of the list at once: names, clubs and seeds, whoever has them', async () => {
    world.tournamentColumns = { max_participants: 1 };
    world.persons = [
      ...ROSTER,
      onRoster(id(206), 'Eva', 'Blanc', 'Salle Test'),
      onRoster(id(207), 'Eva', 'Blanc', 'Lyon AMHE'),
      onRoster(id(208), 'Max', 'Noir'),
      onRoster(id(209), 'Max', 'Noir'),
    ];
    const refusal = await refused([
      { name: 'Tom Roux', seed: 1 },
      { name: 'Paul Petit' },
      { name: 'Nils Berg', seed: 1 },
      { name: 'someone@example.com' },
      { name: 'Léa Martin', club: 'Salle Test' },
      { name: 'Eva Blanc' },
      { name: 'Max Noir' },
    ]);
    expect(refusal).toBe(
      'Not on FAL 2026: Nils Berg, person 4 of the list. Add them first with draft_people, or correct the name. ' +
        'With another club on FAL 2026: Léa Martin (Lyon AMHE). Ask again with that club, or give no club. ' +
        'Several people of one name on FAL 2026: Eva Blanc (Salle Test or Lyon AMHE). Say which one with `club`. ' +
        'Several people of one name in one club on FAL 2026, whom MyClash cannot tell apart: Max Noir (no club). ' +
        'Register them in MyClash. ' +
        'Seed 1 is given to more than one person.',
    );
  });

  // Counted once every name is one person: before that, how many are to register is not known.
  it('more people than places left, with both numbers', async () => {
    world.tournamentColumns = { max_participants: 1 };
    expect(await refused(named('Tom Roux', 'Paul Petit'))).toBe(
      'Longsword Open has 1 place left of 1, and this list registers 2. Nobody is put on the waiting list ' +
        'from here: draft fewer people, or make room in MyClash first.',
    );
  });

  it('a list of people who are all in already, each as they stand', async () => {
    world.registrations = [
      entry(301, LEA, 'registered'),
      entry(302, TOM, 'waitlist'),
      entry(303, PAUL, 'withdrawn'),
      entry(304, ANA, 'disqualified'),
    ];
    world.persons = [...ROSTER, onRoster(id(206), 'Léa', 'Martin', 'Salle Test')];
    const asked = [
      { name: 'Léa Martin', club: 'Lyon AMHE' },
      ...named('Tom Roux', 'Paul Petit', 'Ana Costa', 'Roux Tom'),
    ];
    expect(await refused(asked)).toBe(
      'Nobody to register: Longsword Open already has Léa Martin (Lyon AMHE, registered), Tom Roux (on the waiting ' +
        'list), Paul Petit (withdrawn), Ana Costa (disqualified).',
    );
  });
});
