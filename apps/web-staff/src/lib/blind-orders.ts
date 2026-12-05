/**
 * Whether the Start of a team bout asks both teams' Orders blind (slice 5): the Tournament's
 * "Blind line-up" switch is on and both sides have a named member, the sides a picker may ask
 * (`namedCorners`; ruling 723: a side that names nobody is never asked). A bout of Fighters, a side
 * with no team yet, and a switch not known (no summary yet, Call 24) do not.
 */
import type { MatchInfo } from '../components/MatchView';
import { namedCorners } from './fighter-picker';

export const blindApplies = (match: MatchInfo): boolean =>
  match.blindLineUp === true && namedCorners(match).length === 2;
