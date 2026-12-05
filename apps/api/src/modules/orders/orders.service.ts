import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import type { DeclaredOrders, TeamOrder } from '@myclash/types/lineups';
import {
  ORDERS_ALREADY_DECLARED_CODE,
  ORDERS_BOUT_STARTED_CODE,
  ORDERS_INCOMPLETE_CODE,
  ORDERS_NOT_A_SIDE_CODE,
} from '@myclash/types/orders-refusals';
import { databaseFailed, isUniqueViolation, pagedReadOrFault } from '../../common/database-failed';
import { unreadable } from '../../common/log-reason';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { matchLocked } from '../matches/match-locked';
import { entryIdTaken, matchGone } from '../matches/pad-refusals';
import { teamsOfRows } from '../matches/slot-stamps';
import type { ScoringActor } from '../staff/staff.service';
import { SupabaseService } from '../supabase/supabase.service';
import type { CreateOrdersDto } from './dto/orders.dto';
import { declaredOrdersOf } from './orders-read';

/** What both doors answer: the bout's live pair, or null. */
export interface OrdersAnswer {
  orders: DeclaredOrders | null;
}

interface Bout {
  id: string;
  lockedAt: string | null;
  redTeamId: string | null;
  blueTeamId: string | null;
}

type DbError = { code?: string; message?: string } | null;

/** The key a member's row deleted since the check breaks at commit (deferred, 0301). */
const SLOT_KEY = 'match_orders_team_slot_id_fkey';
const isSlotGone = (error: DbError) =>
  error?.code === '23503' && Boolean(error.message?.includes(SLOT_KEY));
const isIncomplete = (error: DbError) =>
  error?.code === '23514' && error.message?.startsWith(`${ORDERS_INCOMPLETE_CODE}:`) === true;

/** A row the first check kept that a later check cleared: `checked` keeps each place where it was. */
const clearedSince = (before: readonly TeamOrder[], after: readonly TeamOrder[]) =>
  before.some((team, t) =>
    team.places.some((place, p) => place.teamSlotId !== null && !after[t]!.places[p]!.teamSlotId),
  );

const logger = new Logger('DeclaredOrders');

/**
 * A team Match's declared orders (0301, rulings 1252-1257, 1306): the pair, both teams' Orders in
 * one call, or the skip mark. An Order never reaches the score (hard rule 1).
 *
 * The first pair the server receives counts (1255): no tap time is asked (Call 3). A reset keeps a
 * pair, and a pair queued before a reset is taken after it (1306, Call 4): no reset check here.
 *
 * What a pad can meet. Before this service, the refuser (`authorizeMatchScoring`) answers 401,
 * 403 (`FORBIDDEN`) and a coded 404 `match_not_found` (the bout is gone; the pad files it as
 * `answerBoutGone`). The replay check answers `entry_id_taken` 400 (the id is another bout's
 * pair). After the replay answer:
 * `event_results_frozen` 409, `match_not_found` 400, `match_locked` 400, `orders_not_a_side` 400,
 * `orders_incomplete` 400, `orders_already_declared` 409, `orders_bout_started` 409,
 * `database_refused` 400; `BAD_REQUEST` 400 for a body of another shape; a 5xx, which it sends
 * again with the same `clientUuid`.
 */
