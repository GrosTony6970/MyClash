/**
 * The bout door and the take-off doors of the referee board (rulings 1064 and 1068): `setBoutRole`,
 * "Unassign", "Clear this Pool", "Clear this round" and "Clear all". Each reads which duties it is
 * about over seeded tables, so its filters decide; the database function is doubled and its payload
 * asserted whole (what it does: `scripts/lib/referee-role-write-probe.mjs`).
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import { AssignmentBoardService, type AssignmentBoardPool } from './assignment-board.service';

// This file drives a failed call on purpose: its Database log line is not news.
beforeEach(quietFailedCalls);

const duty = (
  id: string,
  person: string,
  on: { pool?: string; match?: string; lice?: string },
) => ({
  id,
  event_id: 'event-1',
  person_id: person,
  scope_type: on.pool ? 'pool' : on.match ? 'match' : 'lice',
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role: 'table',
  status: 'assigned',
  auto_assigned: false,
  conflicts_jsonb: [],
});

const DUTIES = [
  duty('d1', 'paul', { pool: 'pool-a' }),
  duty('d2', 'marc', { match: 'a1' }),
  duty('d3', 'zoe', { pool: 'pool-b' }),
  duty('d4', 'lea', { match: 's1' }),
  duty('d5', 'lea', { match: 's2' }),
  duty('d6', 'ben', { match: 's9' }),
  duty('d7', 'luc', { lice: 'lice-1' }),
  { ...duty('d8', 'max', { match: 'x1' }), event_id: 'event-2' },
];

const bout = (id: string, on: { pool?: string; round?: string }) => ({
  id,
  pool_id: on.pool ?? null,
  swiss_round_id: on.round ?? null,
  scheduledAt: null,
  durationMinutes: 5,
  liceId: null,
  redRegistrationId: null,
  blueRegistrationId: null,
  status: 'scheduled',
});
const BOUTS = [
  bout('a1', { pool: 'pool-a' }),
  bout('a2', { pool: 'pool-a' }),
  bout('b1', { pool: 'pool-b' }),
  bout('s1', { round: 'round-1' }),
  bout('s2', { round: 'round-1' }),
  bout('s9', { round: 'round-2' }),
];

const unit = (id: string, kind: 'pool' | 'swiss', ids: string[]) =>
  ({
    id,
    name: id,
    tournamentId: 't-1',
    tournamentName: 'Longsword',
    liceId: null,
    scheduledStart: null,
    scheduledEnd: null,
    kind,
    members: [],
    matches: BOUTS.filter((b) => ids.includes(b.id)),
    roleSlots: [],
  }) as unknown as AssignmentBoardPool;
const PLACES = [{ index: 1, displayName: null, allowedSkillIds: ['table'] }];

const BOARD = {
  eventId: 'event-1',
  eventTimezone: 'UTC',
  declaredAvailability: new Map(),
  ruleSettings: {},
  pools: [
    unit('pool-a', 'pool', ['a1', 'a2']),
    unit('pool-b', 'pool', ['b1']),
    unit('swiss-1', 'swiss', ['s1', 's2']),
  ],
  candidates: [],
  assignments: DUTIES.filter((d) => d.event_id === 'event-1' && d.scope_type !== 'lice'),
  fighterRegistrationIdsByPerson: new Map(),
  slotConfigByTournament: new Map([['t-1', { pool: PLACES, swiss: PLACES }]]),
  locked: false,
};

function world(
  answers: { off?: ChainResult; write?: ChainResult; locked?: boolean; judged?: Error } = {},
) {
  const db = mockSupabase(
    {
      referee_assignments: {
        // PostgREST's silent cut: every read must go on to its last page.
        maxRows: 1,
        rows: answers.locked ? [{ ...DUTIES[0]!, status: 'confirmed' }] : DUTIES,
      },
      matches: { rows: BOUTS, maxRows: 1 },
      workshops: { rows: [] },
      events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
      event_programme_blocks: { rows: [] },
    },
    {
      take_off_referees: () =>
        answers.off ?? { data: { said: 'done', gone: 2, stayed: 1 }, error: null },
      write_referee_role: () => answers.write ?? { data: 'done', error: null },
    },
  );
  const service = new AssignmentBoardService(db as never, {} as never, {} as never);
  vi.spyOn(
    service as unknown as { loadBoardRows: () => Promise<unknown> },
    'loadBoardRows',
  ).mockResolvedValue(BOARD);
  const judgeWrite = vi.spyOn(service, 'judgeWrite');
  if (answers.judged) judgeWrite.mockRejectedValue(answers.judged);
  else
    judgeWrite.mockResolvedValue({
      stored: [{ code: 'rest', label: 'Pool 1' }],
      matchIds: ['a1'],
      skippedMatchIds: [],
    });
  /** The rows each take-off named, sorted. */
  const taken = () =>
    db.rpc.mock.calls.map(([name, args]) => [
      name,
      args!['p_event_id'],
      [...(args!['p_row_ids'] as string[])].sort(),
    ]);
  return { service, db, judgeWrite, taken };
}

