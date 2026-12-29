import { describe, expect, it } from 'vitest';
import { computeLiceDrift, type DriftMatch } from './lice-drift';

const at = (hhmm: string) => `2027-06-21T${hhmm}:00.000Z`;
const NOW = Date.parse(at('11:00'));

function m(over: Partial<DriftMatch>): DriftMatch {
  return {
    liceId: 'L1',
    scheduledAt: at('11:00'),
    startedAt: null,
    endedAt: null,
    status: 'scheduled',
    durationMinutes: 5,
    cardLabel: 'M1',
    ...over,
  };
}

/** A bout that waits just after an 11:00 one: the delay has something to push. */
const NEXT = m({ scheduledAt: at('11:05'), cardLabel: 'next' });

describe('computeLiceDrift', () => {
  it('reports how late the currently-running match started', () => {
    const running = m({ status: 'running', startedAt: at('11:25'), cardLabel: 'M3' });
    expect(computeLiceDrift([running, NEXT], NOW).get('L1')).toEqual({
      driftMin: 25,
      pushMin: 25,
      basisLabel: 'M3',
      reachesDay: true,
    });
  });

  // Halted for a doctor: the Lice fell back on the bout before, which had ended on time.
  it('measures a halted bout as one that runs', () => {
    const done = m({ scheduledAt: at('10:55'), status: 'completed', endedAt: at('11:00') });
    const halted = m({ status: 'paused', startedAt: at('11:25'), cardLabel: 'M3' });
    expect(computeLiceDrift([done, halted, NEXT], NOW).get('L1')).toMatchObject({
      driftMin: 25,
      basisLabel: 'M3',
    });
  });

  it('falls back to the last completed match finishing vs its planned end', () => {
    // scheduled 11:00, 5-min slot → planned end 11:05; actually ended 11:20 → 15 late.
    const done = m({ status: 'completed', endedAt: at('11:20'), cardLabel: 'M2' });
    expect(computeLiceDrift([done, NEXT], NOW).get('L1')).toMatchObject({
      driftMin: 15,
      basisLabel: 'M2',
    });
  });

  it('reports a negative drift when ahead of schedule', () => {
    const d = computeLiceDrift([m({ status: 'completed', endedAt: at('10:55') })], NOW);
    expect(d.get('L1')?.driftMin).toBe(-10); // planned end 11:05, ended 10:55
  });

  it('prefers the running match over earlier completed ones, and the latest of each', () => {
    const d = computeLiceDrift(
      [
        m({ status: 'completed', endedAt: at('11:05'), cardLabel: 'M1' }),
        m({
          scheduledAt: at('11:05'),
          status: 'running',
          startedAt: at('11:18'),
          cardLabel: 'M2',
        }),
        m({ scheduledAt: at('11:10') }),
      ],
      NOW,
    );
    expect(d.get('L1')).toMatchObject({ driftMin: 13, basisLabel: 'M2' });
  });

  it('says nothing of bouts fought on another day: a rehearsal (UX U47)', () => {
    const rehearsed = m({ status: 'completed', endedAt: '2027-05-01T11:05:00.000Z' });
    expect(computeLiceDrift([rehearsed, NEXT], NOW).size).toBe(0);
    const nextDay = m({ status: 'running', startedAt: '2027-06-22T11:00:00.000Z' });
    expect(computeLiceDrift([nextDay, NEXT], NOW).size).toBe(0);
  });

  it('omits lices with nothing started yet', () => {
    expect(computeLiceDrift([m({ status: 'scheduled' })], NOW).has('L1')).toBe(false);
  });

  it('tracks lices independently', () => {
    const d = computeLiceDrift(
      [
        m({ liceId: 'L1', status: 'running', startedAt: at('11:10') }),
        NEXT,
        m({ liceId: 'L2', status: 'scheduled' }),
      ],
      NOW,
    );
    expect(d.get('L1')?.driftMin).toBe(10);
    expect(d.has('L2')).toBe(false);
  });

  it('has no delay to catch up on a piste where nothing waits any more', () => {
    const last = m({ status: 'running', startedAt: at('11:10') });
    expect(computeLiceDrift([last], NOW).has('L1')).toBe(false);
  });

  it('is late before a pause, with nothing to push: the pause takes it back', () => {
    // 11:52. The 11:30 bout went on at 11:50; two more are due before the 13:00 one.
    const at1130 = { scheduledAt: at('11:30'), startedAt: at('11:50'), status: 'running' };
    const day = [
      m({ ...at1130, durationMinutes: 10 }),
      m({ scheduledAt: at('11:40'), durationMinutes: 10 }),
      m({ scheduledAt: at('11:50'), durationMinutes: 10 }),
      m({ scheduledAt: at('13:00'), durationMinutes: 10 }),
    ];
    expect(computeLiceDrift(day, Date.parse(at('11:52'))).get('L1')).toMatchObject({
      driftMin: 20,
      pushMin: 0,
    });
  });

  it('counts only what a pause of the plan does not take back', () => {
    // 20 late, and the next bout is planned 15 minutes after this one's end.
    const running = m({ status: 'running', startedAt: at('11:20') });
    const d = computeLiceDrift([running, m({ scheduledAt: at('11:20') })], NOW);
    expect(d.get('L1')).toMatchObject({ driftMin: 5, pushMin: 5 });
  });
});

