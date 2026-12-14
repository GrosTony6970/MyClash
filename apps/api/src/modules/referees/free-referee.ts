/**
 * Who can take one referee duty, now: the auto-assign engine asked for one place (ADR-016). So the
 * skill, the Event's own ranking and the one checker are today's, and only a Fine person is taken.
 *
 * Pure: no I/O.
 */
import {
  assignReferees,
  type PriorAssignment,
  type RefereeAssignmentSettings,
  type RefereeCandidate,
  type RefereeEngineRules,
} from '@myclash/rulesets/scheduling';
import type { RefereeTarget } from '@myclash/rulesets/scheduling/referee-checker';

export interface FreeRefereeAsk {
  target: Omit<RefereeTarget, 'role'>;
  label: string;
  /** The role of the one who leaves. The board shows one row per unit and role: another role would
   *  hide one. */
  role: string;
  candidates: readonly RefereeCandidate[];
  /** Who already referees a bout THIS duty covers, or is on the whole Pool's crew. */
  seated: ReadonlySet<string>;
  settings: RefereeAssignmentSettings;
  rules: RefereeEngineRules;
  /** Every duty of the Event on ANOTHER unit: the workload the engine balances. A duty on this unit
   *  would read as "the place is taken". */
  elsewhere: readonly PriorAssignment[];
}

export function freeReferee(ask: FreeRefereeAsk): { personId: string } | null {
  const { assignments } = assignReferees(
    [
      {
        poolId: ask.target.unitId,
        poolName: ask.label,
        label: ask.label,
        target: ask.target,
        slotDefinitions: [{ index: 1, displayName: null, allowedSkillIds: [ask.role] }],
      },
    ],
    ask.candidates.filter((candidate) => !ask.seated.has(candidate.personId)),
    ask.settings,
    ask.rules,
    [...ask.elsewhere],
  );
  const [taking] = assignments;
  return taking ? { personId: taking.personId } : null;
}
