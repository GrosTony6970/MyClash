// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bout, series, THREE_DUELS } from './bouts.fixtures';
import { replayStepsOf, type ReplayStep } from './steps';
import { SLIDE_MS, useReplay, type Replay, type Shown } from './use-replay';

/** The clock of a replay (rulings 1955, 1965; the design's tests 6, 8 and 9). */
const stepsOf = (one: ReturnType<typeof bout>) => replayStepsOf(...one)!;
/** Ten hits: 0–0, then red and blue in turn. Eleven steps, 800 ms each. */
const TEN = stepsOf(bout('r1 b1 r1 b1 r1 b1 r1 b1 r1 r1', [6, 4]));
const DUELS = stepsOf(
  series(
    [
      ['r1', [1, 0], 'red'],
      ['b1 b1', [0, 2], 'blue'],
      ['r1', [1, 0], 'red'],
    ],
    { plan: THREE_DUELS },
  ),
);

let host: HTMLDivElement;
let root: Root;
let replay: Replay;
/** Every step that the page was given, in order; null is the page's own result. */
let shown: (Shown | null)[];
const now = () => shown.at(-1);
const numbers = () => shown.map((one) => one && one.number);

function Clock({ steps, content }: { steps: ReplayStep[] | null; content: string }) {
  replay = useReplay(steps, content, (next) => shown.push(next));
  return null;
}
const render = (steps: ReplayStep[] | null, content = 'as it ended') =>
  act(async () =>
    root.render(
      <StrictMode>
        <Clock steps={steps} content={content} />
      </StrictMode>,
    ),
  );
