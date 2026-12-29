import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
// A value import: Nest needs the runtime class for DI metadata.
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { FormatProgressService, type AsIfBouts } from '../format-progress/format-progress.service';

/** The statuses a Tournament completes from. A draft stays a draft: completing it would show it. */
const OPEN_STATUSES = ['published', 'running'] as const;
/** An Event in these is over: nothing reopens one of its Tournaments. */
const OVER_EVENT_STATUSES = ['completed', 'archived'];

type Db = SupabaseService['service'];

/**
 * A Tournament completes by itself (ruling 892), when the last part of its format is over (S4,
 * ruling 78: `FormatProgressService` answers, for this service and the final ranking alike).
 * Since S3 the format records what follows the Pools, so the end of the Pools can prove something.
 * Two rules:
 *   1. an open Tournament completes once the last part of its format is over: the bracket has a
 *      champion, the Swiss phase is finished (or finalised early), or the last pool round has no
 *      bout left. Asked after every bout end, a Swiss phase finalised, a format save, and a delete
 *      of bouts (`completeIfOver`, which never reopens);
 *   2. every Tournament still open completes with its Event. Silently when the Event went
 *      straight from draft to completed: that is old news (ruling 190).
 *
 * And back: while its Event is not over, a completed Tournament runs again when one of its bouts
 * is reopened, when a correction or a bout put back makes a bout to fight, when its Swiss phase is
 * resumed before its last round, or when its Event goes back from completed. It completes again,
 * and announces again, when its last part is over again. The bouts of a Swiss phase finalised
 * early, in the rounds after it, are set aside (ruling 80): they are never a bout left.
 *
 * The races: the last two bouts can end together, each asking rule 1; an organiser can save the
 * Tournament meanwhile. Every status write is a compare-and-set on the status read, so one writer
 * wins and the others write nothing; the results notice also holds a duplicate for a day. A
 * notice that fails puts the status back, so the next ask completes and announces again rather
 * than leaving a Tournament completed that told nobody.
 */
@Injectable()
export class TournamentCompletionService {
  private readonly logger = new Logger(TournamentCompletionService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly notificationEvents: NotificationEventsService,
    private readonly progress: FormatProgressService,
  ) {}

  /**
   * Who answers "do the places of this Tournament wait for the organiser?": a key of the runs of
   * Fighters exactly level with no pick, or null. Set by `TournamentPlacementService`, whose module
   * reaches this one. Unset only in a unit test.
   */
  private placesWait: (tournamentId: string) => Promise<string | null> = () =>
    Promise.resolve(null);

  askPlacesOf(ask: (tournamentId: string) => Promise<string | null>): void {
    this.placesWait = ask;
  }

  /**
   * A Tournament is completed, by itself or by the organiser. Its places are known: its Fighters are
   * told the results. Or they wait for the organiser, who is told that instead, and the results are
   * held back (`results_withheld`, 0359) until nobody is level without an answer.
   */
  async announce(tournamentId: string): Promise<void> {
    const waits = await this.placesWait(tournamentId);
    if (waits === null) {
      // Held back by an earlier end of this Tournament: told now, a later correction tells no more.
      if (await this.isWithheld(tournamentId)) await this.withhold(tournamentId, false);
      return this.notificationEvents.resultsPublished(tournamentId);
    }
    await this.withhold(tournamentId, true);
    this.notificationEvents.finalPlacesWait(tournamentId, waits);
  }

