/** Shared formatting for the personal-space leagues surface. */

/** Medal glyph for a podium rank; empty string otherwise. */
export function rankMedal(rank: number): string {
  if (rank === 1) return '🥇';
  if (rank === 2) return '🥈';
  if (rank === 3) return '🥉';
  return '';
}
