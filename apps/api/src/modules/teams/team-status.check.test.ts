/**
 * What a press will do, asked before it (ruling 1080): on one double, the numbers of
 * `checkOut` and `checkBack` are the ones `setOut` then answers, and a check refuses what the press
 * refuses, with nothing written.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import type * as MatchRuleset from '../phases/match-ruleset';
import { rejectionOf } from './teams.members.composition.fixtures';
import {
  liveTeamDoor,
  lyonsForfeited as forfeited,
  lyonsRecordOn as record,
  teamRow as team,
  type LiveWorld,
} from './live-team-door.fixtures';
import { outCheckOf } from './team-out-check';
import {
  BACK,
  bout,
  LYON,
  LYON_SINCE,
  lyonsRecord,
  METZ,
  NICE,
  NOW,
  PARIS,
  PARIS_BEFORE,
  T,
  tournamentCompletionOver,
  USER,
} from './team-status.fixtures';

// As `team-status.back.test.ts`: the ruleset of a bout put back has its own tests.
vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  tournamentOfBout: vi.fn(() => Promise.resolve('t-longsword')),
  matchRulesetForTournament: vi.fn(() => Promise.resolve({ match_rules_id: 'rules-longsword' })),
  restampAfterInsert: vi.fn(() => Promise.resolve()),
}));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => vi.useRealTimers());

const IN = [LYON, PARIS, NICE, METZ].map((id) => team(id));
const OUT = { outStatus: 'withdrawn', expected: null } as const;

describe('Take out', () => {
  const world: LiveWorld = {
    teams: IN,
    phases: [
      { id: 'p-pool', tournament_id: T, type: 'pool' },
      { id: 'p-pool-2', tournament_id: T, type: 'pool', round: 2, drawn_at: NOW },
      { id: 'p-bracket', tournament_id: T, type: 'single_elim' },
      { id: 'p-elsewhere', tournament_id: 'another', type: 'single_elim' },
    ],
    bouts: [
      bout('m-1', LYON, PARIS),
      bout('m-2', NICE, LYON, { phase_id: 'p-pool-2' }),
      bout('m-3', LYON, METZ, { status: 'completed', winner_team_id: METZ }),
      bout('m-4', PARIS, METZ),
      bout('m-5', PARIS, METZ, { phase_id: 'p-pool-2' }),
      bout('b-1', LYON, NICE, { phase_id: 'p-bracket' }),
      bout('b-2', PARIS, METZ, { phase_id: 'p-bracket' }),
      bout('b-3', PARIS, LYON, { phase_id: 'p-bracket', status: 'completed' }),
      bout('b-4', PARIS, LYON, { phase_id: 'p-elsewhere' }),
    ],
    forfeits: [],
  };

  it('counts the Pool Matches of every round it forfeits, and the bracket Matches it leaves', async () => {
    const { service, db } = liveTeamDoor(world);
    const check = await service.checkOut(T, LYON, OUT, USER);
    expect(check).toEqual({
      name: LYON,
      forfeits: 2,
      bracketLeft: 1,
      ends: null,
      fillsAgain: false,
    });
    expect(db.writes).toEqual([]);
    const answer = await service.setOut(T, LYON, OUT, USER);
    expect(answer.forfeited).toBe(check.forfeits);
  });

  it('a bracket Match started or halted since the door asked still counts: it stays too', async () => {
    const inPlay = { phase_id: 'p-bracket', status: 'paused' };
    const bouts = [
      bout('b-1', LYON, NICE, inPlay),
      bout('b-2', LYON, METZ, { ...inPlay, status: 'running' }),
    ];
    // The door refuses a Match in play, so only one that starts after it asked is met here.
    const { db } = liveTeamDoor({ ...world, bouts });
    const lyon = { id: LYON, name: LYON, tournamentId: T, outStatus: null, outSince: null };
    const deps = { db: db.service as never, completion: tournamentCompletionOver(db) };
    expect(await outCheckOf(deps, lyon)).toMatchObject({ bracketLeft: 2 });
  });
});

describe('Bring back', () => {
  const PARIS_SINCE = '2026-12-10T09:50:00.000Z';
  const world: LiveWorld = {
    teams: [
      team(LYON, 'withdrawn', LYON_SINCE),
      team(PARIS, 'withdrawn', PARIS_SINCE),
      team(NICE),
      team(METZ),
    ],
    bouts: [
      forfeited('m-nice', NICE),
      forfeited('m-paris', PARIS),
      // Marc put this one back by hand under Paris out; Lyon's forfeit then took it.
      forfeited('m-paris-2', PARIS),
      // Fought again since, in play, and given to a reserve: nothing comes back.
      forfeited('m-metz', METZ, { red_score: 7, winner_team_id: LYON }),
      forfeited('m-metz-2', METZ, { status: 'running' }),
      forfeited('m-metz-3', METZ),
    ],
    forfeits: [
      record('m-nice', NICE),
      record('m-paris', PARIS),
      record('m-paris-2', PARIS),
      record('m-metz', METZ),
      // Its send stopped before the stamp, and the Match was in play already: not "fought again".
      record('m-metz-2', METZ, {
        previous_match_state: { ...PARIS_BEFORE, status: 'paused' },
        resulting_match_state: null,
      }),
      record('m-metz-3', METZ, { replaced_at: NOW }),
      lyonsRecord({
        id: 'f-hand',
        match_id: 'm-paris-2',
        forfeiting_team_id: PARIS,
        voided_at: '2026-12-10T09:55:00.000Z',
      }),
    ],
  };

  it('both numbers are what the press then answers, with Paris out and a Match put back by hand', async () => {
    const { service, db, rows } = liveTeamDoor(world);
    const check = await service.checkBack(T, LYON, 'withdrawn', USER);
    expect(check).toEqual({
      name: LYON,
      ...{ broughtBack: 6, putNothingBack: 3, forfeitedAgain: 1 },
      ends: null,
      fillsAgain: false,
      bracketStays: null,
    });
    expect(db.writes).toEqual([]);

    const answer = await service.setOut(T, LYON, BACK, USER);
    expect(answer.broughtBack).toBe(check.broughtBack);
    expect(answer.forfeited).toBe(check.forfeitedAgain);
    const statusOf = (id: string) => rows['matches']!.find((row) => row['id'] === id)!['status'];
    expect(['m-nice', 'm-paris', 'm-paris-2'].map(statusOf)).toEqual([
      'scheduled',
      'completed',
      'scheduled',
    ]);
  });

  it('a Match of Paris left unfought by a press cut short is counted, as the press forfeits it', async () => {
    const cut = { ...world, bouts: [...world.bouts, bout('m-cut', PARIS, NICE)] };
    const { service } = liveTeamDoor(cut);
    const check = await service.checkBack(T, LYON, 'withdrawn', USER);
    expect(check.forfeitedAgain).toBe(2);
    expect((await service.setOut(T, LYON, BACK, USER)).forfeited).toBe(2);
  });

  it('a Match cut short between two other teams that are out is counted once', async () => {
    const two: LiveWorld = {
      teams: [
        team(LYON, 'withdrawn', LYON_SINCE),
        team(PARIS, 'withdrawn', PARIS_SINCE),
        team(NICE, 'withdrawn', '2026-12-10T09:51:00.000Z'),
      ],
      bouts: [forfeited('m-paris', PARIS), forfeited('m-nice', NICE), bout('m-cut', PARIS, NICE)],
      forfeits: [record('m-paris', PARIS), record('m-nice', NICE)],
    };
    const { service } = liveTeamDoor(two);
    expect((await service.checkBack(T, LYON, 'withdrawn', USER)).forfeitedAgain).toBe(3);
    expect((await service.setOut(T, LYON, BACK, USER)).forfeited).toBe(3);
  });

  it('a Tournament that is full: refused, as the press', async () => {
    const { service, db } = liveTeamDoor({ ...world, cap: 2 });
    const refused = await rejectionOf(service.checkBack(T, LYON, 'withdrawn', USER));
    expect(refused).toMatchObject({ response: { reason: 'team_back_full' } });
    expect(await rejectionOf(service.setOut(T, LYON, BACK, USER))).toEqual(refused);
    expect(db.writes).toEqual([]);
  });
});

/** One Match of Lyon is left in the last Pool, beside `more`. */
const lastOf = (over: Partial<LiveWorld>, more: LiveWorld['bouts'] = []): LiveWorld => ({
  teams: IN,
  bouts: [
    bout('m-1', LYON, PARIS),
    bout('m-2', NICE, METZ, { status: 'completed', winner_team_id: NICE }),
    ...more,
  ],
  forfeits: [],
  ...over,
});
const POOL = { id: 'p-pool', tournament_id: T, type: 'pool', round: null };
const BRACKET = { id: 'p-bracket', tournament_id: T, type: 'single_elim', round: null };
const inBracket = (status: string) => bout('b-1', NICE, METZ, { phase_id: 'p-bracket', status });

