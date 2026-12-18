import { ConflictException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sideKey } from '@myclash/types/side-key';
import type { PoolRound, PoolTier } from '@myclash/types/tournament-format';
import { insertAuditLog } from '../../../common/audit-log';
import { databaseFailed } from '../../../common/database-failed';
// Value imports ON PURPOSE: `import type` erases the DI metadata Nest needs.
import { PoolRoundsService, type RankingAfter } from '../../pool-standings/pool-rounds.service';
import { SupabaseService } from '../../supabase/supabase.service';
import { NotificationSchedulerService } from '../../../workers/notification-scheduler.worker';
import {
  seatWordsOf,
  tellRoundDrawnLater,
} from '../../notifications/event-handlers/pool-round-notice';
import type { EntrantKind } from '../../events/tournament-kind';
import { storedKindOf } from '../entrant-reads';
import { matchRulesetForTournament, restampAfterInsert } from '../match-ruleset';
import { outSinceByEntrantOf } from '../out-entrants';

/** Why "Replace" waits, as `pool_seat_replace_refusal` says it (0316). */
type Held = 'round_over' | 'started' | 'forfeit_recorded';

export interface ReserveAnswer {
  /** The next Fighter of the ranking after the round before, still in, with no seat in the round. */
  reserve: { entrantId: string; name: string; place: number } | null;
  /**
   * An Upper seat of a round with levels (S2 part 3, decision 59): the best Lower Fighter, still in,
   * whose seat may change, moves up into it, and `reserve` takes her Lower seat. Null otherwise, and
   * when every Lower Fighter's bouts started: then `reserve` takes the Upper seat (call 6).
   */
  moveUp: { entrantId: string; name: string; poolName: string } | null;
  why: 'ok' | Held | 'nobody_left';
}

/** Who takes the seat: the reserve, and with a move-up the Lower Fighter who moves up. */
export interface SeatChoice {
  reserveId: string;
  upId?: string;
}

/** The seat's Pool: its phase, round and Tournament. */
interface SeatPool {
  poolId: string;
  phaseId: string;
  round: PoolRound;
  tournamentId: string;
  /** Its level (0320); null in a round without levels. */
  tier: PoolTier | null;
}

/**
 * The order a seat of `seat.round` is filled from, as `stepField` read it at the draw: after a
 * round whose way back is "one common table", the common order; after "places only", the Upper
 * Fighters alone for a seat that is not Lower (a Lower seat takes the Upper ones left, then the
 * Lower). Any other round, the ranking itself.
 */
function reserveOrder(after: RankingAfter, seat: SeatPool): RankingAfter['rows'] {
  const back = after.format.cuts[seat.round - 3]?.tiers?.back ?? null;
  if (back?.way === 'common') return after.commonRows;
  if (back?.way === 'places' && seat.tier !== 'lower') {
    return after.rows.filter((row) => row.tier === 'upper');
  }
  return after.rows;
}

/** A refusal of the API (409); `team`, its words to a team Tournament when it names who refused. */
interface Refusal {
  code: string;
  message: string;
  team?: string;
}

/** `replace_pool_seat`'s refusals, as the API answers them (409). */
const REFUSALS: Record<string, Refusal> = {
  gone: {
    code: 'seat_gone',
    message: 'This Fighter has no seat in the round any more.',
    team: 'This team has no seat in the round any more.',
  },
  taken: {
    code: 'reserve_taken',
    message: 'The reserve is out of the Tournament, or already has a seat in the round.',
  },
  round_over: {
    code: 'seat_round_over',
    message: 'The round is over: its seats no longer go to a reserve.',
  },
  started: {
    code: 'seat_started',
    message: 'A bout of this Fighter has started: her seat can no longer go to a reserve.',
    team: 'A bout of this team has started: its seat can no longer go to a reserve.',
  },
  forfeit_recorded: {
    code: 'seat_forfeit_recorded',
    message:
      'A forfeit or a card was recorded by hand on a bout of this Fighter: take it back first.',
    team: 'A forfeit or a card was recorded by hand on a bout of this team: take it back first.',
  },
  // A move-up's first step, the Lower Fighter's seat to the reserve (`move_up_pool_seat`, 0321).
  up_gone: {
    code: 'move_up_gone',
    message: 'The Lower Fighter has no seat in the round any more.',
    team: 'The Lower team has no seat in the round any more.',
  },
  up_taken: {
    code: 'move_up_taken',
    message: 'The reserve is out of the Tournament, or already has a seat in the round.',
  },
  up_round_over: {
    code: 'move_up_round_over',
    message: 'The round is over: its seats no longer change.',
  },
  up_started: {
    code: 'move_up_started',
    message: 'A bout of the Lower Fighter has started: she can no longer move up.',
    team: 'A bout of the Lower team has started: it can no longer move up.',
  },
  up_forfeit_recorded: {
    code: 'move_up_forfeit_recorded',
    message: 'A forfeit or a card was recorded by hand on a bout of the Lower Fighter.',
    team: 'A forfeit or a card was recorded by hand on a bout of the Lower team.',
  },
  not_tiers: {
    code: 'move_up_not_tiers',
    message: 'A move-up takes an Upper seat for a Lower Fighter: the levels no longer fit.',
    team: 'A move-up takes an Upper seat for a Lower team: the levels no longer fit.',
  },
  // A move-up's second step gives the Upper seat to the Lower Fighter, seatless after the first:
  // its `taken` can only mean she left the Tournament meanwhile.
  up_out: {
    code: 'move_up_out',
    message: 'The Lower Fighter left the Tournament: she can no longer move up.',
    team: 'The Lower team left the Tournament: it can no longer move up.',
  },
};

