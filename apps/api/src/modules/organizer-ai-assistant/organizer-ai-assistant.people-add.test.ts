import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import type { PersonPreviewed } from '../persons/people-preview';
import { EVENT_CHANGED_IN_APPLY } from './event-actions';
import { LICE_1, mockAddPeople, resetHarness, service } from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import { addPeopleAction } from './people-add-action';

/**
 * `add_people` in the draft engine (slice S6, ruling 1061): Marie's draft adds Léa, with an address,
 * and Tom. What becomes of the address is `organizer-ai-assistant.people-emails.test.ts`'s.
 */

const ADDRESS = 'lea@example.com';
const LEA: PersonPreviewed = {
  givenName: ' Léa ',
  familyName: 'Martin',
  club: 'AMHE Lyon',
  hemaRatingsId: '1234',
  email: ' Lea@Example.com ',
  sameName: true,
};
const TOM: PersonPreviewed = { givenName: 'Tom', familyName: 'Roux', club: ' ' };
const ACTION = addPeopleAction({
  people: [LEA, TOM],
  skipped: [{ name: 'Paul Petit', reason: 'already_on_roster' }],
  newClubs: [{ name: 'AMHE Lyon', like: 'Lyon AMHE' }],
  knownClubs: [{ name: 'ACT', is: 'Amicale du Club Test' }],
});
const REPORT = { done: ['Léa Martin', 'Tom Roux'], skipped: [], notSaved: [] };

beforeEach(() => {
  resetHarness();
  mockAddPeople.mockResolvedValue(REPORT);
});

const of = (...people: object[]) => ({ ...ACTION, people });
const TOM_OK = { givenName: 'Tom', familyName: 'Roux' };

describe('the save of an add_people draft', () => {
  it('is ready, and words who is added, who is skipped and the new clubs', async () => {
    seededWith({}, []);
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [ACTION], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'add_people',
        people: [
          {
            name: 'Léa Martin',
            club: 'AMHE Lyon',
            hemaRatingsId: '1234',
            hasEmail: true,
            sameName: true,
          },
          { name: 'Tom Roux', hasEmail: false },
        ],
        skipped: [{ name: 'Paul Petit', reason: 'already_on_roster' }],
        newClubs: [{ name: 'AMHE Lyon', like: 'Lyon AMHE' }],
        knownClubs: [{ name: 'ACT', is: 'Amicale du Club Test' }],
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  it.each([
    ['nobody', of(), 'A people draft adds somebody'],
    ['301 people', of(...Array(301).fill(TOM_OK)), 'At most 300 people in one draft'],
    ['no family name', of(TOM_OK, { givenName: 'Léa' }), 'The family name of person 2 is missing'],
    [
      'a name of spaces',
      of({ ...TOM_OK, givenName: '  ' }),
      'The given name of person 1 is missing',
    ],
    [
      'a long name',
      of({ ...TOM_OK, familyName: 'x'.repeat(101) }),
      'of person 1 is missing or too long',
    ],
    [
      'a long club',
      of({ ...TOM_OK, club: 'x'.repeat(201) }),
      'The club of person 1 is missing or too long',
    ],
    [
      'a long number',
      of({ ...TOM_OK, hemaRatingsId: '1'.repeat(101) }),
      'The HEMA Ratings id of person 1',
    ],
    [
      'an id as a name',
      of({ ...TOM_OK, familyName: LICE_1 }),
      'The family name of person 1 cannot be an id',
    ],
    ['a person that is a text', of(TOM_OK, 'Léa Martin' as never), 'Person 2 needs a given name'],
    [
      'an address that is none',
      of({ ...TOM_OK, hasEmail: true, email: 'tom(at)example.com' }),
      'The email of Tom Roux is not an address',
    ],
    [
      'an address the draft has lost',
      of({ ...TOM_OK, hasEmail: true }),
      'The email of Tom Roux is not in the draft any more',
    ],
  ])('refuses %s: saved failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action);
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });

  // Review M1: a text that holds an address would be stored, and answered, with the actions.
  it.each([
    ['givenName', 'given name'],
    ['familyName', 'family name'],
    ['club', 'club'],
    ['hemaRatingsId', 'HEMA Ratings id'],
  ])(
    'refuses an address in %s by the place in the list, and never quotes it',
    async (field, words) => {
      const action = of(TOM_OK, { ...TOM_OK, [field]: ADDRESS, email: 'x@', hasEmail: true });
      const errors = await savedErrors(action);
      expect(errors).toEqual([
        `The ${words} of person 2 cannot hold an at sign: an address goes in \`email\` only`,
        'The email of person 2 is not an address',
      ]);
      expect(errors.join()).not.toContain('example.com');
    },
  );

  it('takes 300 people', async () => {
    seededWith({}, []);
    const action = of(...Array(300).fill(TOM_OK));
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
      source: 'mcp',
    });
    expect(draft.status).toBe('ready');
  });

  it('is refused to the in-app chat, whatever its model sends', async () => {
    const db = seededWith({}, []);
    await expect(
      service().createDraftFromAction(EVENT, 'user-1', [ACTION], { source: 'chat' }),
    ).rejects.toThrow('Unsupported action: add_people');
    expect(db.writes).toEqual([]);
  });
});

describe('the Apply of an add_people draft', () => {
  const stored = () => {
    const [lea, tom] = ACTION['people'] as Array<Record<string, unknown>>;
    const { email: _email, ...without } = lea!;
    return {
      ...draftRow('people_add', [{ ...ACTION, people: [without, tom] }]),
      people_emails: [ADDRESS, null],
    };
  };

  it("writes through the roster's owner, with the address back, and answers its report", async () => {
    const db = seededWith({}, [stored()]);
    const answer = await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockAddPeople.mock.calls).toEqual([
      [
        EVENT,
        [
          {
            givenName: 'Léa',
            familyName: 'Martin',
            club: 'AMHE Lyon',
            hemaRatingsId: '1234',
            hasEmail: true,
            email: ADDRESS,
            sameName: true,
          },
          { givenName: 'Tom', familyName: 'Roux' },
        ],
        'user-1',
      ],
    ]);
    expect(answer.report).toEqual(REPORT);
    // Before the claim and again at the write: the Event, by its id.
    expect(selectsFor(db.from, 'events')).toEqual(['id', 'id']);
    expect(filtersFor(db.from, 'events', 'eq')).toEqual([
      ['id', EVENT],
      ['id', EVENT],
    ]);
  });

  it('refuses before the claim an Event that is gone, and one whose read failed', async () => {
    const gone = seededWith({ events: { rows: [] } }, [stored()]);
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed' },
    });
    expect(gone.writes).toEqual([]);

    const down = seededWith({ events: { data: null, error: { message: 'x', code: '08006' } } }, [
      stored(),
    ]);
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toThrow(
      'the read of events: connection_failure (08006)',
    );
    expect(down.writes).toEqual([]);
    expect(mockAddPeople).not.toHaveBeenCalled();
  });

  it('closes the draft when the Event goes between the two checks: nobody is added', async () => {
    const db = seededWith({ events: [{ data: { id: EVENT } }, { data: null }] }, [stored()]);
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockAddPeople).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'applied', people_emails: null },
      { status: 'failed' },
    ]);
  });

  it('refuses a draft whose addresses were lost: it never adds somebody without theirs', async () => {
    const db = seededWith({}, [{ ...stored(), people_emails: null }]);
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      status: 400,
      message: 'The email of Léa Martin is not in the draft any more',
    });
    expect(db.writes).toEqual([]);
  });
});
