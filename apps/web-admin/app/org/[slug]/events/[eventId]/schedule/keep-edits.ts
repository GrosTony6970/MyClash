import type { ProgrammeBlock } from '@myclash/types';

/**
 * The planner's bars read again while some edits are not saved. The organiser typed three numbers in the
 * panel, then drags Lunch on the board: Lunch takes its new time and the three numbers stay.
 *
 * Bar by bar and field by field: what the organiser changed since `seen` wins, and the rest is the
 * server's. The start and the end go together, or a bar could end before it starts. A bar added here stays, one removed here stays out; one added on the server comes in, one
 * deleted there goes. Pure.
 */
export function keepEdits(
  seen: readonly ProgrammeBlock[],
  mine: readonly ProgrammeBlock[],
  fresh: readonly ProgrammeBlock[],
): ProgrammeBlock[] {
  const seenById = new Map(seen.map((b) => [b.id, b]));
  const freshById = new Map(fresh.map((b) => [b.id, b]));
  const kept = mine.flatMap((bar) => {
    const before = seenById.get(bar.id);
    const now = freshById.get(bar.id);
    if (!before) return [bar];
    return now ? [withEdits(before, bar, now)] : [];
  });
  const mineIds = new Set(mine.map((b) => b.id));
  const added = fresh.filter((b) => !seenById.has(b.id) && !mineIds.has(b.id));
  return [...kept, ...added];
}

function withEdits(before: ProgrammeBlock, mine: ProgrammeBlock, now: ProgrammeBlock) {
  const retimed = mine.startTime !== before.startTime || mine.endTime !== before.endTime;
  const edits = Object.entries(mine).filter(
    ([field, value]) =>
      value !== before[field as keyof ProgrammeBlock] ||
      (retimed && (field === 'startTime' || field === 'endTime')),
  );
  return { ...now, ...(Object.fromEntries(edits) as Partial<ProgrammeBlock>) };
}
