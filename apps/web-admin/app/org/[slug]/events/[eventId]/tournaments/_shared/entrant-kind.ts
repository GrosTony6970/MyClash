/**
 * A Tournament's kind of entrant (`tournaments.entrant_kind`, migration 0281): individual Fighters
 * or teams. What the creator's Step 1 and the settings Basics tab read of it, and what their saves
 * send. The API's rules are `apps/api/src/modules/events/tournament-kind.ts`.
 */
export type EntrantKind = 'individual' | 'team';

/** The kind of a Tournament row (`GET /tournaments/:id`), its team size and its entrants. */
export interface KindOfRow {
  kind: EntrantKind;
  /** The size a new team takes when none is given; null for none. */
  teamDefaultSize: number | null;
  /** Each team's Order entered blind at the Start of a bout (`tournaments.blind_line_up`). */
  blindLineUp: boolean;
  /** Registrations plus teams: above zero the kind is fixed (`entrant_kind_is_settled`). */
  entrantCount: number;
}

export function kindOfRow(row: Record<string, unknown>): KindOfRow {
  return {
    kind: row['entrant_kind'] === 'team' ? 'team' : 'individual',
    teamDefaultSize: (row['team_default_size'] as number | null | undefined) ?? null,
    blindLineUp: row['blind_line_up'] === true,
    entrantCount: (row['entrant_count'] as number | undefined) ?? 0,
  };
}

/** The settings only a team Tournament has, as a save sends them. */
export interface TeamSettings {
  teamDefaultSize: number | null;
  blindLineUp: boolean;
}

/**
 * A save's body, fitted to the kind. A team Tournament has no waitlist and takes no forfeit rules,
 * so the form hides both and the body leaves both out: a hidden field is not sent. It sends its
 * default team size and its blind line-up, which an individual body never holds. The kind is sent
 * only when it differs from `storedKind`, as `patchOf` sends only the forfeit rules changed: a save
 * made from a stale screen cannot set the kind back, an individual body stays the one it always
 * was, and a closed choice (the Tournament holds entrants) never differs. A create's stored kind is
 * the server's default, individual.
 */
export function bodyForKind(
  body: Record<string, unknown>,
  kind: EntrantKind,
  team: TeamSettings,
  storedKind: EntrantKind,
): Record<string, unknown> {
  const sent = kind !== storedKind ? { entrantKind: kind } : {};
  if (kind === 'individual') return { ...body, ...sent };
  const { maxWaitlist: _maxWaitlist, forfeitRules: _forfeitRules, ...rest } = body;
  return { ...rest, ...sent, teamDefaultSize: team.teamDefaultSize, blindLineUp: team.blindLineUp };
}

/** A number field's text as the API takes it: blank is none (no cap, no default size). */
export const numberOrNull = (text: string): number | null => (text ? Number(text) : null);

/** A number as its field's text: none is blank. */
export const textOf = (value: number | null): string => (value == null ? '' : String(value));
