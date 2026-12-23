/**
 * What the last forfeit of a press ends, said before the press and then done (ruling 109; slice S9): on one
 * double, `checkOut` or `checkBack` says it, `setOut` writes the forfeits, and the real owners do what they do
 * after them: `populateBracket`, `TournamentCompletionService`, and the ranking's "is this round over". The two
 * answers are the same in each case, and the one written here.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { builtInResolver } from '../matches/built-in-resolver.fixtures';
import { MatchCompletionService } from '../phases/match-completion.service';
import type * as MatchRuleset from '../phases/match-ruleset';
import { PhasesService } from '../phases/phases.service';
import { PoolRoundsService } from '../pool-standings/pool-rounds.service';
import { PoolStandingsService } from '../pool-standings/pool-standings.service';
import { liveTeamDoor, type LiveWorld } from './live-team-door.fixtures';
import type { PressEnds } from './team-out-ends';
import { CASES, LYON_BACK_TO_A_SEAT, worldOf, type Story } from './team-out-ends.fixtures';
import { BACK, LYON, NOW, T, tournamentCompletionOver, USER } from './team-status.fixtures';
import { TeamStatusService } from './team-status.service';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  tournamentOfBout: vi.fn(() => Promise.resolve('t-longsword')),
  matchRulesetForTournament: vi.fn(() => Promise.resolve({ match_rules_id: 'rules-longsword' })),
  restampAfterInsert: vi.fn(() => Promise.resolve()),
}));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  // A bracket that cannot be filled is logged by its owner.
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The status door with the real owners after it, over one double that keeps what they write. */
function pressing(world: LiveWorld) {
  const { db, rows } = liveTeamDoor(world);
  const some = db as never;
  const resolver = builtInResolver();
  const rounds = new PoolRoundsService(some, new PoolStandingsService(some, resolver), resolver);
  const phases = new PhasesService(
    ...([some, undefined, undefined, undefined, undefined, rounds] as never as [never, never]),
  );
  const populate = vi.spyOn(phases, 'populateBracket');
  const completes = tournamentCompletionOver(db);
  const door = new TeamStatusService(
    ...([some, undefined, undefined] as never as [never, never, never]),
    new MatchCompletionService(some, {} as never, undefined, phases, undefined, completes),
    { assertTournamentResultsOpen: () => Promise.resolve() } as never,
    completes,
  );
  /** What the owners did after the press; `rounds`: the ones it ended a Match in. */
  const done = async (endedIn: Set<unknown>): Promise<PressEnds> => {
    const fills = await Promise.allSettled(populate.mock.results.map(({ value }) => value));
    if (fills.some((fill) => fill.status === 'fulfilled' && fill.value.skipped === undefined)) {
      return 'bracket';
    }
    const moved = writesTo(db, 'tournaments').map(({ row }) => (row as SupabaseRow)['status']);
    if (moved.includes('completed')) return 'tournament';
    for (const phase of world.phases!.filter(({ id }) => endedIn.has(id))) {
      // A format that cannot be read is refused by the ranking.
      const after = await rounds.rankingAfter(T, phase['round'] as 1).catch(() => null);
      if (after?.roundOver) return after.format.poolRounds === 1 ? 'pools' : 'round';
    }
    return null;
  };
  return { db, rows, door, done };
}

/** What the check says, then what the press did. */
async function both(story: Story): Promise<{ said: PressEnds; done: PressEnds }> {
  const world = worldOf(story);
  const { rows, door, done } = pressing(world);
  const { ends } = story.back
    ? await door.checkBack(T, LYON, 'withdrawn', USER)
    : await door.checkOut(T, LYON, { outStatus: 'withdrawn', expected: null }, USER);
  await door.setOut(T, LYON, story.back ? BACK : { outStatus: 'withdrawn', expected: null }, USER);
  const endedNow = rows['match_forfeits']!.filter(({ id }) => String(id).endsWith('-new'));
  const ended = new Set(endedNow.map((one) => one['match_id']));
  const phasesOfEnded = rows['matches']!.filter(({ id }) => ended.has(id));
  return { said: ends, done: await done(new Set(phasesOfEnded.map((one) => one['phase_id']))) };
}

it('a bracket that holds teams already is filled again: Lyon, brought back, takes a seat in it', async () => {
  const { db, door } = pressing(worldOf(LYON_BACK_TO_A_SEAT));
  expect(await door.checkBack(T, LYON, 'withdrawn', USER)).toMatchObject({
    ends: 'bracket',
    ...{ fillsAgain: true, bracketStays: false },
  });
  await door.setOut(T, LYON, BACK, USER);
  expect(JSON.stringify(writesTo(db, 'bracket_slots').map(({ row }) => row))).toContain(LYON);
});

describe('what the last forfeit ends: said before the press, and then done', () => {
  it.each(CASES)('%s: %s', async (_, ends, story) => {
    expect(await both(story)).toEqual({ said: ends, done: ends });
  });
});
