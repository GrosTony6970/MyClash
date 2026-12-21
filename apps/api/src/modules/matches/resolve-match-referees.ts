/**
 * Resolve which referees officiate a given match from the event's
 * `referee_assignments`, by scope precedence, ROLE BY ROLE (ruling 1064): a
 * match-scope assignment of the role wins; otherwise the match's pool-scope
 * one; otherwise its lice-scope one. Returns the (deduped, non-empty) referees.
 *
 * Pure: the caller fetches the rows (+ resolves person_id → name and
 * role → skill) and feeds them in. No I/O here.
 */

export interface RefereeAssignmentRow {
  /** 'match' | 'pool' | 'lice'. */
  scopeType: string;
  matchId: string | null;
  poolId: string | null;
  liceId: string | null;
  /** Resolved display name (from global_persons). */
  name: string;
  /** Raw `referee_skills.id` — may be a `custom-…` id. Null on legacy rows. */
  role: string | null;
  /** `referee_skills.name`, or the raw role id when the skill row is gone. */
  roleLabel: string | null;
  /** `referee_skills.color` design token; 'slate' when unresolved. */
  roleColor: string;
  /** `assigned` | `confirmed` | `pending` — the loader already filters to these. */
  status: string;
}

/** One officiating referee, as surfaced to a caller. */
export interface ResolvedReferee {
  name: string;
  role: string | null;
  roleLabel: string | null;
  roleColor: string;
  /**
   * Confirmation state of the assignment. Carried so a surface that colour-codes
   * it (the bracket card's referee dot) can tell a confirmed referee from a
   * pending one; every value here is an ACTIVE state, never a rejection.
   */
  status: string;
}

export interface MatchRefereeTarget {
  matchId: string;
  poolId: string | null;
  liceId: string | null;
}

/**
 * Dedupe on name + role, NOT on name alone.
 *
 * One person can hold two roles on the same match. Keying on the name would
 * silently drop the second — the quiet kind of data loss that reads as a
 * correct screen, so it never gets reported.
 */
function uniqueReferees(rows: RefereeAssignmentRow[]): ResolvedReferee[] {
  const seen = new Set<string>();
  const out: ResolvedReferee[] = [];
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) continue;
    const key = `${name}\x00${row.role ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name,
      role: row.role,
      roleLabel: row.roleLabel,
      roleColor: row.roleColor,
      status: row.status,
    });
  }
  return out;
}

/**
 * The `string[]` projection the PUBLIC `GET /matches/:id/summary` has always
 * shipped (rendered verbatim as `referees.join(', ')` on the public match page).
 *
 * Deduping AGAIN by name here is load-bearing, not belt-and-braces:
 * `resolveMatchReferees` keys on (name, role), so one person holding two roles
 * yields two entries. Mapping straight to `.name` would print
 * "Marc Lefevre, Marc Lefevre" on a public page. `Set` keeps first-occurrence
 * order, which is exactly what the old name-keyed dedupe produced — so this
 * array stays byte-identical to what shipped before roles existed.
 */
export function refereeNamesOnly(referees: readonly ResolvedReferee[]): string[] {
  return Array.from(new Set(referees.map((r) => r.name)));
}

type ScopedRow = Pick<RefereeAssignmentRow, 'scopeType' | 'matchId' | 'poolId' | 'liceId' | 'role'>;

/** How near the row is to the bout: its own (0), its Pool's (1), its Lice's (2); null: not on it. */
function tierOf(row: ScopedRow, target: MatchRefereeTarget): number | null {
  if (row.scopeType === 'match') return row.matchId === target.matchId ? 0 : null;
  if (row.scopeType === 'pool') return target.poolId && row.poolId === target.poolId ? 1 : null;
  if (row.scopeType === 'lice') return target.liceId && row.liceId === target.liceId ? 2 : null;
  return null;
}

/**
 * The scope precedence, once, role by role (ruling 1064): for each role, the rows of its nearest
 * tier (match, then pool, then lice). A row on the bout replaces the Pool's crew in its own role
 * and in no other. Two people in one role of one tier both stay. Generic so a caller whose rows
 * carry more (a person id) keeps it.
 */
export function winningAssignmentRows<R extends ScopedRow>(
  rows: readonly R[],
  target: MatchRefereeTarget,
): R[] {
  const nearest = new Map<string | null, number>();
  for (const row of rows) {
    const tier = tierOf(row, target);
    if (tier === null) continue;
    nearest.set(row.role, Math.min(tier, nearest.get(row.role) ?? tier));
  }
  return rows.filter((row) => {
    const tier = tierOf(row, target);
    return tier !== null && tier === nearest.get(row.role);
  });
}

/**
 * Everybody who referees a Pool: whoever referees one of its bouts, role by role, so a crew held bout
 * by bout is there as one held on the whole Pool is. `boutIds`: the Pool's bouts, voided ones left
 * out. A Pool with none yet still has the crew put on it whole. In the order of `rows`.
 */
export function poolCrewRows<R extends ScopedRow>(
  rows: readonly R[],
  poolId: string,
  boutIds: readonly string[],
): R[] {
  if (boutIds.length === 0) {
    return rows.filter((row) => row.scopeType === 'pool' && row.poolId === poolId);
  }
  const held = new Set(
    boutIds.flatMap((matchId) => winningAssignmentRows(rows, { matchId, poolId, liceId: null })),
  );
  return rows.filter((row) => held.has(row));
}

export function resolveMatchReferees(
  rows: RefereeAssignmentRow[],
  target: MatchRefereeTarget,
): ResolvedReferee[] {
  return uniqueReferees(winningAssignmentRows(rows, target));
}
