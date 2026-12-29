/**
 * The writes of a crew on the referee board (rulings 1064 and 1068): `setPoolRole`, the one owner of
 * the three Pool-wide doors, and `applyManual` ("Assign") on every kind of unit. The payload of the
 * database function is asserted whole; what it does with it is the cascade probe's
 * (`scripts/lib/referee-role-write-probe.mjs`). The Event is `assignment-board.crew-writes.fixtures.ts`'s.
 */
import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { writesTo } from '../../common/testing/supabase-chain';
import {
  bout,
  OTHERS,
  PAYLOAD,
  POOL_A,
  refusal,
  skilled,
  staffing,
  SWISS,
  unit,
  world,
} from './assignment-board.crew-writes.fixtures';

// This file drives a failed call on purpose: its Database log line is not news.
beforeEach(quietFailedCalls);

describe('"Assign" on a locked board', () => {
  const PICK = { poolId: 'pool-a', role: 'table', personId: 'ref' };

  it('is refused, but for the door that goes through the lock (0365)', async () => {
    const { service, db } = world({ locked: true });
    await expect(refusal(service.applyManual('event-1', PICK))).resolves.toMatchObject({
      code: 'referee_board_locked',
    });
    expect(db.rpc).not.toHaveBeenCalled();
    await service.writeManual('event-1', PICK, true);
    const [[name, sent]] = db.rpc.mock.calls as [[string, object]];
    expect(name).toBe('write_referee_role_through_lock');
    expect(Object.keys(sent).sort()).toEqual(
      lastFunctionParams('write_referee_role_through_lock').sort(),
    );
  });
});