async function refusal(call: Promise<unknown>): Promise<Record<string, unknown>> {
  const error = await call.then(
    () => new Error('accepted'),
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
}

type Door = (service: AssignmentBoardService) => Promise<unknown>;
const DOORS: Array<[string, Door, string[]]> = [
  [
    'Clear all',
    (s) => s.clearEventAssignments('event-1'),
    ['d1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7'],
  ],
  ['Clear this Pool', (s) => s.clearPoolAssignments('pool-a'), ['d1', 'd2']],
  ['Clear this round', (s) => s.clearSwissRoundAssignments('round-1'), ['d4', 'd5']],
  ['Unassign a Pool place, whoever shares it', (s) => s.deleteAssignment('d2'), ['d1', 'd2']],
  ['Unassign a Swiss crew, every bout of it', (s) => s.deleteAssignment('d4'), ['d4', 'd5']],
  ['Unassign a duty on no unit of the board', (s) => s.deleteAssignment('d6'), ['d6']],
];

describe('the take-off doors', () => {
  it.each(DOORS)(
    '%s names its duties and says what went and what stayed',
    async (_n, door, ids) => {
      const { service, db, taken } = world();
      await expect(door(service)).resolves.toEqual({ deleted: 2, stayed: 1 });
      expect(taken()).toEqual([['take_off_referees', 'event-1', ids]]);
      expect(Object.keys(db.rpc.mock.calls[0]![1]!).sort()).toEqual(
        lastFunctionParams('take_off_referees').sort(),
      );
      // Nothing is deleted beside it.
      expect(writesTo(db, 'referee_assignments')).toEqual([]);
      expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(
        new Set(['id, event_id']),
      );
    },
  );

  it.each(DOORS)('%s: 409 referee_duty_started when all of it has started', async (_n, door) => {
    const { service } = world({ off: { data: { said: 'done', gone: 0, stayed: 2 }, error: null } });
    await expect(refusal(door(service))).resolves.toMatchObject({ code: 'referee_duty_started' });
  });

  it.each(DOORS)('%s: 409 referee_board_locked while the board is locked', async (_n, door) => {
    const off = { data: { said: 'locked', gone: 0, stayed: 0 }, error: null };
    await expect(refusal(door(world({ off }).service))).resolves.toMatchObject({
      code: 'referee_board_locked',
    });
  });

  it('duties taken off meanwhile by somebody else are not an error', async () => {
    const off = { data: { said: 'done', gone: 0, stayed: 0 }, error: null };
    await expect(world({ off }).service.deleteAssignment('d1')).resolves.toEqual({
      deleted: 0,
      stayed: 0,
    });
  });

  it.each([
    null,
    'done',
    { said: 'fine', gone: 1, stayed: 0 },
    { said: 'done', gone: '1', stayed: 0 },
  ])('%j is not an answer it knows: it throws', async (data) => {
    const { service } = world({ off: { data, error: null } });
    await expect(service.deleteAssignment('d1')).rejects.toThrow('unknown word');
  });

  it('a failed call is a fault', async () => {
    const { service } = world({ off: { data: null, error: { message: 'x', code: '57014' } } });
    await expect(service.clearPoolAssignments('pool-a')).rejects.toThrow(OwnWordsError);
  });

  it('nothing to clear calls nothing; a duty that is gone is a 404', async () => {
    const { service, db } = world();
    await expect(service.clearPoolAssignments('pool-x')).resolves.toEqual({
      deleted: 0,
      stayed: 0,
    });
    await expect(service.deleteAssignment('d99')).rejects.toBeInstanceOf(NotFoundException);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('setBoutRole', () => {
  const PAYLOAD = {
    p_event_id: 'event-1',
    p_role: 'table',
    p_other_roles: [],
    p_pool_id: null,
    p_match_ids: ['a1'],
    // One bout may be corrected once fought.
    p_waiting_only: false,
    p_person_id: 'marc',
    p_replaced_person_ids: null,
    p_seen_row_ids: null,
    p_conflicts: [{ code: 'rest', label: 'Pool 1' }],
  };
  const press = (service: AssignmentBoardService, personId: string | null, confirm = false) =>
    service.setBoutRole('event-1', { matchId: 'a1', role: 'table', personId, confirm });

  it.each([true, false])(
    'asks the checker (confirm %s), then writes the one bout',
    async (confirm) => {
      const { service, db, judgeWrite } = world();
      await press(service, 'marc', confirm);
      expect(judgeWrite.mock.calls).toEqual([
        ['event-1', { matchIds: ['a1'], role: 'table', personId: 'marc', confirm }],
      ]);
      expect(db.rpc.mock.calls).toEqual([['write_referee_role', PAYLOAD]]);
      expect(writesTo(db, 'referee_assignments')).toEqual([]);
    },
  );

  it('clears the role through the same call, asking the checker nothing', async () => {
    const { service, db, judgeWrite } = world();
    await press(service, null);
    expect(judgeWrite).not.toHaveBeenCalled();
    expect(db.rpc.mock.calls).toEqual([
      ['write_referee_role', { ...PAYLOAD, p_person_id: null, p_conflicts: [] }],
    ]);
  });

  it("a checker refusal writes nothing and reaches the caller as the checker's 409", async () => {
    const judged = new ConflictException({ code: 'referee_impossible' });
    const { service, db } = world({ judged });
    await expect(press(service, 'marc')).rejects.toBe(judged);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each(['marc', null])(
    'is 409 on a locked board, before anything is judged (%s)',
    async (who) => {
      const { service, db, judgeWrite } = world({ locked: true });
      await expect(refusal(press(service, who))).resolves.toMatchObject({
        code: 'referee_board_locked',
      });
      expect(judgeWrite).not.toHaveBeenCalled();
      expect(db.rpc).not.toHaveBeenCalled();
    },
  );

  it('a board locked since the read before it is 409 too', async () => {
    const { service } = world({ write: { data: 'locked', error: null } });
    await expect(refusal(press(service, 'marc'))).resolves.toMatchObject({
      code: 'referee_board_locked',
    });
  });
});
