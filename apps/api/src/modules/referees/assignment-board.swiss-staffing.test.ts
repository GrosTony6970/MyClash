/**
 * Auto-assign staffs each kind of unit with its own places. Marie wants one referee on a Pool and
 * two on a Swiss round; auto-assign read the Pool's places for a Swiss round, so the second seat
 * stayed empty with no word.
 *
 * Only the board's row read is stubbed: the engine and the checker are the real ones.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { AssignmentBoardService } from './assignment-board.service';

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

const START = '2026-05-21T10:00:00.000Z';
const unit = (id: string, tournamentId: string, kind: 'pool' | 'swiss') => ({
  id,
  name: id,
  tournamentId,
  tournamentName: tournamentId,
  liceId: null,
  scheduledStart: START,
  scheduledEnd: null,
  kind,
  ...(kind === 'swiss' && { matchIds: [`${id}-m1`] }),
  members: [],
  matches: [
    {
      id: `${id}-m1`,
      scheduledAt: START,
      durationMinutes: 10,
      liceId: null,
      redRegistrationId: 'reg-x',
      blueRegistrationId: 'reg-y',
      status: 'scheduled',
    },
  ],
  roleSlots: [],
});

const place = (index: number, skill: string) => ({
  index,
  displayName: null,
  allowedSkillIds: [skill],
});
const referee = (personId: string, skill: string) => ({
  personId,
  userId: null,
  displayName: personId,
  clubLabel: null,
  qualifications: [{ role: skill, rating: 1 }],
});

describe('auto-assign and the places of each kind of unit', () => {
  let service: AssignmentBoardService;

  beforeEach(() => {
    const supabase = mockSupabase({
      workshops: { rows: [] },
      events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
      event_programme_blocks: { rows: [] },
    });
    service = new AssignmentBoardService(supabase as never, {} as never, {} as never);
  });

  const preview = async (units: ReturnType<typeof unit>[], config: Map<string, unknown>) => {
    vi.spyOn(
      service as unknown as { loadBoardRows: () => Promise<unknown> },
      'loadBoardRows',
    ).mockResolvedValue({
      eventId: 'event-1',
      eventTimezone: 'UTC',
      declaredAvailability: new Map(),
      ruleSettings: RULES,
      tournaments: [],
      phases: [],
      pools: units,
      candidates: [
        referee('dana', 'arbitre_declarant'),
        referee('asa', 'arbitre_assesseur'),
        referee('tom', 'arbitre_table'),
      ],
      assignments: [],
      fighterRegistrationIdsByPerson: new Map(),
      personIdsByTeam: new Map(),
      slotConfigByTournament: config,
      locked: false,
    });
    const { assignments, missing } = await service.preview('event-1');
    return { seats: assignments.map((a) => `${a.role}:${a.personId}`), missing };
  };

  it('fills the two places of a Swiss round, not the one of a Pool', async () => {
    const staffing = {
      pool: [place(1, 'arbitre_declarant')],
      swiss: [place(1, 'arbitre_declarant'), place(2, 'arbitre_assesseur')],
      bracket: [],
      finals: [],
    };
    const { seats, missing } = await preview(
      [unit('round-1', 't-1', 'swiss')],
      new Map([['t-1', staffing]]),
    );
    expect(seats).toEqual(['arbitre_declarant:dana', 'arbitre_assesseur:asa']);
    expect(missing).toEqual([]);
  });

  it('keeps the three default places for a Tournament with no staffing', async () => {
    const { seats } = await preview([unit('pool-1', 't-none', 'pool')], new Map());
    expect(seats).toEqual(['arbitre_declarant:dana', 'arbitre_assesseur:asa', 'arbitre_table:tom']);
  });
});
