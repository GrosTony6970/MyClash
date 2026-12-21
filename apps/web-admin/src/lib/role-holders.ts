/** Who holds one role on a bout, as the dropdowns of the Pools and Swiss pages show it. Pure. */

interface Crewed {
  referees: ReadonlyArray<{ role: string; refereeId: string; refereeName: string }>;
}

export interface RoleHolders {
  /** '' for nobody, one person's id, or the ids of several joined: one option of the dropdown. */
  value: string;
  names: string[];
}

/** Two people may hold one role (two assessors): both are named, in one order whoever came first. */
export function holdersOfRole(bout: Crewed, role: string): RoleHolders {
  const held = bout.referees
    .filter((r) => r.role === role)
    .sort((a, b) => (a.refereeId < b.refereeId ? -1 : 1));
  return { value: held.map((r) => r.refereeId).join(','), names: held.map((r) => r.refereeName) };
}

/** Whom a dropdown offers for a role: the referees who have it, or everybody while nobody has. */
export function offeredFor<R>(
  role: string,
  referees: readonly R[],
  rolesOf: (referee: R) => readonly string[],
): readonly R[] {
  const having = referees.filter((referee) => rolesOf(referee).includes(role));
  return having.length > 0 ? having : referees;
}

/** Who holds the role on every bout of the Pool; 'mixed' when that differs from bout to bout. */
export function holdersOfPoolRole(bouts: readonly Crewed[], role: string): RoleHolders | 'mixed' {
  const [first, ...rest] = bouts.map((bout) => holdersOfRole(bout, role));
  if (!first) return { value: '', names: [] };
  return rest.every((held) => held.value === first.value) ? first : 'mixed';
}