/**
 * A delay is caught up once. Fourteen bouts on a piste, some fought on time, one that started late: "+N"
 * moves every bout that waits, "Running late" those planned from now on. Whichever was used, by
 * whichever organiser, the board then offers nothing until a bout is late again.
 */
describe('a delay already caught up', () => {
  const MIN = 60_000;
  const START = Date.parse(at('10:00'));
  const iso = (ms: number) => new Date(ms).toISOString();
  const LATE = 12;

  /** Bouts of 5 minutes, `gap` apart; the one at `current` started 12 minutes late. */
  function day(gap: number, current: number, running: boolean): DriftMatch[] {
    return Array.from({ length: 14 }, (_, i) => {
      const planned = START + i * (5 + gap) * MIN;
      const from = planned + (i === current ? LATE * MIN : 0);
      const fought = i < current || (i === current && !running);
      return m({
        cardLabel: `M${i + 1}`,
        scheduledAt: iso(planned),
        status: fought ? 'completed' : i === current ? 'running' : 'scheduled',
        startedAt: i <= current ? iso(from) : null,
        endedAt: fought ? iso(from + 5 * MIN) : null,
      });
    });
  }
  const push = (bouts: DriftMatch[], minutes: number, fromMs: number) =>
    bouts.map((b) =>
      b.status === 'scheduled' && Date.parse(b.scheduledAt!) >= fromMs
        ? { ...b, scheduledAt: iso(Date.parse(b.scheduledAt!) + minutes * MIN) }
        : b,
    );

  const cases = [0, 1, 4].flatMap((gap) =>
    [0, 3, 6].flatMap((current) =>
      [true, false].flatMap((running) => [0, 3].map((wait) => ({ gap, current, running, wait }))),
    ),
  );

  it.each(cases)(
    'gap $gap, bout $current, running $running, $wait min on: offered whole, then not again',
    ({ gap, current, running, wait }) => {
      const bouts = day(gap, current, running);
      const { startedAt, endedAt } = bouts[current]!;
      const nowMs = Date.parse(endedAt ?? startedAt!) + wait * MIN;
      const before = computeLiceDrift(bouts, nowMs).get('L1')!;
      expect(before).toMatchObject({ driftMin: LATE, pushMin: LATE, reachesDay: true });

      const byPiste = computeLiceDrift(push(bouts, LATE, 0), nowMs);
      expect(byPiste.get('L1')).toMatchObject({ driftMin: 0, pushMin: 0 });
      const byDay = computeLiceDrift(push(bouts, LATE, nowMs), nowMs);
      expect(byDay.get('L1')?.pushMin).toBe(0);
    },
  );

  it('nor on a piste with one or two bouts left, where the plan shows no other gap', () => {
    const [first, second, third] = day(0, 0, true) as [DriftMatch, DriftMatch, DriftMatch];
    const one = push([first, second], LATE, 0);
    expect(computeLiceDrift(one, START).get('L1')?.driftMin).toBe(0);
    // 10:18: "+12" was used, and the second bout, now due at 10:17, has not started yet.
    const all = push([first, second, third], LATE, 0);
    expect(computeLiceDrift(all, START + 18 * MIN).get('L1')?.pushMin).toBe(0);
    // 10:07: the second was due at 10:05, so "Running late" moves the third alone.
    const nowMs = START + 7 * MIN;
    const two = push([first, second, third], LATE, nowMs);
    expect(two[1]).toEqual(second);
    expect(computeLiceDrift(two, nowMs).get('L1')?.pushMin).toBe(0);
  });

  it('and the rest of it is offered when only a part was caught up', () => {
    const bouts = push(day(1, 3, true), 5, 0);
    expect(computeLiceDrift(bouts, START).get('L1')?.driftMin).toBe(LATE - 5);
  });
});
