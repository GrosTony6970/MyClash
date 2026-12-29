import { sideColorsFor } from '@myclash/ui';
import {
  allMatchesOf,
  bracketToPrint,
  poolsToPrint,
  swissToPrint,
  type PoolTitle,
  type RoundNamer,
} from './build-print-data';
import type { PrintPackInput, PrintSectionKey } from './print-pack';
import type { PrintLabels } from './print-types';
import type { TournamentPack } from './usePrintPackData';

export interface PackContext {
  eventName: string;
  /** The EVENT's zone: every clock the pack prints belongs to the hall. */
  timeZone: string;
  /** The reader's language, for the name of a day. */
  bcp47: string;
  generatedAt: string;
  lices: ReadonlyMap<string, string>;
  roundName: RoundNamer;
  labels: PrintLabels;
  sections: readonly PrintSectionKey[];
  /** The pool round to print, or null for every round (S2 part 2). */
  round: number | null;
  /** A Pool named with its round when there are several, and its level (`poolWithRound`). */
  poolTitle: PoolTitle;
}

/** What one Tournament's reads print as. Pure: the page reads, this draws. */
export function packInput(pack: TournamentPack, context: PackContext): PrintPackInput {
  const { detail, bracket } = pack;
  const chosen =
    context.round === null
      ? pack.pools
      : pack.pools.filter((pool) => (pool.round ?? 1) === context.round);
  const pools = poolsToPrint(chosen, context.lices, context.labels, context.poolTitle);
  const bracketRounds = bracket
    ? bracketToPrint(
        bracket.slots,
        bracket,
        context.lices,
        context.roundName,
        context.labels.unknownReferee,
      )
    : [];
  return {
    meta: {
      eventName: context.eventName,
      tournamentName: detail.name,
      rulesetLabel: `${detail.ruleset_code ?? ''} ${detail.ruleset_version ?? ''}`.trim(),
      // The organiser's configured corners, resolved for a white page — never
      // a hardcoded red/blue. Across a hall the corner colour is the only
      // thing a spectator can read, and paper has to agree with the screen.
      sideColors: sideColorsFor(detail.scoring_config_json ?? null, 'light'),
      generatedAt: context.generatedAt,
      timeZone: context.timeZone,
      bcp47: context.bcp47,
    },
    labels: context.labels,
    pools,
    bracketRounds,
    allMatches: allMatchesOf(
      pools,
      bracketRounds,
      swissToPrint(pack.swiss, context.lices, context.labels),
    ),
    pisteOrder: [...context.lices.values()],
    sections: context.sections,
  };
}
