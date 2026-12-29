import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { ScheduleChangeAnswer, ScheduleChanges } from '@myclash/types';
import { hasStartedStatus, PISTE_BUSY_CODE } from '@myclash/types';
import { assertEventMember } from '../../../common/auth/event-authz';
import { ANONYMOUS_USER_ID } from '../../../common/auth/request-user';
import { databaseFailed } from '../../../common/database-failed';
import { completedEventRefusal } from '../../../common/event-readonly/event-readonly.guard';
import { inListChunks } from '../../../common/postgrest-in-list';
// Value imports, not `import type`, which erases the DI metadata.
import { MatchPlacementService, type MatchPlacement } from '../../matches/match-placement.service';
import { MatchAlertRefresherService } from '../../notifications/match-alert-refresher.service';
import { OrganizationsService } from '../../organizations/organizations.service';
import { blockOfRow } from '../../programme/block-row';
import { assertBarsInHours } from '../../programme/day-hours-doors';
import { SupabaseService } from '../../supabase/supabase.service';
import {
  closedOnCompleted,
  movesOrGrows,
  sidesOf,
  summaryOf,
  type StoredChange,
} from './change-summary';
import { differs, type PlanSide, type RowChange } from './plan-change';
import { readPlan } from './read-plan';
import { ScheduleChangesService } from './schedule-changes.service';

/** Undo goes back 24 hours (ruling 1860): the list, and a press on a page left open. */
const aDayAgo = () => new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

/** The bars the button puts on another day or at another time, or makes again. */
function barsGoing(bars: readonly RowChange[], redo: boolean) {
  const { here, there } = sidesOf(redo);
  const timeOf = (bar: PlanSide) => [bar?.['day_index'], bar?.['start_time'], bar?.['end_time']];
  return bars
    .filter((bar) => bar[there] && String(timeOf(bar[here])) !== String(timeOf(bar[there])))
    .map((bar) => {
      const was = bar[here] ? blockOfRow({ id: bar.id, ...bar[here] }, false) : undefined;
      return { ...blockOfRow({ id: bar.id, ...bar[there] }, false), was };
    });
}

/** One press: whose, in which Event, on which change, and which of the two buttons. */
export interface Press {
  eventId: string;
  changeId: string;
  userId: string;
  redo: boolean;
}

/**
 * The two buttons of the schedule board. `apply_schedule_change` (0357) decides and writes, whole, under
 * its locks. Three things are asked here first. The piste must be free, as for every placement: another
 * bout can have taken the old place. The old times must be inside the hours of the day, which can have
 * been cut since (ruling 1878). And only a person's own change is found, by its id.
 */
