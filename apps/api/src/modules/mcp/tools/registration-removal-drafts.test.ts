import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../../common/testing/supabase-chain';
import { refereeBoardLocked } from '../../referees/referee-lock';
import { registrationInForfeit } from '../../registrations/registration-forfeits';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  forceDeleteRegistration,
  harness,
  id,
  resetWorld,
  savedDraft,
  sealedIn,
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftUnregistrations, type DraftUnregistrationsArgs } from './registration-removal-drafts';

/**
 * `draft_unregistrations` (slice S6; rulings 1049, 1050, 1061). Marie asks Claude to take people of FAL
 * 2026 out of the Longsword Open. The tool saves ONE draft and answers it in words; nobody leaves before
 * her "yes", and the owner ("Unassign from") is only asked its checks.
 */
const onRoster = (n: number, given: string, family: string, club?: string): SupabaseRow => ({
  id: id(n),
  event_id: EVENT,
  given_name: given,
  family_name: family,
  clubs: club ? { name: club } : null,
});
/** Each person `2xx` who is in has the entry `3xx`. */
const entered = (n: number, status = 'registered'): SupabaseRow => ({
  id: id(n + 100),
  tournament_id: TOURNAMENT,
  person_id: id(n),
  status,
  seed: null,
});
const named = (...names: string[]) => names.map((name) => ({ name }));

function run(people: DraftUnregistrationsArgs['people'], over: object = {}) {
  const h = harness();
  const args = { event: 'fal-2026', tournament: 'longsword-open', people, ...over };
  return { h, result: draftUnregistrations(args, caller, h.deps) };
}

/** The tool's refusal, checked to hold neither an id nor an address, with nothing saved. */
async function refused(people: DraftUnregistrationsArgs['people'], over: object = {}) {
  const { h, result } = run(people, over);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

/** What the owner's check answers for some entries; every other one has no bout. */
const checked = (answers: Record<string, string[] | Error>) =>
  forceDeleteRegistration.mockImplementation(async (entry: string) => {
    const found = answers[entry] ?? [];
    if (found instanceof Error) throw found;
    return found;
  });

beforeEach(() => {
  resetWorld();
  world.persons = [
    onRoster(201, 'Léa', 'Martin', 'Lyon AMHE'),
    onRoster(202, 'Tom', 'Roux'),
    onRoster(203, 'Paul', 'Petit'),
    onRoster(204, 'Jean', 'Martin', 'Lyon AMHE'),
    onRoster(205, 'Martin', 'Jean', 'Salle Test'),
  ];
  world.registrations = [entered(201), entered(202, 'waitlist'), entered(204)];
});

describe('draft_unregistrations saves one draft', () => {
  it('of who goes and how many bouts with them, a shared bout counted once', async () => {
    checked({ [id(301)]: [id(50), id(51)], [id(304)]: [id(51)] });
    const readable = [{ kind: 'unregister', entrants: [], bouts: 2 }];
    createDraftFromAction.mockResolvedValue(
      savedDraft({ draftType: 'registrations_remove', readable }),
    );
    const { h, result } = run(named('martin lea', 'Jean Martin', 'Tom Roux', 'Roux Tom'));
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'unregister',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          entrants: [
            { registrationId: id(301), name: 'Léa Martin', bouts: 2 },
            // The other one of that name is on the Event, and not in this Tournament.
            { registrationId: id(304), name: 'Jean Martin', club: 'Lyon AMHE', bouts: 1 },
            { registrationId: id(302), name: 'Tom Roux', bouts: 0 },
          ],
          bouts: 2,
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
    // Its checks only, never its write.
    expect(forceDeleteRegistration.mock.calls).toEqual(
      [301, 304, 302].map((n) => [id(n), { checkOnly: true }]),
    );
    expect(filtersFor(h.supabase.from, 'persons', 'eq')[0]).toEqual(['event_id', EVENT]);
    expect(selectsFor(h.supabase.from, 'registrations')).toContain('id, person_id, status, seed');
    expect(filtersFor(h.supabase.from, 'registrations', 'in')[0]).toEqual([
      'tournament_id',
      [TOURNAMENT],
    ]);
  });
});

describe('draft_unregistrations refuses, and saves nothing', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run(named('Tom Roux'));
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });

  it('a caller who is no admin, a team Tournament and one that is over', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused(named('Tom Roux'))).toBe(
      "Only the organisation's admins can make drafts at FAL 2026.",
    );
    world.entrantKind = 'team';
    expect(await refused(named('Tom Roux'))).toBe(
      'Longsword Open is a team Tournament: put people on its teams, or take them off, with draft_teams; a whole team goes out with draft_team_out.',
    );
    world.entrantKind = 'individual';
    for (const status of ['completed', 'archived']) {
      world.tournamentStatus = status;
      expect(await refused(named('Tom Roux'))).toBe(
        'This Tournament has ended or been archived: nobody can be taken out of it from here.',
      );
    }
    expect(forceDeleteRegistration).not.toHaveBeenCalled();
  });

  // One refusal, so Claude corrects the list once. Paul is on the Event, and not in the Tournament.
  it('every problem of the list at once: the names, then who cannot go and why', async () => {
    world.persons.push(onRoster(206, 'Ana', 'Costa'), onRoster(207, 'Max', 'Noir'));
    world.registrations.push(entered(206), entered(207));
    checked({
      [id(301)]: new ConflictException({
        code: 'registration_has_started_bouts',
        message: `Cannot force-delete registration ${id(301)}: blocking matches`,
        blockingMatches: [{ matchId: id(50) }],
      }),
      [id(304)]: registrationInForfeit(),
      [id(306)]: registrationInForfeit(),
      [id(307)]: refereeBoardLocked(),
    });
    const asked = [
      ...named('Paul Petit', 'lea@example.com', 'Léa Martin', 'Jean Martin', 'Ana Costa'),
      { name: 'Max Noir' },
      { name: 'Tom Roux', club: 'Lyon AMHE' },
    ];
    expect(await refused(asked)).toBe(
      'Not in Longsword Open: Paul Petit, person 2 of the list. event_people gives the names of the people ' +
        'entered there. ' +
        'With another club in Longsword Open: Tom Roux (no club). Ask again with that club, or give no club. ' +
        'They fight or referee in a bout of this Tournament that has started or ended: Léa Martin. ' +
        'Withdraw them in MyClash, if they are not out already: the results stay. ' +
        'A forfeit of this Tournament names them: Jean Martin (Lyon AMHE), Ana Costa. It stays in the ' +
        'results. Withdraw them in MyClash, if they are not out already. ' +
        'The referees are locked, and a bout that would be deleted has some: Max Noir. Unlock the referees ' +
        'first, with draft_referee_unlock or in MyClash.',
    );
  });

  it('somebody who left while the list was read, with no id', async () => {
    checked({ [id(302)]: new NotFoundException(`Registration ${id(302)} not found`) });
    expect(await refused(named('Tom Roux'))).toBe(
      'Somebody of the list has just left the Tournament. Ask again.',
    );
  });
});
