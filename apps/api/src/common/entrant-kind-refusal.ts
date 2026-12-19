import { ConflictException } from '@nestjs/common';

/**
 * The kind triggers' refusals (migrations 0281, 0288, 0289 and 0290), as the 409 a screen can name.
 *
 * A Tournament holds one kind of entrant: Registrations when it is individual, teams when it is a
 * team Tournament. The database refuses the other kind (`entrant_kind_holds`), and refuses a change
 * of kind once the Tournament holds any entrant (`entrant_kind_is_settled`) or has a phase
 * (`entrant_kind_set_before_phases`, ruling 1101). It refuses a double elimination or Swiss phase on
 * a team Tournament (`phase_fits_entrant_kind`, ruling 1108), which a phase door checks first but
 * reads several reads before its insert. The same trigger and `format_fits_phases` keep a
 * Tournament's pool rounds inside its format (0313): no Pool phase above the format's rounds
 * (`pool_round_above_format`), no format below a round that exists (`format_below_rounds`), and no
 * Swiss phase beside several rounds (`swiss_with_pool_rounds`). A League takes
 * individual Tournaments only (rulings 729, 981): the database refuses a live League link to a team
 * Tournament (`league_link_individual_only`), and a switch to team while a live link exists
 * (`league_link_blocks_team`). Each raises `check_violation` (23514) with the trigger's name first
 * in the message: PostgREST does not pass the constraint name on, so the prefix is what is matched,
 * as `registrations.service.ts` matches its unique key by text. The prefixes are proved against a
 * real database by the cascade probe (`scripts/lib/team-kind-race.mjs`).
 *
 * The `reason` is the stable name a client translates (EN and FR); `message` is the English
 * sentence for a log or a client that has no translation yet.
 */
const REFUSALS = [
  {
    prefix: 'entrant_kind_holds:',
    reason: 'entrant_kind_mismatch',
    message:
      'This Tournament takes the other kind of entrant: a team Tournament takes teams, an individual one takes Fighters.',
  },
  {
    prefix: 'entrant_kind_is_settled:',
    reason: 'entrant_kind_settled',
    message: 'This Tournament already has entrants, so its kind cannot change.',
  },
  {
    prefix: 'entrant_kind_set_before_phases:',
    reason: 'kind_locked_by_phase',
    message:
      'Delete the Pools and the bracket first: a Tournament keeps its kind once it has Pools or a bracket.',
  },
  {
    prefix: 'phase_fits_entrant_kind:',
    reason: 'team_tournament_not_supported',
    message: 'A team Tournament takes no double elimination and no Swiss phase yet.',
  },
  {
    prefix: 'pool_round_above_format:',
    reason: 'pool_round_above_format',
    message:
      "This pool round is beyond the Tournament's format: add the round to the format first.",
  },
  {
    prefix: 'format_below_rounds:',
    reason: 'format_below_rounds',
    message: 'Delete the later pool rounds first: the format cannot have fewer rounds than exist.',
  },
  {
    prefix: 'swiss_with_pool_rounds:',
    reason: 'swiss_with_pool_rounds',
    message: 'A Tournament with a Swiss phase has one pool round.',
  },
  {
    // 0322: the race the API's own gate cannot see (the format changed while a phase was made).
    prefix: 'phase_not_in_format:',
    reason: 'phase_not_in_format',
    message: "This Tournament's format has no such phase: add it to the format first.",
  },
  {
    prefix: 'format_drops_phase:',
    reason: 'format_drops_phase',
    message: 'Delete that phase first: the format keeps every phase the Tournament has.',
  },
  {
    prefix: 'league_link_individual_only:',
    reason: 'team_tournament_league',
    message: 'A League takes individual Tournaments only: League points belong to persons.',
  },
  {
    prefix: 'league_link_blocks_team:',
    reason: 'league_link_blocks_team',
    message: 'Remove the League link first: League points belong to persons.',
  },
] as const;

const CHECK_VIOLATION = '23514';

/**
 * The 409 for what a team Tournament does not take yet: its Pools and a single elimination bracket
 * run, double elimination and Swiss have no team path (ADR-022, call 2 of slice 1c-1). The same
 * reason and sentence as the phase trigger's (0290). A route that is not a phase says its own
 * English sentence; the `reason` stays the same.
 */
export function teamTournamentNotSupported(message?: string): ConflictException {
  if (message === undefined) return conflictOf('team_tournament_not_supported');
  return new ConflictException({ reason: 'team_tournament_not_supported', message });
}

/**
 * The 409 of a trigger's refusal, found by its reason, never by its place in the list: a refusal
 * added before it must not change what a door says. The reason's type holds only the list's own.
 */
function conflictOf(reason: (typeof REFUSALS)[number]['reason']): ConflictException {
  const { message } = REFUSALS.find((r) => r.reason === reason)!;
  return new ConflictException({ reason, message });
}

/**
 * The 409 of a kind trigger, said before the write by a caller that asked the trigger's own
 * question through its reads (Claude's Tournament settings draft, slice S5): the same reason and
 * sentence as the write's refusal.
 */
export const kindTriggerRefusal = conflictOf;

/** The 409 for an entrant of the other kind, said by the API before the database would refuse it. */
export function entrantKindMismatch(): ConflictException {
  return conflictOf('entrant_kind_mismatch');
}

/**
 * The 409 for a League link to a team Tournament, said by a League door before the database would
 * refuse it (rulings 729, 981): the same reason as the trigger's, so one screen sentence names both.
 */
export function teamTournamentLeague(): ConflictException {
  return conflictOf('team_tournament_league');
}

/** Whether `error` is the 409 of a League link to a team Tournament: the door's or the trigger's. */
export function isTeamTournamentLeague(error: unknown): boolean {
  if (!(error instanceof ConflictException)) return false;
  const body = error.getResponse();
  return (
    typeof body === 'object' && (body as { reason?: unknown }).reason === 'team_tournament_league'
  );
}

/** The 409 for a write a kind trigger refused; null for any other error. */
export function entrantKindRefusal(
  error: { code?: string | null; message?: string | null } | null | undefined,
): ConflictException | null {
  if (error?.code !== CHECK_VIOLATION) return null;
  const refusal = REFUSALS.find((r) => error.message?.startsWith(r.prefix));
  return refusal
    ? new ConflictException({ reason: refusal.reason, message: refusal.message })
    : null;
}
