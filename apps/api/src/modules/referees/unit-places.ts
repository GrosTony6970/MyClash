/**
 * unit-places.ts — who holds each place of a board unit, and on how many of its bouts (rulings 1064
 * and 1068).
 *
 * A duty is one row on a whole Pool or one row per bout, and a bout's crew is read role by role
 * (`winningAssignmentRows`). So a role may be held by one person on the whole unit, by two people who
 * share its bouts (Paul had the first three, Marc has the seven others), or by two who are both on
 * every bout (two assessors).
 *
 * A place holds people who are never on the same bout: Paul and Marc share one place, two assessors
 * take two. The last place of a role takes whoever is left, so nobody is ever hidden: a place that
 * accepts a director or an assessor shows both when no other place could. "Unassign" takes
 * off the place as it is shown, so it asks here too (`rowsOfPlace`), and so does an Assign that
 * replaces somebody who holds the place in another of its roles (`otherRolesHeld`).
 *
 * Pure: no I/O.
 */
import { winningAssignmentRows } from '../matches/resolve-match-referees';
import type { AssignmentBoardPool } from './assignment-board.service';
import { crewBouts, hasStarted, isToCome, progressOf, type Progress } from './crew-bouts';

/** One persisted duty of the unit, as the board reads it. */
export interface DutyRow {
  id: string;
  person_id: string;
  pool_id: string | null;
  match_id: string | null;
  role: string | null;
  status: string;
  auto_assigned: boolean;
}

export interface PlaceHolder {
  personId: string;
  /** In a place: the first of its roles she holds; her `rows` say the others. */
  role: string;
  /** Every row that puts her there; the first one names the duty. */
  rows: DutyRow[];
  /** The bouts of the unit she referees in this role. Empty on a unit with no bout yet. */
  matchIds: string[];
}

type Unit = Pick<AssignmentBoardPool, 'id' | 'kind' | 'matches'>;

/** The unit's bouts a crew stands on: a voided bout is no bout, unless there is no other. */
export function boutsOfUnit(unit: Unit): string[] {
  const live = unit.matches.filter((bout) => bout.status !== 'voided');
  return (live.length > 0 ? live : unit.matches).map((bout) => bout.id);
}

/** The unit's rows as `winningAssignmentRows` reads them. */
const scoped = (duties: readonly DutyRow[]) =>
  duties.map((duty) => ({
    scopeType: duty.pool_id ? 'pool' : 'match',
    matchId: duty.match_id,
    poolId: duty.pool_id,
    liceId: null,
    role: duty.role,
    duty,
  }));

/** One live bout, and who referees it: two people in one role are two, one person in two roles too. */
export interface BoutCrew {
  matchId: string;
  status: string;
  started: boolean;
  referees: Array<{ role: string; refereeId: string }>;
}

/** Who referees each live bout of the unit, role by role, a fought one included (ruling 1070). */
export function crewByBout(unit: Unit, duties: readonly DutyRow[]): BoutCrew[] {
  const rows = scoped(duties);
  const poolId = (unit.kind ?? 'pool') === 'pool' ? unit.id : null;
  return unit.matches
    .filter((bout) => bout.status !== 'voided')
    .map((bout) => {
      const crew = new Map<string, BoutCrew['referees'][number]>();
      for (const { duty } of winningAssignmentRows(rows, {
        matchId: bout.id,
        poolId,
        liceId: null,
      })) {
        if (!duty.role) continue;
        crew.set(`${duty.role}\x00${duty.person_id}`, {
          role: duty.role,
          refereeId: duty.person_id,
        });
      }
      return {
        matchId: bout.id,
        status: bout.status ?? 'scheduled',
        started: hasStarted(bout),
        referees: [...crew.values()],
      };
    });
}

/** Who holds which role on the unit, most bouts first. `duties` are the unit's own rows. */
export function holdersOf(unit: Unit, duties: readonly DutyRow[]): PlaceHolder[] {
  const rows = scoped(duties);
  const holders = new Map<string, PlaceHolder>();
  const add = ({ duty }: { duty: DutyRow }, matchId: string | null) => {
    if (!duty.role) return;
    const key = `${duty.role}\x00${duty.person_id}`;
    const holder = holders.get(key) ?? {
      personId: duty.person_id,
      role: duty.role,
      rows: [],
      matchIds: [],
    };
    if (!holder.rows.includes(duty)) holder.rows.push(duty);
    if (matchId !== null && !holder.matchIds.includes(matchId)) holder.matchIds.push(matchId);
    holders.set(key, holder);
  };
  const bouts = boutsOfUnit(unit);
  const poolId = (unit.kind ?? 'pool') === 'pool' ? unit.id : null;
  if (bouts.length === 0) for (const row of rows) add(row, null);
  for (const matchId of bouts) {
    for (const row of winningAssignmentRows(rows, { matchId, poolId, liceId: null })) {
      add(row, matchId);
    }
  }
  return [...holders.values()].sort(mostBoutsFirst);
}

