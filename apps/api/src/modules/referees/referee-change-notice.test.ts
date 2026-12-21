/**
 * Who is told that a referee was replaced, and what (ADR-016, 2026-12-13). Marie and Omar run the
 * Event; Paul fights in semi-final 1, which he refereed; Maya takes his place.
 *
 * The change is read from the row the swap stored (`referee_duty_changes`), so a worker that stopped
 * before the messages sends them at its next scan.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import type { DutyMessage } from './duty-units';
import { tellArrivalCheckFailed, tellRefereeChanges } from './referee-change-notice';

const change = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  event_id: 'e1',
  tournament_id: 't1',
  leaving_person_id: 'gp-paul',
  taking_person_id: 'gp-maya',
  outcome: 'replaced',
  cause: 'fights-in-it',
  unit_name: 'Sabre · Semi-final 1',
  new_row_ids: [`new-${id}`],
  was_locked: true,
  told_at: null,
  created_at: `2026-12-13T10:00:0${id.slice(-1)}.000Z`,
  ...over,
});

const person = (id: string, given_name: string, account: string | null): SupabaseRow => ({
  id,
  given_name,
  family_name: '',
  claimed_by_user_id: account,
});

const PERSONS = [
  person('gp-paul', 'Paul', 'u-paul'),
  person('gp-maya', 'Maya', 'u-maya'),
  person('gp-lena', 'Lena', null),
];

interface Job {
  kind: string;
  entityId: string;
  userId: string;
  title: string;
  body: string;
  url: string;
  email: string | null;
}

/** A locked row of the duty change `c` gave Maya, on its own bout. */
const newRow = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id: `new-${id}`,
  event_id: 'e1',
  person_id: 'gp-maya',
  role: 'table',
  status: 'confirmed',
  pool_id: null,
  match_id: `m-${id}`,
  matches: { pool_id: null, status: 'scheduled' },
  ...over,
});

interface Over {
  duties?: SupabaseRow[];
  tournament?: SupabaseRow;
  admins?: string[];
  send?: (job: Job) => Promise<void>;
}

const databaseOf = (changes: SupabaseRow[], over: Over) =>
  mockSupabase(
    {
      referee_duty_changes: { rows: changes },
      referee_assignments: {
        rows: over.duties ?? changes.map((one) => newRow(String(one['id']))),
      },
      events: {
        rows: [{ id: 'e1', organization_id: 'org-1', organizations: { slug: 'blue-club' } }],
      },
      organization_members: {
        rows: (over.admins ?? ['u-marie', 'u-omar']).map((user_id) => ({
          organization_id: 'org-1',
          user_id,
          role: 'admin',
        })),
      },
      global_persons: { rows: PERSONS },
      tournaments: {
        rows: [
          over.tournament ?? {
            id: 't1',
            status: 'running',
            events: { status: 'running', event_kind: 'standard' },
          },
        ],
      },
    },
    {
      account_emails: (args) => ({
        data: (args['p_user_ids'] as string[]).map((user_id) => ({
          user_id,
          email: `${user_id}@test.invalid`,
        })),
        error: null,
      }),
    },
  );

function world(changes: SupabaseRow[], over: Over = {}) {
  const db = databaseOf(changes, over);
  const lines: string[] = [];
  const log = (line: unknown) => void lines.push(String(line));
  const sendImmediate = vi.fn(over.send ?? (() => Promise.resolve()));
  const lockCalls: string[] = [];
  const called = (name: string) => (id: string, how?: { about: DutyMessage }) => {
    const rowIds = how?.about.rowIds ?? [];
    lockCalls.push(`${name} ${id}${rowIds.length > 1 ? ` (${rowIds})` : ''}`);
    return Promise.resolve();
  };
  const d = {
    supabase: db,
    notifications: {
      sendImmediate,
      scheduleRefereeAssignmentMoved: called('moved'),
      scheduleRefereeAssignmentStarting: called('own'),
    },
    followNotifications: { scheduleRefereeStarting: called('followers') },
    notificationEvents: { assignmentChanged: called('duty') },
    logger: { warn: log, error: log },
    domain: 'myclash.test',
  } as never;
  const sent = () => sendImmediate.mock.calls.map(([job]) => job as Job);
  return { db, d, sent, lines, lockCalls };
}

