import { describe, expect, it, vi } from 'vitest';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { tournamentStandings, type TournamentStandingsAnswer } from './tournament-standings';

// Slice 6, call 44: the assistant prints a duel bout's bracket score from the screens' owner.

const caller = { userId: 'user-1', email: 'a@b.c', clientId: 'c' };
const id = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-00000000000${n}`;

const eventRow = {
  id: id(1),
  name: 'Team Cup',
  slug: 'team-cup',
  start_date: '2026-03-14',
  end_date: '2026-03-15',
  status: 'published',
  timezone: 'Europe/Paris',
  organization_id: id(3),
  event_kind: 'real',
};

/** A team semi-final of a bracket of 4: Lyon (red) against Paris (blue). */
const semiFinal = {
  id: id(5),
  round: 1,
  position: 1,
  redFighterName: 'Lyon',
  blueFighterName: 'Paris',
  redRegistrationId: null,
  blueRegistrationId: null,
  winnerRegistrationId: null,
  redSideId: id(6),
  blueSideId: id(7),
  matchId: id(8),
  referees: [],
};

/** Lyon won duels 1 and 2; Paris won the last duel 5–2. The row's scores are the last duel's. */
const lyonWins = {
  ...semiFinal,
  status: 'completed',
  redScore: 2,
  blueScore: 5,
  redRoundWins: 2,
  blueRoundWins: 1,
  duels: true,
  currentRound: 3,
  duelCount: 3,
  winnerSideId: id(6),
};

async function fightOf(slot: object) {
  const getStandings = vi.fn().mockResolvedValue({
    tournament: { id: id(2), name: 'Longsword Teams', status: 'running' },
    pools: [],
    bracketSize: 4,
    bracketSlots: [slot],
  });
  const deps = {
    supabase: {
      service: {
        from: () => {
          const chain = {
            select: () => chain,
            eq: () => chain,
            maybeSingle: () => Promise.resolve({ data: eventRow, error: null }),
          };
          return chain;
        },
      },
    },
    orgs: {},
    events: { getPublicTournamentStandings: getStandings },
    poolStandings: { getPoolStandings: vi.fn() },
  } as never;
  const result = await tournamentStandings('team-cup', 'longsword-teams', caller, deps);
  expectNoRawIds(result);
  return (result as TournamentStandingsAnswer).bracket[0]!.fights[0]!;
}

describe('tournament_standings: a bracket bout fought as a series of duels', () => {
  it('a finished one gives its duels won, never the last duel the loser won', async () => {
    expect(await fightOf(lyonWins)).toEqual({
      red: 'Lyon',
      blue: 'Paris',
      winner: 'Lyon',
      score: { red: 2, blue: 1 },
      duels: { won: { red: 2, blue: 1 }, running: null },
      status: 'completed',
    });
  });

  it('a running one gives the running duel’s points, which duel it is, and the duels won', async () => {
    const running = {
      ...lyonWins,
      status: 'running',
      redScore: 3,
      blueScore: 1,
      redRoundWins: 1,
      blueRoundWins: 0,
      currentRound: 2,
      winnerSideId: null,
    };
    expect(await fightOf(running)).toMatchObject({
      winner: null,
      score: { red: 3, blue: 1 },
      duels: { won: { red: 1, blue: 0 }, running: { duel: 2, of: 3 } },
    });
  });

  it('a relay team bout of best-of rounds keeps its scores and says nothing of duels', async () => {
    const fight = await fightOf({ ...lyonWins, duels: false, duelCount: null });
    expect(fight.score).toEqual({ red: 2, blue: 5 });
    expect(fight).not.toHaveProperty('duels');
  });
});
