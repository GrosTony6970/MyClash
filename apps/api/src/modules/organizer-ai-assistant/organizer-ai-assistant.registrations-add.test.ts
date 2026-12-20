import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  mockCreateRegistration,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * `register` in the draft engine (slice S6, ruling 1061): Marie's draft registers Léa, Tom and Ana in
 * the Longsword Open, at the Lyon Open. Before her yes, the Tournament and the roster can change.
 */
const pid = (n: number) => `d0000000-0000-4000-8000-00000000000${n}`;
const [LEA, TOM, ANA] = [pid(1), pid(2), pid(3)] as [string, string, string];
const ACTION = {
  kind: 'register',
  tournamentId: TOURNAMENT_1,
  name: 'Longsword Open',
  entrants: [
    { personId: LEA, name: 'Léa Roux', seed: 1 },
    { personId: TOM, name: 'Tom Berger' },
    { personId: ANA, name: 'Ana Costa' },
  ],
  skipped: [{ name: 'Paul Petit', reason: 'withdrawn' }],
  placesLeft: 5,
  poolsMade: false,
};

const person = (id: string, given: string, family: string, event_id = EVENT): SupabaseRow => ({
  id,
  event_id,
  given_name: given,
  family_name: family,
  clubs: null,
});
const ROSTER = [
  person(LEA, 'Léa', 'Roux'),
  person(TOM, 'Tom', 'Berger'),
  person(ANA, 'Ana', 'Costa'),
];
const tournament = (over: SupabaseRow = {}): SupabaseRow => ({
  id: TOURNAMENT_1,
  event_id: EVENT,
  name: 'Longsword Open',
  status: 'published',
  entrant_kind: 'individual',
  max_participants: 8,
  ...over,
});
const entry = (n: number, person_id: string, status = 'registered'): SupabaseRow => ({
  id: `r-${n}`,
  tournament_id: TOURNAMENT_1,
  person_id,
  status,
});
/** Canned: the read of the seats filters on its embed, which a seeded table does not model. */
const seats = (made: boolean): TableSeed => ({ data: made ? [{ id: 's-1' }] : [], error: null });

const tables = (over: Record<string, TableSeed> = {}): Record<string, TableSeed> => ({
  tournaments: { rows: [tournament()] },
  persons: { rows: ROSTER },
  registrations: { rows: [] },
  pool_members: seats(false),
  ...over,
});
/** The Lyon Open with the draft waiting, and Marie's yes to it. */
function yes(over: Record<string, TableSeed> = {}, action: object = ACTION) {
  const db = seededWith(tables(over), [draftRow('registrations_add', [action])]);
  return { db, apply: () => service().applyDraft(EVENT, 'draft-1', 'user-1') };
}

beforeEach(() => {
  resetHarness();
  mockCreateRegistration.mockReset().mockResolvedValue({ id: 'r-new', mintedIdentity: null });
});
afterEach(() => vi.restoreAllMocks());

describe('the save of a register draft', () => {
  it('is ready, and words who is registered, who is left out and the places', async () => {
    seededWith(tables(), []);
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [ACTION], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'register',
        tournament: 'Longsword Open',
        entrants: [{ name: 'Léa Roux', seed: 1 }, { name: 'Tom Berger' }, { name: 'Ana Costa' }],
        skipped: [{ name: 'Paul Petit', reason: 'withdrawn' }],
        placesLeft: 5,
        poolsMade: false,
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  it('words a name that holds an id or an address as none', async () => {
    seededWith(tables(), []);
    const action = {
      ...ACTION,
      name: `Open ${LEA}`,
      skipped: [{ name: 'lea@example.com', reason: 'waitlist' }],
      placesLeft: null,
      poolsMade: true,
    };
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
      source: 'mcp',
    });
    expect(draft.readable).toEqual([
      expect.objectContaining({
        tournament: undefined,
        skipped: [{ name: undefined, reason: 'waitlist' }],
        placesLeft: null,
        poolsMade: true,
      }),
    ]);
    expect(JSON.stringify(draft.readable)).not.toContain('@');
  });

  const of = (...entrants: unknown[]) => ({ ...ACTION, entrants });
  const one = ACTION.entrants[1]!;
  it.each([
    ['nobody', of(), 'A registrations draft registers somebody'],
    ['301 people', of(...Array(301).fill(one)), 'At most 300 people in one draft'],
    ['a person by name', of({ ...one, personId: 'Tom Berger' }), 'Person 1 is nobody of the Event'],
    ['a person with no name', of(one, { personId: LEA }), 'Person 2 has no name to show'],
    ['an address as a name', of({ ...one, name: 'tom@example.com' }), 'Person 1 has no name'],
    ['one person twice', of(one, one), 'Nobody is registered twice in one draft'],
    ['a seed of 0', of({ ...one, seed: 0 }), 'A seed is a whole number, 1 or more'],
    [
      'one seed twice',
      of({ ...one, seed: 2 }, { ...ACTION.entrants[0], seed: 2 }),
      'Seed 2 is given to more than one person',
    ],
    ['no name of the Tournament', { ...ACTION, name: '' }, 'must hold the name the Tournament had'],
    ['no Tournament', { ...ACTION, tournamentId: undefined }, 'names its Tournament'],
  ])('refuses %s: saved failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action, tables());
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
    expect(errors.join()).not.toContain('@');
  });

  it('is refused to the in-app chat, whatever its model sends', async () => {
    const db = seededWith(tables(), []);
    await expect(
      service().createDraftFromAction(EVENT, 'user-1', [ACTION], { source: 'chat' }),
    ).rejects.toThrow('Unsupported action: register');
    expect(db.writes).toEqual([]);
  });
});

