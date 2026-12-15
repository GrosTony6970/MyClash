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
  /**
   * Those of `matchIds` that are Pool bouts written again while she was already in that Pool (0317):
   * entering them takes no Pool duty away (the "Own Pool" ruling of 2026-12-15, "leave Maya there").
   */
  knownIn: ReadonlySet<string>;
}

/** One existing duty: the rows it is stored in, what it covers, the checker's verdict on it. */
export interface JudgedDuty {
  rowIds: string[];
  personId: string;
  /** The bouts she fights as the board shows them NOW: a name can leave a bout during a check. */
  fights: ReadonlySet<string>;
  target: RefereeTarget;
  verdict: RefereeVerdict;
  stored: readonly StoredRefereeReason[];
  /** 'waiting': every live bout it covers is `scheduled`. 'over': all are completed or voided. */
  progress: 'waiting' | 'started' | 'over';
}

export type ClashCause = 'fights-in-it' | 'fights-then';

/**
 * The organiser put her on her own Pool and confirmed it. The reason is stored on the duty's own row,
 * so it is about this Pool whatever name it holds: a Pool or a Tournament may be renamed since.
 */
const ownPoolConfirmed = (duty: JudgedDuty) =>
  duty.stored.some((reason) => reason.code === 'own_pool');

/**
 * A bout of her own takes its duty away always (hard rule 8). A Pool's crew goes when she entered one
 * of its bouts new to that Pool; not for a Pool she was already in, whose bouts were written again,
 * nor one the organiser confirmed her on.
 */
function causeOf(duty: JudgedDuty, arrival: Arrival): ClashCause | null {
  const entered = (id: string) => arrival.matchIds.has(id) && duty.fights.has(id);
  const { scope, matchIds } = duty.target;
  if (scope === 'match' && matchIds.some(entered)) return 'fights-in-it';
  const newToIt = matchIds.some((id) => entered(id) && !arrival.knownIn.has(id));
  if (scope !== 'match' && newToIt && !ownPoolConfirmed(duty)) return 'fights-in-it';
  const fightsThen = duty.verdict.reasons.some(
    (reason) =>
      reason.code === 'fights_overlap' &&
      reason.against !== null &&
      arrival.matchIds.has(reason.against.id),
  );
  return fightsThen ? 'fights-then' : null;
}

/** The duties to act on, a started one included: the caller leaves it in place and says so. */
export function clashingDuties<Duty extends JudgedDuty>(
  duties: readonly Duty[],
  arrivals: readonly Arrival[],
): Array<Duty & { cause: ClashCause }> {
  return duties.flatMap((duty) => {
    const arrival = arrivals.find((a) => a.personId === duty.personId);
    if (!arrival || duty.progress === 'over') return [];
    const cause = causeOf(duty, arrival);
    return cause === null ? [] : [{ ...duty, cause }];
  });
}
