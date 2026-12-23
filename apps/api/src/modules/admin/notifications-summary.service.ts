/**
 * notifications-summary.service.ts — the counts of the super-admin notification bell and of the side
 * menu's badges.
 *
 * Polled every 60 s by the web-admin shell, so no source sends more than one row. What waits for a
 * decision is counted by `WaitingWorkService`, the owner of those lists: the bell and the ops
 * dashboard never disagree (operator ruling 1619). A source that cannot be read is named in
 * `notRead` and is never a 0: a bell that shows nothing means that nothing waits.
 */

import { Injectable, Logger } from '@nestjs/common';
import type { PlatformRole } from '@myclash/types';
import { boundedCall } from '../../common/bounded-call';
import { databaseReason } from '../../common/log-reason';
import { SupabaseService } from '../supabase/supabase.service';
import { WaitingWorkService, type WaitingListId } from './waiting-work.service';

/** The bell's lines that are lists of `WaitingWorkService`, and the lists each one adds up. */
const WAITING_SOURCES = {
  /** The five lists of the Review queue page. */
  reviewQueue: ['deletions', 'exchangeEdits', 'clubs', 'leagueTournaments', 'leagueMemberships'],
  profileClaims: ['profileClaims'],
  penaltyRulesets: ['penaltyRulesets'],
  scoringRulesets: ['scoringRulesets'],
  safetyReports: ['safetyReports'],
  /** Open findings of high or critical severity. */
  aiFindings: ['dataFindings'],
} as const satisfies Record<string, readonly WaitingListId[]>;
/** As each waiting list has: one silent count never holds the others back. */
const COUNT_LIMIT_MS = 10_000;
type WaitingSource = keyof typeof WAITING_SOURCES;
export type NotificationSource = WaitingSource | 'broadcastFailures' | 'aiScanCrashes';

export interface NotificationsSummary {
  /** What was read of each source; null when none of it was. */
  reviewQueue: number | null;
  profileClaims: number | null;
  penaltyRulesets: number | null;
  scoringRulesets: number | null;
  /** For a super admin alone, who has the page: no other tier learns that reports exist. */
  safetyReports?: number | null;
  aiFindings: number | null;
  /** event_broadcast_recipients with delivery_status = 'failed'. */
  broadcastFailures: number | null;
  /** ai_data_quality_scans status = 'failed'. */
  aiScanCrashes: number | null;
  /** The sources above that were not read, or not whole: their number can be higher. */
  notRead: NotificationSource[];
  /** The sum of what was read. */
  total: number;
}

@Injectable()
export class NotificationsSummaryService {
  private readonly logger = new Logger(NotificationsSummaryService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly waiting: WaitingWorkService,
  ) {}

  /** `caller` reads the bell: a safety report about them is not in their count (ruling 692). */
  async getSummary(caller: {
    userId: string;
    role: PlatformRole | null;
  }): Promise<NotificationsSummary> {
    const sources = (Object.keys(WAITING_SOURCES) as WaitingSource[]).filter(
      (source) => source !== 'safetyReports' || caller.role === 'super_admin',
    );
    const [lists, broadcastFailures, aiScanCrashes] = await Promise.all([
      this.waiting.read(
        sources.flatMap((source): readonly WaitingListId[] => WAITING_SOURCES[source]),
        { callers: [caller.userId] },
      ),
      this.countRows('event_broadcast_recipients', 'delivery_status'),
      this.countRows('ai_data_quality_scans', 'status'),
    ]);

    const counts: Partial<Record<NotificationSource, number | null>> = {
      broadcastFailures,
      aiScanCrashes,
    };
    const notRead: NotificationSource[] = [];
    for (const source of sources) {
      const ids: readonly WaitingListId[] = WAITING_SOURCES[source];
      const own = lists.filter((list) => ids.includes(list.id)).map((list) => list.count);
      const read = own.filter((count): count is number => count !== null);
      counts[source] = read.length > 0 ? read.reduce((sum, count) => sum + count, 0) : null;
      if (read.length < ids.length) notRead.push(source);
    }
    if (broadcastFailures === null) notRead.push('broadcastFailures');
    if (aiScanCrashes === null) notRead.push('aiScanCrashes');

    return {
      ...(counts as Omit<NotificationsSummary, 'notRead' | 'total'>),
      notRead,
      total: Object.values(counts).reduce<number>((sum, count) => sum + (count ?? 0), 0),
    };
  }

  /** How many rows of `table` failed; null when the count could not be read. */
  private async countRows(table: string, statusColumn: string): Promise<number | null> {
    const { count, error } = await boundedCall(
      async (signal) =>
        await this.supabase.service
          .from(table)
          .select('id', { count: 'exact', head: true })
          .eq(statusColumn, 'failed')
          .abortSignal(signal),
      COUNT_LIMIT_MS,
      (ms) => `no answer in ${ms} ms`,
    ).catch(() => ({ count: null, error: null }));
    if (error || count === null) {
      this.logger.warn(`${table} not read: ${databaseReason(error ?? {})}`);
      return null;
    }
    return count;
  }
}
