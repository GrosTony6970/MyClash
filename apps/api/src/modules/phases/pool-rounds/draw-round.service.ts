import { ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { PickDoesNotFit, type StepField } from '@myclash/rules/results';
import type { PoolRound, TournamentFormat } from '@myclash/types/tournament-format';
import { insertAuditLog } from '../../../common/audit-log';
import type { ExchangeEditRequestRow } from '../../matches/frozen-results.guard';
// Value imports ON PURPOSE: `import type` erases the DI metadata Nest needs.
import { FrozenResultsGuard } from '../../matches/frozen-results.guard';
import { OrganizationsService } from '../../organizations/organizations.service';
import { PoolRoundsService, type RankingAfter } from '../../pool-standings/pool-rounds.service';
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
import {
  assertLeavesAPool,
  drawInto,
  drawnLevels,
  type DrawAsk,
  type DrawRecord,
} from './draw-into';
import { planTierWrites } from './plan-round-writes';
import type { DrawRoundDto } from './pool-rounds.dto';
import { roundPoolsOf, writePoolRound, type RoundWriteAnswer } from './pool-round-writes';
import { PrepareRoundService } from './prepare-round.service';
import { checkedPools, roundLosses, sameDrawnAt, type DrawCheck } from './round-checks';
import { roundCut, tieWords } from './round-cut';
import { roundHasTiers } from './round-field';
import { assertNoLaterRoundDrawn } from './round-locks';
import { roundContext } from './round-context';
import { drawRecordOf } from './round-states';
import type { EntrantKind } from '../../events/tournament-kind';
import { overBlockMinutes } from '../../programme/over-block';

/** A plan that met a change meanwhile is made again, this many times at most. */
const TRIES = 3;

/**
 * Draw a pool round (S2 part 2, Task 11; spec "Preparing and drawing", calls 2, 4, 8): who goes on
 * after the round before (`roundCut`) into its prepared Pools, each level into its own (`drawInto`),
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
    const ready = await this.ready(tournamentId, round, dto, userId);
    const { phases, phase, kind, seen, discard, tiered, field } = ready;
    if (!phase) await this.prepare.prepareRound(tournamentId, round, dto);
    const earlier = phases.filter((p) => p.round < round).map((p) => p.id);
    // A team Tournament's round reads its teams' bouts and keeps no club apart (ruling 1427).
    const [met, clubs, rules, before] = await Promise.all([
      dto.keepMetApart ? metPairsIn(db, earlier, kind) : Promise.resolve(null),
      clubsOf(db, tournamentId, kind),
      matchRulesetForTournament(db, tournamentId),
      poolsBefore(db, tournamentId, round),
    ]);
    const entrants = (ids: string[]) =>
      ids.map((entrantId) => ({ entrantId, clubId: clubs.get(entrantId) ?? null }));
    const draw = { dto, tiered, upper: entrants(field.upper), lower: entrants(field.lower), met };
    const ask = { ...draw, seen, discard, first: before + 1, kept: keptDraw(phase, dto) };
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
    const fighters = field.upper.length + field.lower.length;
    // Ruling 76: the minutes these bouts need beyond their programme block, or null.
    const overBlock = await overBlockMinutes(db, tournamentId, { kind: 'pool', phaseId, round });
    return { phaseId, round, fighters, repeatedBouts: record.repeatedBouts, overBlock };
  }

  /**
   * What `drawRound` would do with the same request, or its refusal (slice S7, ruling 1062): the
   * write's own steps, read and never written. It sends no database function: the rules' stamp
   * writes. Who sits in which Pool is drawn by the write alone.
   */
  async checkDraw(
    tournamentId: string,
    round: PoolRound,
    dto: DrawRoundDto,
    userId?: string,
  ): Promise<DrawCheck> {
    const db = this.supabase.service;
    const ready = await this.ready(tournamentId, round, dto, userId);
    const { phases, phase, kind, tiered, field, after } = ready;
    const now = phase ? await roundPoolsOf(db, phase.id) : [];
    // Nothing prepared: the draw prepares first, and fills the Pools of that preparation.
    const prepared = phase
      ? now
      : (await this.prepare.checkPrepare(tournamentId, round, dto)).targets;
    const levels = drawnLevels(prepared, { tiered, upper: field.upper, lower: field.lower });
    if (phase) await this.assertWriterAgrees(phase, round, ready);
    const first = (await poolsBefore(db, tournamentId, round)) + 1;
    const targets = levels.flatMap(({ tier, sizes }) =>
      sizes.map((size) => ({ size, entrantIds: null, tier })),
    );
    const writes = planTierWrites(now, targets, first);
    const rows = new Map(after.rows.map((row) => [row.entrantId, row]));
    const named = (ids: readonly string[]) =>
      ids.map((entrantId) => {
        const row = rows.get(entrantId)!;
        return { entrantId, name: row.displayName, club: row.club?.name ?? null };
      });
    return {
      kind,
      upper: named(field.upper),
      lower: named(field.lower),
      pools: checkedPools(targets, first, writes),
      prepared: phase !== undefined,
      drawnAt: phase?.drawnAt ?? null,
      ...(await roundLosses(db, { phases, round, first, now, writes })),
    };
  }

  /** What a draw and its check settle first, in this order: every refusal before the first write. */
  private async ready(
    tournamentId: string,
    round: PoolRound,
    dto: DrawRoundDto,
    userId: string | undefined,
  ) {
    const db = this.supabase.service;
    const { format, phases, organizationId, kind } = await roundContext(db, tournamentId, round);
    const phase = phaseOfRound(phases, round);
    const seen = seenDrawnAt(phase, dto, round);
    if (dto.again) assertNoLaterRoundDrawn(phases, round);
    const discard = dto.again?.discardScoredResults ?? 0;
    if (discard > 0) await assertOwnerDiscards(this.orgs, organizationId, userId);
    const at = { tournamentId, round, format, kind };
    const { field, after } = await this.field(at, dto.tiePicks);
    const tiered = roundHasTiers(format, round);
    assertLeavesAPool({ tiered, upper: field.upper }, round, kind);
    return { phases, phase, kind, seen, discard, tiered, field, after };
  }

  /**
   * Two of the four questions `write_pool_round` asks under its lock, asked early for a check: the
   * `drawn_at` sent is the round's, and the count of fought bouts sent is the real one. Of the other
   * two, `field` asked whether the round before is over, and a plan made from Pools that changed
   * since (`stale`) is a race: the write plans again.
   */
  private async assertWriterAgrees(
    phase: PoolPhase,
    round: PoolRound,
    sent: { seen: string | null; discard: number },
  ): Promise<void> {
    if (!sameDrawnAt(phase.drawnAt, sent.seen))
      throw await this.refusal('already_drawn', round, phase);
    const fought = await this.foughtIn(phase, round);
    if (fought !== sent.discard) throw foughtWouldGo(phase, round, fought);
  }

  /** Who goes into each level, and the ranking it is read from, or the 409 that says why it waits. */
  private async field(
    at: { tournamentId: string; round: PoolRound; format: TournamentFormat; kind: EntrantKind },
    tiePicks: ReadonlyArray<readonly string[]> | undefined,
  ): Promise<{ field: StepField; after: RankingAfter }> {
    const { tournamentId, round, format } = at;
    const db = this.supabase.service;
    const [after, out] = await Promise.all([
      this.rounds.rankingAfter(tournamentId, (round - 1) as PoolRound),
      outSinceByEntrantOf(db, tournamentId, at.kind),
    ]);
    if (!after.roundOver) {
      throw new ConflictException({
        code: 'round_not_over',
        message: `Pool round ${round - 1} is not over: every bout is finished before the draw.`,
      });
    }
    let cut;
    try {
      cut = roundCut(after, format, round, new Set(out.keys()), tiePicks);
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
        message: `${at.kind === 'team' ? 'Teams' : 'Fighters'} are level at the last place that goes on: pick who goes on first.`,
        ties: tieWords(after, cut),
      });
    }
    return { field: cut, after };
  }

  /** The draw and its one write, planned again on a change meanwhile. */
  private async write(
    tournamentId: string,
    round: PoolRound,
    ask: DrawAsk & { seen: string | null; discard: number },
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
    return foughtWouldGo(phase, round, await this.foughtIn(phase, round));
  }

  /** The bouts of the round started, ended or forfeited, as `write_pool_round` counts them. */
  private async foughtIn(phase: PoolPhase, round: PoolRound): Promise<number> {
    const { count, error } = await this.supabase.service
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('phase_id', phase.id)
      .in('status', ['running', 'paused', 'completed']);
    if (error)
      throw new Error(`The fought bouts of round ${round} were not counted: ${error.message}`);
    return count ?? 0;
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

/** The 409 of a new draw over fought bouts, with their count. */
const foughtWouldGo = (phase: PoolPhase, round: PoolRound, fought: number) =>
  new ConflictException({
    code: SCORED_BOUTS_WOULD_BE_DISCARDED,
    message: `${fought} bouts of pool round ${round} were fought: a new draw discards them.`,
    phaseId: phase.id,
    scoredMatches: fought,
  });

/**
 * The `drawn_at` the write expects: none for a first draw, the page's for a new one. A round drawn
 * already is refused with its `drawnAt`, so a caller can ask for a new draw from it; the Pools page
 * reads the round again instead.
 */
function seenDrawnAt(phase: PoolPhase | undefined, dto: DrawRoundDto, round: PoolRound) {
  const drawn = phase !== undefined && isDrawn(phase);
  if (drawn && !dto.again) {
    throw new ConflictException({
      code: 'round_already_drawn',
      message: `Pool round ${round} is drawn: draw it again to change its Pools.`,
      drawnAt: phase.drawnAt,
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

/**
 * A draw again at random of a round drawn at random: its stored seed and who each level drew, so
 * the shuffle is rebuilt and only those a correction moves change seat (ruling 1436). Any other
 * draw: nothing kept, and `drawInto` draws a new seed.
 */
function keptDraw(phase: PoolPhase | undefined, dto: DrawRoundDto): DrawAsk['kept'] {
  if (!dto.again || dto.how !== 'random') return undefined;
  const stored = drawRecordOf(phase);
  if (stored.how !== 'random' || stored.seed === null) return undefined;
  const previous = stored.tiers ?? { upper: stored.field, lower: [] };
  return { seed: stored.seed, previous };
}
