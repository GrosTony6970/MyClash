/**
 * The gender a women rule reads (slice 7b, ruling 1319, Call 55): the entry's value; else the
 * profile's, only when the entry is claimed AND the account that claimed it holds the profile.
 * Nothing is copied. Each story is picked so that a reader that lends too easily, or prefers the
 * profile, answers differently.
 *
 * Zoé fights at the Lyon Team Cup. Account A is hers; account B is someone else's.
 */
import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../../common/log-reason';
import { failCall, lostOf } from '../../../common/testing/failing-call';
import { quietFailedCalls } from '../../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../../common/testing/supabase-chain';
import {
  eventGenderOf,
  GENDER_SELECT,
  gendersAtSave,
  gendersOfList,
  type GenderRow,
} from './gender-facts';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const EV = '11111111-1111-4111-8111-111111111111';

const entry = (
  gender: GenderRow['gender_category'],
  claimer: string | null,
  profile: GenderRow['global_persons'],
): GenderRow => ({
  id: 'zoe',
  gender_category: gender,
  claimed_by_user_id: claimer,
  global_persons: profile,
});
const profile = (gender: GenderRow['gender_category'], claimer: string | null) => ({
  gender_category: gender,
  claimed_by_user_id: claimer,
});

describe('eventGenderOf, the one owner of ruling 1319', () => {
  it('the entry says man, her own profile says woman: man, the entry wins', () => {
    expect(eventGenderOf(entry('man', A, profile('woman', A)))).toBe('man');
  });

  it('the entry says nothing and is claimed by A, the profile of A says woman: woman', () => {
    expect(eventGenderOf(entry(null, A, profile('woman', A)))).toBe('woman');
  });

  it('a namesake: an entry nobody claimed, linked by name and Club to her profile: not known', () => {
    expect(eventGenderOf(entry(null, null, profile('woman', A)))).toBeNull();
  });

  it('the entry claimed by A, the profile claimed by B: not known', () => {
    expect(eventGenderOf(entry(null, A, profile('woman', B)))).toBeNull();
  });

  it('no profile linked: not known', () => {
    expect(eventGenderOf(entry(null, A, null))).toBeNull();
  });

  it('neither the entry nor the profile is claimed: not known, two missing claims are no match', () => {
    // A profile the resolver made from another Event's entry (`global-person-resolver.service.ts`).
    expect(eventGenderOf(entry(null, null, profile('woman', null)))).toBeNull();
  });
});

describe('the two reads', () => {
  const zoe = entry(null, A, profile('woman', A));

  it('the list: a paged read by id, its whole select string, no other filter', async () => {
    const db = mockSupabase({ persons: { rows: [zoe] } });
    const genders = await gendersOfList(db.service as never, ['zoe']);
    expect([...genders]).toEqual([['zoe', 'woman']]);
    expect(selectsFor(db.from, 'persons')[0]).toBe(GENDER_SELECT);
    expect(GENDER_SELECT).toBe(
      'id, gender_category, claimed_by_user_id, global_persons(gender_category, claimed_by_user_id)',
    );
    expect(filtersFor(db.from, 'persons', 'in')[0]).toEqual(['id', ['zoe']]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([]);
  });

  it('the list with nobody to read: no read', async () => {
    const db = mockSupabase({ persons: { rows: [zoe] } });
    expect((await gendersOfList(db.service as never, [])).size).toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('a save: one read within the Event, each Person once', async () => {
    const db = mockSupabase({ persons: { rows: [{ ...zoe, event_id: EV }] } });
    const genders = await gendersAtSave(db.service as never, EV, ['zoe', 'zoe']);
    expect([...genders]).toEqual([['zoe', 'woman']]);
    expect(selectsFor(db.from, 'persons')).toEqual([GENDER_SELECT]);
    expect(filtersFor(db.from, 'persons', 'in')).toEqual([['id', ['zoe']]]);
    expect(filtersFor(db.from, 'persons', 'eq')).toEqual([['event_id', EV]]);
  });

  it('a failed read at a save is a fault in our words, never "not known"', async () => {
    quietFailedCalls();
    const db = mockSupabase({ persons: { rows: [zoe] } });
    const made = failCall(db.from, { table: 'persons', verb: 'select' });
    const error = await gendersAtSave(db.service as never, EV, ['zoe']).catch((e: unknown) => e);
    expect(made()).toBe(true);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(lostOf('the read of persons (genders)'));
  });

  it('a failed read on the list is a fault named apart from the Club read, never "not known"', async () => {
    quietFailedCalls();
    const db = mockSupabase({ persons: { rows: [zoe] } });
    const made = failCall(db.from, { table: 'persons', verb: 'select' });
    const error = await gendersOfList(db.service as never, ['zoe']).catch((e: unknown) => e);
    expect(made()).toBe(true);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe(lostOf('a paged read of persons (genders)'));
  });
});
