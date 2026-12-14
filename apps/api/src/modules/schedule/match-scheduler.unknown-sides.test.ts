import { describe, expect, it } from 'vitest';
import { doubleElimBracket, singleElimBracket } from '@myclash/rules/scheduling';
import { feedersOf } from './bracket-feeders';
import {
  scheduleMatches,
  schedulerSides,
  type ScheduledMatch,
  type SchedulerLice,
  type SchedulerMatch,
} from './match-scheduler';

/**
 * Bouts prepared before anybody knows who will fight in them. A side not known yet blocks nobody:
 * it has its own key. Bouts whose two names are known keep the times they always had.
 */

const START = '2026-12-13T09:00:00.000Z';

const pistes = (count: number): SchedulerLice[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `l${i + 1}`,
    name: `Piste ${i + 1}`,
    sortOrder: i,
  }));

/** `HH:MM`, UTC. */
const clock = (iso: string) => iso.slice(11, 16);

/** "bout piste start", in the order placed. */
const lines = (placed: ScheduledMatch[]) =>
  placed.map((sm) => `${sm.matchId} ${sm.liceId} ${clock(sm.scheduledAt)}`);

const nameless = (id: string, extra: Partial<SchedulerMatch> = {}): SchedulerMatch => ({
  id,
  ...schedulerSides({
    id,
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: null,
    blue_team_id: null,
  }),
  estimatedDurationMinutes: 10,
  ...extra,
});

const named = (
  id: string,
  red: string,
  blue: string,
  extra: Partial<SchedulerMatch> = {},
): SchedulerMatch => ({
  id,
  ...schedulerSides({
    id,
    red_registration_id: red,
    blue_registration_id: blue,
    red_team_id: null,
    blue_team_id: null,
  }),
  estimatedDurationMinutes: 10,
  ...extra,
});

describe('bouts without names', () => {
  it('places two nameless bouts on two pistes at the same time', () => {
    const result = scheduleMatches([nameless('a'), nameless('b')], pistes(2), {
      startTime: START,
      poolAffinity: 'off',
      midRestMinutes: 0,
      transitionMinutes: 0,
    });
    expect(result.scheduledMatches.map((sm) => clock(sm.scheduledAt))).toEqual(['09:00', '09:00']);
  });

  it('starts two prepared Pools together on two pistes', () => {
    const pool = (n: number) =>
      [1, 2, 3].map((seq) =>
        nameless(`p${n}m${seq}`, {
          poolId: `pool-${n}`,
          poolSortOrder: n - 1,
          matchNumberLabel: `L${n}-P${n}-M${seq}`,
        }),
      );
    const result = scheduleMatches([...pool(1), ...pool(2)], pistes(2), {
      startTime: START,
      midRestMinutes: 0,
      transitionMinutes: 0,
    });
    expect(lines(result.scheduledMatches)).toEqual([
      'p1m1 l1 09:00',
      'p1m2 l1 09:10',
      'p1m3 l1 09:20',
      'p2m1 l2 09:00',
      'p2m2 l2 09:10',
      'p2m3 l2 09:20',
    ]);
  });
});

interface SweepBracket {
  name: string;
  type: 'single_elim' | 'double_elim';
  wbRounds?: number;
  lbRounds?: number;
  slots: ReadonlyArray<{ round: number; position: number; homeSource: string; awaySource: string }>;
}

/** Every bout of a bracket nobody has reached yet, with the bouts that feed it. */
function bracketBouts(
  bracket: SweepBracket,
  lengthOf: (index: number, id: string) => number,
): SchedulerMatch[] {
  const { type, wbRounds, lbRounds } = bracket;
  const slots = bracket.slots.map((s) => ({
    matchId: `${s.round}-${s.position}`,
    round: s.round,
    position: s.position,
    sourceARef: s.homeSource,
    sourceBRef: s.awaySource,
  }));
  const feeders = feedersOf(slots, {
    type,
    config: wbRounds === undefined ? {} : { wbRounds, lbRounds },
  });
  return slots.map((slot, index) =>
    nameless(slot.matchId, {
      estimatedDurationMinutes: lengthOf(index, slot.matchId),
      bracketRound: slot.round,
      bracketPosition: slot.position,
      wbRounds: wbRounds ?? null,
      lbRounds: lbRounds ?? null,
      fedBy: feeders.get(slot.matchId) ?? [],
    }),
  );
}

/** "bout before feeder" for each bout that starts while a bout that feeds it still runs. */
function startsTooEarly(bouts: SchedulerMatch[], placed: ScheduledMatch[]): string[] {
  const at = new Map(placed.map((sm) => [sm.matchId, sm]));
  return bouts.flatMap((bout) =>
    (bout.fedBy ?? [])
      .filter((id) => at.get(bout.id)!.scheduledAt < at.get(id)!.estimatedEndAt)
      .map((id) => `${bout.id} before the end of ${id}`),
  );
}