/** The refusal of `call`'s answer: a move-up's own `taken` is the Lower Fighter's. */
const refusalOfAnswer = (call: string, answer: string) =>
  REFUSALS[call === 'move_up_pool_seat' && answer === 'taken' ? 'up_out' : answer];

/** The 409's body: a team Tournament reads the team words where the refusal names who refused. */
const bodyOf = ({ code, message, team }: Refusal, kind: EntrantKind) => ({
  code,
  message: kind === 'team' && team !== undefined ? team : message,
});

/**
 * A reserve takes the seat of a Fighter who left a pool round (S2 part 2, Task 13; spec "A
 * reserve", plan calls 8, 9 and 11): the next Fighter of the ranking after the round before who is
 * still in and has no seat in the round. One write in the database (`replace_pool_seat`, 0316)
 * gives her bouts new ones with the reserve's name, on their piste, time and referees. Rounds 2
 * and 3 only. Its writer's one caller is `BoutWritesService`, which then follows those who are out:
 * an opponent who is out forfeits the new bout, so the reserve has the win.
 *
 * The races named: two Replaces of one seat meet the round's lock, and the second reads `gone`. A
 * pad's Start being saved on one of her bouts is waited for, and then refuses. The reserve read
 * and the write are apart: a reserve taken meanwhile is the write's `taken`.
 */
@Injectable()
export class ReserveService {
  private readonly logger = new Logger(ReserveService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly rounds: PoolRoundsService,
    @Optional() private readonly scheduler?: NotificationSchedulerService,
  ) {}

  /** Who would take the seat, or why "Replace" waits. */
  async reserveOf(poolId: string, entrantId: string): Promise<ReserveAnswer> {
    const db = this.supabase.service;
    const seat = await seatPoolOf(db, poolId);
    const [held, next] = await Promise.all([
      refusalOf(db, seat.phaseId, entrantId),
      this.nextReserve(seat),
    ]);
    if (held) return { ...next, why: held };
    return next.reserve
      ? { ...next, why: 'ok' }
      : { reserve: null, moveUp: null, why: 'nobody_left' };
  }

  /**
   * The seat goes to `reserveId`, or with `upId` to that Lower Fighter, whose Lower seat goes to
   * `reserveId` (a move-up, one write: both or neither), under the round's lock; a refusal is a 409
   * by name. Everyone whose seat changed is told her Pool (call 9; the move-up's two).
   */
  async replaceSeat(poolId: string, entrantId: string, choice: SeatChoice, userId?: string) {
    const db = this.supabase.service;
    const seat = await seatPoolOf(db, poolId);
    // Read before the write: a failed read stops the Replace, and never hides its refusal.
    const kind = await storedKindOf(db, seat.tournamentId);
    const rules = await matchRulesetForTournament(db, seat.tournamentId);
    const before = await seatWordsOf(db, seat.phaseId);
    const call = choice.upId === undefined ? 'replace_pool_seat' : 'move_up_pool_seat';
    const { data, error } = await db.rpc(call, {
      p_phase: seat.phaseId,
      p_out: entrantId,
      ...(choice.upId === undefined ? {} : { p_up: choice.upId }),
      p_in: choice.reserveId,
      p_match_rules: rules.match_rules_id,
    });
    if (error) throw databaseFailed(`the call of ${call}`, error);
    if (data !== 'done') {
      const refusal = refusalOfAnswer(call, String(data));
      if (!refusal) throw new Error(`${call} answered ${String(data)}`);
      throw new ConflictException(bodyOf(refusal, kind));
    }
    await restampAfterInsert(db, { tournamentId: seat.tournamentId }, this.logger);
    await this.audit(seat, entrantId, choice, userId);
    if (this.scheduler) {
      const deps = {
        db,
        scheduler: this.scheduler,
        rankingAfter: (id: string, round: PoolRound) => this.rounds.rankingAfter(id, round),
      };
      tellRoundDrawnLater(deps, seat.phaseId, before);
    }
    return { poolId, round: seat.round, entrantId, ...choice };
  }

