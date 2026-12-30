/**
 * The point-value half of tournament statistics: which target values a
 * tournament actually scored at, and who landed the deepest.
 *
 * Split out of `stats.service.ts` when that file crossed the size budget — it
 * had grown to hold five concerns. The seam is real rather than convenient:
 * everything here is a PURE transform of rows already fetched, with no Supabase
 * and no Nest, so it is unit-testable with plain object literals. The service
 * keeps the reads.
 *
 * Backed by `tournament_target_value_stats` (migration 0135), which is the
 * function that first kept the raw `first_strike_value` instead of bucketing it
 * into fixed columns — the shape migration 0189 later took for blow counts too.
 */
import { byCodepoint } from '@myclash/rules/results';

export interface TargetValueRow {
  registrationId: string;
  personId: string;
  givenName: string;
  familyName: string;
  clubName: string | null;
  pointValue: number;
  /** The target the button named; null when it named none. */
  target: string | null;
  cleanHits: number;
}

/** A Fighter and the clean hits counted for them. */
interface Hitter {
  personId: string;
  name: string;
  club: string | null;
  cleanHits: number;
}

/** Aggregated point-value stats for a tournament (or a weapon group). */
export interface TargetValueStats {
  /** Highest point value present (the "deep target"); null when there are no clean hits. */
  maxValue: number | null;
  /** Total clean hits per point value, ascending by value (stacked-bar source). */
  distribution: Array<{ value: number; cleanHits: number }>;
  /** Top-5 fighters by clean hits AT maxValue; ties by name. */
  hunters: Hitter[];
  /** Clean hits per named target, the most hit first, with its top-3 Fighters; empty: none named. */
  byTarget: Array<{ target: string; cleanHits: number; hunters: Hitter[] }>;
}

/**
 * Pure aggregation of target-value rows into { maxValue, distribution, hunters }.
 * Accepts rows from one or several tournaments (concatenated) of the same weapon;
 * the deep-target hunters are merged by personId across them. No Supabase — unit-testable.
 */
export function aggregateTargetValues(rows: TargetValueRow[]): TargetValueStats {
  if (rows.length === 0) return { maxValue: null, distribution: [], hunters: [], byTarget: [] };

  // Distribution: sum clean hits per value, ascending.
  const byValue = new Map<number, number>();
  for (const r of rows) byValue.set(r.pointValue, (byValue.get(r.pointValue) ?? 0) + r.cleanHits);
  const distribution = [...byValue.entries()]
    .map(([value, cleanHits]) => ({ value, cleanHits }))
    .sort((a, b) => a.value - b.value);

  const lastBucket = distribution[distribution.length - 1];
  const maxValue = lastBucket ? lastBucket.value : null;

  const hunters = topHitters(
    rows.filter((r) => r.pointValue === maxValue),
    5,
  );

  return { maxValue, distribution, hunters, byTarget: hitsByTarget(rows) };
}

/**
 * The Fighters with the most clean hits among `rows`, merged by person: one can span Tournaments of
 * the same weapon, and has a row for each target.
 */
function topHitters(rows: TargetValueRow[], count: number): Hitter[] {
  const byPerson = new Map<string, Hitter>();
  for (const r of rows) {
    const existing = byPerson.get(r.personId);
    if (existing) {
      existing.cleanHits += r.cleanHits;
      existing.club ??= r.clubName;
    } else {
      byPerson.set(r.personId, {
        personId: r.personId,
        name: `${r.givenName} ${r.familyName}`.trim(),
        club: r.clubName,
        cleanHits: r.cleanHits,
      });
    }
  }
  return (
    [...byPerson.values()]
      .filter((h) => h.cleanHits > 0)
      // Code points, not the runtime's locale: the same hunters would otherwise
      // list in a different order on a developer's machine and in the container.
      .sort(
        (a, b) =>
          b.cleanHits - a.cleanHits ||
          byCodepoint(a.name, b.name) ||
          byCodepoint(a.personId, b.personId),
      )
      .slice(0, count)
  );
}

/** The clean hits on each target a button named, the most hit first (ruling 2051). */
function hitsByTarget(rows: TargetValueRow[]): TargetValueStats['byTarget'] {
  const named = new Map<string, TargetValueRow[]>();
  for (const row of rows) {
    if (row.target !== null) named.set(row.target, [...(named.get(row.target) ?? []), row]);
  }
  return [...named]
    .map(([target, hits]) => ({
      target,
      cleanHits: hits.reduce((sum, hit) => sum + hit.cleanHits, 0),
      hunters: topHitters(hits, 3),
    }))
    .sort((a, b) => b.cleanHits - a.cleanHits || byCodepoint(a.target, b.target));
}
