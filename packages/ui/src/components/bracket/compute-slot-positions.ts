import type { ConnectorEdge } from './BracketConnectors';
import type { BracketSlotData } from './types';

/**
 * Per-slot vertical-position computation for the bracket layout.
 *
 * The classic bracket alignment puts every child slot at the
 * **vertical midpoint of its parent slots** so the operator's eye can
 * trace the path from the first cards up through the final.
 *
 * Algorithm — lay the tree out from its leaves:
 *   1. Walk each tree from its root (a slot that feeds no drawn slot,
 *      normally the final), visiting a slot's parents in edge order.
 *   2. A slot with no parent is a leaf and takes the next row, one
 *      pitch below the last. A play-in, or a first-round bout with no
 *      play-in, is a leaf.
 *   3. Every other slot sits at the mean of its parents' centers.
 *
 * Each slot then lies inside the band of rows its own leaves hold, and two
 * slots of one round hold different leaves. So two cards of a round are at
 * least one pitch apart, a round reads top to bottom in tree order, and no
 * two connector lines between the same columns cross.
 *
 * Why not anchor on the widest round: the generator numbers play-ins by
 * seed, not by where they sit in the tree. When the play-in round was the
 * widest it became the anchor, and at 12-15 or 24-31 entrants cards landed
 * on top of each other (old-code review finding G1).
 *
 * A round where no slot has an edge has no tree to follow: its slots take
 * rows from the top, one pitch apart. The finals lane of a double
 * elimination with no reset is one such round, its Grand Final alone.
 *
 * Pure: no React, no DOM. Co-located with the edge-pairing helper
 * because both consume the same `edges` shape.
 */

export interface ComputeSlotPositionsResult {
  /** Map of slot id → vertical center in pixels. */
  positions: Map<string, number>;
  /** Column height in pixels: one pitch per row of the longest column, never under 200. */
  columnHeight: number;
}

const MIN_COLUMN_HEIGHT_PX = 200;

/** Each drawn slot's parents, in edge order, from the winner edges between drawn slots. */
function parentsOf(drawn: ReadonlySet<string>, edges: readonly ConnectorEdge[]) {
  const parents = new Map<string, string[]>();
  const feedsAnother = new Set<string>();
  for (const edge of edges) {
    if (edge.kind === 'bronze' || !drawn.has(edge.from) || !drawn.has(edge.to)) continue;
    parents.set(edge.to, [...(parents.get(edge.to) ?? []), edge.from]);
    feedsAnother.add(edge.from);
  }
  return { parents, feedsAnother };
}

/** Lays out the trees of the linked rounds into `positions`; returns the number of leaf rows used. */
function placeTrees(
  linkedRounds: readonly BracketSlotData[][],
  { parents, feedsAnother }: ReturnType<typeof parentsOf>,
  positions: Map<string, number>,
  pitchPx: number,
): number {
  let rows = 0;
  const place = (id: string): number => {
    const known = positions.get(id);
    if (known != null) return known;
    // Mark the slot before its parents, so a malformed ref loop cannot recurse forever.
    positions.set(id, Number.NaN);
    const parentCenters = (parents.get(id) ?? []).map(place).filter((c) => !Number.isNaN(c));
    const center =
      parentCenters.length > 0
        ? parentCenters.reduce((a, b) => a + b, 0) / parentCenters.length
        : (rows++ + 0.5) * pitchPx;
    positions.set(id, center);
    return center;
  };

  // Roots, last round first: the final's tree takes the top rows. A slot of a
  // linked round that has no edge of its own is a root and a leaf, below.
  for (const slots of [...linkedRounds].reverse()) {
    for (const slot of slots) if (!feedsAnother.has(slot.id)) place(slot.id);
  }
  // A ref loop has no root; place what the roots did not reach.
  for (const slots of linkedRounds) for (const slot of slots) place(slot.id);
  return rows;
}

export function computeSlotPositions(
  slotsByRound: Map<number, BracketSlotData[]>,
  roundNumbers: readonly number[],
  edges: readonly ConnectorEdge[],
  pitchPx: number,
): ComputeSlotPositionsResult {
  const positions = new Map<string, number>();
  const rounds = roundNumbers.map((r) => slotsByRound.get(r) ?? []);
  const drawn = new Set(rounds.flat().map((s) => s.id));
  const links = parentsOf(drawn, edges);
  const linked = (s: BracketSlotData) => links.parents.has(s.id) || links.feedsAnother.has(s.id);
  const linkedRounds = rounds.filter((slots) => slots.some(linked));
  const unlinkedRounds = rounds.filter((slots) => !slots.some(linked));

  const rows = placeTrees(linkedRounds, links, positions, pitchPx);
  for (const slots of unlinkedRounds) {
    slots.forEach((slot, i) => positions.set(slot.id, (i + 0.5) * pitchPx));
  }

  const widestUnlinked = Math.max(0, ...unlinkedRounds.map((slots) => slots.length));
  const columnHeight = Math.max(Math.max(rows, widestUnlinked) * pitchPx, MIN_COLUMN_HEIGHT_PX);
  return { positions, columnHeight };
}
