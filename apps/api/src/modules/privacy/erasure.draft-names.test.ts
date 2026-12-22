/**
 * Both erasures take the person's name out of Claude's drafts (ruling 1067). The story: Marie's Event has
 * drafts that name Paul Martin, some answered, one waiting. Paul is erased. The history says "Removed
 * profile …", the waiting one is closed, and the drafts of an Event they never had to do with stay as they are.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { eraseFromDrafts, namedInDrafts } from './draft-names';
import {
  DOORS,
  DRAFTS,
  draft,
  entrant,
  ENTRY,
  LAST_ROW,
  MARKER,
  NAME,
  NAMESAKE,
  nameWrites,
  OPEN,
  PAUL,
  PROFILE,
  register,
  ROW,
  THEN,
  world,
  type World,
} from './erasure-drafts.fixtures';
import { PERSONAL } from './erasure-live.fixtures';

afterEach(() => vi.restoreAllMocks());

describe.each(DOORS)('%s', (_, erase) => {
  it('replaces the name in every draft of their Events, and in no other Event', async () => {
    const list = (people: unknown[]) => [{ kind: 'add_people', people, skipped: [] }];
    const paul = { givenName: 'Paul', familyName: 'Martin', club: 'Lyon' };
    const w = world([
      draft('applied', 'e-1', register(entrant(ROW), entrant(NAMESAKE))),
      draft('rejected', 'e-1', list([paul]), { status: 'rejected', applied_at: null }),
      draft('referee', 'e-2', [{ kind: 'update_referees', off: [entrant(PROFILE)] }]),
      draft('off the list', 'e-3', [{ kind: 'update_referees', off: [entrant(PROFILE)] }]),
      // Renamed on the Event since, and named by the Registration alone.
      draft('draw', 'e-1', [
        { kind: 'draw_pool_round', goOn: [{ entrantId: ENTRY, name: 'Pol M.' }] },
      ]),
      draft('elsewhere', 'e-9', list([paul])),
    ]);
    const counts = await erase(w);

    const gone = { personId: ROW, name: MARKER };
    expect(w.actionsOf('applied')).toEqual(register(gone, entrant(NAMESAKE)));
    expect(w.actionsOf('rejected')).toEqual(list([{ givenName: MARKER, familyName: '' }]));
    const off = [{ kind: 'update_referees', off: [{ personId: PROFILE, name: MARKER }] }];
    expect(w.actionsOf('referee')).toEqual(off);
    expect(w.actionsOf('off the list')).toEqual(off);
    const goOn = [{ entrantId: ENTRY, name: MARKER }];
    expect(w.actionsOf('draw')).toEqual([{ kind: 'draw_pool_round', goOn }]);
    expect(w.actionsOf('elsewhere')).toEqual(list([paul]));
    expect(counts).toMatchObject({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 5 });
    // Answered drafts: they stay as they were answered.
    expect(w.find('applied')).toMatchObject({ status: 'applied', error: null });
  });

  it('closes an open draft that is about them, in the one write that takes the name out', async () => {
    const other = [{ kind: 'register', name: 'Open', entrants: [entrant(NAMESAKE)] }];
    const w = world([
      draft('waiting', 'e-1', register(entrant(ROW)), OPEN),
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
    expect(w.actionsOf('waiting')).toEqual(register({ personId: ROW, name: MARKER }));
    expect(w.find('somebody else')).toMatchObject({ ...OPEN, proposed_actions_json: other });
    expect(counts).toMatchObject({ [DRAFTS]: 2, [`${DRAFTS}.names`]: 1 });
    expect(nameWrites(w.db.writes)).toHaveLength(2);
  });

  // The entry at the address goes with the close, the one skipped with the names: two writes, one draft.
  it('counts a draft that is written twice once', async () => {
    const actions = (person: unknown, name: string) => [
      { kind: 'add_people', people: [person], skipped: [{ name, reason: 'repeated_in_list' }] },
    ];
    const waiting = { ...OPEN, people_emails: ['paul@example.test'] };
    const list = actions({ givenName: 'Pol', familyName: 'M.' }, 'Paul Martin');
    const w = world([draft('twice', 'e-1', list, waiting)], undefined, {
      row: { email: 'paul@example.test' },
    });
    expect(await erase(w)).toMatchObject({ [DRAFTS]: 1, [`${DRAFTS}.names`]: 1 });
    expect(nameWrites(w.db.writes)).toHaveLength(2);
    expect(w.actionsOf('twice')).toEqual(actions({ givenName: MARKER, familyName: '' }, MARKER));
  });

  // The profile is written after the first time the drafts are asked: only the second time meets it.
  it('finds a draft saved while it ran', async () => {
    const w: World = world([], ({ table, op, nth }) => {
      if (table === 'global_persons' && op === 'update' && nth === 1) {
        const people = [{ givenName: 'Paul', familyName: 'Martin' }];
        w.rows.push(draft('late', 'e-1', [{ kind: 'add_people', people }], OPEN));
      }
    });
    await erase(w);
    expect(w.find('late')).toMatchObject({ status: 'rejected' });
    expect(JSON.stringify(w.rows)).not.toContain('Martin');
  });

  // Part of it may have run (ruling 997): the page still says so.
  it('a draft whose Apply stopped keeps what it says of it, and loses the name', async () => {
    const stopped = { status: 'failed', applied_at: THEN, error: 'Partially applied 1/2' };
    const w = world([draft('d', 'e-1', register(entrant(ROW)), stopped)]);
    expect(await erase(w)).toMatchObject({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 1 });
    expect(w.find('d')).toMatchObject(stopped);
    expect(w.actionsOf('d')).toEqual(register({ personId: ROW, name: MARKER }));
  });

  it('a failed read stops it while everything that finds them stands, and a retry ends it', async () => {
    quietFailedCalls();
    const w = world([draft('d', 'e-1', register(entrant(ROW)))]);
    const ask = w.db.from.getMockImplementation()!;
    failCall(w.db.from, { table: DRAFTS, verb: 'select', columns: COLUMNS });
    await expect(erase(w)).rejects.toThrow(`the read of ${DRAFTS}`);
    const { email, hema_ratings_id } = PERSONAL;
    expect(w.paul).toMatchObject({ claimed_by_user_id: PAUL, email, hema_ratings_id, ...NAME });
    expect(JSON.stringify(w.rows)).toContain('Paul Martin');

    w.db.from.mockImplementation(ask);
    await erase(w);
    expect(w.actionsOf('d')).toEqual(register({ personId: ROW, name: MARKER }));
  });
});

// The row is linked, and no account claims it: once its address is cleared, a retry cannot find it.
it('a deletion takes the name out of a draft saved since the first time, before the address goes', async () => {
  quietFailedCalls();
  const linked = { claimed_by_user_id: null, email: 'paul@example.test' };
  const w: World = world(
    [],
    ({ op }) => {
      if (op !== 'delete' || w.rows.length > 0) return;
      w.rows.push(draft('late', 'e-1', register(entrant(ROW))));
    },
    { row: linked },
  );
  failCall(w.db.from, { table: 'global_persons', verb: 'update' });
  await expect(w.service.redactSubject(PAUL)).rejects.toThrow('the write of global_persons');
  expect(w.paul['email']).toBeNull();
  expect(w.actionsOf('late')).toEqual(register({ personId: ROW, name: MARKER }));
});

// An import links a row to the account once the last read is done: only the write of the claims meets it.
it('a deletion takes the name out of the Event of a row that landed last', async () => {
  const w: World = world([draft('d', 'e-7', register(entrant(LAST_ROW)))], ({ table, op }) => {
    if (table !== 'follows' || op !== 'delete') return;
    w.persons.push({ ...w.paul, id: LAST_ROW, event_id: 'e-7', claimed_by_user_id: PAUL });
  });
  await w.service.redactSubject(PAUL);
  expect(w.actionsOf('d')).toEqual(register({ personId: LAST_ROW, name: MARKER }));
});

// An import links a row to the profile while it is renamed: the second time asks for every row it wrote.
it('an anonymisation takes the name out of the Event of a row that landed last', async () => {
  const w: World = world([draft('d', 'e-7', register(entrant(LAST_ROW)))], ({ table, op }) => {
    if (table === 'global_persons' && op === 'update')
      w.persons.push({ ...w.paul, id: LAST_ROW, event_id: 'e-7' });
  });
  await w.service.anonymiseGlobalPerson(PROFILE);
  expect(w.actionsOf('d')).toEqual(register({ personId: LAST_ROW, name: MARKER }));
});

const COLUMNS = 'id, event_id, status, applied_at, updated_at, proposed_actions_json';

describe('the drafts an erasure writes', () => {
  const REACH = { globalPersonIds: [PROFILE], personIds: [ROW] };
  const run = (w: World, who = namedInDrafts(PROFILE)) =>
    eraseFromDrafts(w.db.service as never, who, REACH);

  it('asks for the rows that are theirs, and for the drafts of their Events, page after page', async () => {
    const w = world([draft('d', 'e-1', register(entrant(ROW)))]);
    await run(w);

    const asked = (table: string) => [
      selectsFor(w.db.from, table),
      filtersFor(w.db.from, table, 'in'),
    ];
    expect(asked('persons')).toEqual([
      ['event_id, given_name, family_name, hema_ratings_id'],
      [['id', [ROW]]],
    ]);
    expect(asked('global_persons')).toEqual([
      ['display_name, given_name, family_name, hema_ratings_id'],
      [['id', [PROFILE]]],
    ]);
    expect(asked('registrations')).toEqual([['id'], [['person_id', [ROW]]]]);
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
    const w = world([draft('d', 'e-1', register(entrant(ROW)))]);
    expect(await run(w)).toEqual({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 1 });
    expect(w.db.writes).toEqual([
      {
        table: DRAFTS,
        op: 'update',
        row: {
          updated_at: '2026-12-01T10:00:00.124Z',
          proposed_actions_json: register({ personId: ROW, name: MARKER }),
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
      draft('closed', 'e-1', register(entrant(ROW))),
      draft('open', 'e-1', register(entrant(ROW)), OPEN),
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
    const w: World = world(
      [draft('d', 'e-1', register(entrant(ROW)), OPEN)],
      ({ table, op, nth }) => {
        if (table === DRAFTS && op === 'read' && nth === 2) Object.assign(w.find('d'), applied);
      },
    );
    expect(await run(w)).toEqual({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 1 });
    expect(w.find('d')).toMatchObject({ status: 'applied', error: null });
    expect(w.actionsOf('d')).toEqual(register({ personId: ROW, name: MARKER }));
    expect(selectsFor(w.db.from, DRAFTS).filter((columns) => columns === COLUMNS)).toHaveLength(3);
  });

  it('a draft that never stops changing fails the erasure', async () => {
    const w = world([draft('d', 'e-1', register(entrant(ROW)))]);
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
    const w: World = world([draft('d', 'e-1', register(entrant(ROW)))], ({ table, op, nth }) => {
      if (table === DRAFTS && op === 'read' && nth === 2) w.find('d')['updated_at'] = 'later';
    });
    failCall(w.db.from, { table: DRAFTS, verb: 'select', columns: COLUMNS, nth: 3 });
    await expect(run(w)).rejects.toThrow(`the read of ${DRAFTS}`);
  });

  it('a write that fails is thrown, never counted', async () => {
    quietFailedCalls();
    const w = world([draft('d', 'e-1', register(entrant(ROW)))]);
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
