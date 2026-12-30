import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { databaseFailed, sequenceTaken } from '../../common/database-failed';
import { unreadable } from '../../common/log-reason';
import { assertBoutTakes } from '../matches/bout-not-started';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { scoredAtServer } from '../matches/late-press';
import { isSideOfBout, namedSideOf, type NamedSide } from '../matches/named-side';
import { alreadyVoided, entryNotFound, notASide } from '../matches/pad-refusals';
import { scoreReplayedEntry } from '../matches/replayed-entry';
import { rescoreAfterSave } from '../matches/rescore-after-save';
import { scoringAwaitsRoundAdvance } from '../matches/round-awaits-advance';
import { asScoreRow } from '../matches/score-rows';
import { ScoringService } from '../matches/scoring.service';
import {
  assertEntryNotLocked,
  assertEntryScorer,
  entryBoutOf,
  savedEntryOf,
  type EntryBout,
} from '../matches/sheet-entry';
import { OrganizationsService } from '../organizations/organizations.service';
import { cardSideColumns } from '../penalties/card-side';
import type { ScoringActor } from '../staff/staff.service';
import type { CreateScoreCorrectionDto } from './dto/score-corrections.dto';

type Row = Record<string, unknown>;

const TABLE = 'match_score_corrections';
const ENTRY = { table: TABLE, noun: 'correction' } as const;

/** The columns the public list shows: the ones 0376 grants. Never which account recorded it. */
const PUBLIC_COLUMNS =
  'id, client_uuid, match_id, tournament_id, registration_id, team_id, points, sequence, ' +
  'round_number, clock_time_ms, occurred_at, recorded_at, voided';

/** The row of a new correction of `side`. */
function correctionRow(
  bout: EntryBout,
  dto: CreateScoreCorrectionDto,
  side: NamedSide,
  actor: ScoringActor | undefined,
) {
  return {
    client_uuid: dto.clientUuid,
    match_id: bout.id,
    tournament_id: bout.tournamentId,
    ...cardSideColumns(side),
    points: dto.points,
    sequence: dto.sequence,
    // The round open on the server when it arrives, as a card's.
    round_number: bout.currentRound,
    clock_time_ms: dto.clockTimeMs ?? null,
    occurred_at: dto.occurredAt,
    by_user_id: actor?.userId ?? null,
    staff_account_id: actor?.staffAccountId ?? null,
    voided: false,
  };
}

/**
 * A score correction (ruling 2054): the head referee adds points to one side of a Match, or takes
 * some. It counts in the score of the Match, where a card's points do, and nowhere as a hit.
 *
 * Unlike a hit or a card, a new one ASKS before it is written (ruling 226): it exists to change a
 * result, so on a finished Match it lands whole or not at all.
 */
