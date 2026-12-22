import { seatWeaponsOf, type SeatWeapons } from '@myclash/types/seat-weapons';
import { armouryOf, type ArmouryWeapon } from '@myclash/types/armoury';
import { teamRulesOf, type TeamRule } from '@myclash/types/team-rules';
import type { TeamMemberWire, TeamWire } from '@myclash/types/team-view';
import { teamDuelsOf, type TeamDuels } from '@/lib/duel-seats';
import { personName, rosterAddCandidates, type EventPerson } from '@/lib/event-person-search';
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
  /** Its series of duels, from its stored rules; null for none. */
  teamDuels: TeamDuels | null;
  /** Its team rules (slice 7a); `[]` is no rule, null a stored list that cannot be read. */
  teamRules: TeamRule[] | null;
  /** Its weapon; null for none (an empty one is none). */
  weapon: string | null;
  /** Its weapon label per number (slice 7c): index = number - 1, null = none; `[]` = no label. */
  seatWeapons: SeatWeapons;
  /** Its Armoury: the weapons its Fighters roll for, with a count each; null for none. */
  armoury: ArmouryWeapon[] | null;
}

/** The team dialog's fields, as typed. Blank is none. */
export interface TeamForm {
  name: string;
  size: string;
  color: string;
  seed: string;
  /** The members as edited: a seat holder has a position, a Reserve none; one may be captain. */
  members: TeamMemberWire[];
}

/** Seats and Reserves together, at most (ruling 1115; the server's `team_members_cap`). */
export const MEMBERS_CAP = 10;

/** The dialog's fields for `team`, or for a new team of a Tournament of `defaultSize`. */
export function formOf(team: Team | null, defaultSize: number | null): TeamForm {
  if (!team) return { name: '', size: textOf(defaultSize), color: '', seed: '', members: [] };
  return {
    name: team.name,
    size: String(team.size),
    color: team.color ?? '',
    seed: textOf(team.seed),
    members: team.members,
  };
}

/**
 * A create's body: what was filled. A blank size is left out, so the Tournament's default size
 * applies (`team_size_required` when it has none); a blank colour or seed is none. A new team
 * names its members once it exists (slice 1c-2a, call 22).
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

/** The form's fields as a save means them: a blank size is the one loaded, a blank other is none. */
const fieldsOf = (loaded: Team, form: TeamForm) => ({
  name: form.name.trim(),
  size: numberOrNull(form.size) ?? loaded.size,
  color: form.color || null,
  seed: numberOrNull(form.seed),
});

/**
 * A save's body: the name, the colour and the seed that differ from the team as loaded; a blank colour
 * or seed is null, which clears it. A field left as it was is not sent: sent, it would undo another
 * organiser's rename. Empty: nothing to save. An existing team's size changes with its members
 * (`membersBody`).
 */
export function updateBody(loaded: Team, form: TeamForm): Record<string, unknown> {
  const { name, color, seed } = fieldsOf(loaded, form);
  return {
    ...(name !== loaded.name ? { name } : {}),
    ...(color !== loaded.color ? { color } : {}),
    ...(seed !== loaded.seed ? { seed } : {}),
  };
}

/**
 * The form once the dialog's loaded team is replaced (`before` by `now`): a field the organiser did
 * not change takes the new team's value, a field they changed stays as typed. Left as they were, the
 * unchanged ones would undo another organiser's rename at the next save. The roster is the new one.
 */
export function formAfter(typed: TeamForm, before: Team, now: Team): TeamForm {
  const meant = fieldsOf(before, typed);
  const next = formOf(now, null);
  const kept = (field: keyof typeof meant) =>
    meant[field] === before[field] ? next[field] : typed[field];
  return {
    name: kept('name'),
    size: kept('size'),
    color: kept('color'),
    seed: kept('seed'),
    members: now.members,
  };
}

/** Who holds which seat, who is a Reserve, who is captain: in no order. */
const rosterKey = (members: readonly TeamMemberWire[]) =>
  members
    .map((m) => `${m.position ?? 'reserve'}:${m.personId}:${m.captain ? 'captain' : ''}`)
    .sort()
    .join('|');

/**
 * Whether the save must send the members write: the size, the seats, the Reserves or the captain
 * differ from the roster as the dialog loaded it. Never compared with the list as it is now: the
 * list is read again while the dialog is open, and an untouched roster must not overwrite another
 * organiser's (call 19). A blank size keeps the stored one.
 */
export function membersChanged(loaded: Team, form: TeamForm): boolean {
  const size = numberOrNull(form.size);
  if (size != null && size !== loaded.size) return true;
  return rosterKey(loaded.members) !== rosterKey(form.members);
}

/**
 * The members write's body: the size typed (blank keeps the loaded one), the roster edited, and the
 * one loaded (`expected`): the server refuses the save when the team is not that one any more.
 */
export function membersBody(loaded: Team, form: TeamForm): Record<string, unknown> {
  const seats = form.members.flatMap((m) =>
    m.position === null ? [] : [{ position: m.position, personId: m.personId }],
  );
  return {
    size: fieldsOf(loaded, form).size,
    seats: seats.sort((a, b) => a.position - b.position),
    reserves: form.members.filter((m) => m.position === null).map((m) => m.personId),
    captainPersonId: form.members.find((m) => m.captain)?.personId ?? null,
    expected: {
      size: loaded.size,
      members: loaded.members.map(({ personId, position, captain }) => ({
        personId,
        position,
        captain,
      })),
    },
  };
}

