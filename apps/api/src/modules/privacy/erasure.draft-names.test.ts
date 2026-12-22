/**
 * Both erasures take the person's name out of Claude's drafts (ruling 1067). The story: Marie's Event has
 * drafts that name Paul Martin, some answered, one waiting. Paul is erased. The history says "Removed
 * profile …", the waiting one is closed, and the drafts of an Event they never had to do with stay as they are.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  selectsFor,
  type RecordedWrite,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { eraseFromDrafts, namedInDrafts } from './draft-names';
import { PERSONAL, VERIFIED, liveErasure, type Call } from './erasure-live.fixtures';
import { pseudonymFor } from './erasure-redaction';

const PAUL = 'u-paul';
const PROFILE = 'gp-paul';
const MARKER = pseudonymFor(PROFILE);
const DRAFTS = 'organizer_ai_assistant_drafts';
const THEN = '2026-12-01T10:00:00.123456+00:00';

const NAME = { given_name: 'Paul', family_name: 'Martin' };
const entrant = (personId: string, name = 'Paul Martin') => ({ personId, name, club: 'Lyon' });
const register = (...entrants: unknown[]) => [
  { kind: 'register', name: 'Longsword Open', entrants, skipped: [] },
];
const draft = (
  id: string,
  event_id: string,
  actions: unknown,
  more: SupabaseRow = {},
): SupabaseRow => ({
  id,
  event_id,
  status: 'applied',
  applied_at: THEN,
  updated_at: THEN,
  proposed_actions_json: actions,
  people_emails: null,
  error: null,
  ...more,
});
const OPEN = { status: 'ready', applied_at: null };

/** Paul on Event 1 by a roster row, and on the referee list of Event 2 with no Person there. */
function world(drafts: SupabaseRow[], after?: (call: Call) => void) {
  const rows = drafts.map((row) => ({ ...row }));
  const paul = {
    ...PERSONAL,
    ...NAME,
    id: 'p-paul',
    event_id: 'e-1',
    global_person_id: PROFILE,
    claimed_by_user_id: PAUL,
  };
  const persons: SupabaseRow[] = [
    paul,
    { ...paul, id: 'p-namesake', global_person_id: 'gp-2', claimed_by_user_id: null },
  ];
  const erasure = liveErasure(
    {
      global_persons: [
        {
          id: PROFILE,
          claimed_by_user_id: PAUL,
          merged_into_id: null,
          display_name: 'Paul Martin',
          ...NAME,
        },
      ],
      persons,
      others: {
        registrations: [{ id: 'reg-paul', person_id: 'p-paul' }],
        event_referees: [{ event_id: 'e-2', person_id: PROFILE }],
        referee_qualifications: [{ event_id: 'e-3', person_id: PROFILE }],
      },
      drafts: rows,
    },
    after,
    { ...VERIFIED, data: { email: 'paul@example.test', email_confirmed_at: THEN } },
  );
  const find = (id: string) => rows.find((row) => row['id'] === id)!;
  return {
    ...erasure,
    paul,
    persons,
    rows,
    find,
    actionsOf: (id: string) => find(id)['proposed_actions_json'],
  };
}
const nameWrites = (writes: RecordedWrite[]) =>
  writes.filter(({ row }) => 'proposed_actions_json' in ((row ?? {}) as SupabaseRow));

const DOORS = [
  ['an account deletion', (w: ReturnType<typeof world>) => w.service.redactSubject(PAUL)],
  [
    'an anonymisation',
    async (w: ReturnType<typeof world>) => (await w.service.anonymiseGlobalPerson(PROFILE)).counts,
  ],
] as const;

afterEach(() => vi.restoreAllMocks());

