/**
 * The writes of a crew on the referee board (rulings 1064 and 1068): `setPoolRole`, the one owner of
 * the three Pool-wide doors, and `applyManual` ("Assign") on every kind of unit. Only the board's row
 * read is stubbed: the bouts left out, the targets and the checker are the real ones. The database
 * function is doubled and its payload asserted whole; what it does with it is the cascade probe's
 * (`scripts/lib/referee-role-write-probe.mjs`).
 *
 * Pool A, every five minutes from 10:00: Léa v Ben, Ben v Cléo, Léa v Cléo, Ben v Dan. Pool B is at
 * 10:00 on another piste. A Swiss round of two bouts at 14:00, a bracket bout at 16:00.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo, type RpcAnswer } from '../../common/testing/supabase-chain';
import {
  AssignmentBoardService,
  type AssignmentBoardPool,
  type ManualAssignmentDto,
  type PoolRoleWrite,
} from './assignment-board.service';

// This file drives a failed call on purpose: its Database log line is not news.
beforeEach(quietFailedCalls);

const bout = (id: string, at: string, red: string, blue: string, status = 'scheduled') => ({
  id,
  scheduledAt: `2026-05-21T${at}:00.000Z`,
  durationMinutes: 5,
  liceId: 'lice-1',
  redRegistrationId: red,
  blueRegistrationId: blue,
  status,
});
type Bout = ReturnType<typeof bout>;

const unit = (id: string, kind: 'pool' | 'swiss' | 'bracket', matches: Bout[]) =>
  ({
    id,
    name: id,
    tournamentId: 't-1',
    tournamentName: 'Longsword',
    liceId: 'lice-1',
    scheduledStart: matches[0]?.scheduledAt ?? null,
    scheduledEnd: null,
    kind,
    ...(kind === 'pool' ? {} : { matchIds: matches.map((m) => m.id) }),
    ...(kind === 'swiss' ? { swissRoundId: 'round-1' } : {}),
    members: [],
    matches,
    roleSlots: [],
  }) as AssignmentBoardPool;

const POOL_A = (statuses: string[] = []) =>
  unit('pool-a', 'pool', [
    bout('m-1', '10:00', 'reg-lea', 'reg-ben', statuses[0]),
    bout('m-2', '10:05', 'reg-ben', 'reg-cleo', statuses[1]),
    bout('m-3', '10:10', 'reg-lea', 'reg-cleo', statuses[2]),
    bout('m-4', '10:15', 'reg-ben', 'reg-dan', statuses[3]),
  ]);
const SWISS = (statuses: string[] = []) =>
  unit('swiss-r1-l1', 'swiss', [
    bout('s-1', '14:00', 'reg-ben', 'reg-cleo', statuses[0]),
    bout('s-2', '14:05', 'reg-dan', 'reg-eve', statuses[1]),
  ]);
const OTHERS = [
  unit('pool-b', 'pool', [{ ...bout('m-9', '10:00', 'reg-dan', 'reg-eve'), liceId: 'lice-2' }]),
  unit('match-semi', 'bracket', [bout('semi', '16:00', 'reg-ben', 'reg-cleo', 'completed')]),
];

const candidate = (personId: string) => ({
  personId,
  userId: null,
  displayName: personId,
  clubLabel: null,
  qualifications: [{ role: 'table', rating: null }],
});
const PLACES = [{ index: 1, displayName: null, allowedSkillIds: ['table'] }];

const ROWS = {
  eventId: 'event-1',
  eventTimezone: 'UTC',
  declaredAvailability: new Map(),
  ruleSettings: {
    enableOwnPoolRule: true,
    enableOwnPoolSpanRule: false,
    enableTwoRolesRule: true,
    workshopConflictWarning: true,
    enforceRefereeNoBackToBack: false,
    refereeRestMinSlots: 0,
    maxBoutsPerDay: 0,
  },
  tournaments: [],
  phases: [],
  pools: [POOL_A(), SWISS(), ...OTHERS],
  candidates: ['lea', 'ref'].map(candidate),
  assignments: [] as Array<Record<string, unknown>>,
  fighterRegistrationIdsByPerson: new Map(
    ['lea', 'ben', 'cleo', 'dan', 'eve'].map((name) => [name, [`reg-${name}`]]),
  ),
  slotConfigByTournament: new Map([
    ['t-1', { pool: PLACES, swiss: PLACES, bracket: PLACES, finals: PLACES }],
  ]),
  locked: false,
};

function world({
  answer = () => ({ data: 'done', error: null }),
  ...rows
}: Partial<typeof ROWS> & { answer?: RpcAnswer } = {}) {
  const db = mockSupabase(
    {
      workshops: { rows: [] },
      events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
      event_programme_blocks: { rows: [] },
      // Seeded so a write of the service's own is recorded, not thrown: there must be none.
      referee_assignments: { rows: [] },
    },
    { write_referee_role: answer },
  );
  const service = new AssignmentBoardService(db as never, {} as never, {} as never);
  vi.spyOn(
    service as unknown as { loadBoardRows: () => Promise<unknown> },
    'loadBoardRows',
  ).mockResolvedValue({ ...ROWS, ...rows });
  vi.spyOn(service, 'getBoard').mockResolvedValue({} as never);
  const poolRole = (write: Partial<PoolRoleWrite> = {}) =>
    service.setPoolRole('event-1', {
      poolId: 'pool-a',
      role: 'table',
      personId: 'ref',
      confirm: false,
      ...write,
    });
  const assign = (dto: Partial<ManualAssignmentDto> = {}) =>
    service.applyManual('event-1', { poolId: 'pool-a', role: 'table', personId: 'ref', ...dto });
  return { db, poolRole, assign, sent: () => db.rpc.mock.calls.map(([, args]) => args) };
}

/** The payload of one write of Pool A by the referee who fights nothing. */
const PAYLOAD = {
  p_event_id: 'event-1',
  p_role: 'table',
  p_pool_id: 'pool-a',
  p_match_ids: ['m-1', 'm-2', 'm-3', 'm-4'],
  p_person_id: 'ref',
  p_replaced_person_ids: null,
  p_conflicts: [],
};

async function refusal(call: Promise<unknown>): Promise<Record<string, unknown>> {
  const error = await call.then(
    () => new Error('accepted'),
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
}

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

  it('a bracket bout is one bout: a fought one may be corrected', async () => {
    const { assign, sent } = world();
    await assign({ poolId: 'match-semi' });
    expect(sent()).toEqual([{ ...PAYLOAD, p_pool_id: null, p_match_ids: ['semi'] }]);
  });
});
