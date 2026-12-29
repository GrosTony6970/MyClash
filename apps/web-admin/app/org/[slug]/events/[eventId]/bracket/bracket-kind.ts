import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';
import { defaultSeedingOf, type TournamentFormat } from '@myclash/types/tournament-format';
import { forfeitingSide, type ForfeitingSide } from '../matches/[matchId]/forfeiting-side';
import type { SeatKind } from '../pools/pool-seats';

/**
 * What the bracket page offers and says for the Tournament's kind of entrant (ADR-022) and its
 * format (S3). The bracket's type is the format's (`bracketTypeOf`): the page picks none. A team
 * is seeded by rating like a Fighter: its rating is the average of its rated named seat-holders
 * (ruling 1109). Its seeds set the order only (ruling 982). Pure, so the page stays a shell.
 */

export type SeedingStrategy = 'snake' | 'by-rating' | 'random' | 'by-pool-rank' | 'by-swiss-rank';
export type BracketPhaseType = 'single_elim' | 'double_elim';

const STRATEGIES: readonly SeedingStrategy[] = ['snake', 'by-rating', 'random', 'by-pool-rank'];

/**
 * The seeding strategies the generate and reseed dialogs offer, the one to start from first: "Seed
 * from Swiss" when the format starts with Swiss (a team runs no Swiss: its format never does). With
 * "Standard" first there, a bracket after Swiss rounds took the order of entry in silence.
 */
export function offeredStrategies(format: TournamentFormat): readonly SeedingStrategy[] {
  const first = defaultSeedingOf(format);
  return [first, ...STRATEGIES.filter((strategy) => strategy !== first)];
}

/**
 * The value a dialog shows and sends: the one picked while it is offered, else the first offered
 * (nothing picked yet: null).
 * A hidden field is not sent: "Seed from Swiss" picked on another Tournament stays in the page's
 * state when the organiser switches to one without Swiss.
 */
export function offeredValue<T>(picked: T | null, offered: readonly T[]): T {
  return picked !== null && offered.includes(picked) ? picked : (offered[0] as T);
}

/** The i18n keys of a strategy's label. Literal keys: the i18n sweep reads literals only. */
const STRATEGY_LABELS: Record<SeatKind, Record<SeedingStrategy, string>> = {
  individual: {
    snake: 'organizer.phaseVisibility.seedingStrategySnake',
    'by-rating': 'organizer.phaseVisibility.seedingStrategyByRating',
    random: 'organizer.phaseVisibility.seedingStrategyRandom',
    'by-pool-rank': 'organizer.phaseVisibility.seedingStrategyByPoolRank',
    'by-swiss-rank': 'organizer.phaseVisibility.seedingStrategyBySwissRank',
  },
  team: {
    snake: 'organizer.phaseVisibility.seedingStrategySnakeTeam',
    'by-rating': 'organizer.phaseVisibility.seedingStrategyByRating',
    random: 'organizer.phaseVisibility.seedingStrategyRandom',
    'by-pool-rank': 'organizer.phaseVisibility.seedingStrategyByPoolRank',
    'by-swiss-rank': 'organizer.phaseVisibility.seedingStrategyBySwissRank',
  },
};

/** The i18n key of a strategy's label, for the kind. After Swiss rounds "Standard" is not the advice. */
export function strategyLabelKey(
  kind: SeatKind,
  strategy: SeedingStrategy,
  offered: readonly SeedingStrategy[] = STRATEGIES,
): string {
  if (strategy === 'snake' && offered.includes('by-swiss-rank')) {
    return 'organizer.phaseVisibility.seedingStrategySnakeAfterSwiss';
  }
  return STRATEGY_LABELS[kind][strategy];
}

/** The i18n keys of the page's words that name the entrants. */
export interface BracketWords {
  /** The no-Pools confirm: its text and its yes. */
  noPoolsBody: string;
  noPoolsConfirm: string;
  /** The fill's success line when the entrants' own order seeded the bracket. */
  successFromSeed: string;
  /** The override picker. */
  filterPlaceholder: string;
  sideA: string;
  sideB: string;
  empty: string;
  /** The forfeit's two corners. */
  forfeitRed: string;
  forfeitBlue: string;
  /** The config card's count of the bracket's entrants. */
  configCount: string;
  /** The delete confirm's closing hint. */
  deleteConfirmHint: string;
  /** The empty state's body, before a bracket is generated. */
  emptyBody: string;
  /** The count of entrants still in, under the qualify box (ruling 1373). */
  entrantsIn: string;
}

