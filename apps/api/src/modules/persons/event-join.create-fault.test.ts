/**
 * Bob taps "join" twice. Both taps find no row and both add one: the second insert meets the
 * roster's unique address (23505). The add's own `createPerson` answers that as the 400
 * `database_refused`, which the join reads as a lost race: it looks once more and finds Bob's row.
 * A database fault (no code: the connection dropped) is not a race: the add answers it in our
 * words (a 500), and the join passes it on at once, without a second look (plan call 10).
 *
 * The add is the real `PersonsService.createPerson` over its own database double, so the error the
 * join meets is the one the add throws for that database answer.
 */
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  queriedTables,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import { EventJoinService } from './event-join.service';
import { PersonsService } from './persons.service';

const ACCOUNT = { id: 'user-bob', email: 'Bob@Mail.fr' };
const READER = { userId: 'user-bob', staff: null };
const OPEN_EVENT = {
  id: 'ev-1',
  status: 'published',
  organization_id: 'org-1',
  event_kind: 'standard',
  workshop_self_join: true,
};
const PROFILE = {
  id: 'gp-bob',
  given_name: 'Bob',
  family_name: 'Martin',
  deleted_at: null,
  merged_into_id: null,
  account_deleted_at: null,
};
const BOBS_ROW = {
  id: 'p-bob',
  email: 'bob@mail.fr',
  given_name: 'Bob',
  family_name: 'Martin',
  claimed_by_user_id: 'user-bob',
  global_person_id: 'gp-bob',
};

let claimOwnRow: ReturnType<typeof vi.fn>;

beforeEach(() => {
  quietFailedCalls();
  claimOwnRow = vi.fn().mockResolvedValue('claimed');
});

/**
 * The join over `roster` (one answer per page it reads: a look that finds somebody reads the empty
 * page after them too), and the real add whose insert answers `insert`. Every read of the add before
 * its insert finds nothing.
 */
function joinWith(roster: ChainResult[], insert: ChainResult) {
  const joinDb = mockSupabase({
    events: { data: OPEN_EVENT, error: null },
    global_persons: { data: [PROFILE], error: null },
    persons: roster,
  });
  const addDb = mockSupabase({
    persons: [{ data: [], error: null }, { data: null, error: null }, insert],
    global_persons: { data: { club_id: null }, error: null },
  });
  const persons = new PersonsService(addDb as never, {} as never, {} as never, {} as never);
  const joins = new EventJoinService(joinDb as never, { claimOwnRow } as never, persons, {
    assertOrgRole: vi.fn().mockRejectedValue(new ForbiddenException('not a member')),
  } as never);
  const pages = () => queriedTables(joinDb.from).filter((table) => table === 'persons').length;
  return { joins, addDb, pages };
}

const empty: ChainResult = { data: [], error: null };

describe('EventJoinService — the add fails inside the real createPerson (call 10)', () => {
  it('a lost insert race (23505) is looked at once more, and the row found is the answer', async () => {
    const roster = [empty, empty, { data: [BOBS_ROW], error: null }, empty];
    const { joins, addDb, pages } = joinWith(roster, {
      data: null,
      error: { message: 'duplicate key value violates unique constraint', code: '23505' },
    });
    await expect(joins.join('ev-1', ACCOUNT, READER, {})).resolves.toEqual({
      personId: 'p-bob',
      joined: 'already',
    });
    expect(writesTo(addDb, 'persons').map((write) => write.op)).toEqual(['insert']);
    // Three looks, the last one of two pages.
    expect(pages()).toBe(4);
  });

  it('a refusal with nothing found keeps its own 400, never "ask the organiser"', async () => {
    const { joins, pages } = joinWith([empty], {
      data: null,
      error: { message: 'new row violates check constraint', code: '23514' },
    });
    await expect(joins.join('ev-1', ACCOUNT, READER, {})).rejects.toMatchObject({
      status: 400,
      response: { code: 'database_refused', message: 'The database refused this request.' },
    });
    expect(pages()).toBe(4);
  });

  it('a database fault is passed on at once, in our words, with no second look', async () => {
    const { joins, pages } = joinWith([empty], { data: null, error: { message: 'fetch failed' } });
    const failure = await joins.join('ev-1', ACCOUNT, READER, {}).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe('the write of persons: no code');
    // The two looks before the add, and none after it.
    expect(pages()).toBe(2);
    expect(claimOwnRow).not.toHaveBeenCalled();
  });
});
