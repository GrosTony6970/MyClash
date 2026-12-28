/**
 * The reads behind "what did she do, and is it over?": each select, each failure, and whose rows are whose. The
 * double answers only the columns a select names (`onlySelected`), so a forgotten one goes red.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { partKey, type RecapPerson } from './recap-parts';
import { RecapPartsService } from './recap-parts.service';
import {
  boutRow,
  dutyRow,
  eventRow,
  onlySelected,
  OPEN,
  openTables,
  seat,
  session,
  teaches,
  tournament,
  workshop,
} from './recap.fixtures';

type Tables = ReturnType<typeof openTables>;

const EVENING = new Date('2026-12-26T19:00:00Z');
const LEA: RecapPerson = {
  eventId: OPEN,
  userId: 'u-lea',
  personId: 'p-lea',
  globalPersonId: 'gp-lea',
};
const ANNA: RecapPerson = {
  eventId: OPEN,
  userId: 'u-anna',
  personId: null,
  globalPersonId: 'gp-anna',
};

function world(change: (tables: Tables) => void = () => undefined) {
  const tables = openTables();
  change(tables);
  const db = mockSupabase(tables);
  onlySelected(db.from);
  const service = new RecapPartsService(db as never);
  const partOf = async (person: RecapPerson) =>
    (await service.partsOf([person], EVENING)).get(partKey(person));
  return { db, service, partOf };
}

beforeEach(() => quietFailedCalls());

describe('the parts', () => {
  it('Léa did all four, and it is over', async () => {
    const { partOf } = world();
    expect(await partOf(LEA)).toEqual({
      did: { fought: true, refereed: true, followed: true, taught: true },
      over: true,
      disqualified: false,
    });
  });

  it('asks for these columns', async () => {
    const { db, partOf } = world();
    await partOf(LEA);
    const asked = (table: keyof Tables) => [...new Set(selectsFor(db.from, table))];
    const OF_TOURNAMENT = 'tournaments(id, status, events(id, status, event_kind))';
    expect(asked('events')).toEqual(['id, status, start_date, end_date, timezone, event_kind']);
    expect(asked('registrations')).toEqual([`id, person_id, status, ${OF_TOURNAMENT}`]);
    expect(asked('teams')).toEqual([
      'id, name, out_status, tournaments(id, name, weapon, status, events(id, status, event_kind))',
    ]);
    expect(asked('matches').sort()).toEqual([
      `id, pool_id, lice_id, status, started_at, end_reason, phases(${OF_TOURNAMENT})`,
      'id, red_registration_id, blue_registration_id, started_at, end_reason',
      // `boutsFoughtBy`'s own.
      'id, red_team_id, blue_team_id, started_at, scheduled_at, ended_at',
      'id, started_at, end_reason',
    ]);
    expect(asked('workshop_enrollments')).toEqual([
      'id, user_id, workshop_session_id, checked_in_at, check_in_source, workshop_sessions(id, starts_at, ends_at, status, workshops(id, status, duration_minutes, events(id, status, event_kind)))',
      'id, workshop_session_id',
    ]);
    expect(asked('workshop_instructors')).toEqual([
      'id, global_person_id, workshops(id, status, duration_minutes, events(id, status, event_kind), workshop_sessions(id, starts_at, ends_at, status))',
    ]);
  });

  it.each([
    ['events', 'the read of events'],
    ['registrations', 'the read of registrations'],
    ['team_slots', 'the read of team_slots, matches, match_lineups and exchanges'],
    ['match_lineups', 'the read of team_slots, matches, match_lineups and exchanges'],
    ['exchanges', 'the read of team_slots, matches, match_lineups and exchanges'],
    ['teams', 'the read of teams'],
    ['referee_assignments', 'the read of referee_assignments'],
    ['workshop_enrollments', 'the read of workshop_enrollments'],
    ['workshop_instructors', 'the read of workshop_instructors'],
  ] as const)('a failed read of %s is a fault that names it', async (table, what) => {
    const { db, partOf } = world();
    const made = failCall(db.from, { table, verb: 'select' });
    await expect(partOf(LEA)).rejects.toThrow(lostOf(what));
    expect(made()).toBe(true);
  });

  it.each([
    'id, red_registration_id, blue_registration_id, started_at, end_reason',
    'id, started_at, end_reason',
  ])('a failed read of the bouts (%s) is a fault', async (columns) => {
    const { db, partOf } = world();
    const made = failCall(db.from, { table: 'matches', verb: 'select', columns });
    await expect(partOf(LEA)).rejects.toThrow(lostOf('the read of matches'));
    expect(made()).toBe(true);
  });

  it('a failed read of the ticks is a fault', async () => {
    const { db, partOf } = world();
    const columns = 'id, workshop_session_id';
    const made = failCall(db.from, { table: 'workshop_enrollments', verb: 'select', columns });
    await expect(partOf(LEA)).rejects.toThrow(
      lostOf('the read of the ticks of workshop_enrollments'),
    );
    expect(made()).toBe(true);
  });

  it.each([
    ['a test Event', eventRow({ event_kind: 'test' })],
    ['a draft Event', eventRow({ status: 'draft' })],
    ['an unknown Event', eventRow({ id: 'e-other' })],
  ])('%s has no part, and nothing more is read', async (_, event) => {
    const { db, partOf } = world((tables) => (tables.events.rows = [event]));
    expect(await partOf(LEA)).toBeUndefined();
    expect(new Set(db.from.mock.calls.flat())).toEqual(new Set(['events']));
  });

  it('nobody asked: nothing is read', async () => {
    const { db, service } = world();
    expect(await service.partsOf([], EVENING)).toEqual(new Map());
    expect(db.from).not.toHaveBeenCalled();
  });

  it('a bout still to come is not fought yet, for a Fighter and for a team', async () => {
    const { partOf } = world((tables) => {
      const planned = { status: 'scheduled', started_at: null };
      tables.matches.rows = tables.matches.rows.map((bout) => ({ ...bout, ...planned }));
    });
    expect((await partOf(LEA))?.did.fought).toBe(false);
  });

  it('all she did is said while a Tournament still runs: the page and the message ask for the whole', async () => {
    const { partOf } = world((tables) => {
      const running = tournament('t-longsword', 'running');
      tables.registrations.rows = tables.registrations.rows.map((entry) => ({
        ...entry,
        tournaments: running,
      }));
    });
    expect(await partOf(LEA)).toEqual({
      did: { fought: true, refereed: true, followed: true, taught: true },
      over: false,
      disqualified: false,
    });
  });

  it('250 entries are read in pieces', async () => {
    const people = Array.from({ length: 250 }, (_, n) => ({
      eventId: OPEN,
      userId: `u-${n}`,
      personId: `p-${n}`,
      globalPersonId: null,
    }));
    const { db, service } = world((tables) => {
      tables.registrations.rows = people.map(({ personId }, n) => ({
        id: `r-${n}`,
        person_id: personId,
        status: 'checked_in',
        tournaments: tournament('t-longsword', 'completed'),
      }));
      tables.matches.rows = people.map((_, n) =>
        boutRow(`m-${n}`, tournament('t-longsword', 'completed'), {
          red: `r-${n}`,
          blue: `r-${(n + 125) % 250}`,
        }),
      );
    });
    const parts = await service.partsOf(people, EVENING);
    expect([...parts.values()].filter((part) => part.did.fought)).toHaveLength(250);
    const pieces = filtersFor(db.from, 'registrations', 'in').map(([, ids]) => (ids as []).length);
    // Each piece is a page and the empty one after it.
    expect(pieces).toEqual([200, 200, 50, 50]);
  });
});

describe('the seats', () => {
  const others = (source: string) => ({
    ...seat(session('s-followed'), { ticked: true }),
    id: 'seat-paul',
    user_id: 'p-paul',
    status: 'confirmed',
    check_in_source: source,
  });

  it('a tick by hand in the session asks for her own; a tick of the arrival desk does not', async () => {
    const followed = async (source: string) =>
      (await world((t) => t.workshop_enrollments.rows.push(others(source))).partOf(LEA))?.did
        .followed;
    expect(await followed('hand')).toBe(false);
    expect(await followed('desk')).toBe(true);
  });

  it('a tick taken back by hand is no tick: the others need none', async () => {
    const cleared = { ...others('hand'), checked_in_at: null };
    const { partOf } = world((t) => t.workshop_enrollments.rows.push(cleared));
    expect((await partOf(LEA))?.did.followed).toBe(true);
  });

  it.each(['waitlisted', 'refused', 'cancelled'])(
    'a %s seat is none, and holds nothing back',
    async (status) => {
      const later = session('s-followed', { ends_at: '2026-12-27T10:00:00Z' });
      const { partOf } = world((t) => (t.workshop_enrollments.rows = [{ ...seat(later), status }]));
      expect(await partOf(LEA)).toMatchObject({ did: { followed: false }, over: true });
    },
  );
});

describe('the duties and the Workshops taught', () => {
  it('of one person: read at these Events only', async () => {
    const { db, partOf } = world();
    await partOf(LEA);
    const asked = filtersFor(db.from, 'referee_assignments', 'in').slice(0, 2);
    expect(asked).toEqual([
      ['person_id', ['gp-lea']],
      ['event_id', [OPEN]],
    ]);
  });

  it('of the people of one Event: read by the Event, each has their own', async () => {
    const { db, service } = world((tables) => {
      const planned = tournament('t-sabre', 'running');
      tables.matches.rows.push(boutRow('m-anna', planned, {}, { status: 'scheduled' }));
      tables.referee_assignments.rows.push(
        dutyRow('d-anna', 'gp-anna'),
        dutyRow('d-anna-2', 'gp-anna', { match_id: 'm-anna' }),
      );
    });
    const parts = await service.partsOf([LEA, ANNA], EVENING);
    const columns = filtersFor(db.from, 'referee_assignments', 'in').map(([column]) => column);
    expect(new Set(columns)).toEqual(new Set(['event_id']));
    expect(parts.get(partKey(LEA))?.over).toBe(true);
    expect(parts.get(partKey(ANNA))).toEqual({
      did: { fought: false, refereed: true, followed: false, taught: false },
      over: false,
      disqualified: false,
    });
  });

  it('a bout of her Pool that somebody else took is not hers', async () => {
    const { partOf } = world((tables) => {
      const rows = tables.matches.rows.map((bout): SupabaseRow => ({ ...bout, pool_id: 'pool-1' }));
      tables.matches.rows = rows.filter((bout) => bout.id === 'm-crew');
      const role = 'director';
      tables.referee_assignments.rows = [
        dutyRow('d-lea', 'gp-lea', { role, scope_type: 'pool', match_id: null, pool_id: 'pool-1' }),
        dutyRow('d-anna', 'gp-anna', { role }),
      ];
    });
    expect((await partOf(LEA))?.did.refereed).toBe(false);
  });

  it('at two Events, a profile keeps each duty and each Workshop to its own Event', async () => {
    const night = eventRow({ id: 'e-night', event_kind: 'club' });
    const { service } = world((tables) => {
      tables.events.rows.push(night);
      const planned = tournament('t-night', 'running', night);
      tables.matches.rows.push(boutRow('m-night', planned, {}, { status: 'scheduled' }));
      const there = { event_id: 'e-night', match_id: 'm-night' };
      tables.referee_assignments.rows.push(dutyRow('d-night', 'gp-lea', there));
      const by = workshop('w-night', {}, night);
      tables.workshop_instructors.rows = [teaches([session('s-night')], by)];
    });
    const atNight = { ...LEA, eventId: 'e-night', personId: null };
    const parts = await service.partsOf([LEA, atNight], EVENING);
    expect(parts.get(partKey(LEA))).toMatchObject({
      did: { refereed: true, taught: false },
      over: true,
    });
    expect(parts.get(partKey(atNight))).toMatchObject({
      did: { refereed: false, taught: true },
      over: false,
    });
  });
});

describe('who may have a part', () => {
  it('of an account: the roster row of each Event, and the profile', async () => {
    const { db, service } = world((tables) =>
      tables.persons.rows.push({ id: 'p-x', event_id: 'e-night', claimed_by_user_id: 'u-other' }),
    );
    expect(await service.peopleOfUser('u-lea', [OPEN, 'e-night'])).toEqual([
      LEA,
      { ...LEA, eventId: 'e-night', personId: null },
    ]);
    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(new Set(['id, event_id']));
    expect(new Set(selectsFor(db.from, 'global_persons'))).toEqual(new Set(['id']));
  });

  it('of an Event: every account once, with the roster row and the profile it has there', async () => {
    const { db, service } = world((tables) => {
      tables.persons.rows.push(
        { id: 'p-paul', event_id: OPEN, claimed_by_user_id: 'u-paul' },
        { id: 'p-marc', event_id: OPEN, claimed_by_user_id: null },
        { id: 'p-far', event_id: 'e-night', claimed_by_user_id: 'u-far' },
      );
      tables.global_persons.rows.push(
        { id: 'gp-anna', claimed_by_user_id: 'u-anna' },
        { id: 'gp-zoe', claimed_by_user_id: null },
        { id: 'gp-iris', claimed_by_user_id: 'u-iris' },
      );
      tables.referee_assignments.rows.push(
        dutyRow('d-anna', 'gp-anna', { role: 'director' }),
        dutyRow('d-anna-table', 'gp-anna', { role: 'arbitre_table' }),
        dutyRow('d-zoe', 'gp-zoe'),
      );
      tables.workshops.rows.push({
        id: 'w-2',
        event_id: OPEN,
        workshop_instructors: [
          { id: 'lead-iris', global_person_id: 'gp-iris' },
          { id: 'lead-guest', global_person_id: null },
        ],
      });
    });
    const people = await service.peopleOfEvent(OPEN);
    expect(people).toEqual([
      LEA,
      { eventId: OPEN, userId: 'u-paul', personId: 'p-paul', globalPersonId: null },
      ANNA,
      { eventId: OPEN, userId: 'u-iris', personId: null, globalPersonId: 'gp-iris' },
    ]);
    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(new Set(['id, claimed_by_user_id']));
    expect(new Set(selectsFor(db.from, 'workshops'))).toEqual(
      new Set(['id, workshop_instructors(id, global_person_id)']),
    );
    expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(new Set(['id, person_id']));
  });

  it.each(['persons', 'global_persons', 'referee_assignments', 'workshops'] as const)(
    'a failed read of %s is a fault that names it',
    async (table) => {
      const { db, service } = world();
      const made = failCall(db.from, { table, verb: 'select' });
      await expect(service.peopleOfEvent(OPEN)).rejects.toThrow(lostOf(`the read of ${table}`));
      expect(made()).toBe(true);
    },
  );

  it.each(['persons', 'global_persons'] as const)(
    'a failed read of %s for one account is a fault that names it',
    async (table) => {
      const { db, service } = world();
      failCall(db.from, { table, verb: 'select' });
      await expect(service.peopleOfUser('u-lea', [OPEN])).rejects.toThrow(
        lostOf(`the read of ${table}`),
      );
    },
  );
});
