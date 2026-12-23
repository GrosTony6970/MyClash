import { Injectable, Logger } from '@nestjs/common';
import { boundedCall, BoundedCallTimeout } from '../../common/bounded-call';
import { databaseReason } from '../../common/log-reason';
import { REACHABLE_COLUMNS } from '../fighters/directory-predicate';
import { SupabaseService } from '../supabase/supabase.service';

/** A person who waited this many full days waits too long (operator ruling 1616). */
export const LATE_AFTER_DAYS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Under the 60 s after which the ops run takes a silent read for a dead platform (`door.mjs`). */
const LIST_LIMIT_MS = 10_000;

/** Nine lists where a person waits for the platform, then what the data-quality scan found. */
export const WAITING_LISTS = [
  'deletions',
  'exchangeEdits',
  'clubs',
  'leagueTournaments',
  'leagueMemberships',
  'profileClaims',
  'penaltyRulesets',
  'scoringRulesets',
  'safetyReports',
  'dataFindings',
] as const;
export type WaitingListId = (typeof WAITING_LISTS)[number];

export interface WaitingList {
  id: WaitingListId;
  /** Null: the list was not read. Never 0 for a failed read (operator ruling 1619). */
  count: number | null;
  /** Since when the first of them waits. Null when none does, and for `dataFindings`. */
  oldest: string | null;
  /** How many waited `LATE_AFTER_DAYS` or more. Null when not asked, and for `dataFindings`. */
  late: number | null;
}

interface CountAnswer {
  count: number | null;
  data: unknown;
  error: { code?: string } | null;
}
type CountQuery = PromiseLike<CountAnswer> & {
  select(columns: string, options?: { count: 'exact'; head?: boolean }): CountQuery;
  eq(column: string, value: string): CountQuery;
  is(column: string, value: null): CountQuery;
  not(column: string, operator: 'is', value: null): CountQuery;
  in(column: string, values: readonly string[]): CountQuery;
  lte(column: string, value: string): CountQuery;
  order(column: string, options: { ascending: true; nullsFirst: false }): CountQuery;
  limit(rows: number): CountQuery;
  abortSignal(signal: AbortSignal): CountQuery;
};
interface Db {
  from(table: string): CountQuery;
  rpc(name: string, args: object, options: { count: 'exact' }): CountQuery;
}
/** A list's rows, and the column that says since when each one waits. */
interface Source {
  date: string | null;
  rows(db: Db, callers: readonly string[]): CountQuery;
}

const COUNT = { count: 'exact' } as const;
const byStatus = (table: string, date: string, status: string, column = 'status'): Source => ({
  date,
  rows: (db) => db.from(table).select(date, COUNT).eq(column, status),
});

const SOURCES: Record<WaitingListId, Source> = {
  deletions: byStatus('deletion_requests', 'created_at', 'pending'),
  exchangeEdits: byStatus('exchange_edit_requests', 'created_at', 'pending'),
  clubs: byStatus('club_review_requests', 'created_at', 'pending'),
  // Both League tables say "requested" for what waits.
  leagueTournaments: byStatus('league_tournament_links', 'created_at', 'requested'),
  leagueMemberships: byStatus('league_membership_requests', 'requested_at', 'requested'),
  // As their page: no claim on an erased, deleted or merged profile (ruling 106).
  profileClaims: {
    date: 'requested_at',
    rows: (db) =>
      REACHABLE_COLUMNS.reduce(
        (query, column) => query.is(`global_persons.${column}`, null),
        db
          .from('global_person_claim_requests')
          .select('requested_at, global_persons!inner(id)', COUNT)
          .eq('status', 'pending'),
      ),
  },
  penaltyRulesets: byStatus(
    'penalty_rulesets',
    'public_visibility_requested_at',
    'pending',
    'public_visibility_request_status',
  ),
  scoringRulesets: {
    date: 'submitted_for_review_at',
    rows: (db) =>
      db
        .from('custom_rulesets')
        .select('submitted_for_review_at', COUNT)
        .not('submitted_for_review_at', 'is', null),
  },
  // Who may never learn of a report is the function's to say (0350), never decided here.
  safetyReports: {
    date: 'created_at',
    rows: (db, callers) =>
      db.rpc('fightbook_flags_waiting', { p_callers: [...callers] }, COUNT).select('created_at'),
  },
  dataFindings: {
    date: null,
    rows: (db) =>
      db
        .from('ai_data_quality_findings')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'open')
        .in('severity', ['critical', 'high']),
  },
};

