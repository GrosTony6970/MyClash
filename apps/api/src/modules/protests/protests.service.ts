import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { databaseFailed, sequenceTaken } from '../../common/database-failed';
import { unreadable } from '../../common/log-reason';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { assertBoutTakes } from '../matches/bout-not-started';
import { cardSideColumns } from '../penalties/card-side';
import { alreadyVoided, entryNotFound, notASide } from '../matches/pad-refusals';
import { isSideOfBout, namedSideOf, type NamedSide } from '../matches/named-side';
import {
  assertEntryNotLocked,
  assertEntryScorer,
  entryBoutOf,
  savedEntryOf,
  type EntryBout,
} from '../matches/sheet-entry';
import { checkedEntryStamp, insertKeepingWho, type EntryStamp } from '../matches/slot-stamps';
import { OrganizationsService } from '../organizations/organizations.service';
import type { ScoringActor } from '../staff/staff.service';
import type { CreateProtestDto, VoidProtestDto } from './dto/protests.dto';

type Row = Record<string, unknown>;

const ENTRY = { table: 'match_protests', noun: 'protest' } as const;

/** The row of a new protest of `side`. */
function protestRow(
  bout: EntryBout,
  dto: CreateProtestDto,
  side: NamedSide,
  actor: ScoringActor | undefined,
  stamp: EntryStamp,
) {
  return {
    client_uuid: dto.clientUuid,
    match_id: bout.id,
    tournament_id: bout.tournamentId,
    ...cardSideColumns(side),
    sequence: dto.sequence,
    // The round open on the server when the protest arrives, as for a card; between rounds,
    // the round that just ended.
    round_number: bout.currentRound,
    clock_time_ms: dto.clockTimeMs ?? null,
    occurred_at: dto.occurredAt,
    by_user_id: actor?.userId ?? null,
    staff_account_id: actor?.staffAccountId ?? null,
    voided: false,
    ...stamp,
  };
}

/**
 * A protest ("réclamation"): one tap on the pad when a Fighter disputes the referee's call. It is
 * its own entry of the Match, beside its Exchanges and cards, and it never reaches the score: this
 * service holds no scoring service, so nothing here can recompute one. The doors are the card's
 * (`PenaltiesService.createPenalty`, `voidPenalty`) without what a card does to the score, and
 * without the card's refusal between rounds: a protest then is stamped with the round that just
 * ended (the design, call 5).
 */
@Injectable()
export class ProtestsService {
  // Every one REQUIRED (no `@Optional()`): without the guard a protest on an over Event would be
  // taken in silence, so a module that stops providing it must fail to start.
  constructor(
    private readonly supabase: SupabaseService,
    private readonly frozenResults: FrozenResultsGuard,
    private readonly orgs: OrganizationsService,
  ) {}

  /** A Match's protests, voided ones included, in the order of the pad's counter. */
  async listMatchProtests(matchId: string) {
    const { data, error } = await this.supabase.service
      .from('match_protests')
      .select('*')
      .eq('match_id', matchId)
      .order('sequence', { ascending: true });
    if (error) throw databaseFailed('the read of match_protests', error);
    return data ?? [];
  }

  async createProtest(matchId: string, dto: CreateProtestDto, actor?: ScoringActor) {
    const bout = await entryBoutOf(this.supabase.service, matchId);
    await assertEntryScorer(this.orgs, bout, actor);
    const saved = await savedEntryOf(this.supabase.service, ENTRY, matchId, dto.clientUuid);
    if (saved) return saved;
    // Every refusal AFTER the replay answer, as for a card: the pad reads a refusal as "never
    // taken" and holds a protest the server already has.
    await this.frozenResults.assertExchangeCreationAllowed(matchId, actor?.userId);
    assertEntryNotLocked(bout, actor);
    // The sides are not judged: protests are outside the operator's ruling of 2026-11-24, which
    // refuses a Start, a hit, a card and the colour swap of a bout waiting for a Fighter.
    await assertBoutTakes(
      this.supabase.service,
      { id: bout.id, status: bout.status, sides: 'not-judged' },
      { occurredAt: dto.occurredAt },
    );
    const side = this.sideOf(bout, dto);

    const db = this.supabase.service;
    const { data, error } = await insertKeepingWho(
      (stamp) =>
        db
          .from('match_protests')
          .insert(protestRow(bout, dto, side, actor, stamp))
          .select('*')
          .single(),
      await checkedEntryStamp(db, bout, side, dto.stamp),
      `Match ${matchId}`,
    );
    // By the database's code, never its text (the plan's call 7).
    if (error?.code === '23505') {
      // Two sends of one tap at once: the second meets the first's row.
      const raced = await savedEntryOf(db, ENTRY, matchId, dto.clientUuid);
      if (raced) return raced;
      // A fresh `client_uuid`: the table's other unique key, UNIQUE(match_id, sequence). A 400
      // the pad cures by reading the sheet and sending once more (call 6).
      throw sequenceTaken('the write of match_protests');
    }
    if (error) throw databaseFailed('the write of match_protests', error);
    return data;
  }

  /** The undo of a protest. On an over Event, a super admin's only, as a card's void is. */
  async voidProtest(protestId: string, dto: VoidProtestDto, actor?: ScoringActor) {
    const { data: found, error: readError } = await this.supabase.service
      .from('match_protests')
      .select('*')
      .eq('id', protestId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of match_protests', readError);
    if (!found) throw entryNotFound('Protest');
    const protest = found as Row;
    const bout = await entryBoutOf(this.supabase.service, protest['match_id'] as string);
    assertEntryNotLocked(bout, actor);
    await assertEntryScorer(this.orgs, bout, actor);
    if (protest['voided']) throw alreadyVoided('Protest');
    await this.frozenResults.assertResultMutationAllowed(bout.id, actor?.userId);

    const { data, error } = await this.supabase.service
      .from('match_protests')
      .update({ voided: true, voided_reason: dto.reason ?? null })
      .eq('id', protestId)
      .select('*')
      .single();
    // A server error, never a 400: the pad sends its undo again on a 5xx only.
    if (error) throw unreadable('the write of match_protests', error);
    return data;
  }

  /**
   * The side a protest names, judged by key and kind, as a card is. The sides are not judged as a
   * pair (above), so a side still null on the bout is refused here: no key equals null.
   */
  private sideOf(bout: EntryBout, dto: CreateProtestDto) {
    const side = namedSideOf(dto, 'protest');
    if (isSideOfBout(bout, side)) return side;
    throw notASide(
      side.kind === 'team'
        ? 'A protest is made by one of the two teams of the Match'
        : 'A protest is made by one of the two Fighters of the Match',
    );
  }
}
