/**
 * "next" on a duel bout (slice 6 plan, calls 28 and 33; rulings 1239, 1243, 1308): who the tablet
 * will pre-choose at the next duel's Start. Pure.
 */
import { duelDefaultOf } from '@myclash/types/duels';
import { orderOf, type SlotStamp } from '@myclash/types/lineups';
import { tvPlanOf } from '../tv-plan';
import { roundOf, teamIdOf, teamOf, type TvBout, type TvColor } from './bout';

/**
 * The pre-choice of "Who fights?" for duel N + 1 (`duelDefaultOf`, the pad's own owner), N the
 * open duel: while it runs and at the break after it. None after the last regular duel, and none
 * for the extra duel: any member may fight it (ruling 1308). "Start duel N" puts on whom the
 * official confirms, so place 1 of an Order (ruling 1256) is never named here. Null for a side
 * that is no team, a team the TV knows no roster of, and line-ups or the pair not read.
 */
export function duelNextOnTv(bout: TvBout, color: TvColor): SlotStamp | null {
  const team = teamOf(bout, color);
  const teamId = teamIdOf(bout, color);
  const { rounds } = tvPlanOf(bout);
  const next = roundOf(bout) + 1;
  if (!team || !teamId || next > rounds) return null;
  if (!Array.isArray(bout.lineups) || bout.orders === 'unknown') return null;
  const order = orderOf(bout.orders, teamId);
  return duelDefaultOf(team, bout.lineups, teamId, next, order, rounds);
}