/**
 * What waits for a decision: the one owner of "which rows wait, and since when" (ops dashboard
 * slice 7, operator rulings 1614 to 1620). The ops agent's door gives it to the dashboard and the
 * morning email, and the console's bell counts by it. Each list is read apart, all at the same time:
 * one that fails or stays silent is `null`, and the others still answer.
 *
 * The lists must match their console pages: a link never leads to fewer rows than were announced.
 */
@Injectable()
export class WaitingWorkService {
  private readonly logger = new Logger(WaitingWorkService.name);

  constructor(private readonly supabase: SupabaseService) {}

  /**
   * `callers` are the accounts that will read the count: a safety report counts only when each of
   * them may see it (rulings 656, 692). With none, that list is not read. `lateAt` also counts who
   * waited `LATE_AFTER_DAYS` at that time.
   */
  read(
    ids: readonly WaitingListId[],
    options: { callers: readonly string[]; lateAt?: Date },
  ): Promise<WaitingList[]> {
    return Promise.all(ids.map((id) => this.list(id, options.callers, options.lateAt)));
  }

  private async list(
    id: WaitingListId,
    callers: readonly string[],
    lateAt?: Date,
  ): Promise<WaitingList> {
    const { date } = SOURCES[id];
    const notRead: WaitingList = { id, count: null, oldest: null, late: null };
    if (id === 'safetyReports' && callers.length === 0) return notRead;
    try {
      const lateSince =
        lateAt && date ? new Date(lateAt.getTime() - LATE_AFTER_DAYS * DAY_MS).toISOString() : null;
      const [all, late] = await Promise.all([
        this.count(id, callers, null),
        lateSince ? this.count(id, callers, lateSince) : null,
      ]);
      return { id, count: all.count, oldest: all.oldest, late: late && late.count };
    } catch (failure) {
      this.logger.warn(`${id} not read: ${reasonOf(failure)}`);
      return notRead;
    }
  }

  /** One request: the exact number of rows, and the first one's date. */
  private async count(id: WaitingListId, callers: readonly string[], waitingSince: string | null) {
    const { date, rows } = SOURCES[id];
    const answer = await boundedCall(
      async (signal) => {
        let query = rows(this.supabase.service as unknown as Db, callers);
        if (date && waitingSince) query = query.lte(date, waitingSince);
        // A row with no date still counts; it is never the oldest.
        if (date) query = query.order(date, { ascending: true, nullsFirst: false }).limit(1);
        return await query.abortSignal(signal);
      },
      LIST_LIMIT_MS,
      (ms) => `no answer in ${ms} ms`,
    );
    if (answer.error || answer.count === null) throw new ListRefused(answer.error ?? {});
    const [first] = (answer.data ?? []) as Array<Record<string, string | null>>;
    const oldest = date && first?.[date];
    return { count: answer.count, oldest: oldest ? new Date(oldest).toISOString() : null };
  }
}

class ListRefused extends Error {
  constructor(readonly database: { code?: string }) {
    super('refused');
  }
}

/** Our own words: the database's text can repeat a value (ruling 867). */
function reasonOf(failure: unknown): string {
  if (failure instanceof BoundedCallTimeout) return failure.message;
  return databaseReason(failure instanceof ListRefused ? failure.database : {});
}