const press = (what: () => void) => act(async () => what());
/** In parts of 100 ms: React draws, and arms the next timer, at the end of each. */
async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 100)
    await act(async () => vi.advanceTimersByTime(Math.min(100, left)));
}
let hidden: ReturnType<typeof vi.spyOn>;
const tab = (state: 'hidden' | 'visible') =>
  act(async () => {
    hidden.mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  shown = [];
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('Play', () => {
  it('goes from the start to the last hit, one beat each, and then gives the page its result', async () => {
    await render(TEN);
    expect([replay.playing, replay.step]).toEqual([false, null]);
    await press(() => replay.play());
    expect(replay.playing).toBe(true);
    expect(now()).toMatchObject({ round: 1, number: 0, red: 0, blue: 0, playing: true });
    await wait(799);
    expect(numbers()).toEqual([0]);
    await wait(1);
    expect(numbers()).toEqual([0, 1]);
    await wait(7_200);
    expect(now()).toMatchObject({ number: 10, red: 6, blue: 4, playing: true });
    await wait(799);
    expect(replay.playing).toBe(true);
    await wait(1);
    expect(numbers()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null]);
    expect([replay.playing, replay.step, vi.getTimerCount()]).toEqual([false, null, 0]);
  });

  it('of 90 events takes 15 seconds, each step once, though every timer fires late', async () => {
    const steps = stepsOf(bout(Array(90).fill('x').join(' '), [0, 0], { winnerSideId: null }));
    const start = performance.now();
    await render(steps);
    // Each timer fires 7 ms after its time: the next step makes up for it.
    const onTime = setTimeout;
    vi.stubGlobal('setTimeout', (then: () => void, ms: number) => onTime(then, ms + 7));
    await press(() => replay.play());
    while (vi.getTimerCount() > 0) await act(async () => void vi.advanceTimersToNextTimer());
    vi.unstubAllGlobals();
    expect(numbers()).toEqual([...steps.map((_, at) => at), null]);
    expect(performance.now() - start).toBeLessThanOrEqual(15_020);
    expect(performance.now() - start).toBeGreaterThan(14_900);
  });

  it('slides no number whose beat is shorter than a slide', async () => {
    const motion = readFileSync(
      join(__dirname, '../../../../../packages/ui/src/motion.css'),
      'utf8',
    );
    expect(motion).toContain(`animation: motion-tick-up ${SLIDE_MS}ms`);
    await render(TEN);
    await press(() => replay.play());
    expect(now()!.slides).toBe(true);
    await render(stepsOf(bout(Array(90).fill('r1').join(' '), [90, 0])), 'a long bout');
    await press(() => replay.play());
    expect(now()!.slides).toBe(false);
  });

  it('rests a beat and a half on the rounds won, and ends a series on its result', async () => {
    await render(DUELS);
    await press(() => replay.play());
    await wait(1_600);
    // The rest after duel 1: its last score stays, and the duel counts.
    expect(now()).toMatchObject({ round: 1, number: 1, red: 1, blue: 0, wins: [1, 0] });
    expect(now()!.result).toBe(false);
    await wait(1_199);
    expect(now()!.round).toBe(1);
    await wait(1);
    expect(now()).toMatchObject({ round: 2, number: 0, red: 0, blue: 0, wins: [1, 0] });
    await wait(2_400 + 1_200 + 1_600);
    expect(now()).toMatchObject({ round: 3, number: 4, wins: [2, 1], result: true });
    await wait(1_200);
    expect(now()).toBeNull();
  });

  it('pressed twice at once is one clock', async () => {
    await render(TEN);
    await press(() => {
      replay.play();
      replay.play();
    });
    expect(vi.getTimerCount()).toBe(1);
    await press(() => replay.play());
    expect(vi.getTimerCount()).toBe(1);
    await wait(1_600);
    expect(now()!.number).toBe(2);
    expect(now()!.run).toBe(1);
  });

  it('does nothing on a bout that does not play', async () => {
    await render(null);
    await press(() => replay.play());
    expect([replay.playing, shown, vi.getTimerCount()]).toEqual([false, [], 0]);
  });
});

describe('what stops it', () => {
  const playTo = async (number: number) => {
    await render(TEN);
    await press(() => replay.play());
    await wait(number * 800);
    expect(now()!.number).toBe(number);
  };

  it('Pause: it stands there, and Play goes on from there', async () => {
    await playTo(3);
    await press(() => replay.pause());
    expect([now()!.playing, vi.getTimerCount()]).toEqual([false, 0]);
    await wait(60_000);
    expect(now()!.number).toBe(3);
    const { run } = now()!;
    await press(() => replay.play());
    expect(now()).toMatchObject({ number: 3, playing: true, run });
    await wait(800);
    expect(now()!.number).toBe(4);
  });

  it('a press on a hit: it stands on that hit, as a new count, and Play goes on from it', async () => {
    await playTo(3);
    const { run } = now()!;
    await press(() => replay.jumpTo({ round: 1, number: 8 }));
    expect(now()).toMatchObject({ number: 8, red: 4, blue: 4, playing: false });
    expect(now()!.run).toBeGreaterThan(run);
    await wait(60_000);
    expect(now()!.number).toBe(8);
    await press(() => replay.play());
    expect(vi.getTimerCount()).toBe(1);
    await wait(1_600);
    expect(now()!.number).toBe(10);
  });

  it('a press on the last hit: Play starts again from the beginning, as a new count', async () => {
    await playTo(3);
    await press(() => replay.jumpTo({ round: 1, number: 10 }));
    const { run } = now()!;
    await press(() => replay.play());
    expect(now()).toMatchObject({ number: 0, red: 0, blue: 0, playing: true });
    expect(now()!.run).toBeGreaterThan(run);
  });

  it('a press on a hit that no step holds, and any press while nothing plays, change nothing', async () => {
    await render(TEN);
    await press(() => replay.jumpTo({ round: 1, number: 4 }));
    expect([shown, replay.step]).toEqual([[], null]);
    await press(() => replay.play());
    await press(() => replay.jumpTo({ round: 7, number: 4 }));
    expect([now()!.number, replay.playing]).toEqual([0, true]);
  });

  it('a phone that locks: ten minutes later it stands where it stopped, on Pause', async () => {
    await playTo(5);
    await tab('hidden');
    expect([now()!.number, now()!.playing, vi.getTimerCount()]).toEqual([5, false, 0]);
    await wait(600_000);
    await tab('visible');
    expect([now()!.number, replay.playing, vi.getTimerCount()]).toEqual([5, false, 0]);
  });

  it('the page is left: no timer runs, and nobody listens', async () => {
    const listens = vi.spyOn(document, 'addEventListener');
    const leaves = vi.spyOn(document, 'removeEventListener');
    await playTo(2);
    const before = shown.length;
    act(() => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
    await wait(60_000);
    await tab('hidden');
    expect(shown).toHaveLength(before);
    const ours = (spy: typeof listens | typeof leaves) =>
      spy.mock.calls.filter(([type]) => type === 'visibilitychange').length;
    expect(ours(listens)).toBeGreaterThan(0);
    expect(ours(leaves)).toBe(ours(listens));
    root = createRoot(host);
  });

  it('reset: the page has its result again', async () => {
    await playTo(2);
    await press(() => replay.reset());
    expect([now(), replay.step, vi.getTimerCount()]).toEqual([null, null, 0]);
  });
});

describe('a poll', () => {
  it('that brings the same bout in new lists stops nothing, and loses no time', async () => {
    await render(TEN);
    await press(() => replay.play());
    await wait(500);
    await render(TEN.map((step) => ({ ...step })));
    await wait(299);
    expect(now()!.number).toBe(0);
    await wait(1);
    expect(now()!.number).toBe(1);
  });

  it('that brings another bout stops it: no step of the old one comes after', async () => {
    await render(TEN);
    await press(() => replay.play());
    await wait(1_600);
    const before = shown.length;
    await render(TEN.slice(0, 5), 'a hit was corrected');
    expect([replay.playing, replay.step, vi.getTimerCount()]).toEqual([false, null, 0]);
    await wait(60_000);
    expect(shown).toHaveLength(before);
    await press(() => replay.play());
    expect(now()).toMatchObject({ number: 0, playing: true });
  });
});