  private async nextReserve(seat: SeatPool): Promise<Omit<ReserveAnswer, 'why'>> {
    const db = this.supabase.service;
    // A team Tournament's out entrants are its teams that are out (slice 6 part 2, ruling 1427).
    const kind = await storedKindOf(db, seat.tournamentId);
    const [after, out, seats] = await Promise.all([
      this.rounds.rankingAfter(seat.tournamentId, (seat.round - 1) as PoolRound),
      outSinceByEntrantOf(db, seat.tournamentId, kind),
      seatsIn(db, seat.phaseId),
    ]);
    // Only a Fighter of the round before, as `roundCut` reads it: under "score first" one cut
    // earlier may rank above them, and the draw would never have picked her.
    const next = reserveOrder(after, seat).find(
      (row) =>
        row.lastRound === seat.round - 1 && !out.has(row.entrantId) && !seats.has(row.entrantId),
    );
    const reserve = next
      ? { entrantId: next.entrantId, name: next.displayName, place: next.rank }
      : null;
    if (seat.tier !== 'upper' || reserve === null) return { reserve, moveUp: null };
    // The best Lower Fighter in line, still in, whose seat may change (decision 59).
    for (const row of after.rows) {
      const lower = seats.get(row.entrantId);
      if (lower?.tier !== 'lower' || out.has(row.entrantId)) continue;
      if ((await refusalOf(db, seat.phaseId, row.entrantId)) !== null) continue;
      const moveUp = { entrantId: row.entrantId, name: row.displayName, poolName: lower.poolName };
      return { reserve, moveUp };
    }
    return { reserve, moveUp: null };
  }

  private async audit(seat: SeatPool, entrantId: string, choice: SeatChoice, userId?: string) {
    const moved = choice.upId !== undefined;
    const { error } = await insertAuditLog(this.supabase.service, {
      actorUserId: userId ?? null,
      action: moved ? 'pool.seat_moved_up' : 'pool.seat_replaced',
      entityType: 'pool',
      entityId: seat.poolId,
      payload: {
        phaseId: seat.phaseId,
        round: seat.round,
        out: entrantId,
        ...(moved ? { up: choice.upId } : {}),
        in: choice.reserveId,
      },
    });
    if (error)
      this.logger.warn(`No audit row for the reserve of Pool ${seat.poolId}: ${error.message}`);
  }
}

/** The Pool's phase, round and Tournament; a Pool of round 1 has no reserve (409). */
async function seatPoolOf(db: SupabaseClient, poolId: string): Promise<SeatPool> {
  const { data, error } = await db
    .from('pools')
    .select('id, phase_id, tier, phases!inner(round, tournament_id)')
    .eq('id', poolId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of pools', error);
  if (!data) throw new NotFoundException(`Pool ${poolId} not found`);
  const row = data as unknown as {
    phase_id: string;
    tier: PoolTier | null;
    phases: { round: number | null; tournament_id: string };
  };
  const round = (row.phases.round ?? 1) as PoolRound;
  if (round === 1) {
    throw new ConflictException({
      code: 'reserve_round_one',
      message: 'A reserve takes a seat of pool round 2 or 3: round 1 has no ranking before it.',
    });
  }
  return {
    poolId,
    phaseId: row.phase_id,
    round,
    tournamentId: row.phases.tournament_id,
    tier: row.tier ?? null,
  };
}

const HELD: readonly unknown[] = ['round_over', 'started', 'forfeit_recorded'];

/** Why the seat may not go to a reserve now, or null (`pool_seat_replace_refusal`, 0316, 0318). */
async function refusalOf(db: SupabaseClient, phaseId: string, entrantId: string) {
  const { data, error } = await db.rpc('pool_seat_replace_refusal', {
    p_phase: phaseId,
    p_out: entrantId,
  });
  if (error) throw databaseFailed('the call of pool_seat_replace_refusal', error);
  if (data === null) return null;
  if (!HELD.includes(data)) {
    throw new Error(`pool_seat_replace_refusal answered ${String(data)}`);
  }
  return data as Held;
}

/**
 * The entrants seated in one pool round, Fighters or teams, by side key (slice 6 part 2), each with
 * its Pool's level and name.
 */
async function seatsIn(
  db: SupabaseClient,
  phaseId: string,
): Promise<Map<string, { tier: PoolTier | null; poolName: string }>> {
  const { data, error } = await db
    .from('pool_members')
    .select('registration_id, team_id, pools!inner(phase_id, tier, name)')
    .eq('pools.phase_id', phaseId);
  if (error) throw databaseFailed('the read of pool_members', error);
  const rows = (data ?? []) as unknown as Array<{
    registration_id: string | null;
    team_id: string | null;
    pools: { tier: PoolTier | null; name: string };
  }>;
  return new Map(
    rows.flatMap((row) => {
      const entrant = sideKey(row.registration_id, row.team_id);
      return entrant === null
        ? []
        : [[entrant, { tier: row.pools.tier ?? null, poolName: row.pools.name }]];
    }),
  );
}
