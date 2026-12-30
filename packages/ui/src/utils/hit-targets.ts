import type { ExchangeRow } from '../types/match-events';

/**
 * The targets of a hit in words: "Head", or "Head / Limb" with its afterblow's. Empty when its button
 * named none. An afterblow whose first hit has no name says so ("— / Limb").
 */
export function hitTargets(
  hit: Pick<ExchangeRow, 'first_strike_target' | 'afterblow_target'>,
): string {
  const first = hit.first_strike_target ?? '';
  return hit.afterblow_target ? `${first || '—'} / ${hit.afterblow_target}` : first;
}
