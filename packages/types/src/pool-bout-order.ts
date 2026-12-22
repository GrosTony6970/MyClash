/**
 * The order of a Pool's bouts: the one owner for the scheduler, the organiser's screens, the piste
 * tablet and the public page.
 *
 * A Pool bout's label ends in its number within the Pool: `L1-P2-M03` (the draw pads it), and its
 * code on screen ends the same way (`LS-P2-M3`). Text sorts `M10` before `M2`, so the number is
 * read as a number. A bout with no `M` number (a bracket bout's bare slot "10", no label at all)
 * sorts after every numbered bout.
 */

const POOL_BOUT_NUMBER = /(?:^|-)M(\d+)$/i;

/** The bout's number within its Pool, or null when its label or code carries none. */
export function poolBoutNumber(label: string | null | undefined): number | null {
  const found = POOL_BOUT_NUMBER.exec(label ?? '');
  return found ? Number(found[1]) : null;
}

/**
 * Compares two bouts of one Pool by label or code: by number, a bout with none last; then by the
 * text, digits read as numbers, so a tie never falls to the order the rows came in.
 */
export function comparePoolBouts(
  a: string | null | undefined,
  b: string | null | undefined,
): number {
  const an = poolBoutNumber(a);
  const bn = poolBoutNumber(b);
  if (an !== bn) {
    if (an === null) return 1;
    if (bn === null) return -1;
    return an - bn;
  }
  return (a ?? '').localeCompare(b ?? '', 'en', { numeric: true });
}
