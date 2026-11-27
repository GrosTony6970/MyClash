import type { TeamWire } from '@myclash/types/team-view';
import { numberOrNull, textOf } from '../tournaments/_shared/entrant-kind';

/** A team as `GET /tournaments/:id/teams` answers it, with its members. */
export type Team = TeamWire;

/** A team Tournament as the page picks among them. */
export interface TeamTournament {
  id: string;
  name: string;
  color: string | null;
  /** The size a new team starts from; null for none. */
  teamDefaultSize: number | null;
}

/** The team dialog's fields, as typed. Blank is none. */
export interface TeamForm {
  name: string;
  size: string;
  color: string;
  seed: string;
}

/** The dialog's fields for `team`, or for a new team of a Tournament of `defaultSize`. */
export function formOf(team: Team | null, defaultSize: number | null): TeamForm {
  if (!team) return { name: '', size: textOf(defaultSize), color: '', seed: '' };
  return {
    name: team.name,
    size: String(team.size),
    color: team.color ?? '',
    seed: textOf(team.seed),
  };
}

/**
 * A create's body: what was filled. A blank size is left out, so the Tournament's default size
 * applies (`team_size_required` when it has none); a blank colour or seed is none.
 */
export function createBody(form: TeamForm): Record<string, unknown> {
  const size = numberOrNull(form.size);
  const seed = numberOrNull(form.seed);
  return {
    name: form.name.trim(),
    ...(size != null ? { size } : {}),
    ...(form.color ? { color: form.color } : {}),
    ...(seed != null ? { seed } : {}),
  };
}

/**
 * A save's body: every field but the size, a blank colour or seed sent as null, which clears it.
 * An existing team's size changes with its members (`membersBody`).
 */
export function updateBody(form: TeamForm): Record<string, unknown> {
  return {
    name: form.name.trim(),
    color: form.color || null,
    seed: numberOrNull(form.seed),
  };
}

/**
 * Whether the save must send the members write: what the dialog edits of the roster differs from
 * the roster as the dialog loaded it. Never compared with the list as it is now: the list is read
 * again while the dialog is open, and an untouched roster must not overwrite another organiser's.
 * The dialog edits only the size today; a blank size keeps the stored one.
 */
export function membersChanged(loaded: Team, form: TeamForm): boolean {
  const size = numberOrNull(form.size);
  return size != null && size !== loaded.size;
}

/** The members write's body: the size typed, and the seats, Reserves and Captain as loaded. */
export function membersBody(loaded: Team, form: TeamForm): Record<string, unknown> {
  const seats = loaded.members.filter((member) => member.position !== null);
  return {
    size: numberOrNull(form.size) ?? loaded.size,
    seats: seats.map((member) => ({ position: member.position, personId: member.personId })),
    reserves: loaded.members
      .filter((member) => member.position === null)
      .map((member) => member.personId),
    captainPersonId: loaded.members.find((member) => member.captain)?.personId ?? null,
  };
}

/** A team Tournament of the Event's list (`GET /events/:id/tournaments`), or null for another. */
export function teamTournamentOf(row: Record<string, unknown>): TeamTournament | null {
  if (row['entrant_kind'] !== 'team') return null;
  return {
    id: String(row['id']),
    name: String(row['name'] ?? ''),
    color: typeof row['color'] === 'string' ? row['color'] : null,
    teamDefaultSize: typeof row['team_default_size'] === 'number' ? row['team_default_size'] : null,
  };
}