describe.each(DOORS)('%s', (_, erase) => {
  it('replaces the name in every draft of their Events, and in no other Event', async () => {
    const list = (people: unknown[]) => [{ kind: 'add_people', people, skipped: [] }];
    const paul = { givenName: 'Paul', familyName: 'Martin', club: 'Lyon' };
    const w = world([
      draft('applied', 'e-1', register(entrant('p-paul'), entrant('p-namesake'))),
      draft('rejected', 'e-1', list([paul]), { status: 'rejected', applied_at: null }),
      draft('referee', 'e-2', [{ kind: 'update_referees', off: [entrant(PROFILE)] }]),
      draft('off the list', 'e-3', [{ kind: 'update_referees', off: [entrant(PROFILE)] }]),
      // Renamed on the Event since, and named by the Registration alone.
      draft('draw', 'e-1', [
        { kind: 'draw_pool_round', goOn: [{ entrantId: 'reg-paul', name: 'Pol M.' }] },
      ]),
      draft('elsewhere', 'e-9', list([paul])),
    ]);
    const counts = await erase(w);

    const gone = { personId: 'p-paul', name: MARKER };
    expect(w.actionsOf('applied')).toEqual(register(gone, entrant('p-namesake')));
    expect(w.actionsOf('rejected')).toEqual(list([{ givenName: MARKER, familyName: '' }]));
    const off = [{ kind: 'update_referees', off: [{ personId: PROFILE, name: MARKER }] }];
    expect(w.actionsOf('referee')).toEqual(off);
    expect(w.actionsOf('off the list')).toEqual(off);
    const goOn = [{ entrantId: 'reg-paul', name: MARKER }];
    expect(w.actionsOf('draw')).toEqual([{ kind: 'draw_pool_round', goOn }]);
    expect(w.actionsOf('elsewhere')).toEqual(list([paul]));
    expect(counts).toMatchObject({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 5 });
    // Answered drafts: they stay as they were answered.
    expect(w.find('applied')).toMatchObject({ status: 'applied', error: null });
  });

  it('closes an open draft that is about them, in the one write that takes the name out', async () => {
    const other = [{ kind: 'register', name: 'Open', entrants: [entrant('p-namesake')] }];
    const w = world([
      draft('waiting', 'e-1', register(entrant('p-paul')), OPEN),
      draft('chat', 'e-1', [{ kind: 'assign_referee', userId: PROFILE, role: 'table' }], OPEN),
      draft('somebody else', 'e-1', other, OPEN),
    ]);
    const counts = await erase(w);

    for (const id of ['waiting', 'chat']) {
      expect(w.find(id)).toMatchObject({
        status: 'rejected',
        rejected_by_user_id: null,
        people_emails: null,
        error: 'people_draft_closed',
      });
    }
    expect(w.actionsOf('waiting')).toEqual(register({ personId: 'p-paul', name: MARKER }));
    expect(w.find('somebody else')).toMatchObject({ ...OPEN, proposed_actions_json: other });
    expect(counts).toMatchObject({ [DRAFTS]: 2, [`${DRAFTS}.names`]: 1 });
    expect(nameWrites(w.db.writes)).toHaveLength(2);
  });

  it('finds a draft saved while it ran', async () => {
    const w: ReturnType<typeof world> = world([], ({ table, op, nth }) => {
      if (table === 'persons' && op === 'update' && nth === 1) {
        const people = [{ givenName: 'Paul', familyName: 'Martin' }];
        w.rows.push(draft('late', 'e-1', [{ kind: 'add_people', people }], OPEN));
      }
    });
    await erase(w);
    expect(w.find('late')).toMatchObject({ status: 'rejected' });
    expect(JSON.stringify(w.rows)).not.toContain('Martin');
  });

  it('a failed read stops it while everything that finds them stands, and a retry ends it', async () => {
    quietFailedCalls();
    const w = world([draft('d', 'e-1', register(entrant('p-paul')))]);
    const ask = w.db.from.getMockImplementation()!;
    failCall(w.db.from, { table: DRAFTS, verb: 'select', columns: COLUMNS });
    await expect(erase(w)).rejects.toThrow(`the read of ${DRAFTS}`);
    expect(w.paul).toMatchObject({ claimed_by_user_id: PAUL, email: PERSONAL.email, ...NAME });
    expect(JSON.stringify(w.rows)).toContain('Paul Martin');

    w.db.from.mockImplementation(ask);
    await erase(w);
    expect(w.actionsOf('d')).toEqual(register({ personId: 'p-paul', name: MARKER }));
  });
});

// An import links a row to the account once the last read is done: only the write of the claims meets it.
it('a deletion takes the name out of the Event of a row that landed last', async () => {
  const w: ReturnType<typeof world> = world(
    [draft('d', 'e-7', register(entrant('p-last')))],
    ({ table, op }) => {
      if (table !== 'follows' || op !== 'delete') return;
      w.persons.push({ ...w.paul, id: 'p-last', event_id: 'e-7', claimed_by_user_id: PAUL });
    },
  );
  await w.service.redactSubject(PAUL);
  expect(w.actionsOf('d')).toEqual(register({ personId: 'p-last', name: MARKER }));
});

const COLUMNS = 'id, status, applied_at, updated_at, proposed_actions_json';

