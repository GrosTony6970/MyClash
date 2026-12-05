/**
 * A team Tournament's series of duels (docs/HIERARCHY.md, Duel): the refusal of a format that
 * cannot play one (slice 6 plan, call 20). Types and one pure function, on a subpath: it ships to
 * no page through the package root. The API asks it after every settings merge, whatever the kind
 * (`assertDuelsPlayable`). A swap rule beside duels is the swap rule's own refusal
 * (`swapRuleRefusal`, `swap_with_duels`).
 */
import type { MatchFormatConfig } from '@myclash/rules/pad';

/** The keys of a format the check reads. A stored format may be partial: no best-of is 1. */
export interface DuelsFormat {
  teamDuels?: MatchFormatConfig['teamDuels'];
  bestOf?: Partial<MatchFormatConfig['bestOf']>;
}

/**
 * Why a format's series of duels cannot be played: best-of above 1 in a phase (each duel is one
 * round of the bout), or an individual Tournament (it has no Team to send a Fighter to each duel).
 */
export interface DuelsRefusal {
  code: 'duels_with_best_of' | 'duels_on_individual';
}

/** Why `format`'s series of duels cannot be played; null when it can, or holds none. */
export function duelsRefusal(
  format: DuelsFormat,
  entrant: 'individual' | 'team',
): DuelsRefusal | null {
  if (!format.teamDuels) return null;
  if (entrant === 'individual') return { code: 'duels_on_individual' };
  // No team bout is Swiss (ruling 1108): a stored Swiss best-of is never played beside duels.
  const { pool, bracket, finals } = format.bestOf ?? {};
  if ([pool, bracket, finals].some((n) => (n ?? 1) > 1)) {
    return { code: 'duels_with_best_of' };
  }
  return null;
}
