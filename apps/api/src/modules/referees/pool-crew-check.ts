/**
 * pool-crew-check.ts — what setting several places of one Pool would do, asked before it is written
 * (slice S8, ruling 1063.5). Marie says "Marc is director of Pool 3, Anna takes the table": who comes, who
 * goes and from how many bouts, the bouts each of them is left out of because they fight there and who
 * keeps those, and the bouts where nobody is left.
 *
 * The places are written one after the other (`AssignmentBoardService.setPoolRole`), so each is asked on
 * the Pool as the ones before it leave it: `crewAfterWrite` is that write over the board's rows, as
 * `write_referee_role` (0336) makes it.
 *
 * A place may accept several roles: whoever holds it in any of them gives it up, on the bouts written.
 *
 * Pure: no I/O.
 */
import type { RefereeVerdict } from '@myclash/rulesets/scheduling/referee-checker';
import type { AssignmentBoardPool } from './assignment-board.service';
import type { CrewBouts } from './crew-bouts';
import { crewByBout, type BoutCrew, type DutyRow } from './unit-places';

/** One place of a Pool, by one role it accepts, and who takes it; null clears it. */
export interface PlaceAsked {
  role: string;
  personId: string | null;
}

/** What setting one place would do. The bouts are the Pool's live ones, by id. */
export interface PlaceCheck extends PlaceAsked {
  /** The checker's whole answer; null when the place is cleared. */
  verdict: RefereeVerdict | null;
  /** Whoever goes, with how many of the bouts written they had. */
  leaving: { personId: string; bouts: number }[];
  /** The bouts left out because the person fights them, each with who keeps the place there. */
  own: { matchId: string; keeps: string[] }[];
  /** The bouts where nobody holds the place once this is written. */
  nobodyOn: string[];
  /** Nobody comes and nobody goes. */
  unchanged: boolean;
}

export interface PoolCrewCheck {
  /** The referee board is locked (ADR-019): nothing is written before an unlock. */
  locked: boolean;
  /** A bout of the Pool has started: its referees change bout by bout, as on the Pools page. */
  started: boolean;
  /** A role is in two of its places: which of the two is meant cannot be said. */
  sharesARole: boolean;
  /** The roles asked that one place of it takes, two or more by place: only one of them can be set. */
  onePlace: string[][];
  /** Somebody who fights in the Pool cannot be checked (ruling 1126). */
  uncheckedFighters: boolean;
  /** How many live bouts the Pool has. */
  bouts: number;
  /** In the order asked. */
  places: PlaceCheck[];
}

type Unit = Pick<AssignmentBoardPool, 'id' | 'kind' | 'matches'>;

/** Who holds the place on one bout, in any of its `roles`. */
const holdersOn = (
  { referees }: Pick<BoutCrew, 'referees'>,
  roles: readonly string[],
): string[] => [
  ...new Set(referees.filter(({ role }) => roles.includes(role)).map((one) => one.refereeId)),
];

/** The board's row of a duty that is not written yet. */
const after = (
  person_id: string,
  role: string,
  on: { pool: string } | { match: string },
): DutyRow => {
  const pool_id = 'pool' in on ? on.pool : null;
  const match_id = 'match' in on ? on.match : null;
  const id = `after:${role}:${person_id}:${pool_id ?? match_id}`;
  return { id, person_id, pool_id, match_id, role, status: 'assigned', auto_assigned: false };
};

/**
 * The Pool's duties once one place is written. `duties`: those of the Pool. The other places' are as they
 * were; this one's are read bout by bout, so whoever keeps a bout holds a row on it, and a person on every
 * bout of the Pool one row on the whole of it.
 */
export function crewAfterWrite(
  unit: Unit,
  duties: readonly DutyRow[],
  { role, personId }: PlaceAsked,
  roles: readonly string[],
  { free, own, started }: CrewBouts,
): DutyRow[] {
  const others = duties.filter((duty) => !duty.role || !roles.includes(duty.role));
  const kept = crewByBout(unit, duties)
    .filter(({ matchId }) => !free.includes(matchId))
    .flatMap(({ matchId, referees }) =>
      referees
        .filter((one) => roles.includes(one.role))
        .map((one) => after(one.refereeId, one.role, { match: matchId })),
    );
  if (personId === null) return [...others, ...kept];
  const isWhole = own.length + started.length === 0;
  const written = isWhole
    ? [after(personId, role, { pool: unit.id })]
    : free.map((match) => after(personId, role, { match }));
  return [...others, ...kept, ...written];
}

/** What the write of one place changes, beside the checker's verdict. */
export function placeChange(
  unit: Unit,
  duties: readonly DutyRow[],
  asked: PlaceAsked,
  roles: readonly string[],
  bouts: CrewBouts,
): Omit<PlaceCheck, 'verdict'> {
  const { role, personId } = asked;
  const before = crewByBout(unit, duties);
  const next = crewByBout(unit, crewAfterWrite(unit, duties, asked, roles, bouts));
  // A Pool with no bout yet has its crew on the whole of it, and nobody holds a bout.
  const written =
    before.length > 0
      ? before.filter(({ matchId }) => bouts.free.includes(matchId))
      : [
          {
            referees: duties.map((duty) => ({ role: duty.role ?? '', refereeId: duty.person_id })),
          },
        ];
  const leaving = new Map<string, number>();
  for (const crew of written) {
    for (const holder of holdersOn(crew, roles)) {
      if (holder === personId) continue;
      leaving.set(holder, (leaving.get(holder) ?? 0) + (before.length > 0 ? 1 : 0));
    }
  }
  /** She holds it already, in this role, on every bout written. */
  const isThere = ({ referees }: Pick<BoutCrew, 'referees'>) =>
    personId === null || referees.some((one) => one.refereeId === personId && one.role === role);
  return {
    role,
    personId,
    leaving: [...leaving]
      .map(([id, count]) => ({ personId: id, bouts: count }))
      .sort((a, b) => b.bouts - a.bouts || (a.personId < b.personId ? -1 : 1)),
    own: bouts.own.map((matchId) => ({
      matchId,
      keeps: holdersOn(
        next.find((crew) => crew.matchId === matchId)!,
        roles,
      ).sort(),
    })),
    nobodyOn: next.filter((crew) => holdersOn(crew, roles).length === 0).map((one) => one.matchId),
    unchanged: leaving.size === 0 && written.length > 0 && written.every(isThere),
  };
}

/** The roles asked that belong to one place, for each place that is asked twice or more. */
export const rolesOfOnePlace = (
  slots: readonly { allowedSkillIds: readonly string[] }[],
  asked: readonly string[],
): string[][] =>
  slots
    .map(({ allowedSkillIds }) => asked.filter((role) => allowedSkillIds.includes(role)))
    .filter((roles) => roles.length > 1);

/** Whether two places of a Pool accept one role. */
export const sharesARole = (slots: readonly { allowedSkillIds: readonly string[] }[]): boolean => {
  const all = slots.flatMap(({ allowedSkillIds }) => allowedSkillIds);
  return new Set(all).size < all.length;
};
