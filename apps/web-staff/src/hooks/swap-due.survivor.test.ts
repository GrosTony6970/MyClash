/**
 * Survivor's swap at Resume and at "Change fighter" (slice 3 plan, call 22, S6; rulings 1283,
 * 1295), on the tablet with no network. Lyon (Anna 1, Ben 2, Chloé 3; Anna on) meets Paris (no
 * names), "each team on its own, 5 points". The taps decide what is due through `swapDue` with no
 * change of their own (`askSwapThen`, `changeOccasion`, `notNowThen`, `answerThen`), and the
 * proposal skips the numbers used up.
 */
import 'fake-indexeddb/auto';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam } from '@myclash/types/lineups';
import type { SurvivorCue, SwapCounters } from '@myclash/types/team-swap';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import type { SwapQuestion, WhoStartsQuestion } from '../lib/fighter-picker';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { queuePress } from '../offline/press-queue';
import { sentHitsOnScreen, spentOf, type SentRow } from '../offline/sent-rows';
import { swapAnswersOf } from '../offline/swap-answers';
import { askSwapThen, askThen, changeOccasion, notNowThen } from './useFighterPicker';
import { TEAM_BOUT, lineupRow, questionOnly } from './who-starts.fixtures';

const BOUT = { label: 'P1', red: 'Lyon', blue: 'Paris' };
const seat = (n: number, name: string) => ({ teamSlotId: `slot-${n}`, position: n, name });
const LYON: BoutTeam = { size: 3, members: [seat(1, 'Anna'), seat(2, 'Ben'), seat(3, 'Chloé')] };
const MATCH: MatchInfo = { ...TEAM_BOUT, redTeam: LYON, blueTeam: { size: 3, members: [] } };
const OWN_5: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap: { count: 'points', every: 5, who: 'own' },
};

/** Lyon's side: what each number took, Anna on. */
const lyon = (byNumber: Record<number, number>, onPiste = 1): SurvivorCue => ({
  taken: { size: 3, byNumber, unnumbered: 0 },
  onPiste,
  named: true,
});
/** Paris's side: points taken in total, with no number. */
const paris = (unnumbered: number): SurvivorCue => ({
  taken: { size: 3, byNumber: {}, unnumbered },
  onPiste: null,
  named: false,
});
/** The counters at the tap, at a halt at 1:00. */
const at = (red: SurvivorCue, blue: SurvivorCue): SwapCounters => ({
  elapsedMs: 60_000,
  limitMs: 180_000,
  round: 1,
  levelSteps: 0,
  appliedStep: null,
  exchanges: 0,
  points: 0,
  survivor: { red, blue },
});

const pressResume = () =>
  queuePress({ matchId: 'm1', action: 'resume', bout: BOUT, networkStatus: 'offline' });

async function resume(counters: SwapCounters, format = OWN_5, proceed = pressResume) {
  let opened: SwapQuestion | null = null;
  await askSwapThen(MATCH, format, counters, proceed, (swap) => {
    opened = swap;
  });
  return opened as SwapQuestion | null;
}

/** "Change fighter" for Lyon, as the screen opens it: the question, or null. */
async function changeFor(counters: SwapCounters) {
  const occasion = await changeOccasion(MATCH, { matchFormat: OWN_5, counters }, 'red', null);
  let asked: WhoStartsQuestion | null = null;
  await askThen(
    MATCH,
    occasion,
    () => undefined,
    questionOnly((question) => {
      asked = question;
    }),
  );
  return { occasion, question: asked as WhoStartsQuestion | null };
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.synced.clear()]);
  await keepList('m1', 'lineups', [lineupRow({ teamSlotId: 'slot-1' })]);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(() => {
  expect(fetch, 'no request is made').not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a named side: Anna at 5', () => {
  it('"Change fighter" answers number 1 and proposes Ben', async () => {
    const { occasion, question } = await changeFor(at(lyon({ 1: 5 }), paris(0)));
    expect(occasion).toMatchObject({ answer: { key: 'team-lyon:own:n1', k: 1 } });
    expect(question?.sides.map((side) => [side.corner, side.chosen])).toEqual([['red', 'seat-2']]);
  });

  it('Resume opens the window with Ben chosen', async () => {
    const swap = await resume(at(lyon({ 1: 5 }), paris(0)));
    expect(swap?.occasion.corners).toEqual([
      { color: 'red', due: { key: 'team-lyon:own:n1', k: 1 } },
    ]);
    expect(swap?.sides.map((side) => [side.corner, side.chosen])).toEqual([['red', 'seat-2']]);
  });

  it('"Not now" writes number 1’s answer, Anna stays; a second Resume asks nothing', async () => {
    const swap = await resume(at(lyon({ 1: 5 }), paris(0)));
    expect(await notNowThen(MATCH, swap!, pressResume)).toBe('saved');
    expect(await swapAnswersOf('m1')).toEqual({ 'team-lyon:own:n1': 1 });
    expect((await db.outbox.toArray()).map((row) => row.kind)).toEqual(['press']);

    expect(await resume(at(lyon({ 1: 5 }), paris(0)))).toBeNull();
    // The next point on Anna: answered for number 1, no new cue (call 15).
    expect(await resume(at(lyon({ 1: 6 }), paris(0)))).toBeNull();
    expect((await changeFor(at(lyon({ 1: 6 }), paris(0)))).occasion).not.toHaveProperty('answer');
    // Anna kept on to 10: still answered for number 1, asked once per number (call 22).
    expect(await resume(at(lyon({ 1: 10 }), paris(0)))).toBeNull();
  });
});

