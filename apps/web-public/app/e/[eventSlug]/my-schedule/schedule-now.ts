import { dutyTimed, fightWindow, workshopTimed } from '@/components/me/conflicts';
import type { ScheduleWorkshop } from '@/components/me/schedule-model';
import { classifyTime, type TemporalState } from '@/components/me/schedule-time';
import type { RefereeSlot, ScheduleMatch } from '@/components/me/types';
import type { PoolBout } from './use-whole-pools';

/** One card of "My Schedule". */
export type ScheduleItem =
  | { kind: 'match'; data: ScheduleMatch; time: string | null }
  | { kind: 'poolBout'; data: PoolBout; time: string | null }
  | { kind: 'referee'; data: RefereeSlot; time: string | null }
  | { kind: 'workshop'; data: ScheduleWorkshop; time: string | null };

/** Over, on now, or to come, by the rule of the personal space (`classifyTime`). */
function stateOf(item: ScheduleItem, now: number, simulated: boolean): TemporalState {
  const startMs = item.time ? Date.parse(item.time) : null;
  switch (item.kind) {
    case 'match': {
      const endMs = fightWindow(item.data)?.endMs ?? null;
      const fight = { kind: 'fight' as const, startMs, endMs, status: item.data.status };
      return classifyTime(fight, now, simulated);
    }
    case 'poolBout':
      return classifyTime({ kind: 'fight', startMs, status: item.data.status }, now, simulated);
    case 'referee': {
      const endMs = dutyTimed('', '', item.data)?.endMs ?? null;
      return classifyTime({ kind: 'referee', startMs, endMs }, now);
    }
    case 'workshop': {
      const endMs = workshopTimed('', '', item.data)?.endMs ?? null;
      const cancelled = item.data.sessionCancelled === true;
      return classifyTime({ kind: 'workshop', startMs, endMs, cancelled }, now);
    }
  }
}

export interface DayNow {
  /** What is on now. */
  live: ReadonlySet<ScheduleItem>;
  /** The person's own next commitment; null when nothing is to come. */
  next: ScheduleItem | null;
  /** What is over: it folds away. Empty once everything is, for then the results are the page. */
  finished: ReadonlySet<ScheduleItem>;
}

/**
 * Where the person is in their day. `items` in the order of the page. Before the clock is known
 * (`now` 0) nothing is marked: a duty of this morning would read as the next one.
 */
export function dayNow(items: readonly ScheduleItem[], now: number, simulated: boolean): DayNow {
  if (now <= 0) return { live: new Set(), next: null, finished: new Set() };
  const states = items.map((item) => ({ item, state: stateOf(item, now, simulated) }));
  const inState = (state: TemporalState) =>
    new Set(states.flatMap((entry) => (entry.state === state ? [entry.item] : [])));
  const finished = inState('past');
  return {
    live: inState('live'),
    next: [...inState('upcoming')].find((item) => item.kind !== 'poolBout') ?? null,
    finished: finished.size === items.length ? new Set() : finished,
  };
}
