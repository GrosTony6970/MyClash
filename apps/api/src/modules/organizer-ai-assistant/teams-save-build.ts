/**
 * teams-save-build.ts — a planned team as Claude's draft of teams stores it (slice S9, ruling 1080.4): what
 * changes, person by person, and the whole team after it. Pure.
 */
import { shownFindingOf, type ShownFinding, type TeamRuleFinding } from '@myclash/types/team-rules';
import { shownOf } from '../persons/person-by-name';
import { uncheckedTeam } from '../teams/team-roster-read';
import type { CheckedTeam } from '../teams/team-rosters.types';
import type { DraftTeam, DraftTeamRule } from './teams-save-draft';
import type { TeamsGround } from './teams-save-ground';
import type { TeamPlan } from './teams-save-plan';

/** A person as the draft stores them: no name when it cannot be shown. */
export const personOf = ({ roster }: TeamsGround, personId: string) => ({
  personId,
  ...(shownOf(roster, personId) ?? {}),
});

export const seatsOf = ({ places }: TeamPlan) =>
  [...places]
    .flatMap(([personId, position]) => (position === null ? [] : [{ position, personId }]))
    .sort((a, b) => a.position - b.position);
export const reservesOf = ({ places }: TeamPlan) =>
  [...places].filter(([, place]) => place === null).map(([personId]) => personId);

/** A finding as the draft stores it, each person it names by name; the women rule names nobody. */
export function ruleOf(ground: TeamsGround, found: TeamRuleFinding, now: boolean): DraftTeamRule {
  const { kind, status, numbers, reason, accepted } = found;
  return {
    kind,
    status: status as DraftTeamRule['status'],
    numbers,
    reason,
    people: shownFindingOf(found).personIds.map((id) => personOf(ground, id)),
    accepted: now ? 'now' : accepted ? 'before' : null,
  };
}

const changed = <T>(before: T, after: T | undefined) =>
  after === undefined || after === before ? undefined : { before, after };

/** Who comes, who goes and who moves, by place and name; the same order at the tool and at Apply. */
function peopleChanges(ground: TeamsGround, { stored, places, captain }: TeamPlan) {
  const before = stored?.members ?? [];
  const had = new Map(before.map(({ personId, position }) => [personId, position]));
  const captainBefore = before.find((one) => one.captain)?.personId ?? null;
  const sorted = [...places].sort(([a, x], [b, y]) => (x ?? 11) - (y ?? 11) || (a < b ? -1 : 1));
  const named = (id: string | null) => (id === null ? null : personOf(ground, id));
  return {
    joins: sorted
      .filter(([id]) => !had.has(id))
      .map(([id, seat]) => ({ ...personOf(ground, id), seat })),
    leaves: before
      .filter(({ personId }) => !places.has(personId))
      .map(({ personId, position }) => ({ ...personOf(ground, personId), seat: position })),
    moves: sorted
      .filter(([id, to]) => had.has(id) && had.get(id) !== to)
      .map(([id, to]) => ({ ...personOf(ground, id), from: had.get(id)!, to })),
    ...(captainBefore !== captain && {
      captainChange: { before: named(captainBefore), after: named(captain) },
    }),
  };
}

/** The name, the colour, the seed and the number of seats, each only when it changes. */
function partChanges({ ask, stored, name, size }: TeamPlan) {
  const color = changed(stored?.color ?? null, ask.color);
  const seed = changed(stored?.seed ?? null, ask.seed);
  return {
    ...(stored && name !== stored.name && { newName: name }),
    ...(color && { color }),
    ...(seed && { seed }),
    ...(stored && stored.size !== size && { sizeBefore: stored.size }),
  };
}

/** The team after the draft: each seat with its weapon, the empty ones too, the Reserves, the Captain. */
function teamAfter(ground: TeamsGround, plan: TeamPlan) {
  const { size, captain } = plan;
  const holders = new Map(seatsOf(plan).map(({ position, personId }) => [position, personId]));
  return {
    size,
    seats: Array.from({ length: size }, (_, at) => {
      const holder = holders.get(at + 1);
      const weapon = ground.tournament.seatWeapons[at] ?? null;
      return { seat: at + 1, weapon, person: holder ? personOf(ground, holder) : null };
    }),
    reserves: reservesOf(plan)
      .sort()
      .map((id) => personOf(ground, id)),
    captain: captain === null ? null : personOf(ground, captain),
  };
}

/** The roster it has now, which the save must still find. */
const readRoster = ({ stored }: TeamPlan): DraftTeam['expected'] =>
  stored && {
    size: stored.size,
    members: stored.members.map(({ personId, position, captain }) => ({
      personId,
      position,
      captain,
    })),
  };

/** One team as the draft stores it; `accepts`: the findings its yes accepts. */
export function draftTeam(
  ground: TeamsGround,
  plan: TeamPlan,
  checked: CheckedTeam,
  accepts: readonly ShownFinding[],
): DraftTeam {
  const { ask, stored, name, size, places, savesRoster } = plan;
  const { withoutProfile, drawn } = ground;
  const people = peopleChanges(ground, plan);
  // The roster judged; that of a team whose people stay as they are is the one the Teams tab shows.
  const findings = (savesRoster ? checked.composition : stored?.composition)?.findings ?? [];
  const isNow = ({ kind }: TeamRuleFinding) => accepts.some((one) => one.kind === kind);
  return {
    ask,
    name: stored?.name ?? name,
    out: stored?.outStatus ?? null,
    ...partChanges(plan),
    ...people,
    ...teamAfter(ground, plan),
    savesRoster,
    expected: readRoster(plan),
    rules: findings
      .filter(({ status }) => status !== 'meets')
      .map((found) => ruleOf(ground, found, isNow(found))),
    unchecked: uncheckedTeam({
      size,
      members: [...places].map(([personId, position]) => ({
        position,
        globalPersonId: withoutProfile.has(personId) ? null : personId,
      })),
    }),
    ratingsNotRead: checked.ratingsNotRead,
    inNoPool: stored === null && drawn,
    // A move writes the member anew, as an arrival does: their duties are looked at again (0311).
    mayMoveReferees: stored !== null && drawn && people.joins.length + people.moves.length > 0,
  };
}
