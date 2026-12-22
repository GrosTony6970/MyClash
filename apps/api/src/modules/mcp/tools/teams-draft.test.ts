import { beforeEach, describe, expect, it } from 'vitest';
import type { ReadableTeamsDraft } from '@myclash/types';
import {
  LYON_A,
  P,
  teamOwners,
  teamTables,
  type TeamWorld,
} from '../../organizer-ai-assistant/team-drafts.fixtures';
import { readableTeams } from '../../organizer-ai-assistant/teams-save-draft';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  resetWorld,
  savedDraft,
  sealedIn,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftTeams, type AskedTeam } from './teams-draft';

/**
 * `draft_teams` (slice S9, ruling 1080) through the real owners of the teams: what it saves, what it answers,
 * and every problem of a list in one refusal. What a team becomes is `teams-save-plan.test.ts`'s.
 */
function run(teams: AskedTeam[], over: Partial<TeamWorld> = {}, tournament = 'team-open') {
  world.tables = teamTables({ eventId: EVENT, tournamentId: TOURNAMENT, ...over }).tables;
  const h = harness();
  const deps = { ...(h.deps as object), ...teamOwners(h.supabase.service) } as never;
  return { h, result: draftTeams({ event: 'fal-2026', tournament, teams }, caller, deps) };
}

