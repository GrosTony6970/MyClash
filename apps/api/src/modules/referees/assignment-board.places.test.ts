/**
 * What the referee board sends for each place (rulings 1064 and 1068): everybody who holds it, on the
 * whole Pool or bout by bout, and on how many of its bouts. A Pool staffed bout by bout on the Pools
 * page used to show as empty. Only the board's row read is stubbed; how the places are filled is
 * `unit-places.test.ts`'s.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { AssignmentBoardService, type AssignmentBoardPool } from './assignment-board.service';

const bout = (id: string, status = 'scheduled') => ({
  id,
  scheduledAt: '2026-05-21T10:00:00.000Z',
  durationMinutes: 5,
  liceId: 'lice-1',
  redRegistrationId: null,
  blueRegistrationId: null,
  status,
});
const IDS = ['m1', 'm2', 'm3', 'm4'];
const POOL = {
  id: 'pool-a',
  name: 'Pool A',
  tournamentId: 't-1',
  tournamentName: 'Longsword',
  liceId: 'lice-1',
  scheduledStart: '2026-05-21T10:00:00.000Z',
  scheduledEnd: null,
  kind: 'pool',
  members: [],
  matches: [...IDS.map((id) => bout(id)), bout('gone', 'voided')],
  roleSlots: [],
} as unknown as AssignmentBoardPool;

const candidate = (personId: string) => ({
  personId,
  userId: null,
  displayName: personId.toUpperCase(),
  clubLabel: null,
  qualifications: [],
});
const place = (index: number, role: string) => ({
  index,
  displayName: null,
  allowedSkillIds: [role],
});
const PLACES = [place(1, 'director'), place(2, 'assessor'), place(3, 'assessor')];

let next = 0;
const duty = (person: string, role: string, match: string | null) => ({
  id: `d-${next++}`,
  person_id: person,
  pool_id: match ? null : 'pool-a',
  match_id: match,
  role,
  status: 'assigned',
  auto_assigned: match === null,
  conflicts_jsonb: [],
});

async function boardWith(assignments: ReturnType<typeof duty>[], pools = [POOL]) {
  const db = mockSupabase({
    workshops: { rows: [] },
    events: { rows: [{ id: 'event-1', start_date: '2026-05-21', timezone: 'UTC' }] },
    event_programme_blocks: { rows: [] },
  });
  const service = new AssignmentBoardService(db as never, {} as never, {} as never);
  vi.spyOn(
    service as unknown as { loadBoardRows: () => Promise<unknown> },
    'loadBoardRows',
  ).mockResolvedValue({
    eventId: 'event-1',
    eventTimezone: 'UTC',
    declaredAvailability: new Map(),
    ruleSettings: { enableCapacityRule: false },
    pools,
    candidates: ['paul', 'marc', 'anna', 'leo'].map(candidate),
    assignments,
    fighterRegistrationIdsByPerson: new Map(),
    slotConfigByTournament: new Map([['t-1', { pool: PLACES, swiss: PLACES, bracket: PLACES }]]),
    locked: false,
  });
  return service.getBoard('event-1');
}
const placesWith = async (assignments: ReturnType<typeof duty>[]) =>
  (await boardWith(assignments)).pools[0]!;

const holder = (personId: string, bouts: number) => ({
  personId,
  displayName: personId.toUpperCase(),
  bouts,
});

describe('the places the board sends', () => {
  beforeEach(() => {
    next = 0;
  });

  it('a place held bout by bout names everybody, with how many bouts, voided ones left out', async () => {
    const pool = await placesWith([
      duty('paul', 'director', 'm1'),
      duty('marc', 'director', 'm2'),
      duty('marc', 'director', 'm3'),
      duty('marc', 'director', 'm4'),
    ]);
    expect(pool.boutCount).toBe(4);
    expect(pool.roleSlots[0]).toMatchObject({
      holders: [holder('marc', 3), holder('paul', 1)],
      boutsHeld: 4,
      assignment: {
        id: 'd-1',
        personId: 'marc',
        displayName: 'MARC',
        isProposal: false,
        autoAssigned: false,
      },
    });
  });

  it('an incomplete place says so: fewer bouts held than the Pool has', async () => {
    const pool = await placesWith([duty('marc', 'director', 'm2')]);
    expect(pool.roleSlots[0]).toMatchObject({ holders: [holder('marc', 1)], boutsHeld: 1 });
  });

  it('names the referee of each bout of a Swiss round, and leaves a Pool to the Pools page', async () => {
    const swiss = {
      ...POOL,
      kind: 'swiss',
      matches: [bout('m1', 'completed'), bout('m2', 'voided')],
    } as never;
    const duties = [duty('paul', 'director', 'm1'), duty('gone', 'assessor', 'm1')];
    const [round] = (await boardWith(duties, [swiss])).pools;
    expect(round!.boutCrews).toEqual([
      {
        matchId: 'm1',
        status: 'completed',
        started: true,
        referees: [
          { role: 'director', refereeId: 'paul', refereeName: 'PAUL' },
          // Off the referee list: blank, and the page words it.
          { role: 'assessor', refereeId: 'gone', refereeName: '' },
        ],
      },
    ]);
    expect((await placesWith([])).boutCrews).toBeUndefined();
  });

  it('says when every live bout has started, and such an empty place is no dead end', async () => {
    const at = (kind: string, ...statuses: string[]) =>
      ({ ...POOL, kind, matches: statuses.map((status, n) => bout(`m${n + 1}`, status)) }) as never;
    const told = async (unit: never) => {
      const board = await boardWith([], [unit]);
      return [board.pools[0]!.everyBoutStarted, board.deadEndSlots.length];
    };
    expect(await told(at('pool', 'completed', 'running', 'voided'))).toEqual([true, 0]);
    expect(await told(at('bracket', 'completed'))).toEqual([true, 0]);
    expect(await told(at('pool', 'completed', 'scheduled'))).toEqual([undefined, 3]);
    // No live bout is not a started one.
    expect(await told(at('swiss', 'voided'))).toEqual([undefined, 3]);
    expect(await told(at('pool'))).toEqual([undefined, 3]);
  });

  it('two assessors fill two places, and an empty place holds nobody', async () => {
    const pool = await placesWith([duty('anna', 'assessor', null), duty('leo', 'assessor', null)]);
    expect(pool.roleSlots.map((slot) => [slot.holders, slot.boutsHeld])).toEqual([
      [[], 0],
      [[holder('anna', 4)], 4],
      [[holder('leo', 4)], 4],
    ]);
    expect(pool.roleSlots[0]!.assignment).toBeNull();
    expect(pool.roleSlots[1]!.assignment).toMatchObject({ autoAssigned: true });
  });

  it('somebody who is off the referee list still shows, with no name', async () => {
    const pool = await placesWith([duty('zoe', 'director', null)]);
    expect(pool.roleSlots[0]).toMatchObject({
      holders: [{ personId: 'zoe', displayName: '', bouts: 4 }],
      assignment: { personId: 'zoe', displayName: '', userId: null },
    });
  });
});