describe('a side with no names: each k × N is a new swap (ruling 1283)', () => {
  it('"Not now" at 5 answers k = 1; at 10 the window asks again (k = 2)', async () => {
    const five = await resume(at(lyon({}), paris(5)));
    expect(five?.occasion.corners).toEqual([
      { color: 'blue', due: { key: 'team-paris:own:total', k: 1 } },
    ]);
    await notNowThen(MATCH, five!, pressResume);
    expect(await swapAnswersOf('m1')).toEqual({ 'team-paris:own:total': 1 });
    expect(await resume(at(lyon({}), paris(9)))).toBeNull();
    const ten = await resume(at(lyon({}), paris(10)));
    expect(ten?.occasion.corners).toEqual([
      { color: 'blue', due: { key: 'team-paris:own:total', k: 2 } },
    ]);
  });
});

describe('the proposal skips the numbers used up (call 22)', () => {
  it('Anna on and used up, Ben used up: Chloé is proposed', async () => {
    const { question } = await changeFor(at(lyon({ 1: 5, 2: 5 }), paris(0)));
    expect(question?.sides[0]?.chosen).toBe('seat-3');
    const swap = await resume(at(lyon({ 1: 5, 2: 5 }), paris(0)));
    expect(swap?.sides[0]?.chosen).toBe('seat-3');
  });

  it('every other number used up: nothing is pre-chosen; picking stays open', async () => {
    const { question } = await changeFor(at(lyon({ 1: 2, 2: 5, 3: 5 }), paris(0)));
    expect(question?.sides[0]?.chosen).toBeNull();
    expect(question?.sides[0]?.entries.map((entry) => entry.key)).toContain('seat-2');
  });

  it('nothing used up: the next number, as before', async () => {
    const { occasion, question } = await changeFor(at(lyon({ 1: 3 }), paris(0)));
    expect(occasion).toEqual({ kind: 'change', corner: 'red' });
    expect(question?.sides[0]?.chosen).toBe('seat-2');
  });
});

describe('Reset, then Start', () => {
  it('the Reset’s read spends every kept hit, and the Start forgets the answers', async () => {
    const swap = await resume(at(lyon({ 1: 5 }), paris(0)));
    await notNowThen(MATCH, swap!, pressResume);
    const took = { red: { position: 1, points: 1 }, blue: { position: null, points: 0 } };
    const kept: SentRow[] = [{ clientUuid: 'hit-5', hit: { round: 1, took }, at: 150 }];
    // The Reset's 2xx is followed by a read of the bout and its lists, which left after the hit.
    const after = { askedAt: 200, takenBack: new Set<string>(), counted: new Set<string>() };
    expect(sentHitsOnScreen(kept, after)).toEqual([]);
    expect(spentOf(kept, 200)).toEqual(kept);
    await queuePress({ matchId: 'm1', action: 'start', bout: BOUT, networkStatus: 'offline' });
    expect(await swapAnswersOf('m1')).toEqual({});
  });
});

describe('a refused `own` rule asks nothing', () => {
  it.each([
    ['best-of 3', { bestOf: { pool: 3, swiss: 3, bracket: 3, finals: 3 } }],
    ['a score counting down', { scoringDirection: 'reverse_zero_loses' }],
  ] as const)('%s: Anna at 5, no window', async (_, more) => {
    const refused = { ...OWN_5, ...more } as MatchFormatConfig;
    const proceed = vi.fn(pressResume);
    expect(await resume(at(lyon({ 1: 5 }), paris(0)), refused, proceed)).toBeNull();
    expect(proceed).toHaveBeenCalledTimes(1);
  });
});
