import { Injectable } from '@nestjs/common';
import type { LineupRow } from '@myclash/types/lineups';
import { databaseFailed, isUniqueViolation } from '../../common/database-failed';
import { unreadable } from '../../common/log-reason';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { assertScoredAfterLastReset } from '../matches/hit-before-reset';
import { OLDEST_PRESS_MS, pressedAtServer, pressTooOld } from '../matches/late-press';
import { matchLocked } from '../matches/match-locked';
import { isSideOfBout, sideKindsOf, type BoutSideKinds } from '../matches/named-side';
import { entryIdTaken, lineupNotASide, matchGone } from '../matches/pad-refusals';
import { checkedEntryStamp, insertKeepingWho } from '../matches/slot-stamps';
import { personName } from '../referees/referee-match-assignments';
import type { ScoringActor } from '../staff/staff.service';
import { SupabaseService } from '../supabase/supabase.service';
import type { CreateLineupDto } from './dto/lineups.dto';

/** The row and the name, as `lineups()` selects them. */
interface StoredLineup {
  id: string;
  match_id: string;
  team_id: string;
  turn: number;
  position: number;
  team_slot_id: string | null;
  occurred_at: string;
  recorded_at: string;
  voided: boolean;
  team_slots: {
    person_id: string | null;
    persons: { given_name: string | null; family_name: string | null } | null;
  } | null;
}

/** Its sides (`BoutSideKinds`): a team's key, null for a Fighter or a side not known. */
interface Bout extends BoutSideKinds {
  id: string;
  lockedAt: string | null;
}

/** What `record_match_lineup` (0296) raises, by its code and the start of its message. */
const NOT_A_SIDE = 'lineup_not_a_side:';
const BOUT_GONE = 'match_not_found:';

/**
 * Who is on the piste for each team of a Match: one row per "Who starts?" pick or change (0296). It
 * never reaches the score, and it asks nothing of the bout's status: a "Who starts?" pick is sent
 * before the Start it belongs to.
 *
 * Which tap of a turn is the later one is the server's estimate: each is placed by its age, so it
 * moves by the time its request took. A pad that corrects its own tap names it (`rewrites`), and
 * then the times are not asked. Two different tablets still differ by their requests' delays.
 *
 * What a pad can meet, after the replay answer: `event_results_frozen` 409, `match_not_found` 400
 * (404 from the route's own check), `match_locked` 400, `lineup_not_a_side` 400,
 * `clock_press_too_old` 409, `scored_before_reset` 409, `entry_id_taken` 400, `database_refused` 400;
 * `BAD_REQUEST` 400 for a body of another shape; a 5xx, which it sends again with the same
 * `clientUuid`.
 */
