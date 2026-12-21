/**
 * Taking a person off an Event's referee list (ADR-019; ruling 1066). Their duties go with the list row,
 * in one call of the database (0339, whose cases are the cascade probe's), which says why it refuses:
 * the board is locked and they hold a duty, or they have refereed. The check asks the same questions
 * and writes nothing.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { lastFunctionParams } from '../../common/testing/migration-function';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import { QualificationsService } from './qualifications.service';

const duty = (over: Record<string, unknown> = {}) => ({
  id: 'ra-1',
  event_id: 'event-1',
  person_id: 'lea',
  status: 'assigned',
  scope_type: over['match_id'] ? 'match' : 'pool',
  pool_id: over['match_id'] ? null : 'pool-1',
  match_id: null,
  role: 'table',
  ...over,
});
const bout = (id: string, pool: string | null, status = 'scheduled', over = {}) => ({
  id,
  pool_id: pool,
  swiss_round_id: null,
  lice_id: null,
  status,
  ...over,
});

function makeService(
  duties: Record<string, unknown>[] = [],
  bouts: Record<string, unknown>[] = [],
  answer: ChainResult = { data: 'done', error: null },
) {
  const supabase = mockSupabase(
    {
      events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
      referee_assignments: { rows: duties },
      matches: { rows: bouts },
    },
    { remove_event_referee: () => answer },
  );
  const assertOrgRole = vi.fn().mockResolvedValue(undefined);
  const service = new QualificationsService(supabase as never, { assertOrgRole } as never);
  return {
    supabase,
    assertOrgRole,
    remove: () => service.removeEventReferee('event-1', 'lea', 'user-1'),
    check: () => service.checkRemoveReferee('event-1', 'lea', 'user-1'),
  };
}

const codeOf = async (call: Promise<unknown>) => {
  const error = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return ((error as ConflictException).getResponse() as { code: string }).code;
};

describe('taking a referee off the list', () => {
  it('is one call of the database, for the Event and the person', async () => {
    const { supabase, remove, assertOrgRole } = makeService();
    await expect(remove()).resolves.toBeUndefined();
    const args = { p_event_id: 'event-1', p_person_id: 'lea' };
    expect(supabase.rpc.mock.calls).toEqual([['remove_event_referee', args]]);
    expect(Object.keys(args).sort()).toEqual(lastFunctionParams('remove_event_referee').sort());
    expect(supabase.writes).toEqual([]);
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
  });

  it.each([
    ['locked', 'referee_board_locked'],
    ['has_refereed', 'referee_has_refereed'],
  ])('the database says "%s": 409 %s', async (word, code) => {
    await expect(codeOf(makeService([], [], { data: word, error: null }).remove())).resolves.toBe(
      code,
    );
  });

  it('a word nobody knows, and a call that failed, are never read as done', async () => {
    await expect(makeService([], [], { data: null, error: null }).remove()).rejects.toThrow(
      'remove_event_referee answered an unknown word: null',
    );
    const lost = { data: null, error: { message: 'connection reset' } as never };
    await expect(makeService([], [], lost).remove()).rejects.toThrow(
      'the call of remove_event_referee',
    );
  });
});

describe('what it would do, asked first', () => {
  it('counts the duties as people do: one role on one unit, however many rows', async () => {
    const swiss = (id: string, lice: string) =>
      bout(id, null, 'scheduled', { swiss_round_id: 'round-1', lice_id: lice });
    const { check, supabase } = makeService(
      [
        duty({ id: 'a1', match_id: 'm-1' }),
        duty({ id: 'a2', match_id: 'm-2' }),
        duty({ id: 'a3', match_id: 'm-1', role: 'director' }),
        duty({ id: 'b', pool_id: 'pool-2' }),
        duty({ id: 's1', match_id: 's-1' }),
        duty({ id: 's2', match_id: 's-2' }),
        duty({ id: 's3', match_id: 's-3' }),
        duty({ id: 'v', match_id: 'gone' }),
        duty({ id: 'marc', person_id: 'marc', pool_id: 'pool-3' }),
      ],
      [
        bout('m-1', 'pool-1'),
        bout('m-2', 'pool-1'),
        swiss('s-1', 'l-1'),
        swiss('s-2', 'l-1'),
        swiss('s-3', 'l-2'),
        bout('gone', null, 'voided'),
      ],
    );
    // Pool 1 at the table and as director, Pool 2, the round on two pistes; the voided bout is none.
    await expect(check()).resolves.toEqual({ duties: 5 });
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(supabase.writes).toEqual([]);
    expect(selectsFor(supabase.from, 'matches').at(-1)).toBe(
      'id, pool_id, swiss_round_id, lice_id, status',
    );
  });

  it('refuses a locked board when she holds a duty, and only then', async () => {
    const lock = duty({ id: 'lock', person_id: 'marc', status: 'confirmed', pool_id: 'pool-9' });
    await expect(codeOf(makeService([lock, duty()]).check())).resolves.toBe('referee_board_locked');
    await expect(makeService([lock]).check()).resolves.toEqual({ duties: 0 });
  });

  it.each(['running', 'paused', 'completed'])(
    'refuses once she has refereed a bout that is %s, by its own row or by the Pool’s',
    async (status) => {
      const bouts = [bout('m-1', 'pool-1', status), bout('m-2', 'pool-1')];
      const own = makeService([duty({ match_id: 'm-1' })], bouts);
      await expect(codeOf(own.check())).resolves.toBe('referee_has_refereed');
      const whole = makeService([duty()], bouts);
      await expect(codeOf(whole.check())).resolves.toBe('referee_has_refereed');
      expect(filtersFor(whole.supabase.from, 'matches', 'in')).toContainEqual([
        'status',
        ['running', 'paused', 'completed'],
      ]);
    },
  );

  it('a started bout somebody else holds in her role is his; in another role it is hers', async () => {
    const bouts = [bout('m-1', 'pool-1', 'completed'), bout('m-2', 'pool-1')];
    const his = (role: string) => duty({ id: 'x', person_id: 'marc', match_id: 'm-1', role });
    await expect(makeService([duty(), his('table')], bouts).check()).resolves.toEqual({
      duties: 1,
    });
    await expect(codeOf(makeService([duty(), his('director')], bouts).check())).resolves.toBe(
      'referee_has_refereed',
    );
  });

  it('a voided bout, a bout that waits and a bout of another Event keep nobody', async () => {
    const { check } = makeService(
      [
        duty({ match_id: 'm-1' }),
        duty({ id: 'w', match_id: 'm-2' }),
        duty({ id: 'far', event_id: 'event-2', match_id: 'm-9' }),
      ],
      [bout('m-1', 'pool-1', 'voided'), bout('m-2', 'pool-1'), bout('m-9', 'pool-9', 'completed')],
    );
    await expect(check()).resolves.toEqual({ duties: 1 });
  });
});