@Injectable()
export class ScoreCorrectionsService {
  // Every one REQUIRED: without the guard a correction of an over Event would be taken in silence,
  // and without the scorer it would be saved and never counted.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly frozenResults: FrozenResultsGuard,
    private readonly orgs: OrganizationsService,
    private readonly scoring: ScoringService,
  ) {}

  /** A Match's corrections, voided ones included, in the order of the pad's counter. */
  async list(matchId: string) {
    const { data, error } = await this.supabase.service
      .from(TABLE)
      .select(PUBLIC_COLUMNS)
      .eq('match_id', matchId)
      .order('sequence', { ascending: true });
    if (error) throw databaseFailed(`the read of ${TABLE}`, error);
    return data ?? [];
  }

  async create(matchId: string, dto: CreateScoreCorrectionDto, actor?: ScoringActor) {
    const db = this.supabase.service;
    const bout = await entryBoutOf(db, matchId);
    await assertEntryScorer(this.orgs, bout, actor);
    const saved = await savedEntryOf(db, ENTRY, matchId, dto.clientUuid);
    if (saved) return this.replayed(matchId, saved, dto);
    // Every refusal AFTER the replay answer, as for a card: the pad reads a refusal as "never
    // taken" and holds a correction the server already has.
    const side = await this.sideTaken(bout, dto, actor);
    const row = correctionRow(bout, dto, side, actor);
    await this.scoring.assertScoreCorrectionLands(matchId, { addScoreRows: [asScoreRow(row)] });

    const { data, error } = await db.from(TABLE).insert(row).select('*').single();
    // By the database's code, never its text.
    if (error?.code === '23505') {
      // Two sends of one tap at once: the second meets the first's row.
      const raced = await savedEntryOf(db, ENTRY, matchId, dto.clientUuid);
      if (raced) return this.replayed(matchId, raced, dto);
      // UNIQUE(match_id, sequence): a 400 the pad cures by reading the sheet and sending once more.
      throw sequenceTaken(`the write of ${TABLE}`);
    }
    if (error) throw databaseFailed(`the write of ${TABLE}`, error);
    await this.scoring.recomputeCorrectedScore(matchId, scoredAtServer(dto));
    return data;
  }

  /** The undo of a correction. On an over Event, a super admin's only, as a card's void is. */
  async void(correctionId: string, actor?: ScoringActor) {
    const db = this.supabase.service;
    const { data: found, error: readError } = await db
      .from(TABLE)
      .select('*')
      .eq('id', correctionId)
      .maybeSingle();
    if (readError) throw databaseFailed(`the read of ${TABLE}`, readError);
    if (!found) throw entryNotFound('Score correction');
    const correction = found as Row;
    const bout = await entryBoutOf(db, correction['match_id'] as string);
    assertEntryNotLocked(bout, actor);
    await assertEntryScorer(this.orgs, bout, actor);
    if (correction['voided']) throw alreadyVoided('Score correction');
    await this.frozenResults.assertResultMutationAllowed(bout.id, actor?.userId);
    await this.scoring.assertNoRecordHolds(bout.id);
    await this.scoring.assertScoreCorrectionLands(bout.id, { dropScoreRowIds: [correctionId] });

    const { data, error } = await db
      .from(TABLE)
      .update({ voided: true })
      .eq('id', correctionId)
      .select('*')
      .single();
    // A server error, never a 400: the pad sends its undo again on a 5xx only.
    if (error) throw unreadable(`the write of ${TABLE}`, error);
    await rescoreAfterSave(bout.id, 'score-corrections/void', () =>
      this.scoring.recomputeCorrectedScore(bout.id),
    );
    return data;
  }

  /** The side a new correction names, once the Match may take one. */
  private async sideTaken(
    bout: EntryBout,
    dto: CreateScoreCorrectionDto,
    actor?: ScoringActor,
  ): Promise<NamedSide> {
    await this.frozenResults.assertExchangeCreationAllowed(bout.id, actor?.userId);
    assertEntryNotLocked(bout, actor);
    await assertBoutTakes(
      this.supabase.service,
      {
        id: bout.id,
        status: bout.status,
        sides: { red: bout.redSideId, blue: bout.blueSideId },
      },
      { occurredAt: dto.occurredAt },
    );
    // Between rounds, `current_round` names a round whose result is banked already.
    if (bout.awaitingRoundAdvance) throw scoringAwaitsRoundAdvance();
    const side = namedSideOf(dto, 'correction');
    if (!isSideOfBout(bout, side)) {
      throw notASide('A score correction names one of the two sides of the Match');
    }
    // A record holds the score: the correction would be saved, and the board would not move.
    await this.scoring.assertNoRecordHolds(bout.id);
    return side;
  }

  /** A correction sent again is answered with its saved row, and its Match is scored again. */
  private async replayed(matchId: string, saved: Row, dto: CreateScoreCorrectionDto) {
    const { supabase, frozenResults, scoring } = this;
    const recomputeSheetAgain = (id: string, causedAt?: string) =>
      scoring.recomputeCorrectedScore(id, causedAt);
    const deps = { db: supabase.service, frozenResults, scoring: { recomputeSheetAgain } };
    await scoreReplayedEntry(deps, matchId, saved, scoredAtServer(dto));
    return saved;
  }
}
