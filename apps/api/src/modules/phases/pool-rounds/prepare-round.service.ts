import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { bergerSchedule } from '@myclash/rules/scheduling';
import type { PoolRound } from '@myclash/types/tournament-format';
import { SupabaseService } from '../../supabase/supabase.service';
import { countActiveRegistrations } from '../entrant-reads';
import { matchRulesetForTournament, restampAfterInsert } from '../match-ruleset';
import {
  formatOfTournament,
  isDrawn,
  phaseOfRound,
  poolPhasesOf,
  poolsBefore,
} from '../pool-phases';
import { planRoundWrites } from './plan-round-writes';
import type { PrepareRoundDto } from './pool-rounds.dto';
import { preparePoolRound, roundPoolsOf, writePoolRound } from './pool-round-writes';
import { plannedFighters, roundSizes } from './round-field';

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
    const [format, phases, stillIn] = await Promise.all([
      formatOfTournament(db, tournamentId),
      poolPhasesOf(db, tournamentId),
      countActiveRegistrations(db, tournamentId),
    ]);
    if (round < 2 || round > format.poolRounds) {
      throw new ConflictException({
        code: 'round_not_in_format',
        message: `The Tournament has ${format.poolRounds} pool round(s): round ${round} is not one of them.`,
      });
    }
    if (!phaseOfRound(phases, (round - 1) as PoolRound)) {
      throw new ConflictException({
        code: 'round_before_missing',
        message: `Pool round ${round - 1} has no Pools yet: make it first.`,
      });
    }
    const fighters = plannedFighters(format, stillIn, round);
    const sizes = roundSizes(fighters, dto);
    const first = (await poolsBefore(db, tournamentId, round)) + 1;
    const { match_rules_id: matchRulesId } = await matchRulesetForTournament(db, tournamentId);
    const phaseId = await this.write(tournamentId, round, sizes, first, matchRulesId);
    await restampAfterInsert(db, { tournamentId }, this.logger);
    return { phaseId, pools: sizes.length, fighters };
  }

  /** Makes the round, or changes the Pools of a round prepared already; its phase. */
  private async write(
    tournamentId: string,
    round: PoolRound,
    sizes: readonly number[],
    first: number,
    matchRulesId: string,
  ): Promise<string> {
    const db = this.supabase.service;
    for (let tries = 0; tries < TRIES; tries++) {
      const phase = phaseOfRound(await poolPhasesOf(db, tournamentId), round);
      if (!phase) {
        const pools = sizes.map((size, i) => ({
          name: `Pool ${first + i}`,
          sort_order: first - 1 + i,
          labels: bergerSchedule(size, { liceLabel: '1', poolLabel: String(first + i) }).map(
            (bout) => bout.label,
          ),
        }));
        return (await preparePoolRound(db, { tournamentId, round, pools, matchRulesId })).phaseId;
      }
      if (isDrawn(phase)) throw roundAlreadyDrawn(round);
      const targets = sizes.map((size) => ({ size, entrantIds: null }));
      const writes = planRoundWrites(await roundPoolsOf(db, phase.id), targets, first);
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
