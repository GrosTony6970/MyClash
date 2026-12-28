/**
 * Two doors of the Fighters that read no answer of the database: the promotion said "done" when the link
 * to the new profile was not written, and the link of a Workshop enrolment read a failed look for the
 * Workshop's instructors as "does not teach". A promotion whose link was not written has made the
 * profile: the next press links it, as an account has one profile (0063).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { FightersService } from './fighters.service';

afterEach(() => vi.restoreAllMocks());

const person = (id: string) => ({
  id,
  given_name: 'Léa',
  family_name: 'Roux',
  email: 'lea@example.com',
  club_id: null,
  claimed_by_user_id: 'u-lea',
  global_person_id: null,
});

function promoting(profiles: object[] = []) {
  const db = mockSupabase({
    persons: { rows: [person('p-other'), person('p-lea')] },
    global_persons: { rows: profiles as never, returning: { id: 'gp-new' } },
  });
  const service = new FightersService(db as never, {} as never);
  return { db, press: () => service.promote({ personId: 'p-lea' }, 'u-lea') };
}

describe('the promotion of a claimed Person', () => {
  it('links the row to the new profile', async () => {
    const { db, press } = promoting();
    await expect(press()).resolves.toMatchObject({ id: 'gp-new' });
    const [link] = writesTo(db, 'persons');
    expect(link).toMatchObject({ op: 'update', row: { global_person_id: 'gp-new' } });
    expect(scopedTo(link, 'id')).toBe('p-lea');
  });

  it('is no success when the link is not written', async () => {
    quietFailedCalls();
    const { db, press } = promoting();
    const asked = failCall(db.from, { table: 'persons', verb: 'update' });
    await expect(press()).rejects.toThrow(lostOf('the write of persons'));
    expect(asked()).toBe(true);
  });
});

describe('the promotion by an account that has a profile already', () => {
  const taken = (key: string) => ({
    data: null,
    error: {
      code: '23505',
      message: `duplicate key value violates unique constraint "${key}"`,
    },
  });
  const ONE_PROFILE = 'global_persons_claimed_by_user_id_uk';
  const live = { deleted_at: null, merged_into_id: null, account_deleted_at: null };
  const own = { id: 'gp-own', claimed_by_user_id: 'u-lea', ...live };
  const other = { id: 'gp-other', claimed_by_user_id: 'u-other', ...live };
  const refused = (profiles: object[], answer = taken(ONE_PROFILE)) => {
    quietFailedCalls();
    const run = promoting(profiles);
    const asked = failCall(run.db.from, { table: 'global_persons', verb: 'insert', answer });
    return { ...run, asked };
  };

  it('links the row to its own live profile', async () => {
    const { db, press, asked } = refused([other, own]);
    await expect(press()).resolves.toEqual(own);
    expect(asked()).toBe(true);
    const [link] = writesTo(db, 'persons');
    expect(link).toMatchObject({ op: 'update', row: { global_person_id: 'gp-own' } });
    expect(scopedTo(link, 'id')).toBe('p-lea');
    expect(selectsFor(db.from, 'global_persons')).toEqual(['*']);
    expect(filtersFor(db.from, 'global_persons', 'is').map(([column]) => column)).toEqual([
      'deleted_at',
      'merged_into_id',
      'account_deleted_at',
    ]);
  });

  it.each([
    ['erased', { account_deleted_at: '2026-01-01T00:00:00Z' }],
    ['merged away', { merged_into_id: 'gp-x' }],
    ['deleted', { deleted_at: '2026-01-01T00:00:00Z' }],
  ])('is refused, and links nothing, when its profile is %s', async (_, over) => {
    const { db, press } = refused([other, { ...own, ...over }]);
    await expect(press()).rejects.toMatchObject({ status: 400 });
    expect(writesTo(db, 'persons')).toEqual([]);
  });

  it('another key is another refusal: its profile is not looked for', async () => {
    const { db, press } = refused([own], taken('global_persons_slug_key'));
    await expect(press()).rejects.toMatchObject({ status: 400 });
    expect(selectsFor(db.from, 'global_persons')).toEqual([]);
    expect(writesTo(db, 'persons')).toEqual([]);
  });

  it('links nothing when its profile cannot be read', async () => {
    const { db, press } = refused([own]);
    failCall(db.from, { table: 'global_persons', verb: 'select' });
    await expect(press()).rejects.toThrow(lostOf('the read of global_persons'));
    expect(writesTo(db, 'persons')).toEqual([]);
  });
});

describe("the link of a Workshop enrolment, its instructors' read", () => {
  const linking = () => {
    const live = { deleted_at: null, merged_into_id: null, account_deleted_at: null };
    const db = mockSupabase({
      global_persons: { rows: [{ id: 'gp-marc', ...live }] },
      workshop_enrollments: { rows: [{ id: 'e-1', workshop_sessions: { workshop_id: 'w-1' } }] },
      workshop_instructors: { rows: [] },
    });
    const service = new FightersService(db as never, {} as never);
    return { db, press: () => service.linkWorkshopEnrollment('e-1', 'gp-marc') };
  };

  it.each([
    ['the enrolment', 'workshop_enrollments', 'workshop_sessions ( workshop_id )'],
    ['the instructors', 'workshop_instructors', 'id'],
  ])('links nobody when %s cannot be read', async (_, table, columns) => {
    quietFailedCalls();
    const { db, press } = linking();
    const asked = failCall(db.from, { table, verb: 'select', columns });
    await expect(press()).rejects.toThrow(lostOf(`the read of ${table}`));
    expect(asked()).toBe(true);
    expect(db.writes).toEqual([]);
  });

  it('links when both answer', async () => {
    const { db, press } = linking();
    await press();
    expect(writesTo(db, 'workshop_enrollments')).toHaveLength(1);
    expect(selectsFor(db.from, 'workshop_instructors')).toEqual(['id']);
  });
});

describe('the recent results on the public page of a Fighter', () => {
  const event = {
    id: 'ev',
    name: 'Open',
    slug: 'open',
    status: 'published',
    event_kind: 'standard',
  };
  const reading = () => {
    const db = mockSupabase({
      registrations: {
        rows: [
          {
            id: 'r-lea',
            'persons.global_person_id': 'gp-lea',
            tournaments: { status: 'published', events: event },
          },
        ],
      },
      matches: { rows: [] },
    });
    const service = new FightersService(db as never, {} as never) as unknown as {
      getRecentMatchesForProfile(id: string): Promise<unknown[]>;
      withPublicProfileRelations(row: object): Promise<{ recentMatches: unknown[] }>;
      getFighterClubLinks(): Promise<unknown[]>;
      getFighterWeaponLinks(): Promise<unknown[]>;
      getFighterMedalLinks(): Promise<unknown[]>;
    };
    return { db, service };
  };

  it.each([1, 2])('are a fault when read %i of the Matches failed, never "none"', async (nth) => {
    quietFailedCalls();
    const { db, service } = reading();
    const asked = failCall(db.from, { table: 'matches', verb: 'select', nth });
    await expect(service.getRecentMatchesForProfile('gp-lea')).rejects.toThrow(
      lostOf('the read of matches'),
    );
    expect(asked()).toBe(true);
  });

  it('are left out, and the page stays up', async () => {
    quietFailedCalls();
    const { db, service } = reading();
    service.getFighterClubLinks = async () => [];
    service.getFighterWeaponLinks = async () => [];
    service.getFighterMedalLinks = async () => [];
    failCall(db.from, { table: 'registrations', verb: 'select' });
    expect((await service.withPublicProfileRelations({ id: 'gp-lea' })).recentMatches).toEqual([]);
  });
});
