import type { SchedulerMatch } from './match-scheduler';

/**
 * The bouts the scheduler leaves where they are: those that have started, and those placed by hand
 * (`pinned`, ruling 1852). The others are laid around them (ADR-020). Pure: no reads.
 */

/** The piste and the time such a bout holds (epoch ms). */
export interface HeldWindow {
  matchId: string;
  liceId: string;
  startMs: number;
  endMs: number;
  /** Placed by hand, and not started: it holds its place, and its Pool has not begun for it. */
  pinned?: true;
}

interface Span {
  startMs: number;
  endMs: number;
}

export interface HeldPlaces {
  byMatch: ReadonlyMap<string, HeldWindow>;
  /** The first start at or after `from` where a bout of this length overlaps nothing that a
   *  started bout holds, for any of the keys: a piste (with the gap on each side), a side, a Pool. */
  firstFree(from: number, lengthMs: number, keys: readonly string[]): number;
  /** Holds a piste for one more time: a bout laid in this run, or a Pool's rest. */
  hold(liceId: string, span: Span): void;
}

export function heldPlaces(
  matches: readonly SchedulerMatch[],
  held: readonly HeldWindow[],
  gapMs: number,
): HeldPlaces {
  const byMatch = new Map(held.map((window) => [window.matchId, window]));
  const spansOf = new Map<string, Span[]>();
  const add = (key: string, span: Span) => spansOf.set(key, [...(spansOf.get(key) ?? []), span]);
  for (const { liceId, startMs, endMs } of held) {
    add(liceId, { startMs: startMs - gapMs, endMs: endMs + gapMs });
  }
  for (const match of matches) {
    const window = byMatch.get(match.id);
    if (!window) continue;
    add(match.redSideId, window);
    add(match.blueSideId, window);
    // One crew referees the whole Pool: it is on one piste at a time.
    if (match.poolId) add(match.poolId, window);
  }
  return {
    byMatch,
    hold: add,
    firstFree(from, lengthMs, keys) {
      const spans = keys.flatMap((key) => spansOf.get(key) ?? []);
      let start = from;
      for (const span of spans.sort((a, b) => a.startMs - b.startMs)) {
        if (start < span.endMs && span.startMs < start + lengthMs) start = span.endMs;
      }
      return start;
    },
  };
}

/** Where a unit of the run is laid: its piste, and the time it goes on from. */
export interface UnitPlace {
  liceId: string;
  notBefore: number;
  /** A Pool with bouts started and bouts left to lay. */
  begun: boolean;
}

/**
 * Each unit's piste: unit i on piste i, and round again when there are more units than pistes.
 *
 * A Pool that has begun goes on where it is: on the piste of its last started bout, after that
 * bout, also when that piste is not one of the bar's. A Pool whose own piste is held by one that
 * was moved there takes the bar's piste with the fewest bouts to lay. So does a bracket branch, or
 * a bout of one round, whose piste is taken as the run starts by one that has nothing left to lay and
 * was to be on another. One fought there this morning is in nobody's way.
 */
export function placeUnits(
  units: ReadonlyArray<{ poolId: string | null; matches: readonly SchedulerMatch[] }>,
  liceIds: readonly string[],
  held: HeldPlaces,
  startMs: number,
  gapMs: number,
): UnitPlace[] {
  const own = units.map((_, i) => liceIds[i % liceIds.length]!);
  const toLay = units.map((unit) => unit.matches.filter((m) => !held.byMatch.has(m.id)).length);
  const lastStarted = units.map((unit, i) => {
    // A Pool with nothing left to lay is in no other Pool's way.
    if (unit.poolId === null || toLay[i] === 0) return undefined;
    return unit.matches
      .flatMap((m) => held.byMatch.get(m.id) ?? [])
      .filter((window) => !window.pinned)
      .reduce<HeldWindow | undefined>((a, b) => (a && a.endMs >= b.endMs ? a : b), undefined);
  });
  const movedOnto = new Set(
    lastStarted.flatMap((last, i) => (last && last.liceId !== own[i] ? [last.liceId] : [])),
  );
  // The piste a branch with nothing left to lay takes as the run starts.
  const heldOn = units.map((unit, i) => {
    if (unit.poolId !== null || toLay[i] !== 0) return undefined;
    return unit.matches
      .flatMap((m) => held.byMatch.get(m.id) ?? [])
      .find((w) => w.endMs > startMs && w.startMs < startMs + (w.endMs - w.startMs))?.liceId;
  });
  const heldElsewhere = new Set(heldOn.filter((liceId, i) => liceId && liceId !== own[i]));
  const load = new Map(liceIds.map((id) => [id, 0]));
  const put = (i: number, liceId: string): UnitPlace => {
    load.set(liceId, (load.get(liceId) ?? 0) + (heldOn[i] ? units[i]!.matches.length : toLay[i]!));
    const last = lastStarted[i];
    const notBefore = last ? Math.max(startMs, last.endMs + gapMs) : startMs;
    return { liceId, notBefore, begun: last !== undefined };
  };
  const inTheWay = (i: number) =>
    (units[i]!.poolId === null ? heldElsewhere : movedOnto).has(own[i]!);
  // Those with a piste of their own first, so the others see what each piste holds.
  const places = units.map((_, i) => {
    const last = lastStarted[i];
    if (last) return put(i, last.liceId);
    if (heldOn[i]) return put(i, heldOn[i]);
    return inTheWay(i) ? undefined : put(i, own[i]!);
  });
  const lightest = () => liceIds.reduce((a, b) => (load.get(b)! < load.get(a)! ? b : a));
  return places.map((place, i) => place ?? put(i, lightest()));
}

/**
 * The bouts laid for a bar, in two: those of the bar, and those that go on on a later day. They do
 * from the first bout of the part started on a later day, or from the start of the run when it is on
 * one. A run that is only too long is all the bar's, past midnight too.
 */
export function splitByDay(
  laid: readonly HeldWindow[],
  nextDayMs: number,
  startsMs: readonly number[],
): { ofBar: HeldWindow[]; later: HeldWindow[] } {
  const goesOnFrom = Math.min(...startsMs.filter((start) => start >= nextDayMs));
  return {
    ofBar: laid.filter((bout) => bout.startMs < goesOnFrom),
    later: laid.filter((bout) => bout.startMs >= goesOnFrom),
  };
}
