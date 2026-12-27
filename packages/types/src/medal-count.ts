/**
 * How many medals a Fighter has: the one count of the public profile and of the big screen (ruling
 * 1826), so that the two cannot differ. A place on the podium of a Tournament on MyClash counts, and so
 * does a medal the Fighter wrote on the profile. The caller chooses the scope: one weapon, or all.
 *
 * Kept off the root barrel (`scripts/check-root-barrel.mjs`): load `@myclash/types/medal-count`.
 */
export interface MedalCount {
  gold: number;
  silver: number;
  bronze: number;
}

export function medalCountOf(
  /** `place` is null until the Tournament is decided. */
  placements: readonly { place: number | null }[],
  manual: readonly { rank: number }[],
): MedalCount {
  const of = (podium: number) =>
    placements.filter(({ place }) => place === podium).length +
    manual.filter(({ rank }) => rank === podium).length;
  return { gold: of(1), silver: of(2), bronze: of(3) };
}