// What each press ends, against what it then does: `team-out-ends.parity.test.ts`.
describe('what the last forfeit ends', () => {
  it('reads the format, the rounds, and each Match with its Pool', async () => {
    const { service, db } = liveTeamDoor(lastOf({ phases: [POOL] }));
    await service.checkOut(T, LYON, OUT, USER);
    const { from } = db.service;
    expect(selectsFor(from, 'tournaments')).toContain('format_json');
    expect(selectsFor(from, 'phases')).toContain('id, round, drawn_at, config_json');
    expect(selectsFor(from, 'matches')).toContain('id, phase_id, pool_id, status');
    expect(filtersFor(from, 'matches', 'in')).toContainEqual(['phase_id', ['p-pool']]);
  });

  it('Bring back: a Match left to fight again ends nothing; all forfeited again, the Pools', async () => {
    const world = (niceOut: boolean, held: string): LiveWorld => ({
      teams: [
        team(LYON, 'withdrawn', LYON_SINCE),
        team(PARIS, 'withdrawn', LYON_SINCE),
        niceOut ? team(NICE, 'withdrawn', LYON_SINCE) : team(NICE),
      ],
      phases: [POOL, BRACKET],
      bouts: [forfeited('m-paris', PARIS), forfeited('m-nice', NICE), inBracket('scheduled')],
      forfeits: [record('m-paris', PARIS), record('m-nice', NICE)],
      slots: [{ id: 's-1', 'phases.tournament_id': T, team_a_id: PARIS, team_b_id: held }],
    });
    const ofBack = async (niceOut: boolean, held: string = METZ) =>
      liveTeamDoor(world(niceOut, held)).service.checkBack(T, LYON, 'withdrawn', USER);
    expect(await ofBack(false)).toMatchObject({
      forfeitedAgain: 1,
      ends: null,
      ...{ bracketStays: 'withoutTeam', fillsAgain: false },
    });
    // Its bracket Matches stayed when it went out (ruling 1340), so a slot still names it.
    expect(await ofBack(false, LYON)).toMatchObject({ bracketStays: 'withTeam' });
    // The bracket is filled again: it never "stays as it is" too.
    expect(await ofBack(true)).toMatchObject({
      forfeitedAgain: 2,
      ends: 'bracket',
      ...{ bracketStays: null, fillsAgain: true },
    });
    expect(await ofBack(true, LYON)).toMatchObject({ bracketStays: null, fillsAgain: true });
  });

  it('Take out: a bracket that holds teams already is filled again; an empty one is filled', async () => {
    const fillsAgain = async (held: string | null) => {
      const slots = [{ id: 's-1', 'phases.tournament_id': T, team_a_id: held, team_b_id: null }];
      const world = lastOf({ phases: [POOL, BRACKET], slots }, [inBracket('scheduled')]);
      return liveTeamDoor(world).service.checkOut(T, LYON, OUT, USER);
    };
    expect(await fillsAgain(METZ)).toMatchObject({ ends: 'bracket', fillsAgain: true });
    expect(await fillsAgain(null)).toMatchObject({ ends: 'bracket', fillsAgain: false });
  });
});

describe('a check refuses what the press refuses', () => {
  it.each([
    ['a stale status', { teams: IN }, { outStatus: 'withdrawn', expected: 'disqualified' }],
    [
      'the other word',
      { teams: [team(LYON, 'withdrawn', LYON_SINCE)] },
      { outStatus: 'disqualified', expected: 'withdrawn' },
    ],
    [
      'a Match that runs',
      { teams: IN, bouts: [bout('m-1', LYON, PARIS, { status: 'running' })] },
      { outStatus: 'withdrawn', expected: null },
    ],
  ] as const)('%s', async (_, over, dto) => {
    const { service, db } = liveTeamDoor({ bouts: [], forfeits: [], ...over } as never);
    const refused = await rejectionOf(service.checkOut(T, LYON, dto, USER));
    expect(refused).toMatchObject({ response: { reason: expect.any(String) } });
    expect(await rejectionOf(service.setOut(T, LYON, dto, USER))).toEqual(refused);
    expect(db.writes).toEqual([]);
  });
});
