/**
 * Pure aggregators that turn a referee assignment-board projection into
 * the counts the AssignmentDiagnosticsPanel renders. Kept dependency-free
 * (no React, no @myclash/ui) so the helpers can be unit-tested in
 * isolation and reused if the board projection ever moves server-side.
 */

import { isFilled, type Place } from './place-holders';

export interface BoardLike {
  pools: Array<{
    boutCount: number;
    roleSlots: Array<
      Place & {
        role: string;
        assignment: unknown | null;
        missingReasons: string[];
      }
    >;
  }>;
}

export interface BoardSummary {
  totalSlots: number;
  filledSlots: number;
  byReason: Record<string, number>;
}

export function summariseBoard(board: BoardLike): BoardSummary {
  let totalSlots = 0;
  let filledSlots = 0;
  const byReason: Record<string, number> = {};
  for (const pool of board.pools) {
    for (const slot of pool.roleSlots) {
      totalSlots += 1;
      if (isFilled(slot, pool.boutCount)) filledSlots += 1;
      for (const reason of slot.missingReasons) {
        byReason[reason] = (byReason[reason] ?? 0) + 1;
      }
    }
  }
  return { totalSlots, filledSlots, byReason };
}

export type HealthStatus = 'healthy' | 'gaps' | 'shortage' | 'conflict';

/**
 * Overall panel status, worst-first (ADR-016's two levels):
 *   conflict — an Impossible assignment, or a slot nobody may fill (red; the operator
 *              must act)
 *   shortage — not enough qualified referees for some skill (red)
 *   gaps     — slots unfilled, a Discouraged assignment nobody confirmed, or a capacity
 *              shortfall — "not enough referees at this time" is about the slate and
 *              never blocks (amber)
 *   healthy  — nothing outstanding (neutral)
 */
export function boardHealthStatus(input: {
  openSlots: number;
  rosterShort: boolean;
  impossible: number;
  discouraged: number;
  capacity: number;
  deadEnds: number;
}): HealthStatus {
  if (input.impossible > 0 || input.deadEnds > 0) return 'conflict';
  if (input.rosterShort) return 'shortage';
  if (input.openSlots > 0 || input.discouraged > 0 || input.capacity > 0) return 'gaps';
  return 'healthy';
}

interface RosterBoardLike extends BoardLike {
  candidates: Array<{
    personId: string;
    qualifications: Array<{ role: string; rating: number | null }>;
  }>;
}

export interface SkillHealth {
  skillId: string;
  skillName: string;
  slotsOpen: number;
  qualifiedCount: number;
  /** max(0, slotsOpen - qualifiedCount) — supply shortage. */
  shortBy: number;
}

/** `roleName` words a skill id as a person reads it: `refereeRoleName`. */
export function summariseRosterHealth(
  board: RosterBoardLike,
  roleName: (skillId: string) => string,
): SkillHealth[] {
  const slotsOpenBySkill = new Map<string, number>();
  for (const pool of board.pools) {
    for (const slot of pool.roleSlots) {
      if (isFilled(slot, pool.boutCount)) continue;
      slotsOpenBySkill.set(slot.role, (slotsOpenBySkill.get(slot.role) ?? 0) + 1);
    }
  }

  const qualifiedBySkill = new Map<string, Set<string>>();
  for (const candidate of board.candidates) {
    for (const q of candidate.qualifications) {
      const set = qualifiedBySkill.get(q.role) ?? new Set<string>();
      set.add(candidate.personId);
      qualifiedBySkill.set(q.role, set);
    }
  }

  const out: SkillHealth[] = [];
  for (const [skillId, slotsOpen] of slotsOpenBySkill) {
    const qualifiedCount = qualifiedBySkill.get(skillId)?.size ?? 0;
    out.push({
      skillId,
      skillName: roleName(skillId),
      slotsOpen,
      qualifiedCount,
      shortBy: Math.max(0, slotsOpen - qualifiedCount),
    });
  }
  return out;
}
