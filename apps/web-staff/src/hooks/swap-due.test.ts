/**
 * "Swap due" at Resume (slice 3a, call 17; rulings 1227, 1283), on the tablet with no network.
 * Lyon (Anna on, Ben, Chloé a Reserve) meet Paris, a bracket bout of 3:00. What is due is read from
 * the tablet at the tap and decided by `swapDue` (the light's own function); "Swap" writes the
 * changes and the answers, then the Resume; "Not now" writes the answers, then the Resume; "Change
 * fighter" opened while a swap is due answers it. The bout's screen is pinned as text at the end
 * (the pad has no React test setup); the hook's own states are `useFighterPicker.test.ts`'s.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { SwapCounters } from '@myclash/types/team-swap';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import type { SwapQuestion, WhoStartsQuestion } from '../lib/fighter-picker';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { queuePress } from '../offline/press-queue';
import { swapAnswersOf } from '../offline/swap-answers';
import { answerThen, askSwapThen, askThen, changeOccasion, notNowThen } from './useFighterPicker';
import { TEAM_BOUT, lineupRow, questionOnly } from './who-starts.fixtures';

const BOUT = { label: 'P1', red: 'Lyon', blue: 'Paris' };
const LYON_DUE = { key: 'team-lyon:r1:s0', k: 1 };
const PARIS_DUE = { key: 'team-paris:r1:s0', k: 1 };
const NO_NAMES = { size: 3, members: [] };
const PARIS_NAMELESS: MatchInfo = { ...TEAM_BOUT, blueTeam: NO_NAMES };
const BOTH_NAMELESS: MatchInfo = { ...TEAM_BOUT, redTeam: NO_NAMES, blueTeam: NO_NAMES };

const formatWith = (
  teamSwap: MatchFormatConfig['teamSwap'],
  more: Partial<MatchFormatConfig> = {},
): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  pointCap: 15,
  timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
  teamSwap,
  ...more,
});
const TOGETHER_30S = formatWith({ count: 'seconds', every: 30, who: 'together' });
const ALTERNATING_30S = formatWith({ count: 'seconds', every: 30, who: 'alternating' });

/** The counters at the tap: `seconds` of the open round, at a halt. */
const at = (seconds: number, more: Partial<SwapCounters> = {}): SwapCounters => ({
  elapsedMs: seconds * 1000,
  limitMs: 180_000,
  round: 1,
  levelSteps: 0,
  appliedStep: null,
  exchanges: 0,
  points: 0,
  survivor: null,
  ...more,
});

const pressResume = () =>
  queuePress({ matchId: 'm1', action: 'resume', bout: BOUT, networkStatus: 'offline' });

/** The bout's queue, in its order: `lineup team-lyon 2 2 slot-ben`, `press resume`. */
async function queue(): Promise<string[]> {
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.map((row) =>
    row.kind === 'lineup'
      ? `lineup ${row.lineup?.teamId} ${row.lineup?.turn} ${row.lineup?.position} ${row.lineup?.teamSlotId}`
      : `${row.kind} ${row.pressAction ?? row.roundAction}`,
  );
}

/** Resume as the screen does: the window it opened, or null when none opened. */
async function resume(
  match: MatchInfo,
  format: MatchFormatConfig,
  counters: SwapCounters,
  proceed: () => Promise<unknown> = pressResume,
): Promise<SwapQuestion | null> {
  let opened: SwapQuestion | null = null;
  await askSwapThen(match, format, counters, proceed, (swap) => {
    opened = swap;
  });
  return opened;
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.synced.clear()]);
  // Anna is on for Lyon: the next Fighter proposed is Ben.
  await keepList('m1', 'lineups', [lineupRow()]);
  // No network: any request fails the test.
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

