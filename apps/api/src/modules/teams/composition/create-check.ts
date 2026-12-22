import { teamRulesOf, type TeamRuleFinding } from '@myclash/types/team-rules';
import { teamCompositionRefusal } from '../team-refusals';
import { compositionOf } from './evaluate';
import { teamFactsOf } from './facts';

/**
 * The `size` rule a new team of this size breaks, if any. A create is judged for its size alone (slice
 * 7a, Call 4): a team not yet made has no bout, so its `size` finding is never acceptable, and no lock
 * is read. A stored list that cannot be read holds nothing.
 */
export function createSizeBreaks(teamRules: unknown, size: number): TeamRuleFinding[] {
  const sizeRules = (teamRulesOf(teamRules) ?? []).filter((rule) => rule.kind === 'size');
  if (sizeRules.length === 0) return [];
  const facts = teamFactsOf({
    tournament: { weapon: null, ruleset_config: null },
    size,
    seats: [],
    reserves: [],
    frozen: [],
    fresh: new Map(),
  });
  const { findings } = compositionOf(sizeRules, facts, [], false)!;
  return findings.filter((found) => found.status === 'breaks');
}

export function assertCreateSizeFits(teamRules: unknown, size: number): void {
  const breaking = createSizeBreaks(teamRules, size);
  if (breaking.length > 0) throw teamCompositionRefusal(breaking);
}
