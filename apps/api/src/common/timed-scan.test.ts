import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimedScan } from './timed-scan';

/** The worker's scans share one timer rule (ruling 831): one at a time, and a stop that is bounded. */
describe('TimedScan', () => {
  const logger = { log: vi.fn(), warn: vi.fn() };
  const run = vi.fn<() => Promise<unknown>>();
  let release: () => void = () => undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    run.mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  const held = () => new Promise<void>((done) => (release = done));
  const scan = () => new TimedScan({ name: 'Probe', everyMs: 5_000, logger }, run);
  const warnings = () => logger.warn.mock.calls.map(([line]) => line);

  it('runs at each tick once started, and says so once', async () => {
    const timed = scan();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(run).not.toHaveBeenCalled();
    timed.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(run).toHaveBeenCalledTimes(2);
    expect(logger.log.mock.calls).toEqual([['Probe scan every 5 s']]);
    timed.stop();
  });

  it('runs one scan at a time: a skipped tick says for how long', async () => {
    run.mockImplementationOnce(held);
    const timed = scan();
    timed.start();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(run).toHaveBeenCalledTimes(1);
    expect(warnings()).toEqual([
      'Probe scan still running after 5 s: this tick is skipped',
      'Probe scan still running after 10 s: this tick is skipped',
    ]);
    release();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(2);
    timed.stop();
  });

  it('a scan that fails is a warning, and the next tick runs', async () => {
    run.mockRejectedValueOnce(new Error('fetch failed'));
    const timed = scan();
    timed.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(warnings()).toEqual(['Probe scan failed: fetch failed']);
    expect(run).toHaveBeenCalledTimes(2);
    timed.stop();
  });

  it('a stop tells the scan in flight, starts no other, and waits for it', async () => {
    run.mockImplementationOnce(held);
    const timed = scan();
    timed.start();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(timed.stopping()).toBe(false);
    timed.stop();
    expect(timed.stopping()).toBe(true);
    let settled = false;
    const wait = timed.settled().then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(settled).toBe(false);
    release();
    await wait;
    expect(run).toHaveBeenCalledTimes(1);
    expect(warnings()).toEqual([]);
  });

  it('a scan that never ends holds the stop 30 s at most, counted from the stop', async () => {
    run.mockImplementationOnce(held);
    const timed = scan();
    timed.start();
    await vi.advanceTimersByTimeAsync(5_000);
    timed.stop();
    // Nest destroys the other modules first: that time counts.
    await vi.advanceTimersByTimeAsync(10_000);
    let settled = false;
    const wait = timed.settled().then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(19_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await wait;
    expect(warnings()).toEqual(['Probe scan still running 30 s after the stop: the stop goes on']);
  });

  it('a stop with no scan in flight waits for nothing', async () => {
    const timed = scan();
    timed.start();
    timed.stop();
    await timed.settled();
    expect(run).not.toHaveBeenCalled();
  });
});