/** The size the seats are numbered by: the size typed, from 1 to 10, else `fallback`. */
export function seatSize(size: string, fallback: number): number {
  const typed = Number(size);
  return size && Number.isInteger(typed) && typed >= 1 && typed <= 10 ? typed : fallback;
}

/**
 * How many seats the dialog shows: the team's, and up to a seat above it still named. The server
 * refuses the smaller size while that seat is named (ruling 1115), so the seat stays in sight.
 */
export function shownSeats(form: TeamForm, size: number): number {
  return Math.max(size, ...form.members.map((m) => m.position ?? 0));
}

/**
 * Rule 8 cannot see this place's Fighter (call 9, ADR-016): a seat of the team with nobody named
 * on it, or a member with no MyClash profile. An empty seat above the size is no seat of the team.
 * The server's `uncheckedTeam` (`apps/api/src/modules/teams/team-roster-read.ts`), for a form
 * not saved yet, place by place: the one owner of this rule on the screen.
 */
export function placeUnprotected(member: TeamMemberWire | undefined, aboveSize: boolean): boolean {
  return member ? !member.checked : !aboveSize;
}

/** Whether the form as edited holds a place rule 8 cannot see: a seat (by `size`) or a Reserve. */
export function formUnprotected(form: TeamForm, size: number): boolean {
  const seats = Array.from({ length: shownSeats(form, size) }, (_, i) => i + 1);
  const holder = (n: number) => form.members.find((m) => m.position === n);
  return (
    seats.some((n) => placeUnprotected(holder(n), n > size)) ||
    form.members.some((m) => m.position === null && placeUnprotected(m, false))
  );
}

/** Whether one more Reserve fits beside `size` seats (ruling 1115). */
export function reserveFits(form: TeamForm, size: number): boolean {
  return size + form.members.filter((m) => m.position === null).length < MEMBERS_CAP;
}

/**
 * `person` named on seat `position`, or as a Reserve (null). Their profile says if rule 8 sees
 * them: a profile the list did not carry reads as none, so the mark fails visible.
 */
export function withMember(form: TeamForm, person: EventPerson, position: number | null): TeamForm {
  const member: TeamMemberWire = {
    personId: person.id,
    name: personName(person),
    position,
    captain: false,
    checked: Boolean(person.globalPersonId),
  };
  return { ...form, members: [...form.members, member] };
}

/** The form without the member `personId`: their seat is empty, their captain mark gone. */
export function withoutMember(form: TeamForm, personId: string): TeamForm {
  return { ...form, members: form.members.filter((m) => m.personId !== personId) };
}

/** The form with `personId` as the one captain; null for none (call 6). */
export function withCaptain(form: TeamForm, personId: string | null): TeamForm {
  return {
    ...form,
    members: form.members.map((m) => ({ ...m, captain: m.personId === personId })),
  };
}

/** A Person the picker offers, and the other team of the Tournament they are on (null for none). */
export interface MemberCandidate {
  person: EventPerson;
  team: string | null;
}

/**
 * The Event's people the picker offers for `query` (call 16): never a member of this team as
 * edited; a member of another team of the Tournament (`teams`, the list as now) with that team's
 * name, which the screen does not let the organiser pick (the server refuses it too).
 */
export function memberCandidates(
  people: readonly EventPerson[],
  form: TeamForm,
  teams: readonly Team[],
  teamId: string,
  query: string,
): MemberCandidate[] {
  const elsewhere = new Map(
    teams
      .filter((team) => team.id !== teamId)
      .flatMap((team) => team.members.map((m) => [m.personId, team.name] as const)),
  );
  const onTeam = new Set(form.members.map((m) => m.personId));
  return rosterAddCandidates(people, onTeam, query).map((person) => ({
    person,
    team: elsewhere.get(person.id) ?? null,
  }));
}

const objectOrNull = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/**
 * A team Tournament of the Event's list (`GET /events/:id/tournaments`, every column), or null for
 * another. Its series of duels is its stored rules' (`ruleset_config.matchFormat.teamDuels`, whole:
 * the server's merge completes it); null when absent or not whole (`teamDuelsOf`). Its team rules
 * through their one reader (`teamRulesOf`), and its weapon: "Refresh ratings" needs a rating rule
 * and a weapon (Call 7). Its weapon labels through their one reader (`seatWeaponsOf`, slice 7c),
 * and its Armoury through its own (`armouryOf`).
 */
export function teamTournamentOf(row: Record<string, unknown>): TeamTournament | null {
  if (row['entrant_kind'] !== 'team') return null;
  const format = objectOrNull(objectOrNull(row['ruleset_config'])?.['matchFormat']);
  const weapon = row['weapon'];
  return {
    id: String(row['id']),
    name: String(row['name'] ?? ''),
    color: typeof row['color'] === 'string' ? row['color'] : null,
    teamDefaultSize: typeof row['team_default_size'] === 'number' ? row['team_default_size'] : null,
    teamDuels: teamDuelsOf(format?.['teamDuels']),
    teamRules: teamRulesOf(row['team_rules']),
    weapon: typeof weapon === 'string' && weapon !== '' ? weapon : null,
    seatWeapons: seatWeaponsOf(row['seat_weapons']),
    armoury: armouryOf(row['armoury']),
  };
}