const single = (fighters: number): SweepBracket => ({
  name: `single elimination of ${fighters}`,
  type: 'single_elim',
  slots: singleElimBracket(fighters).slots,
});
const double = (fighters: number): SweepBracket => {
  const { wbRounds, lbRounds, slots } = doubleElimBracket(fighters, { grandFinalReset: true });
  return {
    name: `double elimination of ${fighters}`,
    type: 'double_elim',
    wbRounds,
    lbRounds,
    slots,
  };
};
const SIZES = [4, 5, 8, 12, 16, 32];
const BRACKETS = [...SIZES.map(single), ...SIZES.map(double)];

describe('a bracket without names', () => {
  it('places a semi-final after both of its quarter-finals, on whatever piste', () => {
    // Quarter-final 1 lasts 30 minutes and piste 2 is busy until 09:20: with equal lengths and free
    // pistes the order holds by accident.
    const bouts = bracketBouts(single(8), (_index, id) => (id === '1-1' ? 30 : 10));
    const { scheduledMatches } = scheduleMatches(bouts, pistes(4), {
      startTime: START,
      poolAffinity: 'bracket-branch',
      midRestMinutes: 0,
      transitionMinutes: 0,
      liceBusyUntil: { l2: '2026-12-13T09:20:00.000Z' },
    });
    const semi = bouts.find((bout) => bout.id === '2-1')!;
    expect(semi.fedBy).toEqual(['1-1', '1-2']);
    expect(startsTooEarly(bouts, scheduledMatches)).toEqual([]);
    // Quarter-final 1 ends at 09:30, and nothing else holds the semi-final back.
    expect(lines(scheduledMatches).find((line) => line.startsWith('2-1 '))).toBe('2-1 l4 09:30');
  });

  it.each(BRACKETS)('$name: every bout starts after the bouts that feed it', (bracket) => {
    const bouts = bracketBouts(bracket, (index) => 5 + ((index * 7) % 25));
    for (let count = 1; count <= 8; count++) {
      const { scheduledMatches } = scheduleMatches(bouts, pistes(count), {
        startTime: START,
        poolAffinity: 'bracket-branch',
        midRestMinutes: 0,
        transitionMinutes: 1,
        liceBusyUntil: count > 1 ? { l2: '2026-12-13T10:00:00.000Z' } : {},
      });
      expect(scheduledMatches).toHaveLength(bouts.length);
      expect(startsTooEarly(bouts, scheduledMatches), `${count} pistes`).toEqual([]);
    }
  });

  it('lays the first round of 16 nameless Fighters four at a time on four pistes', () => {
    const bouts = bracketBouts(single(16), () => 10);
    const { scheduledMatches } = scheduleMatches(bouts, pistes(4), {
      startTime: START,
      poolAffinity: 'bracket-branch',
      midRestMinutes: 0,
      transitionMinutes: 0,
    });
    const firstRound = scheduledMatches.filter((sm) => sm.matchId.startsWith('1-'));
    expect(firstRound.map((sm) => clock(sm.scheduledAt)).sort()).toEqual([
      ...['09:00', '09:00', '09:00', '09:00'],
      ...['09:10', '09:10', '09:10', '09:10'],
    ]);
  });
});

describe('bouts that all have their names', () => {
  // Taken on the code before a side not known yet had its own key.
  it('gives three Pools on two pistes the times they had', () => {
    const pool = (n: number) => {
      const [a, b, c] = [`${n}a`, `${n}b`, `${n}c`];
      const at = (seq: number) => ({
        poolId: `pool-${n}`,
        poolSortOrder: n - 1,
        matchNumberLabel: `P${n}-M${seq}`,
      });
      return [
        named(`p${n}m1`, a!, b!, at(1)),
        named(`p${n}m2`, b!, c!, at(2)),
        named(`p${n}m3`, a!, c!, at(3)),
      ];
    };
    const result = scheduleMatches([...pool(1), ...pool(2), ...pool(3)], pistes(2), {
      startTime: START,
      midRestMinutes: 5,
      transitionMinutes: 1,
    });
    expect(lines(result.scheduledMatches)).toMatchInlineSnapshot(`
      [
        "p1m1 l1 09:00",
        "p1m2 l1 09:16",
        "p1m3 l1 09:27",
        "p2m1 l2 09:00",
        "p2m2 l2 09:16",
        "p2m3 l2 09:27",
        "p3m1 l1 09:38",
        "p3m2 l1 09:54",
        "p3m3 l1 10:05",
      ]
    `);
  });

  it('gives two Swiss rounds on two pistes the times they had', () => {
    const result = scheduleMatches(
      [
        named('r1m1', 'a', 'b'),
        named('r1m2', 'c', 'd', { estimatedDurationMinutes: 25 }),
        named('r1m3', 'e', 'f'),
        named('r2m1', 'a', 'c'),
        named('r2m2', 'b', 'e'),
        named('r2m3', 'd', 'f'),
      ],
      pistes(2),
      { startTime: START, poolAffinity: 'off', midRestMinutes: 5, transitionMinutes: 1 },
    );
    expect(lines(result.scheduledMatches)).toMatchInlineSnapshot(`
      [
        "r1m1 l1 09:00",
        "r1m2 l2 09:00",
        "r1m3 l1 09:11",
        "r2m1 l2 09:26",
        "r2m2 l1 09:22",
        "r2m3 l2 09:37",
      ]
    `);
  });
});
