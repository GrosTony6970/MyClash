/**
 * A team bout on show: the TV's team lines (`@myclash/ui/team-show`; slice 4, calls 23, 24, 27, 28
 * and 30). The leg, the swap answers and counters, survivor's count and who is next, worked out
 * from the rows the TV already reads: nothing is stored, nothing is kept between two reads. Under
 * the verdict, each team's top scorer, from one read of "who scored" per board (call 15).
 *
 * A subpath, never the root barrel (call 28): `packages/ui` is one CJS barrel with no
 * tree-shaking, and web-public's root layout imports it, so whatever the root reaches ships to
 * every public page. The build guard (`scripts/check-scan-subpath.mjs`) walks the root's require
 * graph and refuses this folder and the value imports it carries (`@myclash/types/team-swap`,
 * `@myclash/types/lineups`, `@myclash/types/duels`, `@myclash/types/seat-weapons`).
 */
export { tvAnswers, tvCorners, tvCounters } from './answers';
export type { TvBout, TvColor, TvRows } from './bout';
export { legOf, type Leg } from './leg';
export { TeamShowLines } from './lines';
export { positionAt } from './places';
export { nextOnTv, survivorOnTv } from './survivor';