  /**
   * The places of a completed Tournament moved, by an answer or a correction. Held-back results are told
   * once nothing waits; only those: an old Event completed in silence stays silent (ruling 190), and an
   * answer changed later is no news. A correction that makes another tie tells the organisers; an answer
   * with another run left does not, for they are looking at it.
   */
  async placesMoved(tournamentId: string, by: 'answer' | 'correction'): Promise<void> {
    if ((await this.statusOf(tournamentId)) !== 'completed') return;
    const waits = await this.placesWait(tournamentId);
    if (waits !== null) {
      if (by === 'correction') this.notificationEvents.finalPlacesWait(tournamentId, waits);
      return;
    }
    // Compare-and-set: of two answers at once, one tells.
    if (!(await this.isWithheld(tournamentId)) || !(await this.withhold(tournamentId, false)))
      return;
    try {
      await this.notificationEvents.resultsPublished(tournamentId);
    } catch (err) {
      await this.withhold(tournamentId, true);
      throw err;
    }
  }

  private async isWithheld(tournamentId: string): Promise<boolean> {
    const { data, error } = await this.db()
      .from('tournaments')
      .select('id, results_withheld')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw new Error(`tournament read failed: ${error.message}`);
    return (data as { results_withheld?: boolean } | null)?.results_withheld === true;
  }

  /** True when this call changed it. */
  private async withhold(tournamentId: string, withheld: boolean): Promise<boolean> {
    const { data, error } = await this.db()
      .from('tournaments')
      .update({ results_withheld: withheld })
      .eq('id', tournamentId)
      .eq('results_withheld', !withheld)
      .select('id');
    if (error) throw new Error(`tournament results write failed: ${error.message}`);
    return (data ?? []).length > 0;
  }

  /**
   * Asked when a bout ends, ends again with another result, or is put back; when a Swiss phase is
   * finalised; when a format save changed the format. Completes an open Tournament whose last part
   * is over (rule 1); runs again a completed one that has a bout to fight (a reset a correction
   * made, a bout put back) while its Event is not over. True when this call moved its status.
   */
  async settleAfterBout(tournamentId: string): Promise<boolean> {
    const status = await this.statusOf(tournamentId);
    if (status === 'completed') {
      if ((await this.progress.boutsLeft(tournamentId)) > 0) return this.reopen(tournamentId);
      // Not waited for: it reads the whole final ranking, and a scoring pad waits on this save.
      void this.placesMoved(tournamentId, 'correction').catch((err: unknown) =>
        this.logger.warn(`After a correction in Tournament ${tournamentId}: ${describe(err)}`),
      );
      return false;
    }
    return this.completeIfOverFrom(tournamentId, status);
  }

  /**
   * Bouts were deleted (a Fighter's, a Pool's, a round's, a bracket's): an open Tournament may be
   * over now (rule 1). Never reopens: a delete makes no bout to fight, so a completed Tournament
   * with bouts left was ended by hand, and stays ended. True when this call completed it.
   */
  async completeIfOver(tournamentId: string): Promise<boolean> {
    return this.completeIfOverFrom(tournamentId, await this.statusOf(tournamentId));
  }

  private async completeIfOverFrom(tournamentId: string, status: string | undefined) {
    if (!isOpen(status) || !(await this.progress.lastPartOver(tournamentId)).over) return false;
    return this.complete(tournamentId, status, true);
  }

  /** Whether rule 1 completes the Tournament once its bouts are `asIf`. Asked before a press; writes nothing. */
  async completesOnce(tournamentId: string, asIf: AsIfBouts): Promise<boolean> {
    if (!isOpen(await this.statusOf(tournamentId))) return false;
    return (await this.progress.lastPartOver(tournamentId, asIf)).over;
  }

  /**
   * A Swiss phase was resumed: a completed Tournament runs again unless its last part is still
   * over (a phase finalised after its last round stays finished; one finalised before it does not,
   * though no bout is paired yet).
   */
  async reopenUnlessOver(tournamentId: string): Promise<void> {
    if ((await this.statusOf(tournamentId)) !== 'completed') return;
    if (!(await this.progress.lastPartOver(tournamentId)).over) await this.reopen(tournamentId);
  }

  /** A bout of this Tournament is about to be reopened: a completed one runs again. */
  async reopenForBoutUndone(tournamentId: string): Promise<void> {
    if ((await this.statusOf(tournamentId)) === 'completed') await this.reopen(tournamentId);
  }

