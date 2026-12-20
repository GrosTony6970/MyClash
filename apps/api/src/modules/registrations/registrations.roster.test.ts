/**
 * Who a Tournament takes: a person on the roster of its own Event (ruling 1061.7). The story: an
 * editor of Event A sends the id of Bruno, who is on Event B's roster. Entered, he would carry that
 * roster's details, his address included, into Event A's list.
 */
import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { RegistrationsService } from './registrations.service';

/** Neither Anna nor Bruno has a Fighter profile yet: an entry makes one. */
function desk() {
  const db = mockSupabase({
    tournaments: {
      rows: [{ id: 't-a', event_id: 'event-a', max_participants: null, max_waitlist: null }],
    },
    persons: {
      rows: [
        { id: 'anna', event_id: 'event-a', global_person_id: null },
        { id: 'bruno', event_id: 'event-b', global_person_id: null },
      ],
    },
    registrations: { rows: [], returning: { id: 'r-new' } },
  });
  const makeProfile = vi.fn().mockResolvedValue({ id: 'g-new', mintReason: null });
  const service = new RegistrationsService(
    db as never,
    { resolveOrCreateGlobalPerson: makeProfile } as never,
    fighterStatusDouble(),
    { assertTournamentResultsOpen: vi.fn() } as never,
  );
  return { db, makeProfile, service };
}

const DOORS = ['create', 'addToWaitlist'] as const;

afterEach(() => vi.restoreAllMocks());

describe.each(DOORS)('%s', (door) => {
  // One answer for both, so it tells no one which ids exist elsewhere.
  it.each(['bruno', 'nobody'])('refuses %s before any profile is made', async (personId) => {
    const { db, makeProfile, service } = desk();
    const refused = await service[door]('t-a', { personId }).catch((thrown: unknown) => thrown);

    expect(refused).toBeInstanceOf(BadRequestException);
    expect((refused as Error).message).toBe(
      `Person ${personId} is not on the roster of this Event`,
    );
    expect(makeProfile).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
    // The first thing it does: the Tournament's Event, then the person's, and nothing more.
    expect(queriedTables(db.from)).toEqual(['tournaments', 'persons']);
    expect(selectsFor(db.from, 'tournaments')).toEqual(['event_id']);
    expect(selectsFor(db.from, 'persons')).toEqual(['event_id']);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([['id', 't-a']]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([['id', personId]]);
  });

  it('takes a person of the Event', async () => {
    const { db, service } = desk();
    await service[door]('t-a', { personId: 'anna' });
    expect(writesTo(db, 'registrations')).toMatchObject([
      { op: 'insert', row: { tournament_id: 't-a', person_id: 'anna' } },
    ]);
  });

  it('a roster that cannot be read is a fault, and nobody is entered', async () => {
    quietFailedCalls();
    const { db, service } = desk();
    failCall(db.from, { table: 'persons', verb: 'select', columns: 'event_id' });
    await expect(service[door]('t-a', { personId: 'anna' })).rejects.toThrow(
      lostOf('the read of persons'),
    );
    expect(db.writes).toEqual([]);
  });
});