@Injectable()
export class OrdersService {
  // Every one REQUIRED (no `@Optional()`), as `LineupsService`.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly frozenResults: FrozenResultsGuard,
  ) {}

  /** The bout's live pair, for the public door: a failed read is the database's answer. */
  async readOrders(matchId: string): Promise<OrdersAnswer> {
    const pairs = await pagedReadOrFault('the read of match_orders', () =>
      declaredOrdersOf(this.supabase.service, [matchId]),
    );
    return { orders: pairs.get(matchId) ?? null };
  }

  async createOrders(
    matchId: string,
    dto: CreateOrdersDto,
    actor: ScoringActor,
  ): Promise<OrdersAnswer> {
    if (await this.isStored(matchId, dto.clientUuid)) return this.answer(matchId);
    // Every refusal AFTER the replay answer: a pad holds a refused pair the server may already have.
    await this.frozenResults.assertExchangeCreationAllowed(matchId, actor.userId);
    const bout = await this.boutOf(matchId);
    if (bout.lockedAt && !actor.canOverrideLocked) throw matchLocked();
    if (!namesTheSides(bout, dto.teams)) throw ordersNotASide();
    const teams = dto.teams ? await this.checked(matchId, dto.teams) : null;
    return this.write(matchId, dto, actor, teams);
  }

  /** The one call, once more when a member's row went since the check (Call 8): two at most. */
  private async write(
    matchId: string,
    dto: CreateOrdersDto,
    actor: ScoringActor,
    teams: TeamOrder[] | null,
  ): Promise<OrdersAnswer> {
    let error = await this.call(matchId, dto, actor, teams);
    const again = teams && (await this.checkedAgain(matchId, teams, error));
    if (again) {
      error = await this.call(matchId, dto, actor, again);
      // Checked again, the gone row is cleared: the same key twice is a fault, sent again.
      if (isSlotGone(error)) throw unreadable('the call of record_match_orders', error!);
    }
    if (isUniqueViolation(error)) {
      // Another pair committed first (THE RACES): this one's own, sent twice at once, is answered.
      if (await this.isStored(matchId, dto.clientUuid)) return this.answer(matchId);
      throw ordersAlreadyDeclared();
    }
    if (error) throw writeRefused(error);
    return this.answer(matchId);
  }

  private async call(
    matchId: string,
    dto: CreateOrdersDto,
    actor: ScoringActor,
    teams: TeamOrder[] | null,
  ): Promise<DbError> {
    const { error } = await this.supabase.service.rpc('record_match_orders', {
      p_client_uuid: dto.clientUuid,
      p_match_id: matchId,
      p_orders: teams,
      p_replaces: dto.replaces ?? null,
      p_skip: dto.skip === true,
      p_by_user_id: actor.userId ?? null,
      p_staff_account_id: actor.staffAccountId ?? null,
    });
    return error;
  }

  /**
   * Call 8's two windows: a member's row deleted after the check fails the function's own read of
   * the rows (`orders_incomplete`), or the deferred key at commit (23503). The rows are checked
   * again; the pair to send once more, or null. After `orders_incomplete`, only when the check now
   * clears a row the first check kept: else the pair is wrong in itself, and the 400 stands.
   */
  private async checkedAgain(
    matchId: string,
    teams: readonly TeamOrder[],
    error: DbError,
  ): Promise<TeamOrder[] | null> {
    const slotGone = isSlotGone(error);
    if (!slotGone && !isIncomplete(error)) return null;
    const again = await this.checked(matchId, teams);
    if (!slotGone && !clearedSince(teams, again)) return null;
    const by = slotGone ? SLOT_KEY : ORDERS_INCOMPLETE_CODE;
    logger.warn(`Match ${matchId}: the row of a place has gone or moved since the check (${by})`);
    return again;
  }

  /**
   * Each named row checked as a stamp is (Call 8, `teamsOfRows`): a row of another team, or one
   * nobody knows, is cleared and logged by ids; the number stays.
   */
  private async checked(matchId: string, teams: readonly TeamOrder[]): Promise<TeamOrder[]> {
    const teamOf = await teamsOfRows(
      this.supabase.service,
      teams.flatMap((team) => team.places),
    );
    return teams.map(({ teamId, places }) => ({
      teamId,
      places: places.map(({ position, teamSlotId }) => {
        if (teamSlotId === null || teamOf.get(teamSlotId) === teamId) {
          return { position, teamSlotId };
        }
        logger.warn(
          `Match ${matchId}: number ${position} of team ${teamId} names row ${teamSlotId}, not a row of that team: cleared`,
        );
        return { position, teamSlotId: null };
      }),
    }));
  }

  /**
   * Whether this pad id's pair is stored on this bout, voided or not: then its answer is the bout's
   * live pair now. An id of another bout's pair is refused. A read that fails, for any reason, is a
   * 500, never "not stored": the pad would hold a pair the server has.
   */
  private async isStored(matchId: string, clientUuid: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('match_orders')
      .select('match_id')
      .eq('client_uuid', clientUuid);
    if (error) throw unreadable('the read of match_orders', error);
    const bouts = ((data ?? []) as Array<{ match_id: string }>).map((row) => row.match_id);
    if (bouts.includes(matchId)) return true;
    if (bouts.length > 0) throw entryIdTaken('orders');
    return false;
  }

  /** The bout's live pair, read after the call or the replay: a failure is a 500, sent again. */
  private async answer(matchId: string): Promise<OrdersAnswer> {
    try {
      const pairs = await declaredOrdersOf(this.supabase.service, [matchId]);
      return { orders: pairs.get(matchId) ?? null };
    } catch (err) {
      if (err instanceof PageReadFailed) throw unreadable('the read of match_orders', err);
      throw err;
    }
  }

  private async boutOf(matchId: string): Promise<Bout> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('id, locked_at, red_team_id, blue_team_id')
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw matchGone();
    const row = data as Record<string, string | null>;
    return {
      id: matchId,
      lockedAt: row['locked_at'] ?? null,
      redTeamId: row['red_team_id'] ?? null,
      blueTeamId: row['blue_team_id'] ?? null,
    };
  }
}

/** The bout has two teams, and a pair names each of them once. */
function namesTheSides(bout: Bout, teams: readonly TeamOrder[] | null | undefined): boolean {
  const sides = [bout.redTeamId, bout.blueTeamId];
  if (sides.includes(null)) return false;
  if (!teams) return true;
  const sent = new Set(teams.map((team) => team.teamId));
  return sent.size === 2 && [...sent].every((teamId) => sides.includes(teamId));
}

const ordersNotASide = () =>
  new BadRequestException({
    message: 'The teams sent are not the two teams of the Match',
    code: ORDERS_NOT_A_SIDE_CODE,
  });

const ordersAlreadyDeclared = () =>
  new ConflictException({
    message: 'The orders of this Match are already declared',
    code: ORDERS_ALREADY_DECLARED_CODE,
  });

/** What `record_match_orders` raises, by its code and the start of its message. */
const REFUSALS: ReadonlyArray<[code: string, prefix: string, refusal: () => Error]> = [
  ['P0001', 'orders_already_declared:', ordersAlreadyDeclared],
  [
    'P0001',
    'orders_bout_started:',
    () =>
      new ConflictException({
        message: 'The Match has started: its orders stay',
        code: ORDERS_BOUT_STARTED_CODE,
      }),
  ],
  ['23514', 'orders_not_a_side:', ordersNotASide],
  [
    '23514',
    'orders_incomplete:',
    () =>
      new BadRequestException({
        message: "A team's order is not each of its numbers once, by its own members",
        code: ORDERS_INCOMPLETE_CODE,
      }),
  ],
  ['P0001', 'match_not_found:', matchGone],
];

/** The function's own refusals, by its code and its words, before any other failure. */
function writeRefused(error: NonNullable<DbError>): Error {
  const own = REFUSALS.find(
    ([code, prefix]) => error.code === code && error.message?.startsWith(prefix) === true,
  );
  return own ? own[2]() : databaseFailed('the call of record_match_orders', error);
}
