/**
 * Whether the inbox holds a row of the bout, as the round view reads it (slice 2b, call 1 site 7):
 * a held change of fighter holds nothing, so the tablet keeps its own view of a best-of bout.
 *
 * The pad has no React test setup: React's two hooks are stood in for here, so the hook's own
 * code runs (its effect at once, its state written to `shown`).
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { padSeries } from '../offline/pad-series';
import { bout, hit, start } from '../offline/pad-series.fixtures';
import { markSynced, quarantine } from '../offline/outbox';
import { addLineup, clearAll } from '../offline/sync.lineup.fixtures';
import { addHit } from '../offline/sync.press.fixtures';
import { usePendingOutbox, type PendingOutbox } from './usePendingOutbox';

const shown: PendingOutbox[] = [];

vi.mock('react', () => ({
  useState: <T>(first: T) => [first, (next: T) => shown.push(next as PendingOutbox)],
  useEffect: (effect: () => void) => {
    effect();
  },
}));

beforeEach(async () => {
  await clearAll();
  shown.length = 0;
});

async function holdsOf(matchId: string): Promise<PendingOutbox> {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- React is stood in for: a plain call
  usePendingOutbox(matchId, 0, 0, 0);
  await vi.waitFor(() => expect(shown).toHaveLength(1));
  return shown[0]!;
}

describe('usePendingOutbox', () => {
  it('a held change of fighter gives held: false', async () => {
    const row = await addLineup();
    await quarantine(row.id!, 'refused', 'lineup_not_a_side');
    await addHit('m1');

    const holds = await holdsOf('m1');

    expect(holds.held).toBe(false);
    expect(holds.entries).toHaveLength(1);
  });

  it('a held hit gives held: true, as before', async () => {
    const id = await addHit('m1');
    await quarantine(id, 'refused', 'match_locked');

    expect((await holdsOf('m1')).held).toBe(true);
  });

  it('a hit the server took is read with the queue, as kept (rulings 1292, 1294)', async () => {
    const id = await addHit('m1', 'hit-1');
    await markSynced(id, 'hit-1', 'm1', 1, 'srv-1', undefined, { round_number: 1 });

    const holds = await holdsOf('m1');

    expect(holds.entries).toEqual([]);
    expect(holds.sent.map(({ clientUuid }) => clientUuid)).toEqual(['hit-1']);
  });

  it('so padSeries keeps the tablet’s round view of a best-of bout', async () => {
    const row = await addLineup();
    await quarantine(row.id!, 'refused', 'lineup_not_a_side');
    const { held } = await holdsOf('m1');
    const series = (heldNow: boolean) =>
      padSeries(bout({ queued: [hit('red', 2, 1)], roundPresses: [start(2)], held: heldNow }));

    expect(series(held).round).toBe(2);
    expect(series(true).round, 'a row that holds its bout gives the server’s view').toBe(1);
  });
});
