/**
 * Which bouts the table referee can present on the big screen, and the steps of a presentation
 * (rulings 1822, 1823, 1828).
 *
 * "Can this bout be presented?" has one owner, this module: the API asks it, and every screen reads
 * the API's answer. It needs the Tournament's setting and the bout's place, nothing else. The
 * round's name comes from `bracketToken`, as the bout's code does; that name cannot tell a second
 * chance for gold from one for bronze, so the mode is read from the phase's config.
 *
 * Kept off the root barrel (`scripts/check-root-barrel.mjs`): load `@myclash/types/presentation`.
 */
import { bracketToken, roundCodeShapeFromConfig } from './round-code';

/** The Tournament's setting: none, or the first stage that is presented. */
export const PRESENTATION_FROM = ['off', 'finals', 'semis', 'quarters'] as const;
export type PresentationFrom = (typeof PRESENTATION_FROM)[number];

/** Red alone, blue alone, both around the VS, the comparison. */
export type PresentationStep = 1 | 2 | 3 | 4;

/** The stages a setting reaches, the last one of the Tournament first. */
const STAGES = ['finals', 'semis', 'quarters'] as const;
type PresentedStage = (typeof STAGES)[number];

export interface BoutPlace {
  phaseType: string | null;
  /** `bracket_slots.round` and `.position`; null outside a bracket. */
  round: number | null;
  position: number | null;
  /** `phases.config_json`. */
  config: Record<string, unknown> | null;
}

/** The stage of each round name. A losers' round has none here: `lastLosersRound` settles it. */
const SINGLE_ELIM: Record<string, PresentedStage> = { F: 'finals', SF: 'semis', QF: 'quarters' };
const SECOND_CHANCE_FOR_GOLD: Record<string, PresentedStage> = {
  GF: 'finals',
  GFR: 'finals',
  WBF: 'semis',
  WBSF: 'quarters',
};
/** No grand final here: the winners' final gives gold and silver. */
const SECOND_CHANCE_FOR_BRONZE: Record<string, PresentedStage> = {
  WBF: 'finals',
  WBSF: 'semis',
  WBQF: 'quarters',
};

function tokenOf({ round, config }: BoutPlace): string | null {
  const size = config?.['bracketSize'] ?? config?.['mainBracketSize'];
  return bracketToken({
    bracketRound: round,
    bracketSize: typeof size === 'number' ? size : null,
    ...roundCodeShapeFromConfig(config),
  });
}

/** A phase that does not say its mode plays its second chance for gold, as the generator does. */
const playsForBronze = (place: BoutPlace) => place.config?.['secondChanceTarget'] === 'bronze';

const lastLosersRound = (place: BoutPlace) =>
  tokenOf(place) === `LB${String(place.config?.['lbRounds'])}`;

/** The stage a bout belongs to, or null: never presented. */
export function presentedStageOf(place: BoutPlace): PresentedStage | null {
  const token = tokenOf(place);
  if (token === null) return null;
  if (place.phaseType === 'single_elim') return SINGLE_ELIM[token] ?? null;
  if (place.phaseType !== 'double_elim') return null;
  if (playsForBronze(place)) {
    return isBronzeBout(place) ? 'finals' : (SECOND_CHANCE_FOR_BRONZE[token] ?? null);
  }
  // The last losers' bout gives third place: its loser goes no further.
  return lastLosersRound(place) ? 'finals' : (SECOND_CHANCE_FOR_GOLD[token] ?? null);
}

/**
 * Is it the bout for third place? In single elimination, position 2 of the last round, as
 * `extractBronzeMatch` tells it. In a second chance for bronze, the last losers' round, unless the
 * format has no bronze bout: two Fighters are then left there, and their order comes from the Pools.
 */
export function isBronzeBout(place: BoutPlace): boolean {
  if (place.phaseType === 'single_elim') return tokenOf(place) === 'F' && place.position === 2;
  return (
    place.phaseType === 'double_elim' &&
    playsForBronze(place) &&
    place.config?.['bronzeMatch'] !== false &&
    lastLosersRound(place)
  );
}

/** Each setting holds the stages above it. A setting that is not one of the four offers nothing. */
export function canBePresented(from: unknown, place: BoutPlace): boolean {
  const stage = presentedStageOf(place);
  return stage !== null && STAGES.indexOf(stage) <= STAGES.indexOf(from as PresentedStage);
}

/** A stored or received step; anything else is null. */
export function presentationStepOf(value: unknown): PresentationStep | null {
  return value === 1 || value === 2 || value === 3 || value === 4 ? value : null;
}
