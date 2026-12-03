/**
 * The bounds of a swap rule's `every`, per count, and the counts each "who" allows: the schema's
 * (`team-swap-schema.ts`), and the screens' that edit the rule. No import, so a page that reads
 * them takes neither zod nor the package root (`@myclash/rulesets/team-swap-bounds`). Points
 * follow the point cap's own bound (ruling 1237).
 */
export const EVERY_BOUNDS = {
  exchanges: { min: 1, max: 50 },
  points: { min: 1, max: 100 },
  seconds: { min: 5, max: 3600 },
} as const;

/**
 * The counts each "who" allows, in the order a screen offers them (design call 7): `together`
 * with all three, `alternating` with seconds or exchanges, `own` (survivor) with points only. One
 * team at a time on points would swap exactly as `together` does, so it is not offered.
 */
export const COUNTS_OF_WHO = {
  together: ['seconds', 'exchanges', 'points'],
  alternating: ['seconds', 'exchanges'],
  own: ['points'],
} as const;
