import { ConflictException, Injectable, Logger } from '@nestjs/common';
import type { PoolRound } from '@myclash/types/tournament-format';
import { SupabaseService } from '../../supabase/supabase.service';
import { countStillIn } from '../entrant-reads';
import { matchRulesetForTournament, restampAfterInsert } from '../match-ruleset';
import { isDrawn, phaseOfRound, poolPhasesOf, poolsBefore, type PoolPhase } from '../pool-phases';
import { planTierWrites, type RoundTarget } from './plan-round-writes';
import type { PrepareRoundDto } from './pool-rounds.dto';
import {
  preparePoolRound,
  roundPoolsOf,
  writePoolRound,
  type StandingPool,
} from './pool-round-writes';
import { checkedPools, roundLosses, type PrepareCheck } from './round-checks';
import { roundContext } from './round-context';
import { plannedTargets, plannedTiers } from './round-field';

/** A plan that met a change meanwhile is made again, this many times at most. */
const TRIES = 3;

/**
 * Prepare a pool round before the round before it ends (S2 part 2; spec "Preparing and drawing",
 * decision 34): its Pools and their bouts with nobody in them, so Marie gives them pistes, times
 * and referees on Friday. The number of Fighters is known (`plannedFighters`). On a round
 * prepared already, another number of Pools keeps the pistes, times and referees of the Pools that
 * stay (`planRoundWrites`, written under the round's lock by `write_pool_round`). A drawn round is
 * not prepared again: it is drawn again (Task 11). Its one caller is `BoutWritesService`.
 */
@Injectable()
export class PrepareRoundService {
  private readonly logger = new Logger(PrepareRoundService.name);

  constructor(private readonly supabase: SupabaseService) {}

  async prepareRound(
    tournamentId: string,
    round: PoolRound,
    dto: PrepareRoundDto,
  ): Promise<{ phaseId: string; pools: number; fighters: number }> {
    const db = this.supabase.service;
    const { targets, first, fighters } = await this.plan(tournamentId, round, dto);
    const { match_rules_id: matchRulesId } = await matchRulesetForTournament(db, tournamentId);
    const phaseId = await this.write(tournamentId, round, targets, first, matchRulesId);
    await restampAfterInsert(db, { tournamentId }, this.logger);
    return { phaseId, pools: targets.length, fighters };
  }

  /**
   * What `prepareRound` would do with the same request, or its refusal (slice S7, ruling 1062):
   * the same plan, read and never written. It sends no database function: the rules' stamp writes.
   */
  async checkPrepare(
    tournamentId: string,
    round: PoolRound,
    dto: PrepareRoundDto,
  ): Promise<PrepareCheck> {
    const { kind, phases, targets, first, fighters } = await this.plan(tournamentId, round, dto);
    const phase = phaseOfRound(phases, round);
    const now = phase ? await this.standing(phase, round) : [];
    const writes = planTierWrites(now, targets, first);
    const losses = await roundLosses(this.supabase.service, { phases, round, first, now, writes });
    return {
      kind,
      fighters,
      targets: checkedPools(targets, first, writes),
      was: phase ? { pools: now.length } : null,
      ...losses,
    };
  }

  /** The Pools a preparation makes and the number of the first: what the write and the check read. */
  private async plan(tournamentId: string, round: PoolRound, dto: PrepareRoundDto) {
    const db = this.supabase.service;
    const { format, kind, phases } = await roundContext(db, tournamentId, round);
    // The teams still in, or the active Registrations (ruling 1427).
    const stillIn = await countStillIn(db, tournamentId, kind);
    const planned = plannedTiers(format, stillIn, round);
    const targets = plannedTargets(format, round, planned, dto, kind);
    const first = (await poolsBefore(db, tournamentId, round)) + 1;
    return { kind, phases, targets, first, fighters: planned.upper + planned.lower };
  }

  /** The Pools of a round that exists, to plan from. A drawn round is not prepared again. */
  private async standing(phase: PoolPhase, round: PoolRound): Promise<StandingPool[]> {
    if (isDrawn(phase)) throw roundAlreadyDrawn(round);
    return roundPoolsOf(this.supabase.service, phase.id);
  }

  /** Makes the round, or changes the Pools of a round prepared already; its phase. */
  private async write(
    tournamentId: string,
    round: PoolRound,
    targets: readonly RoundTarget[],
    first: number,
    matchRulesId: string,
  ): Promise<string> {
    const db = this.supabase.service;
    for (let tries = 0; tries < TRIES; tries++) {
      const phase = phaseOfRound(await poolPhasesOf(db, tournamentId), round);
      if (!phase) {
        const pools = planTierWrites([], targets, first).pools.map((pool) => ({
          name: pool.name,
          sort_order: pool.sortOrder,
          tier: pool.tier,
          labels: pool.bouts.map((bout) => bout.label),
        }));
        return (await preparePoolRound(db, { tournamentId, round, pools, matchRulesId })).phaseId;
      }
      const writes = planTierWrites(await this.standing(phase, round), targets, first);
      const answer = await writePoolRound(db, {
        phaseId: phase.id,
        seenDrawnAt: null,
        discard: 0,
        matchRulesId,
        writes,
        draw: null,
      });
      if (answer === 'done') return phase.id;
      if (answer === 'already_drawn') throw roundAlreadyDrawn(round);
    }
    throw new ConflictException({
      code: 'round_changed_meanwhile',
      message: `Pool round ${round} kept changing while it was prepared: try again.`,
    });
  }
}

const roundAlreadyDrawn = (round: PoolRound) =>
  new ConflictException({
    code: 'round_already_drawn',
    message: `Pool round ${round} is drawn: draw it again instead.`,
  });
