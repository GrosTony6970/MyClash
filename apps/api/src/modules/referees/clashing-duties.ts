/**
 * Which referee duties a person loses when her name enters a bout (ADR-016, 2026-12-13).
 *
 * Only a fight takes a duty away: she fights in the bout she referees, in the Pool whose whole crew
 * she is on, or anywhere at that time. Every other problem (no rest, outside her hours, a Workshop,
 * two duties at once) stays and shows on the board, as after any change that is not an assignment.
 * And only a bout her name JUST entered counts: the organiser may have accepted an older clash.
 *
 * The verdict is the one checker's; this reads it. It never goes by the level: a crew of a whole
 * Pool its member fights in is Discouraged there, not Impossible.
 *
 * Pure: no I/O.
 */
import type {
  RefereeTarget,
  RefereeVerdict,
  StoredRefereeReason,
} from '@myclash/rulesets/scheduling/referee-checker';

/** A Global Person, and the bouts her name just entered. */
export interface Arrival {
  personId: string;
  matchIds: ReadonlySet<string>;
}

/** One existing duty: the rows it is stored in, what it covers, the checker's verdict on it. */
export interface JudgedDuty {
  rowIds: string[];
  personId: string;
  /** The unit's data name (`unitLabel`): what a confirm over "own Pool" stores. */
  label: string;
  target: RefereeTarget;
  verdict: RefereeVerdict;
  stored: readonly StoredRefereeReason[];
  /** 'waiting': every live bout it covers is `scheduled`. 'over': all are completed or voided. */
  progress: 'waiting' | 'started' | 'over';
}

export type ClashCause = 'fights-in-it' | 'fights-then';

export interface ClashingDuty extends JudgedDuty {
  cause: ClashCause;
}

/** The organiser put her on her own Pool and confirmed it, for this Pool. */
const ownPoolConfirmed = (duty: JudgedDuty) =>
  duty.stored.some((reason) => reason.code === 'own_pool' && reason.label === duty.label);

function causeOf(duty: JudgedDuty, entered: ReadonlySet<string>): ClashCause | null {
  const fightsInIt = duty.target.matchIds.some((id) => entered.has(id));
  if (fightsInIt && (duty.target.scope === 'match' || !ownPoolConfirmed(duty))) {
    return 'fights-in-it';
  }
  const fightsThen = duty.verdict.reasons.some(
    (reason) =>
      reason.code === 'fights_overlap' && reason.against !== null && entered.has(reason.against.id),
  );
  return fightsThen ? 'fights-then' : null;
}

/** The duties to act on, a started one included: the caller leaves it in place and says so. */
export function clashingDuties(
  duties: readonly JudgedDuty[],
  arrivals: readonly Arrival[],
): ClashingDuty[] {
  return duties.flatMap((duty) => {
    const arrival = arrivals.find((a) => a.personId === duty.personId);
    if (!arrival || duty.progress === 'over') return [];
    const cause = causeOf(duty, arrival.matchIds);
    return cause === null ? [] : [{ ...duty, cause }];
  });
}