@Injectable()
export class ScheduleUndoService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    private readonly changes: ScheduleChangesService,
    private readonly placement: MatchPlacementService,
    private readonly matchAlerts: MatchAlertRefresherService,
  ) {}

  /** What each button would act on, of this person's own changes of the last 24 hours. */
  async list(eventId: string, userId: string): Promise<ScheduleChanges> {
    if (userId === ANONYMOUS_USER_ID) throw new UnauthorizedException('Organizer session required');
    await assertEventMember({ supabase: this.supabase, orgs: this.orgs }, eventId, userId);
    const [undo, redo, completed] = await Promise.all([
      this.newest(eventId, userId, false),
      this.newest(eventId, userId, true),
      this.isCompleted(eventId),
    ]);
    // A button that the press would be refused for is off.
    const shown = (change: StoredChange | null, isRedo: boolean) =>
      change && !(completed && closedOnCompleted(change.kind)) ? summaryOf(change, isRedo) : null;
    return { undo: shown(undo, false), redo: shown(redo, true) };
  }

  private async isCompleted(eventId: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('events')
      .select('status')
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    return (data as { status: string } | null)?.status === 'completed';
  }

  /** The last change made, or the last one undone. */
  private async newest(
    eventId: string,
    userId: string,
    redo: boolean,
  ): Promise<StoredChange | null> {
    const own = this.supabase.service
      .from('schedule_changes')
      .select('id, kind, bars, bouts')
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .gt('created_at', aDayAgo());
    const { data, error } = await (
      redo
        ? own.not('undone_at', 'is', null).order('undone_at', { ascending: false })
        : own.is('undone_at', null).order('created_at', { ascending: false })
    )
      .limit(1)
      .maybeSingle();
    if (error) throw databaseFailed('the read of schedule_changes', error);
    return data as unknown as StoredChange | null;
  }

  async press(press: Press): Promise<ScheduleChangeAnswer> {
    await this.changes.assertMayPlan(press.eventId, press.userId);
    return this.changes.inTurn(press.eventId, () => this.apply(press));
  }

  private async apply({ eventId, changeId, userId, redo }: Press): Promise<ScheduleChangeAnswer> {
    const { data: change, error } = await this.supabase.service
      .from('schedule_changes')
      .select('id, kind, bars, bouts')
      .eq('id', changeId)
      .eq('event_id', eventId)
      .eq('user_id', userId)
      .gt('created_at', aDayAgo())
      .maybeSingle();
    if (error) throw databaseFailed('the read of schedule_changes', error);
    if (!change) return { answer: 'none' };
    const { kind, bars, bouts } = change as unknown as StoredChange;
    if (closedOnCompleted(kind) && (await this.isCompleted(eventId))) {
      throw completedEventRefusal();
    }
    await assertBarsInHours(this.supabase.service, eventId, barsGoing(bars, redo));
    try {
      await this.assertPistesFree(eventId, bouts, redo);
    } catch (refusal) {
      await this.dropWhenForGood(refusal, changeId);
      throw refusal;
    }

    const { data, error: failed } = await this.supabase.service.rpc('apply_schedule_change', {
      p_change: changeId,
      p_event: eventId,
      p_user: userId,
      p_redo: redo,
    });
    if (failed) throw databaseFailed('the call of apply_schedule_change', failed);
    const answer = (data as ScheduleChangeAnswer | null) ?? { answer: 'none' };
    if (answer.answer === 'done') {
      const moved = bouts.map((bout) => bout.id).filter((id) => !answer.kept.includes(id));
      if (moved.length > 0) await this.matchAlerts.refresh(moved);
    }
    return answer;
  }

  /**
   * Another bout can hold the old place now: refused with its name, and the change stays on the list, for
   * a second press once the place is free. Asked only for the bouts that move or change length: a mark
   * alone needs no piste. Not asked when the function will refuse the change itself: a bout moved since,
   * or a bout or a piste that is gone. The bouts of the change may overlap each other (`undoOf`).
   */
  private async assertPistesFree(
    eventId: string,
    bouts: readonly RowChange[],
    redo: boolean,
  ): Promise<void> {
    if (bouts.length === 0) return;
    const { here, there } = sidesOf(redo);
    const [plan, waiting, pistes] = await Promise.all([
      readPlan(this.supabase.service, eventId),
      this.waitingOf(bouts.map((bout) => bout.id)),
      this.pistesOf(eventId),
    ]);
    const now = new Map(plan.bouts.map((row) => [row.id, row]));
    if (bouts.some((bout) => !now.has(bout.id))) return;
    const going = bouts.filter((bout) => waiting.has(bout.id));
    if (going.some((bout) => differs(now.get(bout.id), bout[here]))) return;
    const placements = going
      .filter(movesOrGrows)
      .map((bout) => ({ matchId: bout.id, ...placementOf(bout[there]!) }));
    if (placements.some(({ liceId }) => liceId !== null && !pistes.has(liceId))) return;
    await this.placement.placeMatches(eventId, placements, {
      checkOnly: true,
      undoOf: bouts.map((bout) => bout.id),
    });
  }

  /**
   * The bout in the way has started: it never moves again, so this change can never be put back. It
   * leaves the list, or it would stand before every older one until tomorrow.
   */
  private async dropWhenForGood(refusal: unknown, changeId: string): Promise<void> {
    if (!(refusal instanceof ConflictException)) return;
    const facts = refusal.getResponse() as { code?: string; conflictingMatchId?: string | null };
    if (facts.code !== PISTE_BUSY_CODE || !facts.conflictingMatchId) return;
    const waiting = await this.waitingOf([facts.conflictingMatchId]);
    if (waiting.size > 0) return;
    const { error } = await this.supabase.service
      .from('schedule_changes')
      .delete()
      .eq('id', changeId);
    if (error) throw databaseFailed('the write of schedule_changes', error);
  }

  /** Those of these bouts that have not started. */
  private async waitingOf(ids: readonly string[]): Promise<Set<string>> {
    const pages = await Promise.all(
      inListChunks(ids).map(async (chunk) => {
        const { data, error } = await this.supabase.service
          .from('matches')
          .select('id, status')
          .in('id', chunk);
        if (error) throw databaseFailed('the read of matches', error);
        return (data ?? []) as Array<{ id: string; status: string }>;
      }),
    );
    return new Set(
      pages
        .flat()
        .filter((row) => !hasStartedStatus(row.status))
        .map((row) => row.id),
    );
  }

  private async pistesOf(eventId: string): Promise<Set<string>> {
    const { data, error } = await this.supabase.service
      .from('lices')
      .select('id')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of lices', error);
    return new Set(((data ?? []) as Array<{ id: string }>).map((row) => row.id));
  }
}

const placementOf = (side: Record<string, unknown>): Omit<MatchPlacement, 'matchId'> => ({
  liceId: side['lice_id'] as string | null,
  scheduledAt: side['scheduled_at'] as string | null,
  plannedDurationOverrideMinutes: side['planned_duration_override_minutes'] as number | null,
});
