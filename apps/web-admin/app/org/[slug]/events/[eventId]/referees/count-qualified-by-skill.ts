/**
 * Build a Map<skillId, count> from the event's referee roster — used by
 * the Referees-tab table header to show how many referees are currently
 * qualified for each role (Déclarant / Assesseur / Table / custom).
 *
 * "Qualified" = has the skill, rated or not: the assignment takes a referee
 * whose level nobody gave yet, so a count without them said "0" for a role
 * that could be filled.
 */

interface RefereeQualification {
  skillId: string;
  rating: number | null;
}

interface RefereeRow {
  qualifications: RefereeQualification[];
}

export function countQualifiedBySkill(referees: RefereeRow[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of referees) {
    for (const q of r.qualifications) {
      map.set(q.skillId, (map.get(q.skillId) ?? 0) + 1);
    }
  }
  return map;
}
