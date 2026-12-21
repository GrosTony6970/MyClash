/** Who holds one role on a bout, as the Pools page's dropdowns show it. Pure. */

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

/** Who holds the role on every bout of the Pool; 'mixed' when that differs from bout to bout. */
export function holdersOfPoolRole(bouts: readonly Crewed[], role: string): RoleHolders | 'mixed' {
  const [first, ...rest] = bouts.map((bout) => holdersOfRole(bout, role));
  if (!first) return { value: '', names: [] };
  return rest.every((held) => held.value === first.value) ? first : 'mixed';
}