const WORDS: Record<SeatKind, BracketWords> = {
  individual: {
    noPoolsBody: 'organizer.bracket.autoPopulateNoPoolsBody',
    noPoolsConfirm: 'organizer.bracket.autoPopulateNoPoolsConfirm',
    successFromSeed: 'organizer.bracket.autoPopulateSuccessFromSeed',
    filterPlaceholder: 'organizer.bracket.overrideModal.filterPlaceholder',
    sideA: 'organizer.bracket.overrideModal.sideA',
    sideB: 'organizer.bracket.overrideModal.sideB',
    empty: 'organizer.bracket.overrideModal.empty',
    forfeitRed: 'organizer.bracketPage.forfeitRed',
    forfeitBlue: 'organizer.bracketPage.forfeitBlue',
    configCount: 'organizer.phaseVisibility.configFighterCount',
    deleteConfirmHint: 'organizer.bracketPage.deleteConfirmHint',
    emptyBody: 'organizer.bracketPage.emptyBody',
    entrantsIn: 'organizer.bracketPage.entrantsIn',
  },
  team: {
    noPoolsBody: 'organizer.bracket.autoPopulateNoPoolsBodyTeam',
    noPoolsConfirm: 'organizer.bracket.autoPopulateNoPoolsConfirmTeam',
    successFromSeed: 'organizer.bracket.autoPopulateSuccessFromSeedTeam',
    filterPlaceholder: 'organizer.bracket.overrideModal.filterPlaceholderTeam',
    sideA: 'organizer.bracket.overrideModal.sideATeam',
    sideB: 'organizer.bracket.overrideModal.sideBTeam',
    empty: 'organizer.bracket.overrideModal.emptyTeam',
    forfeitRed: 'organizer.bracketPage.forfeitRedTeam',
    forfeitBlue: 'organizer.bracketPage.forfeitBlueTeam',
    configCount: 'organizer.phaseVisibility.configTeamCount',
    deleteConfirmHint: 'organizer.bracketPage.deleteConfirmHintTeam',
    emptyBody: 'organizer.bracketPage.emptyBodyTeam',
    entrantsIn: 'organizer.bracketPage.entrantsInTeam',
  },
};

/**
 * The words for the kind. The API reports a team's seed order as `source: 'registration-seed'`
 * too, so the success line is chosen by the Tournament's kind, not by the source.
 */
export function bracketWords(kind: SeatKind): BracketWords {
  return WORDS[kind];
}

/**
 * The slot override's body (call 4): only the sides the organiser changed (`undefined` = left
 * out, unchanged), each by the field of the Tournament's kind; `null` clears the side.
 */
export function slotOverrideBody(
  kind: SeatKind,
  sideA: string | null | undefined,
  sideB: string | null | undefined,
): Record<string, string | null> {
  const [fieldA, fieldB] =
    kind === 'team' ? ['teamAId', 'teamBId'] : ['registrationAId', 'registrationBId'];
  const body: Record<string, string | null> = {};
  if (sideA !== undefined) body[fieldA] = sideA;
  if (sideB !== undefined) body[fieldB] = sideB;
  return body;
}

/** The side a forfeit names on a bracket slot: its Fighter's Registration or its team. */
export function slotForfeitingSide(
  slot: Pick<TournamentBracketSlotWire, 'red' | 'blue'>,
  corner: 'red' | 'blue',
): ForfeitingSide | null {
  return forfeitingSide(
    {
      red_registration_id: slot.red?.registrationId ?? null,
      blue_registration_id: slot.blue?.registrationId ?? null,
      red_team_id: slot.red?.teamId ?? null,
      blue_team_id: slot.blue?.teamId ?? null,
    },
    corner,
  );
}