/** Where a duty stands, and whether a bout of it is still to come: the last bout may be running. */
export interface DutyStanding {
  progress: Progress;
  toCome: boolean;
}

/**
 * Where the duty each row is of stands, by row id: on the bouts its person holds in its role, never on
 * one somebody else took. A duty that holds no bout waits.
 */
export function standingByRow(unit: Unit, duties: readonly DutyRow[]): Map<string, DutyStanding> {
  const holders = holdersOf(unit, duties);
  return new Map(
    duties.map((duty) => {
      const holder = holders.find((h) => h.personId === duty.person_id && h.role === duty.role);
      const held = unit.matches.filter((bout) => holder?.matchIds.includes(bout.id));
      return [duty.id, { progress: progressOf(held), toCome: isToCome(held) }];
    }),
  );
}

const mostBoutsFirst = (a: PlaceHolder, b: PlaceHolder): number =>
  b.matchIds.length - a.matchIds.length ||
  (a.personId === b.personId ? 0 : a.personId < b.personId ? -1 : 1) ||
  (a.role < b.role ? -1 : 1);

const sharesABout = (place: readonly PlaceHolder[], next: PlaceHolder): boolean =>
  // On a unit with no bout yet everybody is on the whole of it.
  next.matchIds.length === 0 ||
  place.some((holder) => holder.matchIds.some((id) => next.matchIds.includes(id)));

/** Somebody in two roles of one place is one holder of it: her rows and her bouts together. */
function oneByPerson(place: readonly PlaceHolder[]): PlaceHolder[] {
  const people = new Map<string, PlaceHolder>();
  for (const holder of place) {
    const seen = people.get(holder.personId);
    people.set(
      holder.personId,
      seen
        ? {
            ...seen,
            rows: [...seen.rows, ...holder.rows],
            matchIds: [...new Set([...seen.matchIds, ...holder.matchIds])],
          }
        : holder,
    );
  }
  return [...people.values()].sort(mostBoutsFirst);
}

/**
 * The people of each place, by slot index: for each slot, the first role it allows that still has
 * somebody, and any other role it allows that no later slot does. A role no slot allows is in no
 * place.
 */
export function placesOf(
  unit: Unit,
  slots: readonly { index: number; allowedSkillIds: readonly string[] }[],
  duties: readonly DutyRow[],
): Map<number, PlaceHolder[]> {
  let left = holdersOf(unit, duties);
  return new Map(
    slots.map((slot, at) => {
      const first = slot.allowedSkillIds.find((id) => left.some((holder) => holder.role === id));
      const place: PlaceHolder[] = [];
      for (const role of slot.allowedSkillIds) {
        const isLast = !slots.slice(at + 1).some((next) => next.allowedSkillIds.includes(role));
        if (role !== first && !isLast) continue;
        for (const holder of left.filter((h) => h.role === role)) {
          if (isLast || place.length === 0 || !sharesABout(place, holder)) place.push(holder);
        }
      }
      left = left.filter((holder) => !place.includes(holder));
      return [slot.index, oneByPerson(place)];
    }),
  );
}

/** Whom an Assign on the place at `slotIndex` meets in the unit's OTHER places. */
export interface OtherPlaces {
  /**
   * Whether `personId` already referees one of these bouts in `role`, in another place: she cannot
   * take this one there. Two assessors are two people on a bout: the write would move her rows from
   * her place to this one, and hers, or this one, would be empty. No bout asked is a unit with none
   * yet, whose crew stands on the whole of it.
   */
  has: (personId: string, role: string, matchIds: readonly string[]) => boolean;
  /**
   * Who leaves another place too when somebody takes THIS one, by the role that is taken: the write
   * takes that role from the people it replaces on every bout asked, whichever place showed them.
   */
  alsoLeave: Array<{ personId: string; role: string; slotIndex: number }>;
}

