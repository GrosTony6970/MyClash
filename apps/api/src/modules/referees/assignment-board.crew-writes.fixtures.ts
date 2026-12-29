/**
 * The Event of the referee board's crew writes (`assignment-board.pool-role.test.ts`,
 * `assignment-board.partial-crews.test.ts`). Only the board's row read is stubbed: the bouts left
 * out, the targets and the checker are the real ones. The database function is doubled.
 *
 * Pool A, every five minutes from 10:00: Léa v Ben, Ben v Cléo, Léa v Cléo, Ben v Dan. Pool B is at
 * 10:00 on another piste. A Swiss round of two bouts at 14:00, a bracket bout at 16:00.
 */
import { ConflictException } from '@nestjs/common';
import { expect, vi } from 'vitest';
import { mockSupabase, type RpcAnswer } from '../../common/testing/supabase-chain';
import {
  AssignmentBoardService,
  type AssignmentBoardPool,
  type ManualAssignmentDto,
  type PoolRoleWrite,
} from './assignment-board.service';

export const bout = (id: string, at: string, red: string, blue: string, status = 'scheduled') => ({
  id,
  scheduledAt: `2026-05-21T${at}:00.000Z`,
  durationMinutes: 5,
  liceId: 'lice-1',
  redRegistrationId: red,
  blueRegistrationId: blue,
  status,
});
type Bout = ReturnType<typeof bout>;

export const unit = (id: string, kind: 'pool' | 'swiss' | 'bracket', matches: Bout[]) =>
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

export const POOL_A = (statuses: string[] = []) =>
  unit('pool-a', 'pool', [
    bout('m-1', '10:00', 'reg-lea', 'reg-ben', statuses[0]),
    bout('m-2', '10:05', 'reg-ben', 'reg-cleo', statuses[1]),
    bout('m-3', '10:10', 'reg-lea', 'reg-cleo', statuses[2]),
    bout('m-4', '10:15', 'reg-ben', 'reg-dan', statuses[3]),
  ]);
export const SWISS = (statuses: string[] = []) =>
  unit('swiss-r1-l1', 'swiss', [
    bout('s-1', '14:00', 'reg-ben', 'reg-cleo', statuses[0]),
    bout('s-2', '14:05', 'reg-dan', 'reg-eve', statuses[1]),
  ]);
export const OTHERS = [
  unit('pool-b', 'pool', [{ ...bout('m-9', '10:00', 'reg-dan', 'reg-eve'), liceId: 'lice-2' }]),
  unit('match-semi', 'bracket', [bout('semi', '16:00', 'reg-ben', 'reg-cleo', 'completed')]),
];

export const skilled = (personId: string, roles: string[]) => ({
  personId,
  userId: null,
  displayName: personId,
  clubLabel: null,
  qualifications: roles.map((role) => ({ role, rating: null })),
});
export const candidate = (personId: string) => skilled(personId, ['table']);
/** The Tournament's places on every kind of unit: each a list of the roles it accepts. */
export const staffing = (...places: string[][]) => {
  const slots = places.map((allowedSkillIds, at) => ({
    index: at + 1,
    displayName: null,
    allowedSkillIds,
  }));
  return new Map([['t-1', { pool: slots, swiss: slots, bracket: slots, finals: slots }]]);
};

export const ROWS = {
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
  slotConfigByTournament: staffing(['table']),
  locked: false,
};

export function world({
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
    {
      write_referee_role: answer,
      write_referee_role_through_lock: answer,
      replace_auto_referees: answer,
    },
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
  return { service, db, poolRole, assign, sent: () => db.rpc.mock.calls.map(([, args]) => args) };
}

/** The payload of one write of Pool A by the referee who fights nothing. */
export const PAYLOAD = {
  p_event_id: 'event-1',
  p_role: 'table',
  p_other_roles: [],
  p_pool_id: 'pool-a',
  p_match_ids: ['m-1', 'm-2', 'm-3', 'm-4'],
  p_waiting_only: true,
  p_person_id: 'ref',
  p_replaced_person_ids: null,
  p_seen_row_ids: null,
  p_conflicts: [],
};

export async function refusal(call: Promise<unknown>): Promise<Record<string, unknown>> {
  const error = await call.then(
    () => new Error('accepted'),
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as Record<string, unknown>;
}
