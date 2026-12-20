import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  queriedTables,
  type SupabaseRow,
} from '../../../common/testing/supabase-chain';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  DRAFT,
  EVENT,
  forbidden,
  harness,
  id,
  OTHER_EVENT,
  resetWorld,
  savedDraft,
  sealedIn,
  SHOWN,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftPeople, type DraftPeopleArgs } from './people-drafts';

/**
 * `draft_people` (slice S6; rulings 1049, 1050, 1053, 1061). Marie gives Claude three fighters for
 * FAL 2026, one with an address. The tool saves ONE draft of who would be added and answers it in
 * words; nobody is on the Event before her "yes", and no address is ever said back.
 */

const LEA = { givenName: ' Léa ', familyName: 'Martin', email: 'Lea@example.com' };
const TOM = { givenName: 'Tom', familyName: 'Roux', club: 'AMHE Lyon' };
const PAUL = { givenName: 'Paul', familyName: 'Petit' };

const onRoster = (n: number, given: string, family: string, over: SupabaseRow = {}) => ({
  id: id(n),
  event_id: EVENT,
  given_name: given,
  family_name: family,
  email: null,
  ...over,
});

function run(people: DraftPeopleArgs['people'], event = 'fal-2026') {
  const h = harness();
  return { h, result: draftPeople({ event, people }, caller, h.deps) };
}

/** The tool's refusal, checked to hold neither an id nor an address, with nothing saved. */
async function refused(people: DraftPeopleArgs['people']): Promise<string> {
  const { h, result } = run(people);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}

beforeEach(resetWorld);

describe('draft_people saves one draft', () => {
  it('of who would be added, who is skipped and the new clubs, with its confirmation', async () => {
    world.persons = [
      onRoster(101, 'Paul', 'Petit'),
      onRoster(102, 'Léa', 'Martin', { email: 'other@example.org' }),
      onRoster(103, 'Tom', 'Roux', { event_id: OTHER_EVENT }),
    ];
    world.clubsFound = {
      'AMHE Lyon': [{ id: id(110), name: 'Lyon AMHE', confidence: 'medium' }],
    };
    const readable = [
      { kind: 'add_people', people: [], skipped: [], newClubs: [], knownClubs: [] },
    ];
    createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'people_add', readable }));

    const { h, result } = run([LEA, TOM, PAUL]);
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledTimes(1);
    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'add_people',
          people: [
            {
              givenName: 'Léa',
              familyName: 'Martin',
              hasEmail: true,
              email: 'lea@example.com',
              sameName: true,
            },
            { givenName: 'Tom', familyName: 'Roux', club: 'AMHE Lyon' },
          ],
          skipped: [{ name: 'Paul Petit', reason: 'already_on_roster' }],
          newClubs: [{ name: 'AMHE Lyon', like: 'Lyon AMHE' }],
          knownClubs: [],
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: readable, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ draftId: DRAFT, eventId: EVENT, updatedAt: SHOWN });
    expect(filtersFor(h.supabase.from, 'persons', 'eq')[0]).toEqual(['event_id', EVENT]);
  });
});

describe('draft_people refuses, and saves nothing', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run([LEA]);
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });

  it('an Event it cannot find, a caller who is no admin, and an Event that is over', async () => {
    expect(await run([LEA], 'nope').result).toEqual({
      refusal: 'No Event "nope" that you can see.',
    });
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused([LEA])).toBe(
      "Only the organisation's admins can make drafts at FAL 2026.",
    );
    world.eventStatus = 'completed';
    expect(await refused([LEA])).toBe('FAL 2026 is over: nothing there can change now.');
  });

  // Review M1: a refused draft is stored whole, so this is asked before anything is saved.
  it('an address in a name or a club, and one that is no address, all at once, quoting none', async () => {
    const refusal = await refused([
      LEA,
      { ...TOM, familyName: 'tom@example.com' },
      { ...PAUL, club: 'paul@example.com' },
      { ...PAUL, email: 'paul(at)example.com' },
    ]);
    expect(refusal).toBe(
      'MyClash cannot add these people: The family name of person 2 cannot hold an at sign: an address goes in ' +
        '`email` only; The club of person 3 cannot hold an at sign: an address goes in `email` only; The email ' +
        'of Paul Petit is not an address.',
    );
  });

  it('asks that before it reads the roster', async () => {
    const { h, result } = run([{ ...TOM, familyName: 'tom@example.com' }]);
    await result;
    expect(queriedTables(h.supabase.from)).not.toContain('persons');
    expect(h.supabase.rpc).not.toHaveBeenCalled();
  });

  it('a list with nobody left to add, naming them and no address', async () => {
    world.persons = [
      onRoster(101, 'Léa', 'Martin', { email: 'lea@example.com' }),
      onRoster(102, 'Paul', 'Petit'),
    ];
    expect(await refused([LEA, PAUL])).toBe(
      'Nobody to add: FAL 2026 already has Léa Martin, Paul Petit (matched by email, or by name ' +
        'for a person given with no email).',
    );
  });
});
