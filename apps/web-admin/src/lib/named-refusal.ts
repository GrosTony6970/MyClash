import type { ApiFailure } from '@myclash/api-client';

/**
 * The i18n keys of the refusals a screen names, by the reason the API gives. The API's error filter
 * puts a 409 thrower's body in `details`, so a 409 names its reason in `details.reason`. Any other
 * refusal (a 400, a 404) names it in the top-level `code`.
 *
 * Literal keys, never composed: the i18n reverse sweep resolves a dotted string literal only.
 */
export interface RefusalKeys {
  conflict?: Readonly<Record<string, string>>;
  /** By the top-level `code`, at any status of an API answer. */
  code?: Readonly<Record<string, string>>;
}

/** An own entry of a refusal map: a code like `toString` is no key. */
function ownKey(map: Readonly<Record<string, string>> | undefined, name: string) {
  return map && Object.hasOwn(map, name) ? map[name] : undefined;
}

/** The `details.reason` of a 409; undefined for any other answer. */
export function conflictReason(r: ApiFailure): string | undefined {
  if (r.kind !== 'http' || r.status !== 409) return undefined;
  const reason = r.details?.['reason'];
  return typeof reason === 'string' ? reason : undefined;
}

/** The key of a named refusal, read where the API puts its reason; undefined for any other. */
export function refusalKey(r: ApiFailure, keys: RefusalKeys): string | undefined {
  const reason = conflictReason(r);
  if (reason !== undefined) return ownKey(keys.conflict, reason);
  if (r.kind === 'http' && r.code) return ownKey(keys.code, r.code);
  return undefined;
}

/**
 * The refusals of a Tournament's kind of entrant (`apps/api/src/common/entrant-kind-refusal.ts`,
 * `events/tournament-kind.ts`, `phases/team-pool-draw.ts`): double elimination or a Swiss phase asked
 * of a team Tournament, an entrant of the other kind seated in a Pool, a field the kind refuses. A
 * League takes individual Tournaments only (rulings 729, 981): a League link to a team Tournament,
 * and a switch to team under a live League link. A Tournament keeps its kind once it holds an entrant,
 * or once it has Pools or a bracket (ruling 1101). The one list: the creator's first step and the
 * settings Tournament tab name a refused change of kind through it.
 */
const DEFAULT_SIZE_BASICS = 'organizer.teams.rules.refusal.defaultSizeOutsideBasics';

const KIND_REFUSALS: RefusalKeys = {
  conflict: {
    team_tournament_not_supported: 'organizer.tournaments.kind.teamNotSupported',
    entrant_kind_mismatch: 'organizer.tournaments.kind.mismatch',
    team_tournament_league: 'organizer.tournaments.kind.leagueIndividualOnly',
    // A request for a Tournament the League took since the page was read (`requestTournamentLink`).
    already_in_league: 'admin.leagues.myRequests.alreadyInLeague',
    league_link_blocks_team: 'organizer.tournaments.kind.leagueBlocksTeam',
    kind_locked_by_phase: 'organizer.tournaments.kind.lockedByPhase',
    entrant_kind_settled: 'organizer.tournaments.kind.settled',
    // A Tournament's pool rounds kept inside its format (0313).
    pool_round_above_format: 'organizer.tournaments.poolRounds.refusal.roundAboveFormat',
    format_below_rounds: 'organizer.tournaments.poolRounds.refusal.belowRounds',
    swiss_with_pool_rounds: 'organizer.tournaments.poolRounds.refusal.swissWithRounds',
    // A format that drops a phase the Tournament has (S3, decision 19): the Format tab closes those
    // cards, so this is the race of another organiser's new phase.
    format_drops_phase: 'organizer.tournaments.formatCards.refusal.dropsPhase',
  },
  code: {
    entrant_kind_field: 'organizer.tournaments.kind.fieldRefused',
    // A change of the format a drawn round or a started bout of round 2 settled (`tournament-format.ts`).
    format_round_drawn: 'organizer.tournaments.poolRounds.refusal.roundDrawn',
    ranking_card_settled: 'organizer.tournaments.poolRounds.refusal.cardSettled',
    // An ended Tournament's format is locked (ruling 77): the race of the auto-finish.
    tournament_completed: 'organizer.tournaments.formatCards.refusal.completed',
    // The default team size against the size rule, said from the Tournament tab's side (slice 7a, Call 39).
    team_default_size_outside_rule: DEFAULT_SIZE_BASICS,
    // A trigger's refusal said before the write by Claude's settings draft (slice S5): its 409 names
    // it by `code`, as the draft engine's refusals do, never by `reason`.
    entrant_kind_settled: 'organizer.tournaments.kind.settled',
    kind_locked_by_phase: 'organizer.tournaments.kind.lockedByPhase',
    format_below_rounds: 'organizer.tournaments.poolRounds.refusal.belowRounds',
    format_drops_phase: 'organizer.tournaments.formatCards.refusal.dropsPhase',
  },
};

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The three numbers of a `team_default_size_outside_rule` refusal (Call 39): the size rule's
 * bounds and the default size, each a whole number; null when one is missing. The one reader:
 * the Tournament tab's side (`kindRefusal`) and the Team rules tab both read them here.
 */
export function defaultSizeValues(
  r: ApiFailure,
): { min: number; max: number; size: number } | null {
  const details = r.kind === 'http' ? r.details : null;
  const [min, max, size] = ['min', 'max', 'defaultSize'].map((name) => details?.[name]);
  return Number.isInteger(min) && Number.isInteger(max) && Number.isInteger(size)
    ? { min: min as number, max: max as number, size: size as number }
    : null;
}

/** The sentence for a refusal of the Tournament's kind, in the reader's language; else null. */
export function kindRefusal(r: ApiFailure, t: Translate): string | null {
  const key = refusalKey(r, KIND_REFUSALS);
  if (key === DEFAULT_SIZE_BASICS) {
    const values = defaultSizeValues(r);
    return values ? t(key, values) : t('organizer.teams.rules.refusal.defaultSizeOutside');
  }
  return key ? t(key) : null;
}
