import { formatOrDamaged } from '@myclash/types/tournament-format';

/** The part a format starts with: where its first phase is generated. */
export type FirstPart = 'pools' | 'swiss' | 'bracket';

/**
 * The part a Tournament's format starts with (ruling 83), for the readiness row of no phase
 * generated: its Fix opens that part's page. Pools (also a format stored before S3, and none
 * stored), Swiss, or the bracket when nothing comes before it. A damaged format names none: the
 * row's Fix opens the Format tab, where it is repaired.
 */
export function firstPartOf(formatJson: unknown): { firstPart?: FirstPart } {
  const format = formatOrDamaged(formatJson);
  if (format === 'damaged') return {};
  if (format.start === 'swiss') return { firstPart: 'swiss' };
  if (format.start === 'none') return { firstPart: 'bracket' };
  return { firstPart: 'pools' };
}
