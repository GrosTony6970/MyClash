/**
 * Does the TV present the two Fighters now, or show its scoreboard? Pure, and all that the root
 * barrel holds of the presentation: what it draws is `@myclash/ui/presentation`.
 */
import type { PresentationStep } from '@myclash/types/presentation';
import type { ClockSnapshot, DisplayMatch } from '../types/match-events';

/**
 * The step to draw, or null: the scoreboard. The bout and its clock are two requests, and one of them
 * can fail alone. As soon as either says that the bout has started, the scoreboard is back, whatever
 * the step (ruling 1829).
 */
export function shownStepOf(
  match: DisplayMatch,
  clockStatus: ClockSnapshot['status'],
): PresentationStep | null {
  if (!match.presentable || match.status !== 'scheduled' || clockStatus !== 'idle') return null;
  if (!match.redSideId || !match.blueSideId) return null;
  // Two teams have a presentation of their own (ruling 1827). Until it is drawn, the scoreboard stays.
  if (match.redTeam != null || match.blueTeam != null) return null;
  return match.presentationStep ?? null;
}

/** What this TV had on it, up to its last paint. */
export interface ScreenMemory {
  match: DisplayMatch | null;
  /** The picture got too old since the last read (`stale`), and no read has landed after that. */
  gap: boolean;
  /** At the last read, the TV was on and up to date: what that read brings may move. */
  live: boolean;
}

export const NOTHING_DRAWN: ScreenMemory = { match: null, gap: false, live: false };

/**
 * The memory after this paint: the same object when nothing changed. `joinsLive`: the screen around
 * this scoreboard had already drawn something else, so the scoreboard's first bout is no load.
 *
 * A gap ends with a read, not with the chip: the live channel is back before the read that says what
 * was missed.
 */
export function advanceScreen(
  memory: ScreenMemory,
  { match, stale, joinsLive }: { match: DisplayMatch | null; stale: boolean; joinsLive: boolean },
): ScreenMemory {
  // Each read hands over a new object, also of the same bout.
  if (match === memory.match) return stale && !memory.gap ? { ...memory, gap: true } : memory;
  return { match, gap: false, live: memory.match === null ? joinsLive : !memory.gap };
}
