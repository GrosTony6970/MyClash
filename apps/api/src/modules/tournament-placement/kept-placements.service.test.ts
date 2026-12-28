/** The kept rankings (ruling 1921): what is kept, for how long, and what never is. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KeptPlacementsService } from './kept-placements.service';

const TEN_MINUTES = 10 * 60_000;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup({ decided = true } = {}) {
  const byEntrantId = new Map([['r-lea', { place: 12, resultKind: 'pool', totalRanked: 42 }]]);
  const read = vi.fn(async (_tournamentId: string) => ({ decided, byEntrantId, ordered: ['all'] }));
  const kept = new KeptPlacementsService({ getTournamentPlacements: read } as never);
  return { read, kept, byEntrantId };
}

describe('KeptPlacementsService', () => {
  it('two hundred who ask at once share one read, and get the places without the ordered list', async () => {
    const { read, kept, byEntrantId } = setup();
    const answers = await Promise.all(
      Array.from({ length: 200 }, () => kept.of('t-longsword', true)),
    );
    expect(read.mock.calls).toEqual([['t-longsword']]);
    expect(answers[199]).toEqual({ decided: true, byEntrantId });
  });

  it.each([true, false])(
    'a decided ranking is read again after ten minutes, and not before (over: %s)',
    async (over) => {
      const { read, kept } = setup();
      await kept.of('t-longsword', over);
      vi.advanceTimersByTime(TEN_MINUTES - 1);
      await kept.of('t-longsword', over);
      expect(read).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      await kept.of('t-longsword', over);
      expect(read).toHaveBeenCalledTimes(2);
    },
  );

  it('an undecided ranking is kept when the Tournament is over, and read again when it is not', async () => {
    const { read, kept } = setup({ decided: false });
    await kept.of('t-longsword', true);
    await kept.of('t-longsword', true);
    expect(read).toHaveBeenCalledTimes(1);
    // The big screen waits for the medals: it never reads the undecided one that a recap had kept.
    await kept.of('t-longsword', false);
    await kept.of('t-longsword', false);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('a caller that says the last change shares a ranking until that moves (ruling 1941)', async () => {
    const { read, kept } = setup();
    const [before, after] = ['2026-12-27T16:30:00+00:00', '2026-12-27T18:05:00+00:00'];
    await kept.of('t-longsword', true, before);
    await kept.of('t-longsword', true, before);
    expect(read).toHaveBeenCalledTimes(1);
    await kept.of('t-longsword', true, after);
    expect(read).toHaveBeenCalledTimes(2);
    // The big screen says none: its own copy, for ten minutes, whatever changed.
    await kept.of('t-longsword', false);
    await kept.of('t-longsword', false);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('a read that fails is thrown, and not kept', async () => {
    const { read, kept } = setup();
    read.mockRejectedValueOnce(new Error('lost'));
    await expect(kept.of('t-longsword', true)).rejects.toThrow('lost');
    expect((await kept.of('t-longsword', true)).decided).toBe(true);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('another Tournament is another ranking', async () => {
    const { read, kept } = setup();
    await kept.of('t-longsword', true);
    await kept.of('t-sabre', true);
    expect(read.mock.calls).toEqual([['t-longsword'], ['t-sabre']]);
  });
});
