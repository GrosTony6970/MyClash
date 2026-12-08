import { describe, expect, it, vi } from 'vitest';
import type { PersonSchedule } from '../../persons/public-schedule.service';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { mySchedule, type MyScheduleAnswer } from './my-schedule';

// Slice 6, call 44: a Lyon member asks for her schedule. Lyon won its semi-final 2 duels to 1 and
// lost the last duel 2–5: the row's scores are that last duel's.

const caller = { userId: 'user-1', email: 'a@b.c', clientId: 'c' };
const PERSON_ID = '00000009-aaaa-4bbb-8ccc-000000000009';

const eventRow = {
  id: '00000001-aaaa-4bbb-8ccc-000000000001',
  name: 'Team Cup',
  slug: 'team-cup',
  status: 'published',
  timezone: 'Europe/Paris',
  organization_id: '00000003-aaaa-4bbb-8ccc-000000000003',
  event_kind: 'real',
};

const semiFinal = {
  id: '00000002-aaaa-4bbb-8ccc-000000000002',
  roundCode: 'LST-SF-M01',
  status: 'completed',
  scheduledAt: '2026-03-14T09:00:00Z',
  opponentName: 'Paris',
  teamName: 'Lyon',
  liceName: 'Lice A',
  tournamentName: 'Longsword Teams',
  isRed: true,
  redScore: 2,
  blueScore: 5,
  redRoundWins: 2,
  blueRoundWins: 1,
  duels: true,
  currentRound: 3,
  duelCount: 3,
  outcome: 'win',
};

async function fightOf(match: object) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: vi
      .fn()
      .mockResolvedValueOnce({ data: eventRow, error: null })
      .mockResolvedValueOnce({ data: { id: PERSON_ID }, error: null }),
  };
  const schedule = {
    matches: [match],
    refereeSlots: [],
    workshops: [],
    teaching: [],
  } as unknown as PersonSchedule;
  const deps = {
    supabase: { service: { from: () => chain } },
    orgs: {},
    schedule: { getSchedule: vi.fn().mockResolvedValue(schedule) },
  } as never;
  const result = await mySchedule('team-cup', caller, deps);
  expectNoRawIds(result);
  return (result as MyScheduleAnswer).fights[0]!;
}

describe('my_schedule: a bout fought as a series of duels', () => {
  it('a finished one gives her team’s duels won, never the last duel it lost', async () => {
    expect(await fightOf(semiFinal)).toMatchObject({
      team: 'Lyon',
      result: 'win',
      score: { mine: 2, opponent: 1 },
      duels: { won: { mine: 2, opponent: 1 }, running: null },
    });
  });

  it('a running one, her team on blue: the running duel’s points, which duel, the duels won', async () => {
    const running = {
      ...semiFinal,
      status: 'running',
      isRed: false,
      redScore: 1,
      blueScore: 4,
      redRoundWins: 0,
      blueRoundWins: 1,
      currentRound: 2,
      outcome: null,
    };
    expect(await fightOf(running)).toMatchObject({
      result: null,
      score: { mine: 4, opponent: 1 },
      duels: { won: { mine: 1, opponent: 0 }, running: { duel: 2, of: 3 } },
    });
  });

  it('a scheduled one has no score and says nothing of duels', async () => {
    const fight = await fightOf({ ...semiFinal, status: 'scheduled', outcome: null });
    expect(fight.score).toBeNull();
    expect(fight).not.toHaveProperty('duels');
  });

  it('her own best-of-3 keeps its scores and says nothing of duels (the anti-goal)', async () => {
    const own = { ...semiFinal, teamName: null, duels: false, duelCount: null };
    const fight = await fightOf(own);
    expect(fight.score).toEqual({ mine: 2, opponent: 5 });
    expect(fight).not.toHaveProperty('duels');
  });
});
