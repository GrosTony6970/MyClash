import { randomInt } from 'node:crypto';
import { ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { PickDoesNotFit } from '@myclash/rules/results';
import { drawRound, roundPoolSizes } from '@myclash/rules/scheduling';
import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';
import { insertAuditLog } from '../../../common/audit-log';
import type { ExchangeEditRequestRow } from '../../matches/frozen-results.guard';
// Value imports ON PURPOSE: `import type` erases the DI metadata Nest needs.
import { FrozenResultsGuard } from '../../matches/frozen-results.guard';
import { OrganizationsService } from '../../organizations/organizations.service';
import { PoolRoundsService } from '../../pool-standings/pool-rounds.service';
import { SupabaseService } from '../../supabase/supabase.service';
import { NotificationSchedulerService } from '../../../workers/notification-scheduler.worker';
import {
  seatWordsOf,
  tellRoundDrawnLater,
  type SeatWords,
} from '../../notifications/event-handlers/pool-round-notice';
import { assertOwnerDiscards, SCORED_BOUTS_WOULD_BE_DISCARDED } from '../discard-fought-bouts';
import { matchRulesetForTournament, restampAfterInsert } from '../match-ruleset';
import { outSinceByEntrantOf } from '../out-entrants';
import { isDrawn, phaseOfRound, poolPhasesOf, poolsBefore, type PoolPhase } from '../pool-phases';
import { clubsOf, metPairsIn } from './draw-round-reads';
import { planRoundWrites, type RoundPool, type RoundWrites } from './plan-round-writes';
import type { DrawRoundDto } from './pool-rounds.dto';
import { roundPoolsOf, writePoolRound, type RoundWriteAnswer } from './pool-round-writes';
import { PrepareRoundService } from './prepare-round.service';
import { roundCut, tieWords } from './round-cut';
import { assertNoLaterRoundDrawn } from './round-locks';
import { roundContext } from './round-context';

/** A plan that met a change meanwhile is made again, this many times at most. */
const TRIES = 3;

/** What a draw stores with its round (`config_json.draw`), and the audit line repeats. */
interface DrawRecord {
  how: DrawRoundDto['how'];
  keepMetApart: boolean;
  keepClubsApart: boolean;
  seed: number;
  field: string[];
  tiePick: string[];
  repeatedBouts: number;
}

/**
 * Draw a pool round (S2 part 2, Task 11; spec "Preparing and drawing", calls 2, 4, 8): who goes on
 * after the round before (`roundCut`) into its prepared Pools (`drawRound`, then `planRoundWrites`),
 * in ONE write under the round's lock (`write_pool_round`, 0315). With nothing prepared it prepares
 * first. A bout that had names is never given others: a new bout takes its piste, time and referee
 * duties. Its one caller is `BoutWritesService`, which then follows those who are out.
 *
 * The races named: two draws at once meet the lock, and the second reads `already_drawn`. Round 1
 * made again by its owner while round 2 is drawn: Generate Pools read "nothing later is drawn" a
 * few reads before its delete, so round 2 can stand drawn over a new round 1, and the Pools page
 * says they no longer agree (the same gap as Generate Pools today). The format changed during a
 * draw: the draw stands, and the page says the same.
 */
@Injectable()
export class DrawRoundService {
  private readonly logger = new Logger(DrawRoundService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly rounds: PoolRoundsService,
    private readonly prepare: PrepareRoundService,
    @Optional() private readonly orgs?: OrganizationsService,
    @Optional() private readonly frozen?: FrozenResultsGuard,
    @Optional() private readonly scheduler?: NotificationSchedulerService,
  ) {}

  async drawRound(tournamentId: string, round: PoolRound, dto: DrawRoundDto, userId?: string) {
    const db = this.supabase.service;
    const { format, phases, organizationId } = await roundContext(db, tournamentId, round);
    const phase = phaseOfRound(phases, round);
    const seen = seenDrawnAt(phase, dto, round);
    if (dto.again) assertNoLaterRoundDrawn(phases, round);
    const discard = dto.again?.discardScoredResults ?? 0;
    if (discard > 0) await assertOwnerDiscards(this.orgs, organizationId, userId);
    const field = await this.field(tournamentId, round, format, dto.tiePick);
    if (!phase) await this.prepare.prepareRound(tournamentId, round, dto);
    const earlier = phases.filter((p) => p.round < round).map((p) => p.id);
    const [met, clubs, rules, before] = await Promise.all([
      dto.keepMetApart ? metPairsIn(db, earlier) : Promise.resolve(null),
      clubsOf(db, tournamentId),
      matchRulesetForTournament(db, tournamentId),
      poolsBefore(db, tournamentId, round),
    ]);
    const entrants = field.map((entrantId) => ({
      entrantId,
      clubId: clubs.get(entrantId) ?? null,
    }));
    const ask = { dto, entrants, met, seen, discard, first: before + 1 };
    // Who sat where before a new draw: only those it moves are told again.
    const seated = phase && dto.again ? await seatWordsOf(db, phase.id) : null;
    const { phaseId, record, deleted } = await this.write(
      tournamentId,
      round,
      ask,
      rules.match_rules_id,
    );
    await this.frozen?.recordDeletedWithBouts(deleted, userId);
    await restampAfterInsert(db, { tournamentId }, this.logger);
    await this.audit(phaseId, round, record, Boolean(dto.again), userId);
    this.tell(phaseId, seated);
    return { phaseId, round, fighters: field.length, repeatedBouts: record.repeatedBouts };
  }

  /** Who goes on, or the 409 that says why the draw waits. */
  private async field(
    tournamentId: string,
    round: PoolRound,
    format: TournamentFormat,
    tiePick: readonly string[] | undefined,
  ): Promise<string[]> {
    const db = this.supabase.service;
    const [after, out] = await Promise.all([
      this.rounds.rankingAfter(tournamentId, (round - 1) as PoolRound),
      outSinceByEntrantOf(db, tournamentId, 'individual'),
    ]);
    if (!after.roundOver) {
      throw new ConflictException({
        code: 'round_not_over',
        message: `Pool round ${round - 1} is not over: every bout is finished before the draw.`,
      });
    }
    let cut;
    try {
      cut = roundCut(after, format, round, new Set(out.keys()), tiePick && [tiePick]);
    } catch (error) {
      if (!(error instanceof PickDoesNotFit)) throw error;
      throw new ConflictException({
        code: 'tie_pick_stale',
        message: 'The names picked no longer fit the tie at the cut: read the round again.',
      });
    }
    if (cut.waiting !== null) {
      throw new ConflictException({
        code: 'tie_at_cut',
        message: 'Fighters are level at the last place that goes on: pick who goes on first.',
        ties: tieWords(after, cut),
      });
    }
    return cut.upper;
  }

  /** The draw and its one write, planned again on a change meanwhile. */
  private async write(
    tournamentId: string,
    round: PoolRound,
    ask: {
      dto: DrawRoundDto;
      entrants: Array<{ entrantId: string; clubId: string | null }>;
      met: Set<string> | null;
      seen: string | null;
      discard: number;
      first: number;
    },
    matchRulesId: string,
  ): Promise<{ phaseId: string; record: DrawRecord; deleted: ExchangeEditRequestRow[] }> {
    const db = this.supabase.service;
    for (let tries = 0; tries < TRIES; tries++) {
      const phase = phaseOfRound(await poolPhasesOf(db, tournamentId), round)!;
      const now = await roundPoolsOf(db, phase.id);
      const { writes, record } = drawInto(now, ask);
      // Read before the write deletes them with their bouts; told only after a `done`.
      const bouts = now.flatMap((pool) => pool.bouts.map((bout) => bout.boutId));
      const deleted = (await this.frozen?.pendingEditsOf(bouts)) ?? [];
      const answer = await writePoolRound(db, {
        phaseId: phase.id,
        seenDrawnAt: ask.seen,
        discard: ask.discard,
        matchRulesId,
        writes,
        draw: { ...record },
      });
      if (answer === 'done') return { phaseId: phase.id, record, deleted };
      if (answer !== 'stale') throw await this.refusal(answer, round, phase);
    }
    throw new ConflictException({
      code: 'round_changed_meanwhile',
      message: `Pool round ${round} kept changing while it was drawn: try again.`,
    });
  }

  /** The 409 of a write that did not happen. */
  private async refusal(answer: RoundWriteAnswer, round: PoolRound, phase: PoolPhase) {
    if (answer === 'already_drawn') {
      return new ConflictException({
        code: 'round_already_drawn',
        message: `Pool round ${round} was drawn meanwhile: read the round again.`,
      });
    }
    if (answer === 'not_over') {
      return new ConflictException({
        code: 'round_not_over',
        message: `Pool round ${round - 1} is not over: every bout is finished before the draw.`,
      });
    }
    const { count, error } = await this.supabase.service
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('phase_id', phase.id)
      .in('status', ['running', 'paused', 'completed']);
    if (error)
      throw new Error(`The fought bouts of round ${round} were not counted: ${error.message}`);
    return new ConflictException({
      code: SCORED_BOUTS_WOULD_BE_DISCARDED,
      message: `${count ?? 0} bouts of pool round ${round} were fought: a new draw discards them.`,
      phaseId: phase.id,
      scoredMatches: count ?? 0,
    });
  }

  /** Each Fighter's message at the draw, not waited for (`pool-round-notice.ts`). */
  private tell(phaseId: string, before: ReadonlyMap<string, SeatWords> | null): void {
    if (!this.scheduler) return;
    const deps = {
      db: this.supabase.service,
      scheduler: this.scheduler,
      rankingAfter: (id: string, round: PoolRound) => this.rounds.rankingAfter(id, round),
    };
    tellRoundDrawnLater(deps, phaseId, before);
  }

  private async audit(
    phaseId: string,
    round: PoolRound,
    record: DrawRecord,
    again: boolean,
    userId?: string,
  ) {
    const { error } = await insertAuditLog(this.supabase.service, {
      actorUserId: userId ?? null,
      action: 'phase.pool_round_drawn',
      entityType: 'phase',
      entityId: phaseId,
      payload: { round, again, ...record },
    });
    if (error) this.logger.warn(`No audit row for the draw of phase ${phaseId}: ${error.message}`);
  }
}

/** One draw into the round's Pools as they stand: the plan of its write, and its record. */
function drawInto(
  now: RoundPool[],
  ask: {
    dto: DrawRoundDto;
    entrants: Array<{ entrantId: string; clubId: string | null }>;
    met: Set<string> | null;
    first: number;
  },
): { writes: RoundWrites; record: DrawRecord } {
  const { dto } = ask;
  // No Pool of one: a field smaller than the Pools prepared fills fewer Pools, the last go.
  const pools = Math.max(1, Math.min(now.length, Math.floor(ask.entrants.length / 2)));
  const sizes = roundPoolSizes(ask.entrants.length, pools);
  const seed = randomInt(2 ** 31);
  const draw = drawRound({
    entrants: ask.entrants,
    sizes,
    how: dto.how,
    met: ask.met,
    keepClubsApart: dto.keepClubsApart,
    seed,
  });
  const targets = sizes.map((size, i) => ({ size, entrantIds: draw.pools[i]!, tier: null }));
  const record: DrawRecord = {
    how: dto.how,
    keepMetApart: dto.keepMetApart,
    keepClubsApart: dto.keepClubsApart,
    seed,
    field: ask.entrants.map((e) => e.entrantId),
    tiePick: [...(dto.tiePick ?? [])],
    repeatedBouts: draw.repeatedBouts,
  };
  return { writes: planRoundWrites(now, targets, ask.first), record };
}

/** The `drawn_at` the write expects: none for a first draw, the page's for a new one. */
function seenDrawnAt(phase: PoolPhase | undefined, dto: DrawRoundDto, round: PoolRound) {
  const drawn = phase !== undefined && isDrawn(phase);
  if (drawn && !dto.again) {
    throw new ConflictException({
      code: 'round_already_drawn',
      message: `Pool round ${round} is drawn: draw it again to change its Pools.`,
    });
  }
  if (!drawn && dto.again) {
    throw new ConflictException({
      code: 'round_not_drawn',
      message: `Pool round ${round} is not drawn yet: draw it first.`,
    });
  }
  return dto.again?.drawnAt ?? null;
}