describe('Resume with nothing due', () => {
  it('resumes at once', async () => {
    const proceed = vi.fn(pressResume);

    expect(await resume(TEAM_BOUT, TOGETHER_30S, at(29), proceed)).toBeNull();

    expect(proceed).toHaveBeenCalledTimes(1);
    expect(await queue()).toEqual(['press resume']);
  });

  // Call 8: a points rule on a bout scored in venues, kept by a kind switch. The light is off.
  it('a refused rule asks nothing at its 3rd point, as the light stays off', async () => {
    const points = { count: 'points', every: 3, who: 'together' } as const;
    const third = at(10, { points: 3 });

    expect(
      await resume(TEAM_BOUT, formatWith(points, { scoringUnit: 'venues' }), third),
    ).toBeNull();
    expect(await queue()).toEqual(['press resume']);
    // The same rule, scored in points: due.
    expect(await resume(TEAM_BOUT, formatWith(points), third)).not.toBeNull();
  });

  it("a Fighter's bout reads nothing and resumes", async () => {
    const individual = {
      ...TEAM_BOUT,
      redTeamId: null,
      blueTeamId: null,
      redTeam: null,
      blueTeam: null,
    };
    const read = vi.spyOn(db.reads, 'get');
    const opened = vi.spyOn(db, 'transaction');

    expect(await resume(individual, TOGETHER_30S, at(31))).toBeNull();

    expect(read).not.toHaveBeenCalled();
    expect(
      opened.mock.calls.map(([mode]) => mode),
      "the Resume's own write",
    ).toEqual(['rw']);
    expect(await queue()).toEqual(['press resume']);
  });

  it('a tablet that cannot read the answers resumes nothing and says so', async () => {
    vi.spyOn(db.reads, 'get').mockRejectedValueOnce(new Error('the store is closed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const proceed = vi.fn(pressResume);

    const read = await askSwapThen(TEAM_BOUT, TOGETHER_30S, at(31), proceed, () => undefined);

    expect(read).toBe('not_saved');
    expect(logged).toHaveBeenCalled();
    expect(proceed).not.toHaveBeenCalled();
    expect(await queue()).toEqual([]);
  });
});

describe('a swap due on a named side', () => {
  it('opens the window with Ben chosen; "Swap" queues the change, then the Resume', async () => {
    const swap = await resume(TEAM_BOUT, ALTERNATING_30S, at(31));

    expect(swap?.occasion.corners).toEqual([{ color: 'red', due: LYON_DUE }]);
    expect(swap?.sides.map((side) => [side.corner, side.chosen])).toEqual([['red', 'seat-2']]);
    expect(swap?.lines).toEqual([]);
    expect(await queue(), 'nothing is written while the window is up').toEqual([]);

    const written = await answerThen(TEAM_BOUT, swap!, { red: 'seat-2' }, pressResume, null);

    expect(written).toBe('saved');
    expect(await queue()).toEqual(['lineup team-lyon 2 2 slot-ben', 'press resume']);
    expect(await swapAnswersOf('m1')).toEqual({ [LYON_DUE.key]: 1 });
    // Read from the tablet at the tap: the next Resume asks nothing.
    const proceed = vi.fn(pressResume);
    expect(await resume(TEAM_BOUT, ALTERNATING_30S, at(31), proceed)).toBeNull();
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('"Not now" writes the answer and the Resume, no change; the next Resume asks nothing', async () => {
    const swap = await resume(TEAM_BOUT, ALTERNATING_30S, at(31));

    expect(await notNowThen(TEAM_BOUT, swap!, pressResume)).toBe('saved');

    expect(await queue()).toEqual(['press resume']);
    expect(await swapAnswersOf('m1')).toEqual({ [LYON_DUE.key]: 1 });
    expect(await resume(TEAM_BOUT, ALTERNATING_30S, at(31))).toBeNull();
  });

  // T8 review Minor 2: a "Not now" the tablet cannot note neither resumes nor stays silent.
  it('"Not now" that cannot be noted resumes nothing and says so', async () => {
    const swap = await resume(TEAM_BOUT, ALTERNATING_30S, at(31));
    vi.spyOn(db.reads, 'put').mockRejectedValueOnce(new Error('the store is closed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const proceed = vi.fn(pressResume);

    expect(await notNowThen(TEAM_BOUT, swap!, proceed)).toBe('not_saved');

    expect(logged).toHaveBeenCalled();
    expect(proceed).not.toHaveBeenCalled();
    expect(await queue()).toEqual([]);
  });

  it('opening the window writes nothing and presses nothing ("Back" closes it)', async () => {
    const proceed = vi.fn(pressResume);

    expect(await resume(TEAM_BOUT, ALTERNATING_30S, at(31), proceed)).not.toBeNull();

    expect(proceed).not.toHaveBeenCalled();
    expect(await queue()).toEqual([]);
    expect(await swapAnswersOf('m1')).toEqual({});
  });

  it('picking who is on writes no change, and still answers', async () => {
    const swap = await resume(TEAM_BOUT, ALTERNATING_30S, at(31));

    await answerThen(TEAM_BOUT, swap!, { red: 'seat-1' }, pressResume, null);

    expect(await queue()).toEqual(['press resume']);
    expect(await swapAnswersOf('m1')).toEqual({ [LYON_DUE.key]: 1 });
  });
});

describe('both sides due', () => {
  it('Lyon named, Paris nameless: one window, Lyon’s list and Paris’s line; "Swap" answers both', async () => {
    const swap = await resume(PARIS_NAMELESS, TOGETHER_30S, at(31));

    expect(swap?.sides.map((side) => side.corner)).toEqual(['red']);
    expect(swap?.lines).toEqual([{ corner: 'blue', teamName: 'Paris' }]);

    await answerThen(PARIS_NAMELESS, swap!, { red: 'seat-2' }, pressResume, null);

    expect(await queue()).toEqual(['lineup team-lyon 2 2 slot-ben', 'press resume']);
    expect(await swapAnswersOf('m1')).toEqual({ [LYON_DUE.key]: 1, [PARIS_DUE.key]: 1 });
  });

  // T8 review Minor 2: Paris's swap is noted after Lyon's pick; a store that refuses it presses nothing.
  it('Lyon keeps who is on, Paris nameless: Paris’s swap not noted → no Resume, and says so', async () => {
    const swap = await resume(PARIS_NAMELESS, TOGETHER_30S, at(31));
    const put = db.reads.put.bind(db.reads);
    vi.spyOn(db.reads, 'put').mockImplementation((item, key) =>
      PARIS_DUE.key in ((item.body ?? {}) as object)
        ? (Promise.reject(new Error('the store is closed')) as ReturnType<typeof put>)
        : put(item, key),
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const written = await answerThen(PARIS_NAMELESS, swap!, { red: 'seat-1' }, pressResume, null);

    expect(written).toBe('not_saved');
    expect(logged).toHaveBeenCalled();
    expect(await queue()).toEqual([]);
    expect(await swapAnswersOf('m1'), 'only Lyon’s answer landed').toEqual({ [LYON_DUE.key]: 1 });
  });

  // Review pass 2: `questionFor` answers null when no side is named; the window must still open.
  it('both nameless: the window opens with two lines; "Not now" answers both', async () => {
    const proceed = vi.fn(pressResume);
    const swap = await resume(BOTH_NAMELESS, TOGETHER_30S, at(31), proceed);

    expect(swap?.sides).toEqual([]);
    expect(swap?.lines).toEqual([
      { corner: 'red', teamName: 'Lyon' },
      { corner: 'blue', teamName: 'Paris' },
    ]);
    expect(proceed).not.toHaveBeenCalled();

    await notNowThen(BOTH_NAMELESS, swap!, proceed);

    expect(proceed).toHaveBeenCalledTimes(1);
    expect(await swapAnswersOf('m1')).toEqual({ [LYON_DUE.key]: 1, [PARIS_DUE.key]: 1 });
    expect(await queue()).toEqual(['press resume']);
  });
});

describe('"Change fighter" at a halt', () => {
  /** Opens "Change fighter · Lyon" at `seconds`, as the button does, and confirms Ben. */
  async function changeToBen(seconds: number) {
    const tap = { matchFormat: ALTERNATING_30S, counters: at(seconds) };
    const occasion = await changeOccasion(TEAM_BOUT, tap, 'red', null);
    let opened: WhoStartsQuestion | null = null;
    await askThen(
      TEAM_BOUT,
      occasion,
      () => undefined,
      questionOnly((question) => {
        opened = question;
      }),
    );
    await answerThen(TEAM_BOUT, opened!, { red: 'seat-2' }, () => undefined, null);
    return occasion;
  }

  it('confirmed while a swap is due on its side, it answers that swap', async () => {
    expect(await changeToBen(31)).toEqual({ kind: 'change', corner: 'red', answer: LYON_DUE });

    expect(await queue()).toEqual(['lineup team-lyon 2 2 slot-ben']);
    expect(await swapAnswersOf('m1')).toEqual({ [LYON_DUE.key]: 1 });
  });

  it('confirmed with nothing due, it answers nothing (a manual change never moves the next swap)', async () => {
    expect(await changeToBen(20)).toEqual({ kind: 'change', corner: 'red' });

    expect(await queue()).toEqual(['lineup team-lyon 2 2 slot-ben']);
    expect(await swapAnswersOf('m1')).toEqual({});
  });
});

describe('the screens', () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, '..', ...path), 'utf8');
  const view = read('components', 'MatchView.tsx');
  // The taps, with no React, moved out of `useFighterPicker.ts` (T8 review Minor 1).
  const picker = read('hooks', 'fighter-picker-taps.ts');

  it('the forced Resume of the resume warning and the Space key reach the one door', () => {
    expect(view).toContain('if (action) void onClockAction(action, true);');
    expect(view).toMatch(/status === 'halted'\s+\? 'resume'/);
    expect(view).toMatch(
      /if \(!action\) return;\s+e\.preventDefault\(\);\s+void onClockAction\(action\);/,
    );
  });

  it('the picker is told when the answers were written, and reads the cue’s numbers at the tap', () => {
    expect(view).toContain('onAnswered: swapAnswers.reread,');
    expect(view).toContain('const askSwap = whoStarts.askSwap;');
    expect(view).toContain('<SwapDueDialog picker={whoStarts} />');
    // `useSwapCue` keeps the numbers of the last draw where the picker reads them at a tap.
    const cue = view.slice(
      view.indexOf('useSwapCue('),
      view.indexOf('});', view.indexOf('useSwapCue(')),
    );
    expect(cue).toContain('tapRef: swapTap,');
  });

  it('decides what is due with the light’s own function, from the tablet’s answers', () => {
    expect(picker).toContain('const answers = await swapAnswersOf(match.id);');
    expect(picker).toMatch(
      /return dueSides\(\s*\{ matchId: match\.id, matchFormat, corners, counts: counters, answers \}/,
    );
  });

  it('says it in English and in French', () => {
    const en = createTranslator(messages.en);
    const fr = createTranslator(messages.fr);
    expect(en('pad.swap.nowFor', { team: 'Paris' })).toBe('Paris: swap now');
    expect([en('pad.swap.swap'), en('pad.swap.notNow'), en('pad.swap.back')]).toEqual([
      'Swap',
      'Not now',
      'Back',
    ]);
    expect(fr('pad.swap.nowFor', { team: 'Paris' })).toBe('Paris : changement maintenant');
    expect([fr('pad.swap.swap'), fr('pad.swap.notNow'), fr('pad.swap.back')]).toEqual([
      'Changer',
      'Pas maintenant',
      'Retour',
    ]);
  });
});