  /** Rule 2, asked when an Event completes. The ids of the Tournaments this call completed. */
  async completeOpenTournaments(
    eventId: string,
    options: { announce: boolean } = { announce: true },
  ): Promise<string[]> {
    const rows = await this.tournamentsOf(eventId, [...OPEN_STATUSES]);
    const completed: string[] = [];
    for (const row of rows) {
      if (await this.complete(row.id, row.status, options.announce)) completed.push(row.id);
    }
    return completed;
  }

  /** An Event went back from completed: each completed Tournament with a bout left runs again. */
  async reopenUnfinishedOfEvent(eventId: string): Promise<void> {
    for (const row of await this.tournamentsOf(eventId, ['completed'])) {
      if ((await this.progress.boutsLeft(row.id)) > 0) await this.reopen(row.id);
    }
  }

  // ── Reads ────────────────────────────────────────────────────────────────

  private async statusOf(tournamentId: string): Promise<string | undefined> {
    const { data, error } = await this.db()
      .from('tournaments')
      .select('id, status')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw new Error(`tournament read failed: ${error.message}`);
    return (data as { status?: string } | null)?.status;
  }

  private async tournamentsOf(
    eventId: string,
    statuses: string[],
  ): Promise<Array<{ id: string; status: string }>> {
    const { data, error } = await this.db()
      .from('tournaments')
      .select('id, status')
      .eq('event_id', eventId)
      .in('status', statuses);
    if (error) throw new Error(`tournament read failed: ${error.message}`);
    return (data ?? []) as Array<{ id: string; status: string }>;
  }

  // ── Writes ───────────────────────────────────────────────────────────────

  private async complete(tournamentId: string, before: string, announce: boolean) {
    if (!(await this.moveStatus(tournamentId, before, 'completed'))) return false;
    if (!announce) return true;
    try {
      await this.announce(tournamentId);
    } catch (err) {
      // Put the status back, so the next ask completes and announces again.
      await this.moveStatus(tournamentId, 'completed', before);
      throw err;
    }
    return true;
  }

  private async reopen(tournamentId: string): Promise<boolean> {
    if (await this.eventIsOver(tournamentId)) return false;
    return this.moveStatus(tournamentId, 'completed', 'running');
  }

  private async eventIsOver(tournamentId: string): Promise<boolean> {
    const { data, error } = await this.db()
      .from('tournaments')
      .select('id, events!inner(status)')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw new Error(`event read failed: ${error.message}`);
    const embed = (data as { events?: unknown } | null)?.events;
    const event = (Array.isArray(embed) ? embed[0] : embed) as { status?: string } | null;
    // An Event that cannot be read is treated as over: nothing reopens on no answer.
    return !event?.status || OVER_EVENT_STATUSES.includes(event.status);
  }

  /** The compare-and-set every status write goes through. True when this call moved it. */
  private async moveStatus(tournamentId: string, from: string, to: string): Promise<boolean> {
    const { data, error } = await this.db()
      .from('tournaments')
      .update({ status: to, updated_at: new Date().toISOString() })
      .eq('id', tournamentId)
      .eq('status', from)
      .select('id');
    if (error) throw new Error(`tournament status write failed: ${error.message}`);
    const moved = (data ?? []).length > 0;
    this.logger.log(
      moved
        ? `Tournament ${tournamentId}: ${from} → ${to}`
        : `Tournament ${tournamentId} moved from ${from} meanwhile: not set to ${to}`,
    );
    return moved;
  }

  private db(): Db {
    return this.supabase.service;
  }
}

const describe = (err: unknown) => (err instanceof Error ? err.message : String(err));

function isOpen(status: string | undefined): status is (typeof OPEN_STATUSES)[number] {
  return (OPEN_STATUSES as readonly string[]).includes(status ?? '');
}
