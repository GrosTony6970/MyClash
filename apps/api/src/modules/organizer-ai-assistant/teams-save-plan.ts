/**
 * teams-save-plan.ts — each team as it will be, from what is asked and the teams as they are (slice S9;
 * rulings 1080.3, 1080.4, 1080.5). Pure: it reads nothing. Changes come in, the whole team goes out: whoever
 * is not named keeps their place. It never decides where somebody goes: a seat holder whose seat is taken,
 * and who is named nowhere else in that team, is a question for the organiser.
 *
 * Every problem of the list is said, not the first one. `unsure`: a name of the list was not found, so what
 * depends on who leaves is not asked: the person not found may be the answer.
 */
import type { TeamWire } from '@myclash/types/team-view';
import { personWords, shownName, shownOf } from '../persons/person-by-name';
import { isOverCap, MOST_MEMBERS, withNameTaken } from '../teams/team-rosters.list-checks';
import type { TeamAsk } from './teams-save-draft';
import type { TeamsGround } from './teams-save-ground';
import { calledInList, TEAM_FAULTS as SAY, teamCalled } from './teams-save-words';

/** A person's place on a team: a seat number, or null for a Reserve. */
type Place = number | null;

export interface TeamPlan {
  ask: TeamAsk;
  /** Null: a team to make. */
  stored: TeamWire | null;
  /** What the refusals call it (`calledInList`). */
  called: string;
  /** Its name after the draft. */
  name: string;
  size: number;
  /** Everybody on it after the draft, by person. */
  places: ReadonlyMap<string, Place>;
  captain: string | null;
  /** Its people, their places, its Captain or its size change. */
  savesRoster: boolean;
}

type Said = (personId: string) => string;

/** Where the ask puts each person of it, and what is wrong with that. `false`: off the team. */
function placed(ask: TeamAsk, team: string, say: Said) {
  const all: [string, Place | false][] = [
    // A new team's only: of one there is, `people` is refused, and moves nobody.
    ...(ask.teamId === null ? ask.people : []).map((id, at): [string, Place] => [id, at + 1]),
    ...ask.seats.map(({ seat, personId }): [string, Place] => [personId, seat]),
    ...ask.reservesAdd.map((id): [string, Place] => [id, null]),
    ...ask.remove.map((id): [string, false] => [id, false]),
    // A Reserve given a seat leaves the Reserves, and one off the team is off it: said twice, it is one thing.
    ...ask.reservesRemove
      .filter((id) => !ask.remove.includes(id) && !ask.seats.some((one) => one.personId === id))
      .map((id): [string, false] => [id, false]),
  ];
  const twice = all.filter(([id], at) => all.findIndex(([one]) => one === id) !== at);
  const seats = ask.seats.map(({ seat }) => seat);
  const seatsTwice = seats.filter((seat, at) => seats.indexOf(seat) !== at);
  return {
    placed: new Map(all),
    faults: [
      ...[...new Set(twice.map(([id]) => id))].map((id) => SAY.twoPlaces(team, say(id))),
      ...[...new Set(seatsTwice)].map((seat) => SAY.seatTwice(team, seat)),
    ],
  };
}

const membersOf = (stored: TeamWire | null) => stored?.members ?? [];

/** What only a new team takes, and what only a stored one does. */
function kindFaults(ask: TeamAsk, team: string, size: number): string[] {
  if (ask.teamId !== null) return ask.people.length > 0 ? [SAY.peopleForNew(team)] : [];
  const leaves = [...ask.remove, ...ask.reservesRemove].length > 0 || ask.newName !== undefined;
  const nobody = [ask.people, ask.seats, ask.reservesAdd].every((list) => list.length === 0);
  return [
    ...(leaves ? [SAY.onlyStored(team)] : []),
    ...(ask.people.length > 0 && ask.seats.length > 0 ? [SAY.peopleOrSeats(team)] : []),
    ...(ask.people.length > size ? [SAY.tooManyPeople(team, ask.people.length, size)] : []),
    ...(ask.accept.length > 0 && nobody ? [SAY.acceptNobody(team)] : []),
  ];
}

