import { Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
// A value import: Nest needs the runtime class for DI metadata.
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import {
  bracketHasChampion,
  ELIMINATION_PHASES,
  type BracketPhase,
} from '../format-progress/bracket-over';

/** The statuses a Tournament completes from. A draft stays a draft: completing it would show it. */
const OPEN_STATUSES = ['published', 'running'] as const;
/** An Event in these is over: nothing reopens one of its Tournaments. */
const OVER_EVENT_STATUSES = ['completed', 'archived'];

type Db = SupabaseService['service'];

/**
 * A Tournament completes by itself (ruling 892). Nothing did before: the status help said it
 * "moves to completed when the final has been fought", fighters never got "results published",
 * and its Event never auto-archived (the archive waits for every Tournament to be completed).
 *
 * A Tournament does not record whether a bracket follows its pools, so the end of its pools
 * proves nothing. Two rules, then:
 *   1. a Tournament with a bracket completes once its bracket has a champion: no bout of it left
 *      to fight, every bracket bout fought with a winner (a final lost by both fighters waits for
 *      the Event's end), and no grand-final reset owed that is not made yet;
 *   2. every Tournament still open completes with its Event. Silently when the Event went
 *      straight from draft to completed: that is old news (ruling 190).
 * A pools-only or Swiss-only Tournament completes by rule 2, or by hand before.
 *
 * And back: while its Event is not over, a completed Tournament runs again when one of its bouts
 * is reopened, when a correction makes a bout to fight (a grand-final reset), or when its Event
 * goes back from completed. It completes again, and announces again, when its bracket ends.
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
  ) {}

  /**
   * Asked when a bout ends, or ends again with another result. Completes an open Tournament whose
   * bracket has a champion (rule 1); runs again a completed one that has a bout to fight (a reset
   * a correction made) while its Event is not over. True when this call moved its status.
   */
  async settleAfterBout(tournamentId: string): Promise<boolean> {
    const status = await this.statusOf(tournamentId);
    if (status === 'completed') {
      return (await this.unfinishedBouts(tournamentId)) > 0 && (await this.reopen(tournamentId));
    }
    if (!isOpen(status) || !(await this.bracketHasChampion(tournamentId))) return false;
    return this.complete(tournamentId, status, true);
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
      if ((await this.unfinishedBouts(row.id)) > 0) await this.reopen(row.id);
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

  /** Bouts of the Tournament, pools included, that are neither completed nor voided. */
  private async unfinishedBouts(tournamentId: string): Promise<number> {
    const { count, error } = await this.db()
      .from('matches')
      .select('id, phases!inner(tournament_id)', { count: 'exact', head: true })
      .eq('phases.tournament_id', tournamentId)
      .not('status', 'in', '("completed","voided")');
    if (error) throw new Error(`bout count failed: ${error.message}`);
    // No count is no answer: read as a bout left, so nothing completes on it.
    return count ?? 1;
  }

  /** Rule 1 (`bracket-over.ts`). */
  private async bracketHasChampion(tournamentId: string): Promise<boolean> {
    const { data: phases, error } = await this.db()
      .from('phases')
      .select('id, type, config_json')
      .eq('tournament_id', tournamentId)
      .in('type', [...ELIMINATION_PHASES]);
    if (error) throw new Error(`phase read failed: ${error.message}`);
    return bracketHasChampion(this.db(), tournamentId, (phases ?? []) as BracketPhase[], () =>
      this.unfinishedBouts(tournamentId),
    );
  }

  // ── Writes ───────────────────────────────────────────────────────────────

  private async complete(tournamentId: string, before: string, announce: boolean) {
    if (!(await this.moveStatus(tournamentId, before, 'completed'))) return false;
    if (!announce) return true;
    try {
      await this.notificationEvents.resultsPublished(tournamentId);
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

function isOpen(status: string | undefined): status is (typeof OPEN_STATUSES)[number] {
  return (OPEN_STATUSES as readonly string[]).includes(status ?? '');
}
