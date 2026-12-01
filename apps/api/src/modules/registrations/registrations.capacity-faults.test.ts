/**
 * A Tournament's cap over a read that fails: a fault, never "no cap", "nobody entered" or the first
 * place of the waitlist.
 */
import { ConflictException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { RegistrationsService } from './registrations.service';

const ANNA = { personId: 'anna', bibNumber: 7 };

/** A full Tournament with a full waitlist; the read of `columns` fails. */
function entries(table: string, columns: string) {
  const db = mockSupabase({
    persons: { rows: [{ id: 'anna', global_person_id: 'g-anna' }] },
    tournaments: { rows: [{ id: 't-1', max_participants: 1, max_waitlist: 1 }] },
    registrations: {
      rows: [
        { id: 'r-1', tournament_id: 't-1', status: 'registered', waitlist_position: null },
        { id: 'r-2', tournament_id: 't-1', status: 'waitlist', waitlist_position: 1 },
      ],
    },
  });
  const asked = failCall(db.from, { table, verb: 'select', columns });
  const service = new RegistrationsService(
    db as never,
    { resolveOrCreateGlobalPerson: vi.fn() } as never,
    fighterStatusDouble(),
    { assertTournamentResultsOpen: vi.fn() } as never,
  );
  return { db, asked, service };
}
type Press = (service: RegistrationsService) => Promise<unknown>;
const enter: Press = (service) => service.create('t-1', ANNA);
const queue: Press = (service) => service.addToWaitlist('t-1', ANNA);

beforeEach(quietFailedCalls);
afterEach(() => vi.restoreAllMocks());

describe('a Tournament’s cap', () => {
  it.each<[string, string, string, Press]>([
    ['the cap', 'tournaments', 'max_participants', enter],
    ['who is in', 'registrations', 'id', enter],
    ['the waitlist’s cap', 'tournaments', 'max_waitlist', queue],
    ['the waitlist’s last place', 'registrations', 'waitlist_position', queue],
  ])('%s cannot be read: a fault, and nobody is entered', async (_w, table, columns, press) => {
    const { db, asked, service } = entries(table, columns);

    const failure = await press(service).then(
      (answer) => answer,
      (thrown: unknown) => thrown,
    );

    expect(asked()).toBe(true);
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(lostOf(`the read of ${table}`));
    expect(db.writes).toEqual([]);
  });

  it.each([
    ['tournament_full', enter],
    ['waitlist_full', queue],
  ])('read, it still refuses: %s', async (reason, press) => {
    const { db, service } = entries('tournaments', 'no such read');

    const failure = await press(service).catch((thrown: unknown) => thrown);

    expect(failure).toBeInstanceOf(ConflictException);
    expect((failure as ConflictException).getResponse()).toMatchObject({ reason });
    expect(db.writes).toEqual([]);
  });
});
