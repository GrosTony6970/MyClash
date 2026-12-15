/**
 * The referee board reads the Pool-phase programme bars once (`loadContext`, call 19) and hands
 * them to both commitment builders: the one every door judges with, and auto-assign's
 * (`keptCommitments`). A Fighter is busy until the end of her Pool's bar (b).
 *
 * Open Longsword, Pool A: Paul v Marc at 10:00 and Marc v Paul at 10:10, under a Pool bar that
 * runs 09:30 to 12:00. Sabre, Pool S: Xavier v Yann at 11:00, no bar. The Cup's bracket bout at
 * 15:00. Paul is rated 5 as a referee and Rita 1: auto-assign prefers Paul where he is free.
 *
 * Only the board's row read is stubbed: the bar read, the commitments, the engine and the
 * checker are the real ones.
 */
import { ConflictException } from '@nestjs/common';
import type { AssignmentResult } from '@myclash/rulesets/scheduling';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { AssignmentBoardService, type ManualAssignmentDto } from './assignment-board.service';

const RULES = {
  enableOwnPoolRule: true,
  enableOwnPoolSpanRule: true,
  enableTwoRolesRule: true,
  workshopConflictWarning: true,
  enforceRefereeNoBackToBack: false,
  refereeRestMinSlots: 0,
  maxBoutsPerDay: 0,
  ratingBasedOrdering: true,
  workloadBalance: false,
  enableCapacityRule: false,
};

const at = (hhmm: string) => `2026-05-21T${hhmm}:00.000Z`;

const bout = (id: string, start: string, red: string, blue: string) => ({
  id,
  scheduledAt: at(start),
  durationMinutes: 10,
  liceId: null,
  redRegistrationId: red,
  blueRegistrationId: blue,
  status: 'scheduled',
});

const unit = (
  id: string,
  tournamentId: string,
  matches: ReturnType<typeof bout>[],
  kind: 'pool' | 'bracket' = 'pool',
) => ({
  id,
  name: id,
  tournamentId,
  tournamentName: tournamentId,
  liceId: null,
  scheduledStart: matches[0]!.scheduledAt,
  scheduledEnd: null,
  kind,
  ...(kind === 'bracket' && { matchIds: matches.map((m) => m.id) }),
  members: [],
  matches,
  roleSlots: [],
});

const candidate = (personId: string, rating: number) => ({
  personId,
  userId: null,
  displayName: personId,
  clubLabel: null,
  qualifications: [{ role: 'arbitre_declarant', rating }],
});

const ONE_SLOT = {
  pool: [{ index: 1, displayName: null, allowedSkillIds: ['arbitre_declarant'] }],
  bracket: [{ index: 1, displayName: null, allowedSkillIds: ['arbitre_declarant'] }],
  finals: [],
};

const ROWS = {
  eventId: 'event-1',
  eventTimezone: 'UTC',
  declaredAvailability: new Map(),
  ruleSettings: RULES,
  tournaments: [],
  phases: [],
  pools: [
    unit('pool-a', 't-open', [
      bout('a1', '10:00', 'reg-paul', 'reg-marc'),
      bout('a2', '10:10', 'reg-marc', 'reg-paul'),
    ]),
    unit('pool-s', 't-sabre', [bout('s1', '11:00', 'reg-xavier', 'reg-yann')]),
    unit('match-c1', 't-cup', [bout('c1', '15:00', 'reg-xavier', 'reg-yann')], 'bracket'),
  ],
  candidates: [candidate('paul', 5), candidate('rita', 1)],
  assignments: [] as unknown[],
  fighterRegistrationIdsByPerson: new Map([
    ['paul', ['reg-paul']],
    ['marc', ['reg-marc']],
  ]),
  personIdsByTeam: new Map<string, string[]>(),
  slotConfigByTournament: new Map([
    ['t-open', ONE_SLOT],
    ['t-sabre', ONE_SLOT],
    ['t-cup', ONE_SLOT],
  ]),
  locked: false,
};

const POOL_BAR = {
  event_id: 'event-1',
  block_type: 'competition',
  competition_phase: 'pool',
  competition_id: 't-open',
  day_index: 0,
  start_time: '09:30:00',
  end_time: '12:00:00',
};

type Private = { loadBoardRows: (eventId: string) => Promise<unknown> };

const picks = (result: AssignmentResult) =>
  result.assignments.map((a) => `${a.poolId}:${a.personId}`);

describe('the referee board under a Pool bar (call 19 (b))', () => {
  let supabase: ReturnType<typeof mockSupabase>;
  let service: AssignmentBoardService;

  const build = (bars: TableSeed = { rows: [POOL_BAR] }) => {
    supabase = mockSupabase({
      events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
      event_programme_blocks: bars,
      workshops: { rows: [] },
      referee_assignments: { rows: [] },
    });
    service = new AssignmentBoardService(supabase as never, {} as never, {} as never);
    vi.spyOn(service as unknown as Private, 'loadBoardRows').mockResolvedValue(ROWS);
  };

  beforeEach(() => build());

  it("never proposes Paul for Pool S at 11:00 while his Pool's bar runs: auto-assign sees it", async () => {
    const proposed = picks(await service.preview('event-1'));
    expect(proposed).not.toContain('pool-s:paul');
    expect(proposed).toContain('pool-s:rita');
    // Free after the bar: the Cup's bout at 15:00 is his.
    expect(proposed).toContain('match-c1:paul');
  });

  it('proposes him there once the bar is gone, so the bar is what keeps him off', async () => {
    build({ rows: [] });
    expect(picks(await service.preview('event-1'))).toContain('pool-s:paul');
  });

  it('asks the organiser to confirm him on Pool S by hand: own_pool_span, not Impossible', async () => {
    const dto = {
      poolId: 'pool-s',
      role: 'arbitre_declarant',
      personId: 'paul',
      confirm: false,
    } satisfies ManualAssignmentDto;
    const refusal = await service.applyManual('event-1', dto).then(
      () => {
        throw new Error('expected a refusal');
      },
      (e: unknown) => e as ConflictException,
    );
    expect(refusal).toBeInstanceOf(ConflictException);
    expect(refusal.getResponse()).toMatchObject({
      code: 'referee_needs_confirmation',
      reasons: [expect.objectContaining({ code: 'own_pool_span' })],
    });
  });

  it('reads the bars once, for the Tournaments that hold a Pool only', async () => {
    await service.getBoard('event-1');
    expect(selectsFor(supabase.from, 'event_programme_blocks')).toEqual([
      'competition_id, competition_round, day_index, start_time, end_time',
    ]);
    expect(filtersFor(supabase.from, 'event_programme_blocks', 'in')).toEqual([
      ['competition_id', ['t-open', 't-sabre']],
    ]);
  });

  it('fails the board when the bars cannot be read, never an empty map', async () => {
    quietFailedCalls();
    build({ data: null, error: { message: 'bars exploded' } });
    await expect(service.getBoard('event-1')).rejects.toBeInstanceOf(OwnWordsError);
    await expect(service.preview('event-1')).rejects.toThrow(
      'the read of event_programme_blocks: no code',
    );
  });
});