/** Whoever the ask takes off the team is on it. */
function leaveFaults(ask: TeamAsk, stored: TeamWire | null, team: string, say: Said): string[] {
  if (!stored) return [];
  const placeOf = new Map(stored.members.map((one) => [one.personId, one.position]));
  return [
    ...ask.remove.filter((id) => !placeOf.has(id)).map((id) => SAY.notOnTeam(team, say(id))),
    ...ask.reservesRemove
      .filter((id) => placeOf.get(id) !== null && !ask.remove.includes(id))
      .map((id) => SAY.noReserve(team, say(id))),
  ];
}

/** Everybody on the team after the ask, and the seat holders it displaces without a word of them. */
function placesAfter(
  stored: TeamWire | null,
  asked: ReadonlyMap<string, Place | false>,
  size: number,
) {
  const taken = new Set([...asked.values()].filter((place) => typeof place === 'number'));
  const kept = membersOf(stored).filter(({ personId }) => !asked.has(personId));
  const displaced = kept.filter(
    ({ position }) => position !== null && (taken.has(position) || position > size),
  );
  const places = new Map<string, Place>([
    ...kept.map(({ personId, position }): [string, Place] => [personId, position]),
    ...[...asked].filter((one): one is [string, Place] => one[1] !== false),
  ]);
  return { places, displaced };
}

/** The Captain after the ask: the one asked, or the one of now while they are on the team. */
function captainAfter(
  ask: TeamAsk,
  stored: TeamWire | null,
  places: ReadonlyMap<string, Place>,
): string | null {
  if (ask.captain !== undefined) return ask.captain;
  const now = membersOf(stored).find(({ captain }) => captain)?.personId;
  return now !== undefined && places.has(now) ? now : null;
}

function rosterChanges(
  stored: TeamWire | null,
  { size, places, captain }: Pick<TeamPlan, 'size' | 'places' | 'captain'>,
): boolean {
  if (!stored) return places.size > 0;
  return (
    size !== stored.size ||
    places.size !== stored.members.length ||
    stored.members.some(
      (one) =>
        places.get(one.personId) !== one.position ||
        one.captain !== (captain === one.personId) ||
        !places.has(one.personId),
    )
  );
}

/** Does a part of the team change beside its people? */
const partsChange = ({ ask, stored, name }: TeamPlan): boolean =>
  stored === null ||
  name !== stored.name ||
  (ask.color !== undefined && ask.color !== stored.color) ||
  (ask.seed !== undefined && ask.seed !== stored.seed);

/** One team as it will be, with every problem of it by itself. */
function planOf(
  ground: TeamsGround,
  { ask, stored, called: team }: Pick<TeamPlan, 'ask' | 'stored' | 'called'>,
  say: Said,
  unsure: boolean,
): { plan: TeamPlan; faults: string[] } {
  const size = ask.size ?? stored?.size ?? ground.tournament.defaultSize;
  const name = ask.newName ?? stored?.name ?? ask.name;
  // With no size nothing of its seats can be asked: it is the one problem said of them.
  const seats = size ?? MOST_MEMBERS;
  const asked = placed(ask, team, say);
  const { places, displaced } = placesAfter(stored, asked.placed, seats);
  const captain = captainAfter(ask, stored, places);
  const reserves = [...places.values()].filter((place) => place === null).length;
  const above = ask.seats.filter(({ seat }) => seat > seats).map(({ seat }) => seat);
  const plan = {
    ask,
    stored,
    called: team,
    name,
    size: seats,
    places,
    captain,
    savesRoster: false,
  };
  plan.savesRoster = rosterChanges(stored, plan);
  const faults = [
    ...(shownName(name) ? [] : [SAY.nameHidden()]),
    ...(size === null ? [SAY.noSize(team)] : []),
    ...kindFaults(ask, team, seats),
    ...asked.faults,
    ...[...new Set(above)].map((seat) => SAY.seatAboveSize(team, seat, seats)),
    ...leaveFaults(ask, stored, team, say),
    ...(unsure
      ? []
      : displaced.map(({ personId, position }) => SAY.displaced(team, say(personId), position!))),
    ...(size !== null && seats + reserves > MOST_MEMBERS
      ? [SAY.tooManyMembers(team, seats, reserves)]
      : []),
    ...(captain !== null && !places.has(captain) ? [SAY.captainNotOn(team, say(captain))] : []),
  ];
  const still = !plan.savesRoster && !partsChange(plan) && ask.accept.length === 0;
  return {
    plan,
    faults: faults.length === 0 && still && !unsure ? [SAY.nothing(team)] : faults,
  };
}