@Injectable()
export class LineupsService {
  // Every one REQUIRED (no `@Optional()`), as `ProtestsService`.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly frozenResults: FrozenResultsGuard,
  ) {}

  /** Every line-up of a Match, voided ones included: the pad's kept list needs the voids. */
  async listMatchLineups(matchId: string): Promise<LineupRow[]> {
    const { data, error } = await this.lineups()
      .eq('match_id', matchId)
      .order('turn', { ascending: true })
      .order('occurred_at', { ascending: true });
    if (error) throw databaseFailed('the read of match_lineups', error);
    return ((data ?? []) as unknown as StoredLineup[]).map(wireOf);
  }

  async createLineup(
    matchId: string,
    dto: CreateLineupDto,
    actor: ScoringActor,
  ): Promise<LineupRow> {
    // First of all: the reads below must not move the tap.
    const nowMs = Date.now();
    const saved = await this.savedLineupOf(matchId, dto.clientUuid);
    if (saved) return saved;
    // Every refusal AFTER the replay answer: the pad reads a refusal as "never taken" and holds a
    // line-up the server already has.
    await this.frozenResults.assertExchangeCreationAllowed(matchId, actor.userId);
    const bout = await this.boutOf(matchId);
    if (bout.lockedAt && !actor.canOverrideLocked) throw matchLocked();
    if (!isSideOfBout(bout, { kind: 'team', id: dto.teamId })) throw lineupNotASide();
    const occurredAt = placedTap(dto, nowMs);
    await assertScoredAfterLastReset(this.supabase.service, matchId, occurredAt);
    const teamSlotId = await this.checkedRow(bout, dto);
    return this.write(matchId, dto, { actor, occurredAt, teamSlotId });
  }

  /** The member's row, checked as a stamp is (ruling 1183): a wrong one is cleared, and logged. */
  private async checkedRow(bout: Bout, dto: CreateLineupDto): Promise<string | null> {
    const stamp = await checkedEntryStamp(
      this.supabase.service,
      bout,
      { kind: 'team', id: dto.teamId },
      { teamSlotId: dto.teamSlotId, position: dto.position },
    );
    // The number stays, whoever holds it: the column is never null.
    return stamp.team_slot_id;
  }

  /** The one write, "the later tap wins, or the correction" (0296), and the row it left. */
  private async write(
    matchId: string,
    dto: CreateLineupDto,
    tap: { actor: ScoringActor; occurredAt: string; teamSlotId: string | null },
  ): Promise<LineupRow> {
    const { data, error } = await insertKeepingWho(
      (who) =>
        this.supabase.service.rpc('record_match_lineup', {
          p_client_uuid: dto.clientUuid,
          p_match_id: matchId,
          p_team_id: dto.teamId,
          p_turn: dto.turn,
          p_position: dto.position,
          p_team_slot_id: who.team_slot_id,
          p_occurred_at: tap.occurredAt,
          p_by_user_id: tap.actor.userId ?? null,
          p_staff_account_id: tap.actor.staffAccountId ?? null,
          p_rewrites: dto.rewrites ?? null,
        }),
      { team_slot_id: tap.teamSlotId },
      `Match ${matchId}`,
    );
    if (isUniqueViolation(error)) {
      // Another row holds this id (the turn's own key is no refusal: 0296 overwrites on it). Two
      // sends of one tap at once, the first one's row voided meanwhile, or the id saved meanwhile for
      // another turn or bout. Answered as the first read would be; a row gone since is refused below.
      const raced = await this.savedLineupOf(matchId, dto.clientUuid);
      if (raced) return raced;
    }
    if (error) throw writeRefused(error);
    const [stored] = (data ?? []) as Array<{ id: string }>;
    // The function always answers one row (0296): none is a fault, sent again by the pad.
    if (!stored) throw new Error(`No line-up of match ${matchId} was answered`);
    return this.storedLineup(stored.id);
  }

  /** The function answers the bare row: read again, with the name. */
  private async storedLineup(id: string): Promise<LineupRow> {
    const { data, error } = await this.lineups().eq('id', id).single();
    // A 500 on ANY failure, so the pad sends again: the row is saved, and a replay answers it.
    if (error) throw unreadable('the read of match_lineups', error);
    return wireOf(data as unknown as StoredLineup);
  }

  /**
   * The saved line-up this pad id names, or null. A `client_uuid` is unique across every bout, so a
   * row of another bout is no replay of this one: refused, as a protest's is. A read that fails, for
   * any reason, is a 500, never "not saved".
   */
  private async savedLineupOf(matchId: string, clientUuid: string): Promise<LineupRow | null> {
    const { data, error } = await this.lineups().eq('client_uuid', clientUuid).maybeSingle();
    if (error) throw unreadable('the read of match_lineups', error);
    const stored = data as unknown as StoredLineup | null;
    if (stored && stored.match_id !== matchId) throw entryIdTaken('line-up');
    return stored && wireOf(stored);
  }

  private async boutOf(matchId: string): Promise<Bout> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('id, locked_at, red_team_id, blue_team_id')
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw matchGone();
    const row = data as { id: string; locked_at: string | null };
    return { id: row.id, lockedAt: row.locked_at, ...sideKindsOf(row) };
  }

  /** The one read of line-ups, of every answer. No account id: the list is public. */
  private lineups() {
    return this.supabase.service
      .from('match_lineups')
      .select(
        'id, match_id, team_id, turn, position, team_slot_id, occurred_at, recorded_at, voided, team_slots(person_id, persons(given_name, family_name))',
      );
  }
}

/**
 * When the tap was made, on the server's clock: by its age, never "now" (`pressedAtServer`). A tap
 * placed at "now" would beat every real later tap of its turn, so one over a day old is refused, as
 * a clock press is.
 */
function placedTap(dto: CreateLineupDto, nowMs: number): string {
  const tappedMs = pressedAtServer({ pressedAt: dto.occurredAt, sentAt: dto.sentAt }, nowMs);
  if (nowMs - tappedMs > OLDEST_PRESS_MS) throw pressTooOld();
  return new Date(tappedMs).toISOString();
}

/** The function's own refusals, by its code and its words on one line, before any other failure. */
function writeRefused(error: { code?: string; message?: string }): Error {
  if (error.code === '23514' && error.message?.startsWith(NOT_A_SIDE)) return lineupNotASide();
  if (error.code === 'P0001' && error.message?.startsWith(BOUT_GONE)) return matchGone();
  return databaseFailed('the call of record_match_lineup', error);
}

/** A row as both doors answer it: every time in one form (milliseconds, `Z`). */
function wireOf(row: StoredLineup): LineupRow {
  const person = row.team_slots?.persons;
  return {
    id: row.id,
    teamId: row.team_id,
    turn: row.turn,
    position: row.position,
    teamSlotId: row.team_slot_id,
    name: person ? personName(person) : null,
    // A force delete keeps the row and drops its Person (ruling 1181).
    removed: row.team_slots?.person_id === null,
    occurredAt: new Date(row.occurred_at).toISOString(),
    recordedAt: new Date(row.recorded_at).toISOString(),
    voided: row.voided,
  };
}
