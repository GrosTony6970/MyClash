/**
 * Bob joins an Event of more than 1000 people by himself. PostgREST can cut one read at 1000 rows and
 * says nothing: past the cut, his own row, the one with his address and the one with his name were
 * not seen, and he was added a second time.
 */
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { EventJoinService } from './event-join.service';

const ACCOUNT = { id: 'user-bob', email: 'bob@example.com' };
const READER = { userId: 'user-bob', staff: null };
const EVENT = {
  id: 'ev-big',
  status: 'published',
  organization_id: 'org-1',
  event_kind: 'standard',
  workshop_self_join: true,
};
const PROFILE = {
  id: 'gp-bob',
  given_name: 'Bob',
  family_name: 'Martin',
  claimed_by_user_id: 'user-bob',
  deleted_at: null,
  merged_into_id: null,
  account_deleted_at: null,
};
const onRoster = (id: string, over: object = {}): SupabaseRow => ({
  id,
  event_id: 'ev-big',
  email: `${id}@example.com`,
  given_name: 'Person',
  family_name: id,
  claimed_by_user_id: null,
  global_person_id: null,
  ...over,
});

/** The roster is cut after two people; `last` sorts after them. */
function atBigEvent(last: object) {
  const roster = [onRoster('p-1'), onRoster('p-2'), onRoster('p-last', last)];
  const db = mockSupabase({
    events: { rows: [EVENT] },
    global_persons: { rows: [PROFILE] },
    persons: { rows: roster, maxRows: 2 },
  });
  const createPerson = vi.fn().mockResolvedValue({ id: 'p-new' });
  const claimOwnRow = vi.fn().mockResolvedValue('claimed');
  const joins = new EventJoinService(
    db as never,
    { claimOwnRow } as never,
    { createPerson } as never,
    { assertOrgRole: vi.fn().mockRejectedValue(new ForbiddenException('not a member')) } as never,
  );
  return { db, createPerson, join: () => joins.join('ev-big', ACCOUNT, READER, {}) };
}

describe('somebody past the cut of one read joins by himself', () => {
  it.each([
    ['his own row', { claimed_by_user_id: 'user-bob' }, 'already'],
    ['a row with his address', { email: 'Bob@Example.com' }, 'claimed'],
  ])('%s is found: nobody is added', async (_, last, joined) => {
    const { createPerson, join } = atBigEvent(last);
    await expect(join()).resolves.toEqual({ personId: 'p-last', joined });
    expect(createPerson).not.toHaveBeenCalled();
  });

  it.each([
    ['his name', { email: null, given_name: 'Bob', family_name: 'Martin' }, 'sameName'],
    ['his profile', { global_person_id: 'gp-bob' }, 'yourProfile'],
  ])('a row with %s sends him to the organiser: nobody is added', async (_, last, reason) => {
    const { createPerson, join } = atBigEvent(last);
    await expect(join()).rejects.toMatchObject({ response: { code: 'ASK_ORGANISER', reason } });
    expect(createPerson).not.toHaveBeenCalled();
  });

  it('asks each page of this Event by id, after the last one read', async () => {
    const { db, join } = atBigEvent({ claimed_by_user_id: 'user-bob' });
    await join();
    const pages = 3;
    expect(selectsFor(db.from, 'persons')).toEqual(
      Array(pages).fill('id, email, given_name, family_name, claimed_by_user_id, global_person_id'),
    );
    expect(filtersFor(db.from, 'persons', 'in')).toEqual(
      Array(pages).fill(['event_id', ['ev-big']]),
    );
    expect(filtersFor(db.from, 'persons', 'order')).toEqual(Array(pages).fill(['id']));
    expect(filtersFor(db.from, 'persons', 'gt')).toEqual([
      ['id', 'p-2'],
      ['id', 'p-last'],
    ]);
  });
});