/** Each person has one team: once in the list, and on no other team of the Tournament after it. */
function oneTeamFaults(plans: readonly TeamPlan[], ground: TeamsGround, say: Said): string[] {
  const inList = new Map(plans.flatMap((plan) => (plan.stored ? [[plan.stored.id, plan]] : [])));
  const comes = (plan: TeamPlan, id: string) =>
    !membersOf(plan.stored).some(({ personId }) => personId === id);
  const newcomers = plans.flatMap((plan) =>
    [...plan.places.keys()].filter((id) => comes(plan, id)).map((id) => ({ id, plan })),
  );
  const faults = newcomers.flatMap(({ id, plan }) => {
    const twin = newcomers.find((one) => one.id === id && one.plan !== plan);
    if (twin)
      return [
        SAY.twoTeams(
          say(id),
          [plan, twin.plan]
            .map(({ called }) => called)
            .sort()
            .join(', '),
        ),
      ];
    const other = ground.teams.find(
      (team) =>
        team.id !== plan.stored?.id &&
        team.members.some(({ personId }) => personId === id) &&
        (inList.get(team.id)?.places.has(id) ?? true),
    );
    if (!other) return [];
    const where =
      inList.get(other.id)?.called ?? shownName(other.name) ?? 'a team whose name cannot be shown';
    return [SAY.elsewhere(say(id), teamCalled(where, other.outStatus))];
  });
  return [...new Set(faults)];
}

/** The names and the number of teams, on the list as a whole. */
function listFaults(plans: readonly TeamPlan[], { teams, tournament }: TeamsGround): string[] {
  const inList = new Set(plans.map(({ stored }) => stored?.id));
  const others = teams.filter(({ id }) => !inList.has(id)).map(({ name }) => name);
  const added = plans.filter(({ stored }) => stored === null).length;
  const inCount = teams.filter(({ outStatus }) => outStatus === null).length;
  return [
    ...withNameTaken(plans, others).map(({ stored, called, name }) => {
      const shown = shownName(name) ?? 'you gave';
      return stored ? SAY.nameTaken(called, shown) : SAY.newNameTaken(shown);
    }),
    ...(isOverCap(inCount, added, tournament.cap)
      ? [SAY.overCap(inCount, added, tournament.cap!)]
      : []),
  ];
}

/**
 * Every team of the list as it will be, and every problem of the list. Null when a team of it is no team of
 * the Tournament any more.
 */
export function planTeams(
  ground: TeamsGround,
  asks: readonly TeamAsk[],
  unsure = false,
): { plans: TeamPlan[]; faults: string[] } | null {
  const say: Said = (id) => {
    const person = shownOf(ground.roster, id);
    return person ? personWords(person) : 'somebody MyClash cannot name here';
  };
  const stored = asks.map(({ teamId }) => ground.teams.find(({ id }) => id === teamId) ?? null);
  if (asks.some(({ teamId }, at) => teamId !== null && stored[at] === null)) return null;
  const called = calledInList(
    asks.map(({ teamId, name, newName }, at) => ({
      isNew: teamId === null,
      name: stored[at]?.name ?? name,
      newName,
    })),
  );
  const all = asks.map((ask, at) =>
    planOf(ground, { ask, stored: stored[at]!, called: called[at]! }, say, unsure),
  );
  const plans = all.map(({ plan }) => plan);
  return {
    plans,
    faults: [
      ...all.flatMap(({ faults }) => faults),
      ...(unsure ? [] : oneTeamFaults(plans, ground, say)),
      ...listFaults(plans, ground),
    ],
  };
}
