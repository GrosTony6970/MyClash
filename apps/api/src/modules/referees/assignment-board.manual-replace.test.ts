/**
 * "Assign" on the referee board takes the place of the referee who holds the role. Claire puts Léa
 * at the table of Pool A, where Ben is. The old row is deleted, then the new one is written. The
 * delete's answer was not read: when it failed, Léa was written beside Ben, the board showed one of
 * them, and nobody was told. Now Claire gets an error and nothing is written.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo, type TableSeed } from '../../common/testing/supabase-chain';
import { AssignmentBoardService } from './assignment-board.service';

const unit = (id: string, kind: 'pool' | 'bracket', matchIds: string[]) => ({
  id,
  name: id,
  tournamentId: 't-1',
  tournamentName: 'Longsword',
  liceId: null,
  scheduledStart: null,
  scheduledEnd: null,
  kind,
  matchIds,
  members: [],
  matches: [],
  roleSlots: [],
});

const TABLE_ONLY = [{ index: 1, displayName: null, allowedSkillIds: ['arbitre_table'] }];

const ROWS = {
  eventId: 'event-1',
  eventTimezone: 'UTC',
  declaredAvailability: new Map(),
  ruleSettings: {
    enableOwnPoolRule: true,
    enableOwnPoolSpanRule: true,
    enableTwoRolesRule: true,
    workshopConflictWarning: true,
    enforceRefereeNoBackToBack: true,
    refereeRestMinSlots: 1,
    maxBoutsPerDay: 0,
  },
  tournaments: [],
  phases: [],
  pools: [unit('pool-a', 'pool', []), unit('match-semi', 'bracket', ['semi'])],
  candidates: [
    {
      personId: 'lea',
      userId: null,
      displayName: 'Léa',
      clubLabel: null,
      qualifications: [{ role: 'arbitre_table', rating: null }],
    },
  ],
  assignments: [],
  fighterRegistrationIdsByPerson: new Map(),
  slotConfigByTournament: new Map([
    ['t-1', { pool: TABLE_ONLY, bracket: TABLE_ONLY, finals: TABLE_ONLY }],
  ]),
  locked: false,
};

const DONE = { data: null, error: null };
const FAILED = { data: null, error: { code: '57014', message: 'canceling statement' } };

/** Claire assigns Léa to `poolId`; `duties` answers the delete, then the insert. */
function assign(poolId: string, duties: TableSeed) {
  const db = mockSupabase({
    workshops: { rows: [] },
    events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
    event_programme_blocks: { rows: [] },
    referee_assignments: duties,
  });
  const service = new AssignmentBoardService(db as never, {} as never, {} as never);
  vi.spyOn(
    service as unknown as { loadBoardRows: () => Promise<unknown> },
    'loadBoardRows',
  ).mockResolvedValue(ROWS);
  vi.spyOn(service, 'getBoard').mockResolvedValue({} as never);
  const answer = service.applyManual('event-1', { poolId, role: 'arbitre_table', personId: 'lea' });
  return { answer, writes: () => writesTo(db, 'referee_assignments').map((write) => write.op) };
}

describe('a manual Assign over a role somebody holds', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['pool-a', 'match-semi'])('%s: takes the old referee off, then writes', async (id) => {
    const { answer, writes } = assign(id, DONE);
    await answer;
    expect(writes()).toEqual(['delete', 'insert']);
  });

  it.each(['pool-a', 'match-semi'])(
    '%s: the old referee could not be taken off: an error, and nobody is written beside him',
    async (id) => {
      const { answer, writes } = assign(id, [FAILED, DONE]);
      await expect(answer).rejects.toThrow('the write of referee_assignments');
      expect(writes()).toEqual(['delete']);
    },
  );
});