export function otherPlacesOf(
  unit: Unit,
  slots: readonly { index: number; allowedSkillIds: readonly string[] }[],
  duties: readonly DutyRow[],
  slotIndex: number,
): OtherPlaces {
  const places = placesOf(unit, slots, duties);
  const others = [...places].flatMap(([index, place]) =>
    index === slotIndex
      ? []
      : place.flatMap(({ personId, rows }) =>
          [...new Set(rows.map((row) => row.role))].map((role) => ({ index, personId, role })),
        ),
  );
  const crews = crewByBout(unit, duties);
  const has: OtherPlaces['has'] = (personId, role, matchIds) =>
    others.some((other) => other.personId === personId && other.role === role) &&
    (matchIds.length === 0 ||
      crews.some(
        ({ matchId, referees }) =>
          matchIds.includes(matchId) &&
          referees.some((r) => r.refereeId === personId && r.role === role),
      ));
  const allowed = slots.find((slot) => slot.index === slotIndex)?.allowedSkillIds ?? [];
  const asked = crewBouts(unit, new Set()).free;
  const alsoLeave = (places.get(slotIndex) ?? []).flatMap(({ personId }) =>
    others.flatMap(({ index, personId: other, role }) =>
      other === personId && role && allowed.includes(role) && has(personId, role, asked)
        ? [{ personId, role, slotIndex: index }]
        : [],
    ),
  );
  return { has, alsoLeave };
}

/** The bouts of the unit nobody holds in this place, those that still wait only. */
function emptyBoutsOf(
  unit: Pick<AssignmentBoardPool, 'id' | 'kind' | 'matches'>,
  place: readonly PlaceHolder[],
): string[] {
  const held = new Set(place.flatMap((holder) => holder.matchIds));
  return crewBouts(unit, new Set()).free.filter((id) => !held.has(id));
}

/** How many places of the unit still need somebody: nobody is there, or nobody on a bout that waits. */
export const emptyPlacesOf = (
  unit: Unit,
  slots: readonly { index: number; allowedSkillIds: readonly string[] }[],
  duties: readonly DutyRow[],
): number =>
  [...placesOf(unit, slots, duties).values()].filter(
    (place) => place.length === 0 || emptyBoutsOf(unit, place).length > 0,
  ).length;

/**
 * The bouts an Assign may fill beside whoever is there: Marc holds seven of ten, the three others are
 * empty. Then Assign asks which bouts (ruling 1072). None when the place is empty or complete, when
 * every empty bout has started, or when nobody holds a bout that still waits: there is one answer.
 */
export function boutsToFill(
  unit: Pick<AssignmentBoardPool, 'id' | 'kind' | 'matches'>,
  place: readonly PlaceHolder[],
): string[] {
  const empty = emptyBoutsOf(unit, place);
  return empty.length < crewBouts(unit, new Set()).free.length ? empty : [];
}

/**
 * The roles but `role` in which these people hold the place at `slotIndex`: when somebody takes the
 * place from them in `role`, they leave these too, or they stay booked and no place shows them.
 */
export function otherRolesHeld(
  unit: Unit,
  slots: readonly { index: number; allowedSkillIds: readonly string[] }[],
  duties: readonly DutyRow[],
  asked: { slotIndex: number; role: string; people: readonly string[] },
): string[] {
  const place = placesOf(unit, slots, duties).get(asked.slotIndex) ?? [];
  const held = place
    .filter((holder) => asked.people.includes(holder.personId))
    .flatMap((holder) => holder.rows.map((row) => row.role));
  return [...new Set(held)].filter((role): role is string => !!role && role !== asked.role).sort();
}

/**
 * Every row of the place that shows the row `rowId`: what "Unassign" takes off. A row in no place (a
 * role the unit's places do not have any more) goes with the others of its person in that role.
 */
export function rowsOfPlace(
  unit: Unit,
  slots: readonly { index: number; allowedSkillIds: readonly string[] }[],
  duties: readonly DutyRow[],
  rowId: string,
): string[] {
  const holds = (holder: PlaceHolder) => holder.rows.some((row) => row.id === rowId);
  const place = [...placesOf(unit, slots, duties).values()].find((people) => people.some(holds));
  const people = place ?? holdersOf(unit, duties).filter(holds);
  const ids = people.flatMap((holder) => holder.rows.map((row) => row.id));
  return ids.length > 0 ? ids : [rowId];
}
