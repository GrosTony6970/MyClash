import { hasStartedStatus } from '@myclash/types';

/**
 * The three decisions the board makes about a competition run — a pool, a
 * bracket round, or a loose cluster drawn as one block.
 *
 * Each one used to sit inline in `grid.tsx`, mixed into the writes that carry it
 * out, where none of them could be asserted: whether an × unschedules at all,
 * what undo has to remember to reverse it, whether a lice change is a
 * client-side relocate or a server-side re-fan, and whether the lice selection
 * changed at all.
 *
 * Pure: no React, no fetch, no timezone. A plan says WHAT to write; resolving a
 * slot to an instant and issuing the requests stay with the caller — the same
 * division `block-geometry.ts` and `break-edit-steps.ts` already draw.
 *
 * A run is NOT a programme bar. The bar family (break, admin slot, workshop
 * band) writes to its own resource and lives in ./programme-bar-requests.
 */

/** The kinds that hold bouts (a "run"), not a programme bar. */
const RUN_KINDS = new Set(['pool', 'bracket', 'other']);

/**
 * A run as the board holds it NOW, from the block its window opened on. Another organiser can move the
 * run while the window is open: a save that did not touch the start must not take it back to where it
 * was. A bout taken off the board since, or moved to another day, is no longer of it. Null when none
 * is left.
 */
export function runAsItStands<
  Bout extends { id: string; liceId: string; startIso: string },
  Block extends { startIso: string; matches: Bout[] },
>(
  block: Block,
  matches: ReadonlyArray<{ id: string; liceId: string | null; scheduledAt: string | null }>,
  onDay: (iso: string) => boolean,
): Block | null {
  const now = new Map(matches.map((m) => [m.id, m]));
  const bouts = block.matches.flatMap((bout) => {
    const { liceId, scheduledAt } = now.get(bout.id) ?? {};
    return liceId && scheduledAt && onDay(scheduledAt)
      ? [{ ...bout, liceId, startIso: scheduledAt }]
      : [];
  });
  if (bouts.length === 0) return null;
  const first = bouts.reduce((a, b) => (Date.parse(b.startIso) < Date.parse(a.startIso) ? b : a));
  return { ...block, matches: bouts, startIso: first.startIso };
}

/**
 * Decide the × on a run header.
 *
 * Every fight of the run that has not started: a started one keeps its place. Null when there is
 * nothing to do — the block is a programme bar
 * (whose × deletes rather than unschedules), or the run holds no fight the board
 * can take off: it knows none of them, or they have all started.
 */
export function runToUnschedule(args: {
  block: {
    kind: string;
    matches: ReadonlyArray<{ id: string }>;
  };
  /** Every fight the board holds, not just this run's. */
  matches: ReadonlyArray<{ id: string; status: string }>;
}): string[] | null {
  const { block, matches } = args;
  if (!RUN_KINDS.has(block.kind)) return null;

  const started = new Set(matches.filter((m) => hasStartedStatus(m.status)).map((m) => m.id));
  const matchIds = block.matches.map((m) => m.id).filter((id) => !started.has(id));
  return matches.some((m) => matchIds.includes(m.id)) ? matchIds : null;
}

/**
 * Did the operator actually change which lices a run sits on?
 *
 * Order-insensitive: the popover's checkboxes append in click order, so the same
 * two lices ticked in the other sequence is the same selection. Asking this
 * before writing is what keeps a save that only moved the start time from firing
 * a full re-fan across the board.
 */
export function liceSelectionChanged(current: readonly string[], next: readonly string[]): boolean {
  const a = [...current].sort();
  const b = [...next].sort();
  return a.length !== b.length || a.some((value, i) => value !== b[i]);
}

/**
 * How a run moves to a new set of lices.
 *
 * A bracket re-fan is branch-aware — which fight may share a lice with which
 * depends on the tree — so it goes to the server. A pool has no such structure:
 * it relocates onto the single target lice client-side, displacing whatever sits
 * there, which is the same placement the operator would get by dragging it.
 */
export type BlockLiceChange =
  | { mode: 'refan'; matchIds: string[]; liceIds: string[] }
  | { mode: 'relocate'; matchIds: string[]; liceId: string };

/** Null when no lice was selected — there is nowhere to move the run to. */
export function blockLiceChange(
  block: { kind: string; matches: ReadonlyArray<{ id: string }> },
  newLiceIds: readonly string[],
): BlockLiceChange | null {
  const liceId = newLiceIds[0];
  if (!liceId) return null;
  const matchIds = block.matches.map((m) => m.id);
  return block.kind === 'bracket'
    ? { mode: 'refan', matchIds, liceIds: [...newLiceIds] }
    : { mode: 'relocate', matchIds, liceId };
}