const of = (jobs: Job[], kind: string) => jobs.filter((job) => job.kind === kind);

describe('tellRefereeChanges', () => {
  it('tells the organisers, the referee taken off and the new one, on a locked plan', async () => {
    const { db, d, sent, lockCalls } = world([change('c1')]);
    await tellRefereeChanges(d, 'e1');

    const title = 'Arbitres remplacés / Referees changed';
    expect(of(sent(), 'referee_replaced')).toEqual(
      ['u-marie', 'u-omar'].map((userId) => ({
        kind: 'referee_replaced',
        entityId: 'c1',
        userId,
        email: `${userId}@test.invalid`,
        title,
        emailSubject: title,
        body:
          'Paul combat dans Sabre · Semi-final 1 : Maya arbitre à sa place.' +
          ' / Paul fights in Sabre · Semi-final 1: Maya referees it.',
        url: 'https://admin.myclash.test/org/blue-club/events/e1/referees#assignments',
      })),
    );
    expect(of(sent(), 'referee_duty_removed')).toEqual([
      expect.objectContaining({
        entityId: 'c1',
        userId: 'u-paul',
        email: 'u-paul@test.invalid',
        preference: 'schedule_changes',
        url: '/notifications',
        body:
          "Vous n'arbitrez plus Sabre · Semi-final 1 : vous combattez à ce moment-là." +
          ' / You no longer referee Sabre · Semi-final 1: you fight at that time.',
      }),
    ]);
    // The three calls the lock makes, on each new row.
    expect(lockCalls).toEqual(['moved new-c1', 'own new-c1', 'followers new-c1', 'duty new-c1']);
    const [told] = writesTo(db, 'referee_duty_changes');
    expect(told).toMatchObject({ op: 'update', row: { told_at: expect.any(String) } });
    expect(told!.filters).toContainEqual({ method: 'in', args: ['id', ['c1']] });
  });

  /** Pool 1 held bout by bout: Maya gets two bouts of it by two swaps, one of three rows. */
  it('tells the new referee once for one duty, however many rows and swaps gave it to her', async () => {
    const inPool = (id: string, over: SupabaseRow = {}) =>
      newRow(id, { matches: { pool_id: 'pool-1', status: 'scheduled' }, ...over });
    const { db, d, lockCalls } = world(
      [
        change('c1', { new_row_ids: ['new-b', 'new-a', 'new-void'] }),
        change('c2', { new_row_ids: ['new-c'] }),
        change('c3', { new_row_ids: ['new-role', 'new-gone'] }),
      ],
      {
        duties: [
          inPool('b'),
          inPool('a'),
          inPool('void', { matches: [{ pool_id: 'pool-1', status: 'voided' }] }),
          inPool('c'),
          inPool('role', { role: 'director' }),
        ],
      },
    );
    await tellRefereeChanges(d, 'e1');
    expect(lockCalls).toEqual([
      'moved new-a',
      'own new-a',
      'followers new-a',
      'duty new-a (new-a,new-b,new-c)',
      'moved new-role',
      'own new-role',
      'followers new-role',
      'duty new-role',
    ]);
    expect(selectsFor(db.from, 'referee_assignments')[0]).toBe(
      'id, person_id, role, pool_id, match_id, matches ( pool_id, swiss_round_id, lice_id, status )',
    );
  });

  it('sets again the alerts of the one taken off, for the bouts he keeps', async () => {
    const paul = (id: string, over: SupabaseRow = {}) =>
      newRow(id, { person_id: 'gp-paul', matches: { pool_id: 'pool-1' }, ...over });
    const { db, d, lockCalls } = world([change('c1', { new_row_ids: [] })], {
      duties: [
        paul('kept-2'),
        paul('kept-1'),
        paul('open', { status: 'assigned', role: 'director' }),
        paul('elsewhere', { event_id: 'e2', role: 'table' }),
        paul('whole', { match_id: null, pool_id: 'pool-9', matches: null }),
      ],
    });
    await tellRefereeChanges(d, 'e1');
    // Not told: he had been told the duty. A duty on a whole Pool went whole, or not at all.
    expect(lockCalls).toEqual(['moved new-kept-1', 'own new-kept-1', 'followers new-kept-1']);
    expect(filtersFor(db.from, 'referee_assignments', 'eq').slice(0, 2)).toEqual([
      ['event_id', 'e1'],
      ['status', 'confirmed'],
    ]);
  });

  it('tells only the organisers on a plan that was not locked: nobody had been told', async () => {
    const { d, sent, lockCalls } = world([change('c1', { was_locked: false })]);
    await tellRefereeChanges(d, 'e1');
    expect(new Set(sent().map((job) => job.kind))).toEqual(new Set(['referee_replaced']));
    expect(lockCalls).toEqual([]);
  });

  it('reads the changes not told yet, and every column the messages need', async () => {
    const { db, d, sent } = world([change('c1', { told_at: '2026-12-13T10:01:00.000Z' })]);
    await tellRefereeChanges(d, 'e1');
    expect(sent()).toEqual([]);
    expect(writesTo(db, 'referee_duty_changes')).toEqual([]);
    expect(selectsFor(db.from, 'referee_duty_changes')).toEqual([
      'id, tournament_id, leaving_person_id, taking_person_id, outcome, cause, unit_name, new_row_ids, was_locked',
    ]);
    expect(filtersFor(db.from, 'referee_duty_changes', 'is')).toEqual([['told_at', null]]);
  });

  it('says several changes in one message, three at most, then how many more', async () => {
    const { d, sent } = world([
      change('c1'),
      change('c2', { cause: 'fights-then', unit_name: 'Pool 2' }),
      change('c3', { outcome: 'empty', taking_person_id: null, unit_name: 'Pool 3' }),
      change('c4', { outcome: 'started', taking_person_id: null, unit_name: 'Pool 4' }),
      change('c5', { unit_name: 'Pool 5' }),
    ]);
    await tellRefereeChanges(d, 'e1');
    const messages = of(sent(), 'referee_replaced');
    expect(messages).toHaveLength(2);
    // What Marie must act on comes first, and the title asks her to look.
    expect(messages[0]!.title).toBe('Vérifiez les arbitres / Check the referees');
    expect(messages[0]!.body).toBe(
      "Paul combat dans Pool 4, qui a déjà commencé. Changez l'arbitre à la main. " +
        "Paul combat dans Pool 3. Personne n'est libre : une place est vide. " +
        'Paul combat dans Sabre · Semi-final 1 : Maya arbitre à sa place. Et 2 de plus.' +
        ' / Paul fights in Pool 4, which has started. Change the referee by hand. ' +
        'Paul fights in Pool 3. Nobody is free: a place is empty. ' +
        'Paul fights in Sabre · Semi-final 1: Maya referees it. And 2 more.',
    );
    // Named by the NEWEST change: a telling cut short and told again with one more is a new message,
    // and the queue drops a second one with the same subject for a day.
    expect(messages[0]!.entityId).toBe('c5');
  });

  it('asks for a change by hand when the duty has started, and tells its referee nothing', async () => {
    const started = {
      outcome: 'started',
      taking_person_id: null,
      was_locked: false,
      new_row_ids: [],
    };
    const { d, sent, lockCalls } = world([change('c1', { ...started, cause: 'fights-then' })]);
    await tellRefereeChanges(d, 'e1');
    expect(of(sent(), 'referee_replaced')[0]!.title).toBe(
      'Vérifiez les arbitres / Check the referees',
    );
    expect(of(sent(), 'referee_replaced')[0]!.body).toBe(
      "Paul combat à l'heure de Sabre · Semi-final 1, qui a déjà commencé. Changez l'arbitre à la main." +
        ' / Paul fights at the time of Sabre · Semi-final 1, which has started. Change the referee by hand.',
    );
    expect(of(sent(), 'referee_duty_removed')).toEqual([]);
    expect(lockCalls).toEqual([]);
  });

  it('tells him at a Test Event too: the lock had told him his duty there', async () => {
    const test = { id: 't1', status: 'running', events: { status: 'running', event_kind: 'test' } };
    const { d, sent } = world([change('c1')], { tournament: test });
    await tellRefereeChanges(d, 'e1');
    expect(of(sent(), 'referee_duty_removed')).toHaveLength(1);
  });

  it.each([
    ['a draft Tournament', { status: 'draft', events: { status: 'running' } }],
    ['a draft Event', { status: 'running', events: { status: 'draft' } }],
  ])(
    'does not tell the referee taken off about %s: he was never told of it',
    async (_what, row) => {
      const { d, sent } = world([change('c1')], { tournament: { id: 't1', ...row } });
      await tellRefereeChanges(d, 'e1');
      expect(of(sent(), 'referee_duty_removed')).toEqual([]);
      expect(of(sent(), 'referee_replaced')).toHaveLength(2);
    },
  );

  it('a referee with no account is told nothing, and the log says so with no id', async () => {
    const { d, sent, lines } = world([change('c1', { leaving_person_id: 'gp-lena' })]);
    await tellRefereeChanges(d, 'e1');
    expect(of(sent(), 'referee_duty_removed')).toEqual([]);
    expect(lines).toEqual(['A referee taken off a locked duty has no account: not told']);
  });

  it('an Event with no organiser account: the log says so, and the change is told', async () => {
    const { db, d, lines } = world([change('c1', { was_locked: false })], { admins: [] });
    await tellRefereeChanges(d, 'e1');
    expect(lines).toEqual(['The referee change notice has no recipient']);
    expect(writesTo(db, 'referee_duty_changes')).toHaveLength(1);
  });

  it('one send that fails does not stop the others, and the log says how many', async () => {
    const { db, d, sent, lines, lockCalls } = world([change('c1')], {
      send: (job) =>
        job.userId === 'u-marie'
          ? Promise.reject(new Error('redis at 10.0.0.7'))
          : Promise.resolve(),
    });
    await tellRefereeChanges(d, 'e1');
    expect(sent().map((job) => job.userId)).toEqual(['u-marie', 'u-omar', 'u-paul']);
    expect(lockCalls).toHaveLength(4);
    expect(lines).toEqual(['The referee change notice was not sent to 1 of 2 organisers: Error']);
    expect(writesTo(db, 'referee_duty_changes')).toHaveLength(1);
  });

  it('marks the changes told only after the sends', async () => {
    const seen: number[] = [];
    const { db, d } = world([change('c1')], {
      send: async () => void seen.push(writesTo(db, 'referee_duty_changes').length),
    });
    await tellRefereeChanges(d, 'e1');
    expect(seen).toEqual([0, 0, 0]);
  });

  it('never throws: a read that fails leaves the changes to the next scan', async () => {
    const { db, d, sent, lines } = world([change('c1')]);
    db.from.mockImplementation(() => {
      throw new Error('connection reset');
    });
    await expect(tellRefereeChanges(d, 'e1')).resolves.toBeUndefined();
    expect(sent()).toEqual([]);
    expect(lines).toEqual(['The referee changes of an Event were not told: Error']);
  });
});

describe('tellArrivalCheckFailed', () => {
  it('asks the organisers to look, once per failure: named by its first note', async () => {
    const { d, sent } = world([]);
    await tellArrivalCheckFailed(d, 'e1', 'note-1');
    const title = 'Vérifiez les arbitres / Check the referees';
    expect(sent()).toHaveLength(2);
    expect(sent()[0]).toEqual({
      kind: 'referee_replaced',
      entityId: 'note-1',
      userId: 'u-marie',
      email: 'u-marie@test.invalid',
      title,
      emailSubject: title,
      body:
        "De nouveaux noms sont entrés dans des combats, et MyClash n'a pas pu vérifier les arbitres. " +
        'Ouvrez les affectations des arbitres : un conflit y est en rouge.' +
        ' / New names entered bouts, and MyClash could not check the referees. ' +
        'Open the referee assignments: a clash is shown there in red.',
      url: 'https://admin.myclash.test/org/blue-club/events/e1/referees#assignments',
    });
  });
});