describe('setPoolRole', () => {
  it('writes the whole Pool in one call, with exactly the parameters the function declares', async () => {
    const { db, poolRole, sent } = world();
    await expect(poolRole()).resolves.toEqual({ skippedMatchIds: [], startedMatchIds: [] });
    expect(db.rpc.mock.calls).toEqual([['write_referee_role', PAYLOAD]]);
    expect(Object.keys(sent()[0]!).sort()).toEqual(lastFunctionParams('write_referee_role').sort());
    expect(writesTo(db, 'referee_assignments')).toEqual([]);
  });

  it('never writes her on her own bouts, even when she confirms (hard rule 8)', async () => {
    const { poolRole, sent } = world();
    await expect(poolRole({ personId: 'lea', confirm: true })).resolves.toEqual({
      skippedMatchIds: ['m-1', 'm-3'],
      startedMatchIds: [],
    });
    expect(sent()).toEqual([
      {
        ...PAYLOAD,
        p_person_id: 'lea',
        p_match_ids: ['m-2', 'm-4'],
        p_conflicts: [{ code: 'own_pool', label: 'Longsword · pool-a' }],
      },
    ]);
  });

  it('asks before she takes the rest of her own Pool, and refuses a Pool of her own bouts alone', async () => {
    const asked = world();
    await expect(refusal(asked.poolRole({ personId: 'lea' }))).resolves.toMatchObject({
      code: 'referee_needs_confirmation',
    });
    const pool = unit('pool-a', 'pool', [bout('m-1', '10:00', 'reg-lea', 'reg-ben')]);
    const alone = world({ pools: [pool] });
    await expect(
      refusal(alone.poolRole({ personId: 'lea', confirm: true })),
    ).resolves.toMatchObject({
      code: 'referee_impossible',
      reasons: [expect.objectContaining({ code: 'own_match' })],
    });
    expect([...asked.sent(), ...alone.sent()]).toEqual([]);
  });

  it.each(['running', 'paused', 'completed'])(
    'leaves a %s bout to the referee it had, and a voided one alone (1068)',
    async (status) => {
      const { poolRole, sent } = world({ pools: [POOL_A([status, 'scheduled', 'voided'])] });
      await expect(poolRole()).resolves.toEqual({ skippedMatchIds: [], startedMatchIds: ['m-1'] });
      expect(sent()).toEqual([{ ...PAYLOAD, p_match_ids: ['m-2', 'm-4'] }]);
    },
  );

  it('judges the bouts it writes: one who refereed elsewhere while the Pool began may take the rest', async () => {
    // He referees Pool B at 10:00: busy for the whole of Pool A, free for its rest.
    const assignments = [
      { id: 'd-1', person_id: 'ref', pool_id: 'pool-b', match_id: null, role: 'table' },
    ];
    const whole = world({ assignments });
    await expect(refusal(whole.poolRole())).resolves.toMatchObject({
      code: 'referee_impossible',
      reasons: [expect.objectContaining({ code: 'referees_overlap' })],
    });
    const rest = world({ assignments, pools: [POOL_A(['completed']), OTHERS[0]!] });
    await expect(rest.poolRole()).resolves.toMatchObject({ startedMatchIds: ['m-1'] });
  });

  it('a Pool whose every bout has started is 409 referee_duty_started, for a clear too', async () => {
    const { poolRole, sent } = world({
      pools: [POOL_A(['completed', 'running', 'completed', 'paused'])],
    });
    for (const personId of ['ref', null])
      await expect(refusal(poolRole({ personId }))).resolves.toMatchObject({
        code: 'referee_duty_started',
      });
    expect(sent()).toEqual([]);
  });

  it('clears the role on the bouts that wait, asking the checker nothing', async () => {
    const { poolRole, sent } = world({ pools: [POOL_A(['completed'])] });
    await poolRole({ personId: null });
    expect(sent()).toEqual([{ ...PAYLOAD, p_person_id: null, p_match_ids: ['m-2', 'm-3', 'm-4'] }]);
  });

  it('a Pool with no bout yet takes its crew whole', async () => {
    const { poolRole, sent } = world({ pools: [unit('pool-a', 'pool', [])] });
    await poolRole();
    expect(sent()).toEqual([{ ...PAYLOAD, p_match_ids: [] }]);
  });

  it.each([
    ['one of two assessors', ['anna']],
    ['nobody: the second place', []],
  ])('names whom she replaces: %s', async (_what, replaces) => {
    const { poolRole, sent } = world();
    await poolRole({ replaces });
    expect(sent()).toEqual([{ ...PAYLOAD, p_replaced_person_ids: replaces }]);
  });

  it('is 409 referee_board_locked while the board is locked, for a clear too', async () => {
    const { poolRole, sent } = world({ locked: true });
    for (const personId of ['ref', null])
      await expect(refusal(poolRole({ personId }))).resolves.toMatchObject({
        code: 'referee_board_locked',
      });
    expect(sent()).toEqual([]);
  });

  it('is 409 referee_no_place for a role no place takes; whoever was left in it may be cleared', async () => {
    const { poolRole, sent } = world({
      slotConfigByTournament: staffing(['director']),
      candidates: [skilled('ref', ['table'])],
    });
    await expect(refusal(poolRole())).resolves.toEqual({
      code: 'referee_no_place',
      message: 'No place here takes this role under the current Staffing settings.',
    });
    expect(sent()).toEqual([]);
    await poolRole({ personId: null });
    expect(sent()).toEqual([{ ...PAYLOAD, p_person_id: null }]);
  });

  it('a Pool the board does not hold is a 404, a bracket bout named as a Pool too', async () => {
    const { poolRole } = world();
    await expect(poolRole({ poolId: 'pool-x' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(poolRole({ poolId: 'match-semi' })).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('what the database answers', () => {
  it.each([
    ['locked', 'referee_board_locked'],
    ['changed', 'referee_pool_changed'],
  ])('%s is 409 %s', async (data, code) => {
    const { poolRole } = world({ answer: () => ({ data, error: null }) });
    await expect(refusal(poolRole())).resolves.toMatchObject({ code });
  });

  it.each([null, 'fine', { said: 'done' }])(
    '%j is not a word it knows: it throws',
    async (data) => {
      const { poolRole } = world({ answer: () => ({ data, error: null }) });
      await expect(poolRole()).rejects.toThrow('write_referee_role answered an unknown word');
    },
  );

  it('a failed call is a fault, never done', async () => {
    const { poolRole } = world({
      answer: () => ({ data: null, error: { message: 'canceling statement', code: '57014' } }),
    });
    await expect(poolRole()).rejects.toThrow('the call of write_referee_role');
  });
});

/** Controller ruling K4: Pool A's Staffing has no Table place, and Marc is asked as Table on bout 1. */
describe('the bout door, for a role no place of the unit takes', () => {
  const noTable = () =>
    world({
      slotConfigByTournament: staffing(['director']),
      candidates: [skilled('ref', ['table'])],
    });
  const bout1 = (personId: string | null) => ({ matchId: 'm-1', role: 'table', personId });

  it('is 409 referee_no_place when it writes a person, and the preview judging says the same', async () => {
    const { service, sent } = noTable();
    const refused = { code: 'referee_no_place' };
    await expect(
      refusal(service.setBoutRole('event-1', { ...bout1('ref'), confirm: true })),
    ).resolves.toMatchObject(refused);
    const asked = { matchIds: ['m-1'], role: 'table', personId: 'ref', confirm: false };
    await expect(refusal(service.judgeVerdict('event-1', asked))).resolves.toMatchObject(refused);
    expect(sent()).toEqual([]);
  });

  it('lets a clear pass: a place taken out in Staffing may have left somebody', async () => {
    const { service, sent } = noTable();
    await service.setBoutRole('event-1', { ...bout1(null), confirm: false });
    expect(sent()).toEqual([
      {
        ...PAYLOAD,
        p_person_id: null,
        p_pool_id: null,
        p_match_ids: ['m-1'],
        p_waiting_only: false,
      },
    ]);
  });

  it('writes a role a place takes, as before', async () => {
    const { service, sent } = world();
    await service.setBoutRole('event-1', { ...bout1('ref'), confirm: false });
    expect(sent()).toHaveLength(1);
  });
});

describe('Assign on the referee board', () => {
  it('a Pool goes through the same write, with whom she replaces', async () => {
    const { db, assign, sent } = world();
    await assign({ replaces: ['anna'] });
    expect(sent()).toEqual([{ ...PAYLOAD, p_replaced_person_ids: ['anna'] }]);
    expect(writesTo(db, 'referee_assignments')).toEqual([]);
  });

  it('never writes her on her own bouts of the Pool, confirmed or not (hard rule 8)', async () => {
    const { assign, sent } = world();
    await expect(refusal(assign({ personId: 'lea' }))).resolves.toMatchObject({
      code: 'referee_needs_confirmation',
    });
    await assign({ personId: 'lea', confirm: true });
    expect(sent().map((args) => args!['p_match_ids'])).toEqual([['m-2', 'm-4']]);
  });

  it('a Swiss round is written bout by bout, its bouts under way left alone', async () => {
    const { assign, sent } = world({ pools: [SWISS(['running'])] });
    await assign({ poolId: 'swiss-r1-l1' });
    expect(sent()).toEqual([{ ...PAYLOAD, p_pool_id: null, p_match_ids: ['s-2'] }]);
  });

  it('a Swiss round whose bouts are all voided is 409 referee_no_bout, and nothing is sent', async () => {
    const { assign, sent } = world({ pools: [SWISS(['voided', 'voided'])] });
    await expect(refusal(assign({ poolId: 'swiss-r1-l1' }))).resolves.toMatchObject({
      code: 'referee_no_bout',
    });
    expect(sent()).toEqual([]);
  });

  it('a bracket bout is one bout: a fought one may be corrected', async () => {
    const { assign, sent } = world();
    await assign({ poolId: 'match-semi' });
    expect(sent()).toEqual([
      { ...PAYLOAD, p_pool_id: null, p_match_ids: ['semi'], p_waiting_only: false },
    ]);
  });
});