describe('the Apply of a register draft, before its claim', () => {
  const changed = { code: 'event_changed', message: EVENT_CHANGED };
  it.each<[string, Record<string, TableSeed>, object]>([
    ['the Tournament is gone', { tournaments: { rows: [] } }, changed],
    [
      'the Tournament is another Event’s',
      { tournaments: { rows: [tournament({ event_id: 'event-2' })] } },
      changed,
    ],
    ['it is renamed', { tournaments: { rows: [tournament({ name: 'Sabre Open' })] } }, changed],
    [
      'it is a team Tournament now',
      { tournaments: { rows: [tournament({ entrant_kind: 'team' })] } },
      changed,
    ],
    ['somebody left the Event', { persons: { rows: ROSTER.slice(1) } }, changed],
    [
      'somebody is on another Event',
      { persons: { rows: [person(LEA, 'Léa', 'Roux', 'event-2'), ...ROSTER.slice(1)] } },
      changed,
    ],
    [
      'somebody is renamed',
      { persons: { rows: [person(LEA, 'Léa', 'Blanc'), ...ROSTER.slice(1)] } },
      changed,
    ],
    ['its Pools were made since', { pool_members: seats(true) }, changed],
    ...(['completed', 'archived'] as const).map(
      (status): [string, Record<string, TableSeed>, object] => [
        `it is ${status}`,
        { tournaments: { rows: [tournament({ status })] } },
        {
          code: 'tournament_over',
          message: 'This Tournament has ended or been archived: nobody can be registered in it.',
        },
      ],
    ),
    [
      'it has fewer places than people',
      { tournaments: { rows: [tournament({ max_participants: 2 })] } },
      {
        code: 'tournament_full',
        message:
          'This Tournament has fewer places left (2) than this draft registers people (3). Ask for a new draft with fewer.',
      },
    ],
  ])('refuses when %s: the draft stays open, and nobody is registered', async (_w, over, body) => {
    const { db, apply } = yes(over);
    const refused = (await apply().catch((e: unknown) => e)) as ConflictException;

    expect(refused).toBeInstanceOf(ConflictException);
    expect(refused.getResponse()).toEqual(body);
    expect(db.writes).toEqual([]);
    expect(mockCreateRegistration).not.toHaveBeenCalled();
  });

  it('counts the places for those still to enter, not for who is in already', async () => {
    const { apply } = yes({
      tournaments: { rows: [tournament({ max_participants: 3 })] },
      registrations: { rows: [entry(1, LEA)] },
    });
    expect((await apply()).report).toEqual({
      done: ['Tom Berger', 'Ana Costa'],
      skipped: [{ name: 'Léa Roux', reason: 'registered' }],
      notSaved: [],
    });
  });

  it('reads the Tournament by its Event, the roster by its Event and the entries by the Tournament', async () => {
    const { db, apply } = yes({ pool_members: seats(true) }, { ...ACTION, poolsMade: true });
    await apply();

    // Twice: before the claim, and again at the write.
    expect(selectsFor(db.from, 'tournaments').filter((s) => s.includes('status'))).toEqual(
      Array(2).fill('id, name, status, entrant_kind'),
    );
    expect(filtersFor(db.from, 'tournaments', 'eq')).toContainEqual(['event_id', EVENT]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toContainEqual(['id', TOURNAMENT_1]);
    expect(filtersFor(db.from, 'persons', 'eq')[0]).toEqual(['event_id', EVENT]);
    expect(selectsFor(db.from, 'registrations')).toContain('id, person_id, status');
    expect(filtersFor(db.from, 'registrations', 'in')).toContainEqual([
      'tournament_id',
      [TOURNAMENT_1],
    ]);
    expect(selectsFor(db.from, 'pool_members')).toEqual(
      Array(2).fill('id, pools!inner(phases!inner(tournament_id))'),
    );
    expect(filtersFor(db.from, 'pool_members', 'eq')[0]).toEqual([
      'pools.phases.tournament_id',
      TOURNAMENT_1,
    ]);
    expect(filtersFor(db.from, 'pool_members', 'limit')[0]).toEqual([1]);
  });

  it.each(['tournaments', 'persons', 'registrations', 'pool_members'])(
    'a failed read of %s is a fault, and nobody is registered',
    async (table) => {
      quietFailedCalls();
      const { db, apply } = yes({
        [table]: { data: null, error: { message: 'x', code: '08006' } },
      });
      await expect(apply()).rejects.toThrow(`the read of ${table}: connection_failure (08006)`);
      expect(db.writes).toEqual([]);
    },
  );
});

describe('the Apply of a register draft', () => {
  it('registers each through the owner, in the order given, and answers by name', async () => {
    const { db, apply } = yes();
    mockCreateRegistration.mockResolvedValueOnce({ id: 'r-1', mintedIdentity: 'unmatchable' });
    mockCreateRegistration.mockResolvedValueOnce({ id: 'r-2', mintedIdentity: 'first_sighting' });

    const { report } = await apply();

    expect(mockCreateRegistration.mock.calls).toEqual([
      [TOURNAMENT_1, { personId: LEA, seed: 1 }],
      [TOURNAMENT_1, { personId: TOM }],
      [TOURNAMENT_1, { personId: ANA }],
    ]);
    expect(report).toEqual({
      done: ['Léa Roux', 'Tom Berger', 'Ana Costa'],
      skipped: [],
      notSaved: [],
      unmatchable: ['Léa Roux'],
    });
    expectNoRawIds(report);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
  });

  it.each(['registered', 'checked_in', 'waitlist', 'withdrawn', 'disqualified'])(
    'skips somebody who is %s by then, and says them as they stand',
    async (status) => {
      const { apply } = yes({ registrations: { rows: [entry(1, TOM, status)] } });
      const { report } = await apply();
      expect(report?.skipped).toEqual([{ name: 'Tom Berger', reason: status }]);
      expect(report?.done).toEqual(['Léa Roux', 'Ana Costa']);
    },
  );

  // Review M6: nothing leaves the list after its first write, or a 404 would read "nothing was written".
  it.each([
    ['a 404', new NotFoundException(`Tournament ${TOURNAMENT_1} not found`), 'notSaved'],
    ['a fault', new OwnWordsError('the write of registrations: connection_failure'), 'notSaved'],
    ['a 400', new BadRequestException('already registered in this tournament'), 'notSaved'],
    ['the last place gone', new ConflictException({ reason: 'tournament_full' }), 'noPlace'],
  ])('%s in the middle is one person’s: the next one goes on', async (_what, cause, list) => {
    const logged = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { db, apply } = yes();
    mockCreateRegistration.mockResolvedValueOnce({ id: 'r-1', mintedIdentity: null });
    mockCreateRegistration.mockRejectedValueOnce(cause);

    const { report } = await apply();

    expect(report).toEqual({
      done: ['Léa Roux', 'Ana Costa'],
      skipped: [],
      notSaved: [],
      [list]: ['Tom Berger'],
    });
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
    // By the place in the list: the log names nobody.
    expect(logged).toHaveBeenCalledWith(expect.stringMatching(/^person 2 of the list not/));
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Berger');
  });

  it('closes the draft when the Tournament changes between the two checks: nobody is registered', async () => {
    const { db, apply } = yes({
      tournaments: [
        { data: tournament() },
        { data: tournament() },
        { data: tournament({ name: 'Sabre Open' }) },
      ],
    });
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockCreateRegistration).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'applied' },
      { status: 'failed' },
    ]);
  });
});