/** The tool's refusal: no id, no address, nothing saved. */
async function refused(...given: Parameters<typeof run>): Promise<string> {
  const { h, result } = run(...given);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

const as = (name: string, club?: string) => ({ name, ...(club && { club }) });
const SWAP: AskedTeam[] = [
  {
    name: 'lyon a',
    remove: [as('Paul Petit')],
    seats: [{ seat: 2, person: as('berger tom') }],
  },
  { name: 'Paris B', remove: [as('Tom Berger')], seats: [{ seat: 2, person: as('Paul Petit') }] },
];

beforeEach(() => {
  resetWorld();
  // The engine answers the draft in the words of the action it saved.
  createDraftFromAction.mockImplementation(async (_event, _user, [action]) =>
    savedDraft({ readable: [readableTeams(action as Record<string, unknown>)] }),
  );
});

describe('draft_teams', () => {
  it('saves one draft of a swap between two teams, and answers both whole', async () => {
    const { h, result } = run(SWAP);
    const answer = (await result) as { draft: ReadableTeamsDraft[] };
    expect(createDraftFromAction).toHaveBeenCalledOnce();
    const [event, user, actions, options] = createDraftFromAction.mock.calls[0]!;
    expect([event, user, options]).toMatchObject([EVENT, caller.userId, { source: 'mcp' }]);
    expect(actions).toHaveLength(1);
    expect(answer).toMatchObject({ status: 'ready', ...CONFIRMED });
    expect(sealedIn(answer)).toMatchObject({ eventId: EVENT });
    const [draft] = answer.draft;
    expect(
      draft!.teams.map(({ team, after }) => [team, after.seats.map((s) => s.person?.name)]),
    ).toEqual([
      ['Lyon A', ['Marc Duval', 'Tom Berger', 'Hugo Blanc']],
      ['Paris B', ['Léa Roux', 'Paul Petit', undefined]],
    ]);
    expectNoRawIds(answer);
    expect(h.supabase.writes).toEqual([]);
    expect(h.supabase.rpc.mock.calls.map(([name]) => name)).not.toContain('save_teams');
  });

  it('takes a new team, its Reserves, its Captain and its colour', async () => {
    const nice: AskedTeam = {
      name: ' Nice ',
      create: true,
      people: [as('Nils Faure'), as('Jean Martin', 'Lyon AMHE')],
      reserves: { add: [as('Zoé Lambert')] },
      captain: as('nils faure'),
      color: 'red',
      seed: 3,
    };
    const answer = (await run([nice]).result) as { draft: ReadableTeamsDraft[] };
    expect(answer.draft[0]!.teams[0]).toMatchObject({
      team: 'Nice',
      isNew: true,
      color: { before: null, after: 'red' },
      seed: { before: null, after: 3 },
      after: {
        seats: [
          { seat: 1, person: { name: 'Nils Faure' } },
          { seat: 2, person: { name: 'Jean Martin', club: 'Lyon AMHE' } },
          { seat: 3, person: null },
        ],
        reserves: [{ name: 'Zoé Lambert' }],
        captain: { name: 'Nils Faure' },
      },
    });
  });

  it('a rule broken: refused with the rule, then drafted once it is accepted', async () => {
    const over = { tournament: { team_rules: [{ kind: 'club_same', min: 3 }] } };
    const lyon: AskedTeam = {
      name: 'Lyon A',
      remove: [as('Paul Petit')],
      seats: [{ seat: 2, person: as('Nils Faure') }],
    };
    expect(await refused([lyon], over)).toMatch(
      /^Lyon A breaks a team rule: 2 of one Club on the seats: at least 3\. .* Only after a clear yes/,
    );
    const answer = (await run([{ ...lyon, accept: ['club_same'] }], over).result) as {
      draft: ReadableTeamsDraft[];
    };
    expect(answer.draft[0]!.teams[0]!.rules).toMatchObject([
      { accepted: 'now', words: 'accepted although: 2 of one Club on the seats: at least 3.' },
    ]);
  });

  it('never makes a team of a misspelt name: it lists the teams there are', async () => {
    expect(await refused([{ name: 'Lyon AA', remove: [as('Marc Duval')], seed: 1 }])).toBe(
      'No team Lyon AA here. Its teams: Lyon A, Paris B. For a new team, give `create`: true.',
    );
  });

  // Two teams of one name: the first gives it up in the same draft.
  it('renames a team and makes a new one of its old name, each told apart', async () => {
    const list: AskedTeam[] = [
      { name: 'Lyon A', newName: 'Lyon C' },
      { name: 'Lyon A', create: true, people: [as('Nils Faure')] },
    ];
    const answer = (await run(list).result) as { draft: ReadableTeamsDraft[] };
    expect(answer.draft[0]!.teams).toMatchObject([
      { team: 'Lyon A', isNew: false, newName: 'Lyon C' },
      { team: 'Lyon A', isNew: true },
    ]);
    resetWorld();
    const words = await refused([
      { ...list[0]!, seats: [{ seat: 3, person: as('Nils Faure') }] },
      { ...list[1]!, people: [as('Zoé Lambert'), as('Marc Duval')], captain: as('Paul Petit') },
    ]);
    expect(words).toBe(
      'Hugo Blanc has seat 3 of Lyon A, now Lyon C, which this takes: does Hugo Blanc leave the team, or ' +
        'become a Reserve? Ask, then name them in `remove` or in `reserves.add`. ' +
        'Paul Petit is not on the new Lyon A after this change, so they cannot be its Captain. ' +
        'Marc Duval is on Lyon A, now Lyon C: take them off it in the same draft, with `remove` on ' +
        'that team.',
    );
  });

  it('a new team of a name there is, which nobody gives up, is refused; so is a team said twice', async () => {
    expect(
      await refused([
        { name: 'Lyon A', seed: 1 },
        { name: 'lyon a', create: true },
      ]),
    ).toBe(
      'There is a team lyon a already: leave out `create` to change it, or ask for another name.',
    );
    expect(
      await refused([
        { name: 'Lyon A', seed: 1 },
        { name: 'lyon a', color: 'red' },
      ]),
    ).toContain('lyon a is in the list twice: say everything about a team once.');
  });

  it('says every problem of a list at once: teams, names, seats', async () => {
    const words = await refused([
      { name: 'Lille', seed: 1 },
      {
        name: 'Paris B',
        seats: [{ seat: 4, person: as('Jean Martin') }],
        remove: [as('Pol Martn')],
      },
      { name: 'paris b', seats: [{ seat: 5, person: as('Zoé Lambert') }] },
    ]);
    for (const said of [
      'No team Lille here.',
      'paris b is in the list twice',
      'Not on FAL 2026: Pol Martn. Add them first with draft_people, or correct the name.',
      'Several people of one name on FAL 2026: Jean Martin (Lyon AMHE or Paris Escrime). Say which one',
      'Paris B has 3 seats, so it has no seat 5.',
    ]) {
      expect(words).toContain(said);
    }
  });

  // Pol may be Hugo, misspelt: his seat is asked about once the name is known.
  it('asks nothing about a displaced person while a name of the list is not found', async () => {
    const words = await refused([
      {
        name: 'Lyon A',
        remove: [as('Hugo Blnc')],
        seats: [{ seat: 3, person: as('Nils Faure') }],
      },
    ]);
    expect(words).toBe(
      'Not on FAL 2026: Hugo Blnc. Add them first with draft_people, or correct the name.',
    );
  });

  it('names the teams of a name that two of them share', async () => {
    const over = { paris: { seats: ['lea' as const], over: { name: 'LYON À' } } };
    expect(await refused([{ name: 'Lyon A', seed: 1 }], over)).toBe(
      'Several teams have the name Lyon A: change them on the Teams page of MyClash.',
    );
  });

  it.each(['completed', 'archived'])('refuses a Tournament that is %s', async (status) => {
    expect(await refused(SWAP, { tournament: { status } })).toBe(
      'This Tournament has ended or been archived: its teams can no longer be changed.',
    );
  });

  it('refuses a Tournament of Fighters, and one the Event does not have', async () => {
    expect(await refused(SWAP, { tournament: { entrant_kind: 'individual' } })).toBe(
      'Team Open takes Fighters one by one, so it has no teams: draft_registrations registers people in it.',
    );
    expect(await refused(SWAP, {}, 'sabre-open')).toBe(
      'No Tournament "sabre-open" at FAL 2026 that you can see.',
    );
  });

  it('refuses somebody who is no admin, an archived Event, and in maintenance', async () => {
    assertOrgRole.mockRejectedValue(forbidden());
    expect(await refused(SWAP)).toBe("Only the organisation's admins can make drafts at FAL 2026.");
    resetWorld();
    world.eventStatus = 'archived';
    expect(await refused(SWAP)).toBe('FAL 2026 is over: nothing there can change now.');
    resetWorld();
    world.readOnly = true;
    expect(await refused(SWAP)).toBe('MyClash is in maintenance: nothing can change right now.');
  });

  it('never quotes an address or an id given as a name', async () => {
    const words = await refused([
      { name: 'marie@example.org', seed: 1 },
      { name: 'Paris B', remove: [as(`Tom ${P.tom}`), as('tom@example.org')] },
      { name: `Lyon ${LYON_A}`, create: true },
    ]);
    expect(words).toContain('No team the name you gave here.');
    expect(words).toContain('Not on FAL 2026: person 1 of the list, person 2 of the list.');
    expect(words).toContain('A name of a team cannot hold an email address or an id');
  });
});
