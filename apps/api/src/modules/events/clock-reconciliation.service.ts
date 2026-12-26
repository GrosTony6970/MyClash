import { BadRequestException, Injectable } from '@nestjs/common';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import {
  buildClockReconciliation,
  type ClockReconciliationReport,
  type ExchangeClockRow,
  type MatchEnvelope,
  type StaffClockRow,
} from './clock-reconciliation';
import { databaseFailed } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed, type PageAnswer } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';

/**
 * Gathering only — every rule lives in `clock-reconciliation.ts`.
 *
 * Its own service rather than more of `events.service.ts`, which is past 4000
 * lines and already on the over-400 allowlist. This one answers a single
 * question and reads four tables to do it.
 */
@Injectable()
export class ClockReconciliationService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * Can the timings on this event's results be trusted?
   *
   * Same `scorekeeper` bar as the readiness checklist: this is organiser detail
   * about their own event's equipment, not a platform concern. Deliberately NOT
   * wired into `admin/review-queue`, which is `@PlatformRole('platform_admin')`
   * — a tablet with a wrong clock is a thing the organiser standing in the hall
   * fixes, and routing venue operations to platform admins would bury it.
   */
  async getReport(eventId: string, userId: string): Promise<ClockReconciliationReport> {
    const { data: event, error: eventErr } = await this.supabase.service
      .from('events')
      .select('id,organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (eventErr) throw databaseFailed('the read of events', eventErr);
    const organizationId = (event as { organization_id: string } | null)?.organization_id;
    if (!organizationId) throw new BadRequestException('Event not found');
    await this.orgs.assertOrgRole(organizationId, userId, 'scorekeeper');

    const staff = await this.staffClocks(eventId);
    if (staff.length === 0) return { rows: [], needsAttention: 0, hasUnmeasured: false };

    const exchanges = await this.exchangeClocks(staff.map((account) => account.id));
    const envelopes = await this.matchEnvelopes([
      ...new Set(exchanges.map((exchange) => exchange.match_id)),
    ]);
    return buildClockReconciliation(staff, exchanges, envelopes);
  }

  private async staffClocks(eventId: string): Promise<StaffClockRow[]> {
    const { data, error } = await this.supabase.service
      .from('event_staff_accounts')
      .select('id,username,clock_skew_ms,last_seen_at')
      .eq('event_id', eventId)
      .order('username', { ascending: true });
    if (error) throw databaseFailed('the read of event_staff_accounts', error);
    return (data ?? []) as StaffClockRow[];
  }

  /**
   * The tablet-stamped timestamps, beside the server-stamped ones.
   *
   * Scoped by staff account rather than by event because `exchanges` has no
   * event_id — the accounts are already event-scoped, so filtering on them is
   * both correct and one hop shorter than going through matches and phases.
   */
  private exchangeClocks(staffAccountIds: string[]): Promise<ExchangeClockRow[]> {
    return everyRow<{ id: string } & Pick<ExchangeClockRow, keyof ExchangeClockRow>>(
      'the read of exchanges',
      staffAccountIds,
      (piece, after) => {
        const query = this.supabase.service
          .from('exchanges')
          .select('id,match_id,staff_account_id,occurred_at,recorded_at')
          .in('staff_account_id', piece)
          .order('id', { ascending: true });
        return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      },
    );
  }

  /**
   * Each bout's start and end, from `match_events`.
   *
   * These are SERVER-stamped — every writer inserts `new Date()` — which is the
   * whole reason the envelope check is worth anything: it is the one comparison
   * in the report with no queue latency mixed into it. One writer differs: a
   * press a pad sends late (`ClockService.latePress`) is placed on the SERVER's
   * clock at "now minus the age the pad measured", so it holds no time of day
   * of the pad, but it trusts the pad for that age. Note this contradicts
   * migration 0172's header, which claims these carry the tablet's clock; the
   * writers are the truth and the header is stale.
   */
  private async matchEnvelopes(matchIds: string[]): Promise<MatchEnvelope[]> {
    const rows = await everyRow<{
      id: string;
      match_id: string;
      type: string;
      occurred_at: string;
    }>('the read of match_events', matchIds, (piece, after) => {
      const query = this.supabase.service
        .from('match_events')
        .select('id,match_id,type,occurred_at')
        .in('match_id', piece)
        .in('type', ['start', 'end'])
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });

    const byMatch = new Map<string, MatchEnvelope>();
    for (const row of rows) {
      const envelope = byMatch.get(row.match_id) ?? {
        matchId: row.match_id,
        startedAt: null,
        endedAt: null,
      };
      // The FIRST start and the LAST end win — a bout restarted by an organiser
      // has several of each, and the widest window is the one that cannot
      // produce a false anomaly. Compared as instants: the rows come by id.
      const at = Date.parse(row.occurred_at);
      if (row.type === 'start') {
        if (envelope.startedAt === null || at < Date.parse(envelope.startedAt))
          envelope.startedAt = row.occurred_at;
      } else if (envelope.endedAt === null || at > Date.parse(envelope.endedAt)) {
        envelope.endedAt = row.occurred_at;
      }
      byMatch.set(row.match_id, envelope);
    }
    return [...byMatch.values()];
  }
}

/**
 * Every row of a read over a list of ids, page after page by id (PostgREST can cut a read at 1000
 * rows and says nothing; a long list outgrows the request line). A refused page is the read's
 * failure: never a shorter report.
 */
async function everyRow<T extends Record<string, unknown>>(
  what: string,
  ids: readonly string[],
  build: (piece: string[], after: string | undefined) => PromiseLike<PageAnswer<T>>,
): Promise<T[]> {
  try {
    return await readEveryRowInChunks<string, T>(ids, build);
  } catch (cause) {
    if (cause instanceof PageReadFailed) throw databaseFailed(what, cause);
    throw cause;
  }
}
