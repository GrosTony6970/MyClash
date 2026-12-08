/**
 * The pad's clock at "Duel lost: no Fighter" in duel 1, with no network (slice 6 B4; pass 2 open
 * question 2): the Start, then at once the "End round" that names who lost. The server halts its
 * clock as it writes that round's end; the tablet folds the queued end as a halt, `lost` or not.
 * So the clock stands halted at the loss, never running behind the break.
 */
import { describe, expect, it } from 'vitest';
import type { OutboxEntry } from './db';
import { padClock } from './pad-clock';

const at = (clock: string) => `2026-12-08T${clock}.000Z`;
const NONE = new Set<string>();

let nextId = 1;
const row = (over: Partial<OutboxEntry>, clock: string): OutboxEntry => ({
  id: nextId++,
  clientUuid: `row-${nextId}`,
  matchId: 'm1',
  sequence: 0,
  occurredAt: at(clock),
  createdAt: Date.parse(at(clock)),
  attempts: 0,
  ...over,
});

describe('the clock after "Duel lost: no Fighter" in duel 1, with no network', () => {
  it('is halted at the loss, the time stopped there: not running behind the break', () => {
    const start = row({ kind: 'press', pressAction: 'start' }, '10:00:00');
    const loss = row(
      {
        kind: 'round',
        roundAction: 'end',
        round: 1,
        lost: 'blue',
        endScore: { red: 0, blue: 0 },
      },
      '10:00:02',
    );

    // No read of the clock has landed: the bout was opened with no network.
    const clock = padClock('m1', null, [start, loss], NONE);

    expect(clock).toMatchObject({ status: 'halted', activeMs: 2_000, runningFrom: null });
  });
});