describe('the drafts an erasure writes', () => {
  const REACH = { globalPersonIds: [PROFILE], personIds: ['p-paul'] };
  const run = (w: ReturnType<typeof world>, who = namedInDrafts(PROFILE)) =>
    eraseFromDrafts(w.db.service as never, who, REACH);

  it('asks for the rows that are theirs, and for the drafts of their Events, page after page', async () => {
    const w = world([draft('d', 'e-1', register(entrant('p-paul')))]);
    await run(w);

    const asked = (table: string) => [
      selectsFor(w.db.from, table),
      filtersFor(w.db.from, table, 'in'),
    ];
    expect(asked('persons')).toEqual([['event_id, given_name, family_name'], [['id', ['p-paul']]]]);
    expect(asked('global_persons')).toEqual([
      ['display_name, given_name, family_name'],
      [['id', [PROFILE]]],
    ]);
    expect(asked('registrations')).toEqual([['id'], [['person_id', ['p-paul']]]]);
    expect(asked('event_referees')).toEqual([['event_id'], [['person_id', [PROFILE]]]]);
    expect(asked('referee_qualifications')).toEqual([['event_id'], [['person_id', [PROFILE]]]]);
    const events = ['event_id', ['e-1', 'e-2', 'e-3']];
    // One page, the empty one that ends it, then the write's own.
    expect(asked(DRAFTS)).toEqual([
      [COLUMNS, COLUMNS, 'id'],
      [events, events],
    ]);
    expect(filtersFor(w.db.from, DRAFTS, 'gt')).toEqual([['id', 'd']]);
  });

  it('writes a closed draft on the row as it was read, and moves its date by a millisecond only', async () => {
    const w = world([draft('d', 'e-1', register(entrant('p-paul')))]);
    expect(await run(w)).toEqual({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 1 });
    expect(w.db.writes).toEqual([
      {
        table: DRAFTS,
        op: 'update',
        row: {
          updated_at: '2026-12-01T10:00:00.124Z',
          proposed_actions_json: register({ personId: 'p-paul', name: MARKER }),
        },
        filters: [
          { method: 'eq', args: ['id', 'd'] },
          { method: 'eq', args: ['updated_at', THEN] },
        ],
      },
    ]);
  });

  it('a second run changes nothing', async () => {
    const w = world([
      draft('closed', 'e-1', register(entrant('p-paul'))),
      draft('open', 'e-1', register(entrant('p-paul')), OPEN),
    ]);
    await run(w);
    const writes = w.db.writes.length;
    expect(await run(w)).toEqual({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 0 });
    expect(w.db.writes).toHaveLength(writes);
  });

  // Marie says yes while Paul is erased: her Apply lands between the read of the draft and its write.
  it('a draft applied meanwhile is read again, stays applied, and loses the name', async () => {
    const applied = {
      status: 'applied',
      applied_at: THEN,
      updated_at: '2026-12-01T10:00:09+00:00',
    };
    const w: ReturnType<typeof world> = world(
      [draft('d', 'e-1', register(entrant('p-paul')), OPEN)],
      ({ table, op, nth }) => {
        if (table === DRAFTS && op === 'read' && nth === 2) Object.assign(w.find('d'), applied);
      },
    );
    expect(await run(w)).toEqual({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 1 });
    expect(w.find('d')).toMatchObject({ status: 'applied', error: null });
    expect(w.actionsOf('d')).toEqual(register({ personId: 'p-paul', name: MARKER }));
    expect(selectsFor(w.db.from, DRAFTS).filter((columns) => columns === COLUMNS)).toHaveLength(3);
  });

  it('a draft that never stops changing fails the erasure', async () => {
    const w = world([draft('d', 'e-1', register(entrant('p-paul')))]);
    // Another writer lands before each call: what was read is never what the write finds.
    const ask = w.db.from.getMockImplementation()!;
    let calls = 0;
    w.db.from.mockImplementation((table) => {
      if (table === DRAFTS) {
        calls += 1;
        const updated_at = new Date(Date.parse(THEN) + calls * 1000).toISOString();
        w.rows[0] = { ...w.rows[0], updated_at };
      }
      return ask(table);
    });
    await expect(run(w)).rejects.toThrow('a draft kept changing');
    expect(w.db.writes).toHaveLength(5);
  });

  it('a second read of a draft that fails is thrown', async () => {
    quietFailedCalls();
    const w: ReturnType<typeof world> = world(
      [draft('d', 'e-1', register(entrant('p-paul')))],
      ({ table, op, nth }) => {
        if (table === DRAFTS && op === 'read' && nth === 2) w.find('d')['updated_at'] = 'later';
      },
    );
    failCall(w.db.from, { table: DRAFTS, verb: 'select', columns: COLUMNS, nth: 3 });
    await expect(run(w)).rejects.toThrow(`the read of ${DRAFTS}`);
  });

  it('a write that fails is thrown, never counted', async () => {
    quietFailedCalls();
    const w = world([draft('d', 'e-1', register(entrant('p-paul')))]);
    failCall(w.db.from, { table: DRAFTS, verb: 'update' });
    await expect(run(w)).rejects.toThrow(`the write of ${DRAFTS}`);
  });

  it.each([
    'persons',
    'global_persons',
    'registrations',
    'event_referees',
    'referee_qualifications',
  ])('a read of %s that fails is thrown: the name would stay', async (table) => {
    quietFailedCalls();
    const w = world([]);
    failCall(w.db.from, { table, verb: 'select' });
    await expect(run(w)).rejects.toThrow(`the read of ${table}`);
  });
});
