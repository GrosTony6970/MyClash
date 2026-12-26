import type { OccupancyRow, Placement, Refusal } from './piste-occupancy';

/**
 * The fake server's memory of what the board changed, for Undo and Redo (rulings 1860 to 1863): the real
 * one is `apps/api/src/modules/schedule/changes/`. It compares the plan before and after each write, so a
 * dropped bout and the ones that made room are one change. It has one organiser, and no clock.
 */

interface Recorded {
  id: string;
  kind: string;
  bars: unknown[];
  bouts: Array<{ id: string; from: OccupancyRow; to: OccupancyRow }>;
}

/** What the recorder needs of `createPisteOccupancy`. */
interface Plan {
  rows: () => OccupancyRow[];
  judgeWrite: (path: string, body: Record<string, unknown>) => Refusal | null;
}

const CHANGES = '/schedule/changes';
const KINDS: ReadonlyArray<[string, string]> = [
  ['/schedule/placements', 'place'],
  ['/schedule/free', 'free'],
];
const isPlaced = (row: OccupancyRow) => Boolean(row.liceId && row.scheduledAt);
const placementOf = ({ id, liceId, scheduledAt, pinned }: OccupancyRow): Placement => ({
  matchId: id,
  liceId,
  scheduledAt,
  pinned: pinned ?? false,
});

function whatItDid(bouts: Recorded['bouts']) {
  if (bouts.length === 0) return null;
  if (bouts.every(({ to }) => !isPlaced(to))) return 'taken_off';
  return bouts.every(({ from }) => !isPlaced(from)) ? 'placed' : 'moved';
}

/** A change as the buttons read it. */
const summary = (change: Recorded | undefined, side: 'from' | 'to') => {
  if (!change) return null;
  const starts = change.bouts.flatMap((bout) => bout[side].scheduledAt ?? []).sort();
  return {
    id: change.id,
    kind: change.kind,
    boutIds: change.bouts.map((bout) => bout.id),
    bouts: whatItDid(change.bouts),
    bars: change.bars,
    goesTo: starts[0] ? { startsAt: starts[0] } : null,
  };
};

/** Each bout whose place or pin differs between two reads. */
function movedBouts(before: OccupancyRow[], now: OccupancyRow[]): Recorded['bouts'] {
  const after = new Map(now.map((row) => [row.id, row]));
  return before
    .map((from) => ({ id: from.id, from, to: after.get(from.id)! }))
    .filter(
      ({ from, to }) => JSON.stringify(placementOf(from)) !== JSON.stringify(placementOf(to)),
    );
}

export function createRecordedChanges(plan: Plan, bars: ReadonlyArray<{ id: string }>) {
  const done: Recorded[] = [];
  const undone: Recorded[] = [];
  let made = 0;

  const add = (kind: string, bouts: Recorded['bouts'], gone: unknown[] = []) => {
    if (bouts.length + gone.length === 0) return;
    done.push({ id: `change-${++made}`, kind, bouts, bars: gone });
    undone.length = 0;
  };
  function press(id: string, button: string) {
    const [here, there] = button === 'undo' ? [done, undone] : [undone, done];
    const at = here.findIndex((change) => change.id === id);
    if (at < 0) return { status: 200, json: { answer: 'none' } };
    const { bouts } = here[at]!;
    const placements = bouts.map(({ from, to }) => placementOf(button === 'undo' ? from : to));
    const refused =
      placements.length > 0 ? plan.judgeWrite('/schedule/placements', { placements }) : null;
    if (refused) return refused;
    there.push(...here.splice(at, 1));
    return { status: 200, json: { answer: 'done', kept: [] } };
  }

  return {
    /** What the two buttons read, or null for another path. */
    read: (path: string) =>
      path.endsWith(CHANGES)
        ? { undo: summary(done.at(-1), 'from'), redo: summary(undone.at(-1), 'to') }
        : null,
    /** Runs one write of the board, and keeps what it changed. An Undo or a Redo is answered here. */
    write: (method: string, path: string, run: () => Refusal | null) => {
      const pressed = /\/schedule\/changes\/([^/]+)\/(undo|redo)$/.exec(path);
      if (pressed) return press(pressed[1]!, pressed[2]!);
      const before = plan.rows();
      const refused = run();
      if (refused) return refused;
      const kind = KINDS.find(([suffix]) => path.endsWith(suffix))?.[1] ?? 'run';
      const bouts = movedBouts(before, plan.rows());
      const gone = method === 'DELETE' ? bars.filter((bar) => path.endsWith(`/${bar.id}`)) : [];
      add(gone.length > 0 ? 'delete_bar' : kind, bouts, gone);
      return null;
    },
  };
}
