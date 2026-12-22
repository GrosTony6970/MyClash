export interface CascadeBlock {
  id: string;
  startMin: number;
  endMin: number;
}

/**
 * Cascade a shift across one day's blocks: every block that begins at or after
 * `fromMin` moves by the same Δ, so the day keeps flowing in order and later
 * blocks don't collide with (or detach from) the one that moved. The cut is a
 * dragged block's old start, or "now" for the whole-day running-late control.
 *
 * Times are minutes-of-day. Forward Δ pushes blocks later; backward Δ pulls
 * them earlier, clamped at 00:00 so nothing wraps before the day. Blocks on
 * other days are the caller's to exclude. Pure: no I/O.
 */
export function shiftBlocksFrom(
  blocks: CascadeBlock[],
  fromMin: number,
  deltaMin: number,
): CascadeBlock[] {
  if (deltaMin === 0) return [];

  const shifted: CascadeBlock[] = [];
  for (const b of blocks) {
    if (b.startMin < fromMin) continue; // earlier blocks stay put
    const duration = b.endMin - b.startMin;
    const start = Math.max(0, b.startMin + deltaMin);
    shifted.push({ id: b.id, startMin: start, endMin: start + duration });
  }
  return shifted;
}
