import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { aiBudgetRefusalOf } from '../ai-usage/budget-exceeded.exception';
import { createHash } from 'crypto';
import type {
  AIProvider,
  GenerationRequest,
} from '../ai-providers/adapters/provider-adapter.interface';
import { parseModelJson } from '../../common/model-json';
import { getCheapestModel } from '../ai-providers/model-registry';
import { isReachable } from '../fighters/directory-predicate';
import { SupabaseService } from '../supabase/supabase.service';
import { AdminFeatureFlagsService } from './admin-feature-flags.service';
import type { DataQualityFindingStatus } from './dto/data-quality.dto';
import { PlatformAISettingsService, toActorUuid } from './platform-ai-settings.service';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { storedReason } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import {
  type PageAnswer,
  PageReadFailed,
  readEveryRowById,
} from '../../common/read-every-row-by-id';

type FindingType =
  | 'global_person_duplicate'
  | 'club_duplicate'
  | 'referee_unlinked'
  | 'identity_gap'
  | 'placeholder_name'
  | 'event_person_duplicate'
  | 'missing_field';
type FindingSeverity = 'low' | 'medium' | 'high' | 'critical';

type Candidate = {
  type: FindingType;
  severity: FindingSeverity;
  confidence: number;
  entityIds: Record<string, string[]>;
  evidence: Record<string, unknown>;
  fingerprint: string;
};

type AIRanking = {
  confidence: number;
  severity: FindingSeverity;
  explanation: string;
  recommendedAction: string;
};

const FALLBACK_AI_SUMMARY = 'AI summary unavailable.';

/** Where a scan's failed bookkeeping write is reported from. */
const SCAN_DOOR = 'admin/data-quality/scans';

/**
 * Cap how many candidates we feed to the LLM ranker — one paid call each.
 * The deterministic scan ignores this cap (it doesn't cost per call).
 * With seven finder methods we can produce far more than 100 candidates
 * on noisy data; this prevents a runaway bill on the AI path.
 *
 * How the budget is spent is `interleaveByType`'s job, not this
 * constant's.
 */
const AI_RANK_CAP = 100;

/**
 * Spend the ranking budget round-robin across finding types rather than
 * in finder order.
 *
 * `collectAllCandidates` concatenates the finders, so person duplicates
 * come first and `missing_field` comes last. A roster with a few hundred
 * duplicate pairs spent the whole budget on them and never ranked a
 * single missing field. Taking one candidate per type per round gives
 * every type a share of the budget, and each type keeps its own order.
 */
function interleaveByType(candidates: Candidate[], cap: number): Candidate[] {
  const byType = new Map<FindingType, Candidate[]>();
  for (const candidate of candidates) {
    const queue = byType.get(candidate.type) ?? [];
    queue.push(candidate);
    byType.set(candidate.type, queue);
  }

  const queues = [...byType.values()];
  const target = Math.min(cap, candidates.length);
  const picked: Candidate[] = [];
  // Terminates: once `round` passes the longest queue every candidate has
  // been taken, so `picked.length` has reached `target`.
  for (let round = 0; picked.length < target; round += 1) {
    for (const queue of queues) {
      const candidate = queue[round];
      if (!candidate) continue;
      picked.push(candidate);
      if (picked.length >= target) return picked;
    }
  }
  return picked;
}

/**
 * Chunk size for the reconcile pass's `.in()` filters. PostgREST puts
 * filters in the query string, so an unbounded id list would build a URL
 * no proxy will accept.
 */
const RECONCILE_CHUNK = 200;

/** Every row of a read, page after page by id (`readEveryRowById`); a refused page throws. */
async function everyRow<T>(
  what: string,
  page: (after: string | undefined) => PromiseLike<PageAnswer<Record<string, unknown>>>,
): Promise<T[]> {
  try {
    return (await readEveryRowById(page)).rows as T[];
  } catch (err) {
    if (err instanceof PageReadFailed) throw databaseFailed(what, err);
    throw err;
  }
}

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function fingerprintsOf(candidates: Candidate[]): Set<string> {
  return new Set(candidates.map((candidate) => candidate.fingerprint));
}

/**
 * Each fingerprint once, the first candidate of it. Findings are saved in one upsert on the
 * fingerprint, and one that names a row twice is refused whole (21000): a finder that makes the
 * same candidate twice must not lose the scan.
 */
function oncePerFingerprint(candidates: Candidate[]): Candidate[] {
  const byFingerprint = new Map<string, Candidate>();
  for (const candidate of candidates) {
    if (!byFingerprint.has(candidate.fingerprint)) {
      byFingerprint.set(candidate.fingerprint, candidate);
    }
  }
  return [...byFingerprint.values()];
}

/** A row with its normalised fields computed once, not once per pair. */
type PreparedPerson = { row: GlobalPersonRow; name: string; clubName: string };
type PreparedClub = { row: ClubRow; name: string; city: string };

function bucket(buckets: Map<string, number[]>, key: string, index: number): void {
  const members = buckets.get(key) ?? [];
  members.push(index);
  buckets.set(key, members);
}

/**
 * Every index pair that shares at least one blocking key, each pair once.
 *
 * Both duplicate predicates are an OR of equality tests on derived keys,
 * and every one of those keys has a bucket — so a pair the predicate
 * would accept always lands in some bucket together. The blocking is
 * lossless, not a heuristic: it drops only pairs the predicate was
 * always going to reject, which on a full table is nearly all of them.
 *
 * Add a reason to a predicate and you must add its bucket here, or the
 * reason silently stops firing for pairs that share nothing else.
 */
function pairsSharingABucket(buckets: Map<string, number[]>): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (const members of buckets.values()) {
    for (let i = 0; i < members.length; i += 1) {
      for (let j = i + 1; j < members.length; j += 1) {
        const low = Math.min(members[i]!, members[j]!);
        const high = Math.max(members[i]!, members[j]!);
        const key = `${low}|${high}`;
        if (seen.has(key)) continue;
        seen.add(key);
        pairs.push([low, high]);
      }
    }
  }
  return pairs;
}

/**
 * Detect names that look like seed / test / demo records left behind
 * after a manual import or development run. Returns the rule that
 * matched so the operator can spot false positives quickly.
 *
 * Exported at module scope so the rule chain is unit-testable
 * independently of the supabase mocks the service tests need.
 */
const PLACEHOLDER_EXACT = new Set([
  'test',
  'tests',
  'testing',
  'demo',
  'sample',
  'example',
  'todo',
  'tbd',
  'n/a',
  'na',
  'xxx',
  'yyy',
  'zzz',
  'asdf',
  'qwerty',
  'placeholder',
  'dummy',
  'foo',
  'bar',
  'baz',
  'lorem',
  'ipsum',
  'temp',
  'temporary',
]);

const PLACEHOLDER_PATTERNS: Array<{ rule: string; regex: RegExp }> = [
  { rule: 'test_with_number', regex: /^test[\s_-]?\d+$/ },
  { rule: 'placeholder_prefix', regex: /^(test|demo|sample|placeholder|dummy)[\s_-].+/ },
  { rule: 'placeholder_suffix', regex: /^.+?[\s_-](test|demo|sample|placeholder|dummy)$/ },
];

export function detectPlaceholderName(value: string | null | undefined): {
  matched: boolean;
  rule?: string;
} {
  if (!value) return { matched: false };
  const lower = value.trim().toLowerCase();
  if (!lower) return { matched: false };

  if (PLACEHOLDER_EXACT.has(lower)) return { matched: true, rule: `exact:${lower}` };

  for (const { rule, regex } of PLACEHOLDER_PATTERNS) {
    if (regex.test(lower)) return { matched: true, rule };
  }

  // 80%+ same-letter density on 5+ char alpha-only names (catches
  // `aaaaa`, `aaaaab`, etc.). Skipped for short or punctuated values
  // so initials like "A.B.C." don't trip the heuristic.
  if (lower.length >= 5 && /^[a-z]+$/.test(lower)) {
    const freq = new Map<string, number>();
    for (const ch of lower) freq.set(ch, (freq.get(ch) ?? 0) + 1);
    const maxFreq = Math.max(...freq.values());
    if (maxFreq / lower.length >= 0.8) return { matched: true, rule: 'high_letter_density' };
  }

  return { matched: false };
}

@Injectable()
export class AIDataQualityService {
  private readonly logger = new Logger(AIDataQualityService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly platformAI: PlatformAISettingsService,
    private readonly flags: AdminFeatureFlagsService,
  ) {}

  async startScan(actorUserId: string): Promise<{
    scanId: string;
    candidateCount: number;
    findingCount: number;
  }> {
    if (await this.flags.isEnabled('disable_ai_features')) {
      throw new ServiceUnavailableException('AI features are temporarily disabled');
    }
    const activeKey = await this.platformAI.getActiveKeyInfo();
    if (!activeKey) {
      throw new BadRequestException('Super admin AI key is not configured');
    }

    const startedAt = new Date().toISOString();
    const scan = await this.createScan(actorUserId, startedAt);

    try {
      const allCandidates = await this.collectAllCandidates();
      const { findings, budgetReached } = await this.rankWithinBudget(
        allCandidates,
        activeKey,
        actorUserId,
        scan.id,
      );

      await this.saveFindings(findings);
      await this.reconcileFindingStatuses(fingerprintsOf(allCandidates), startedAt);
      // The true candidate total, not the capped one. Reporting the capped
      // number made the two modes disagree on the same data, and hid the
      // truncation completely — `finding_count < candidate_count` is now
      // exactly what "the cap fired" looks like, unless a budget stopped the
      // scan first, which its status says (ruling 1174).
      await this.finishScan(
        scan.id,
        budgetReached ? 'budget_reached' : 'completed',
        allCandidates.length,
        findings.length,
      );
      return {
        scanId: scan.id,
        candidateCount: allCandidates.length,
        findingCount: findings.length,
      };
    } catch (error) {
      await this.failScan(scan.id, storedReason(error));
      throw error;
    }
  }

  /**
   * Run the same finder battery as `startScan` but skip the LLM
   * ranker — persist each candidate verbatim with `confidence: 1.0`
   * and a synthesized summary. Cheap enough to run unattended on a
   * daily cron; the operator gets a stable baseline before any
   * AI-assisted review.
   */
  async runDeterministicScan(actorUserId: string | null): Promise<{
    scanId: string;
    candidateCount: number;
    findingCount: number;
  }> {
    const startedAt = new Date().toISOString();
    const scan = await this.createScan(actorUserId, startedAt);
    try {
      const candidates = await this.collectAllCandidates();
      const findings = candidates.map((candidate) =>
        this.toDeterministicFindingRow(scan.id, candidate),
      );

      await this.saveFindings(findings);
      await this.reconcileFindingStatuses(fingerprintsOf(candidates), startedAt);
      await this.finishScan(scan.id, 'completed', candidates.length, findings.length);
      return { scanId: scan.id, candidateCount: candidates.length, findingCount: findings.length };
    } catch (error) {
      await this.failScan(scan.id, storedReason(error));
      throw error;
    }
  }

  /**
   * Upsert a scan's findings. A failed write fails the scan (the caller's catch marks it failed),
   * so a scan never says "completed" with nothing saved, and the reconcile pass, which would
   * resolve findings against a save that did not happen, never runs.
   */
  private async saveFindings(findings: Array<Record<string, unknown>>): Promise<void> {
    if (findings.length === 0) return;
    const { error } = await this.supabase.service
      .from('ai_data_quality_findings')
      .upsert(findings, { onConflict: 'fingerprint' });
    if (error) throw databaseFailed('the write of ai_data_quality_findings', error);
  }

  /**
   * Fan out all seven finders and concat. Shared between the AI and
   * deterministic paths so the rules stay in one place. Loads are
   * parallelised to keep the daily cron under a couple of seconds.
   *
   * The order here is finder order, not priority — `interleaveByType`
   * is what decides which candidates the AI path can afford to rank.
   */
  private async collectAllCandidates(): Promise<Candidate[]> {
    const [persons, clubs, refereeQualifications, eventPersons, registrations] = await Promise.all([
      this.loadGlobalPersons(),
      this.loadClubs(),
      this.loadRefereeQualifications(),
      this.loadEventPersons(),
      this.loadRegistrations(),
    ]);
    return oncePerFingerprint([
      ...this.findGlobalPersonDuplicates(persons),
      ...this.findClubDuplicates(clubs),
      ...this.findUnlinkedReferees(refereeQualifications, persons),
      ...this.findIdentityGaps(persons, eventPersons, refereeQualifications, registrations),
      ...this.findPlaceholderNames(persons, eventPersons, clubs),
      ...this.findEventPersonDuplicates(eventPersons),
      ...this.findMissingFields(eventPersons),
    ]);
  }

  async listScans() {
    const { data, error } = await this.supabase.service
      .from('ai_data_quality_scans')
      .select('*')
      .order('started_at', { ascending: false });
    if (error) throw databaseFailed('the read of ai_data_quality_scans', error);
    return data ?? [];
  }

  async listFindings(
    filters: {
      status?: DataQualityFindingStatus;
      type?: string;
      severity?: string;
    } = {},
  ) {
    let query = this.supabase.service
      .from('ai_data_quality_findings')
      .select('*')
      .order('created_at', { ascending: false });

    if (filters.status) query = query.eq('status', filters.status);
    if (filters.type) query = query.eq('finding_type', filters.type);
    if (filters.severity) query = query.eq('severity', filters.severity);

    const { data, error } = await query;
    if (error) throw databaseFailed('the read of ai_data_quality_findings', error);
    return data ?? [];
  }

  async updateFindingStatus(
    findingId: string,
    status: DataQualityFindingStatus,
    reviewerUserId: string,
  ) {
    const { data, error } = await this.supabase.service
      .from('ai_data_quality_findings')
      .update({
        status,
        reviewed_by_user_id: toActorUuid(reviewerUserId),
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', findingId)
      .select('*')
      .single();

    if (error) throw databaseFailed('the write of ai_data_quality_findings', error);
    return data;
  }

  private async createScan(actorUserId: string | null, startedAt: string): Promise<{ id: string }> {
    const { data, error } = await this.supabase.service
      .from('ai_data_quality_scans')
      .insert({
        actor_user_id: toActorUuid(actorUserId),
        status: 'running',
        started_at: startedAt,
      })
      .select('id')
      .single();

    if (error) throw databaseFailed('the write of ai_data_quality_scans', error);
    return data as { id: string };
  }

  /**
   * Reconcile the statuses the machine owns, after a scan has upserted.
   *
   * The scan never writes `status` on upsert, so these are the only two
   * transitions it drives — and both are restricted to rows no human has
   * touched. `updateFindingStatus` always stamps `reviewed_at`; this pass
   * never does, so `reviewed_at IS NULL` separates a machine decision from
   * the operator's, and a dismissal is untouchable either way.
   *
   * - close: a finding the finders no longer produce becomes `resolved`,
   *   so fixing the data clears the notification bell.
   * - reopen: a machine-resolved finding produced again returns to `open`,
   *   which is what keeps a regression from hiding behind our own close.
   *
   * `seen` is the FULL, pre-cap candidate set. The AI path ranks at most
   * `AI_RANK_CAP` candidates and upserts only those, so keying this on the
   * scan id instead would auto-resolve every real finding the cap never
   * reached.
   *
   * The race is the 04:00 cron overlapping a manual scan, or an operator
   * dismissing something mid-run: `updated_at < scanStartedAt` skips any
   * row written after this scan began (including the rows it just
   * upserted), and the status guard on each update closes the remaining
   * window between the select and the write.
   */
  private async reconcileFindingStatuses(seen: Set<string>, scanStartedAt: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('ai_data_quality_findings')
      .select('id, fingerprint, status')
      .in('status', ['open', 'resolved'])
      .is('reviewed_at', null)
      .lt('updated_at', scanStartedAt);
    if (error) throw databaseFailed('the read of ai_data_quality_findings', error);

    const rows = (data ?? []) as Array<{ id: string; fingerprint: string; status: string }>;
    const toClose = rows.filter((row) => row.status === 'open' && !seen.has(row.fingerprint));
    const toReopen = rows.filter((row) => row.status === 'resolved' && seen.has(row.fingerprint));

    await this.moveFindings(toClose, 'open', 'resolved');
    await this.moveFindings(toReopen, 'resolved', 'open');

    if (toClose.length > 0 || toReopen.length > 0) {
      this.logger.log(
        `Data quality reconcile: resolved ${toClose.length} finding(s) no longer detected, reopened ${toReopen.length}`,
      );
    }
  }

  private async moveFindings(
    findings: Array<{ id: string }>,
    from: string,
    to: string,
  ): Promise<void> {
    for (const chunk of chunked(
      findings.map((row) => row.id),
      RECONCILE_CHUNK,
    )) {
      const { error } = await this.supabase.service
        .from('ai_data_quality_findings')
        .update({ status: to, updated_at: new Date().toISOString() })
        .in('id', chunk)
        .eq('status', from)
        .is('reviewed_at', null);
      if (error) throw databaseFailed('the write of ai_data_quality_findings', error);
    }
  }

  private async loadGlobalPersons(): Promise<GlobalPersonRow[]> {
    // global_persons has NO `club_name` column — the club name lives on
    // clubs.name via the club_id FK. Embed it and flatten to `club_name` so the
    // same-club dedup heuristic + evidence keep working. (Selecting a bare
    // `club_name` 400s the whole query against real PostgREST.) Page after page by id: one read
    // can be cut at 1000 rows, and the scan proposed no merge among the profiles past the cut
    // (closing review C-M1).
    const rows = await everyRow<
      GlobalPersonRow & { clubs?: { name: string | null } | { name: string | null }[] | null }
    >('the read of global_persons', (after) => {
      const query = this.supabase.service
        .from('global_persons')
        .select(
          'id, given_name, family_name, display_name, hema_ratings_id, claimed_by_user_id, club_id, clubs(name), is_referee, merged_into_id, deleted_at, account_deleted_at',
        )
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
    return rows.map(({ clubs, ...person }) => {
      const club = Array.isArray(clubs) ? clubs[0] : clubs;
      return { ...person, club_name: club?.name ?? null };
    });
  }

  private loadClubs(): Promise<ClubRow[]> {
    // Paged as the profiles are: a Club past the cut met no duplicate.
    return everyRow<ClubRow>('the read of clubs', (after) => {
      const query = this.supabase.service
        .from('clubs')
        // No `verified` column exists — verification is derived from the
        // `unverified` TEXT flag ('true'/'false') below.
        .select('id, name, abbreviation, city, country_code, unverified')
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
  }

  private loadRefereeQualifications(): Promise<RefereeQualificationRow[]> {
    // Post-0063: referee_qualifications.person_id → global_persons. The legacy
    // `global_person_id` column (added in 0023) is now redundant — kept for
    // backwards compatibility with the findUnlinkedReferees heuristic, but
    // unused in greenfield data.
    return everyRow<RefereeQualificationRow>('the read of referee_qualifications', (after) => {
      const query = this.supabase.service
        .from('referee_qualifications')
        .select(
          'id, person_id, global_person_id, global_persons!referee_qualifications_person_id_fkey(given_name, family_name, display_name)',
        )
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
  }

  private findGlobalPersonDuplicates(persons: GlobalPersonRow[]): Candidate[] {
    // Erased, soft-deleted and already-merged rows are not duplicates of anything;
    // a merged person was otherwise reported as a duplicate of the very
    // survivor it was merged into. `findIdentityGaps` and
    // `findPlaceholderNames` already skip them.
    const prepared: PreparedPerson[] = persons.filter(isReachable).map((row) => ({
      row,
      // Normalising once per row, not once per pair.
      name: normalizeName(personName(row)),
      clubName: normalizeName(row.club_name),
    }));

    const buckets = new Map<string, number[]>();
    prepared.forEach((person, index) => {
      if (person.row.hema_ratings_id) {
        bucket(buckets, `hema:${normalizeName(person.row.hema_ratings_id)}`, index);
      }
      if (person.row.claimed_by_user_id) {
        bucket(buckets, `user:${normalizeName(person.row.claimed_by_user_id)}`, index);
      }
      if (person.name) bucket(buckets, `name:${person.name}`, index);
    });

    const candidates: Candidate[] = [];
    for (const [i, j] of pairsSharingABucket(buckets)) {
      const first = prepared[i]!;
      const second = prepared[j]!;
      const evidence = this.globalPersonDuplicateEvidence(first, second);
      if (!evidence) continue;
      candidates.push(
        this.candidate('global_person_duplicate', 'high', 0.86, {
          globalPersonIds: [first.row.id, second.row.id],
          evidence,
        }),
      );
    }
    return candidates;
  }

  private globalPersonDuplicateEvidence(
    first: PreparedPerson,
    second: PreparedPerson,
  ): Record<string, unknown> | null {
    const reasons: string[] = [];
    if (samePresent(first.row.hema_ratings_id, second.row.hema_ratings_id)) {
      reasons.push('same_hema_ratings_id');
    }
    if (samePresent(first.row.claimed_by_user_id, second.row.claimed_by_user_id)) {
      reasons.push('same_claimed_user');
    }
    if (first.name && first.name === second.name) reasons.push('same_normalized_name');

    // Sharing a club is corroborating evidence, never a pair on its own.
    // As a standalone reason it made every two members of one club a
    // high-severity duplicate — 780 findings for a 40-member club, which
    // is what starved the AI ranking budget. Checked after the early
    // return, so it can only ever add to a pair something else found.
    if (reasons.length === 0) return null;
    if (first.row.club_name && second.row.club_name && first.clubName === second.clubName) {
      reasons.push('same_club_name');
    }

    return {
      reasons,
      persons: [
        this.safeGlobalPersonEvidence(first.row),
        this.safeGlobalPersonEvidence(second.row),
      ],
    };
  }

  private findClubDuplicates(clubs: ClubRow[]): Candidate[] {
    const prepared: PreparedClub[] = clubs.map((row) => ({
      row,
      name: normalizeName(row.name),
      city: normalizeName(row.city),
    }));

    const buckets = new Map<string, number[]>();
    prepared.forEach((club, index) => {
      if (club.row.abbreviation) {
        bucket(buckets, `abbr:${normalizeName(club.row.abbreviation)}`, index);
      }
      // Unguarded: two clubs with blank names compare equal today, and
      // blocking must not quietly change that.
      bucket(buckets, `name:${club.name}`, index);
      if (club.row.city && club.row.country_code) {
        bucket(buckets, `place:${club.city}|${club.row.country_code.toUpperCase()}`, index);
      }
    });

    const candidates: Candidate[] = [];
    for (const [i, j] of pairsSharingABucket(buckets)) {
      const first = prepared[i]!;
      const second = prepared[j]!;
      const evidence = this.clubDuplicateEvidence(first, second);
      if (!evidence) continue;
      candidates.push(
        this.candidate('club_duplicate', 'medium', 0.78, {
          clubIds: [first.row.id, second.row.id],
          evidence,
        }),
      );
    }
    return candidates;
  }

  private clubDuplicateEvidence(
    first: PreparedClub,
    second: PreparedClub,
  ): Record<string, unknown> | null {
    const reasons: string[] = [];
    if (samePresent(first.row.abbreviation, second.row.abbreviation)) {
      reasons.push('same_abbreviation');
    }
    if (first.name === second.name) {
      reasons.push('same_normalized_name');
    }
    if (
      first.row.city &&
      second.row.city &&
      first.row.country_code &&
      second.row.country_code &&
      first.city === second.city &&
      first.row.country_code.toUpperCase() === second.row.country_code.toUpperCase() &&
      similarity(first.name, second.name) >= 0.86
    ) {
      reasons.push('same_city_country_similar_name');
    }

    if (reasons.length === 0) return null;
    return {
      reasons,
      clubs: [this.safeClubEvidence(first.row), this.safeClubEvidence(second.row)],
    };
  }

  private findUnlinkedReferees(
    qualifications: RefereeQualificationRow[],
    persons: GlobalPersonRow[],
  ): Candidate[] {
    const candidates: Candidate[] = [];
    const refereePersons = persons.filter((person) => person.is_referee && isReachable(person));
    for (const qualification of qualifications) {
      if (qualification.global_person_id) continue;
      const name = normalizeName(personName(qualification.global_persons ?? {}));
      if (!name) continue;
      const matches = refereePersons.filter((person) => normalizeName(personName(person)) === name);
      if (matches.length === 0) continue;
      const match = matches[0]!;
      candidates.push(
        this.candidate('referee_unlinked', 'medium', 0.74, {
          refereeQualificationIds: [qualification.id],
          globalPersonIds: [match.id],
          evidence: {
            reasons: ['unlinked_referee_qualification_matches_global_referee_name'],
            qualification: {
              id: qualification.id,
              personId: qualification.person_id,
              displayName: personName(qualification.global_persons ?? {}),
            },
            globalPerson: this.safeGlobalPersonEvidence(match),
          },
        }),
      );
    }
    return candidates;
  }

  /**
   * Identity-gap surface — four sub-codes (see plan). Each gap is a
   * standalone finding so the operator can resolve them one by one.
   * "Unlinked referee qualification" is already covered by
   * `findUnlinkedReferees` so it's intentionally not duplicated here.
   */
  private findIdentityGaps(
    persons: GlobalPersonRow[],
    eventPersons: EventPersonRow[],
    refereeQualifications: RefereeQualificationRow[],
    registrations: RegistrationRow[],
  ): Candidate[] {
    const candidates: Candidate[] = [];

    const referencedByEventPersons = new Set(
      eventPersons.map((p) => p.global_person_id).filter((id): id is string => Boolean(id)),
    );
    const referencedByRefereeQuals = new Set(
      refereeQualifications.map((q) => q.person_id).filter((id): id is string => Boolean(id)),
    );
    const referencedByRegistrations = new Set(
      registrations.map((r) => r.fighter_id).filter((id): id is string => Boolean(id)),
    );

    for (const person of persons) {
      if (!isReachable(person)) continue;

      if (
        !referencedByEventPersons.has(person.id) &&
        !referencedByRefereeQuals.has(person.id) &&
        !referencedByRegistrations.has(person.id)
      ) {
        candidates.push(
          this.candidate('identity_gap', 'low', 1.0, {
            globalPersonIds: [person.id],
            evidence: {
              gap_code: 'global_person_no_links',
              globalPerson: this.safeGlobalPersonEvidence(person),
            },
          }),
        );
      }

      if (person.is_referee && !referencedByRefereeQuals.has(person.id)) {
        candidates.push(
          this.candidate('identity_gap', 'low', 1.0, {
            globalPersonIds: [person.id],
            evidence: {
              gap_code: 'referee_flag_no_qualifications',
              globalPerson: this.safeGlobalPersonEvidence(person),
            },
          }),
        );
      }
    }

    for (const ep of eventPersons) {
      if (ep.global_person_id) continue;
      candidates.push(
        this.candidate('identity_gap', 'medium', 1.0, {
          personIds: [ep.id],
          evidence: {
            gap_code: 'persons_unlinked',
            person: {
              id: ep.id,
              event_id: ep.event_id,
              given_name: ep.given_name ?? null,
              family_name: ep.family_name ?? null,
            },
          },
        }),
      );
    }

    return candidates;
  }

  /**
   * Placeholder-name surface — flags global_persons, event-scoped
   * persons, and clubs whose display name looks like a stub (e.g.
   * `test`, `test fighter`, `demo club`, `aaaaaa`). See
   * `detectPlaceholderName` for the rule chain.
   */
  private findPlaceholderNames(
    persons: GlobalPersonRow[],
    eventPersons: EventPersonRow[],
    clubs: ClubRow[],
  ): Candidate[] {
    const candidates: Candidate[] = [];

    for (const person of persons) {
      if (!isReachable(person)) continue;
      const display = person.display_name ?? personName(person);
      const hit = detectPlaceholderName(display);
      if (!hit.matched) continue;
      candidates.push(
        this.candidate('placeholder_name', 'medium', 1.0, {
          globalPersonIds: [person.id],
          evidence: {
            entity_kind: 'global_person',
            entity_table: 'global_persons',
            name: display,
            matched_rule: hit.rule,
          },
        }),
      );
    }

    for (const ep of eventPersons) {
      const composed = `${ep.given_name ?? ''} ${ep.family_name ?? ''}`.trim();
      const hit = detectPlaceholderName(composed);
      if (!hit.matched) continue;
      candidates.push(
        this.candidate('placeholder_name', 'medium', 1.0, {
          personIds: [ep.id],
          evidence: {
            entity_kind: 'person',
            entity_table: 'persons',
            name: composed,
            matched_rule: hit.rule,
          },
        }),
      );
    }

    for (const club of clubs) {
      const hit = detectPlaceholderName(club.name);
      if (!hit.matched) continue;
      candidates.push(
        this.candidate('placeholder_name', 'medium', 1.0, {
          clubIds: [club.id],
          evidence: {
            entity_kind: 'club',
            entity_table: 'clubs',
            name: club.name,
            matched_rule: hit.rule,
          },
        }),
      );
    }

    return candidates;
  }

  /**
   * Same-event duplicates on event-scoped `persons` rows. Catches the
   * shape the operator sees when they create two participants with the
   * same name inside one event — the global_persons finder misses this
   * because the resolver either linked both to one global row (no
   * duplicate to detect there) or to two separate global rows with
   * subtly different identifiers (rating id, club name).
   */
  private findEventPersonDuplicates(eventPersons: EventPersonRow[]): Candidate[] {
    const candidates: Candidate[] = [];
    const byEvent = new Map<string, EventPersonRow[]>();
    for (const ep of eventPersons) {
      const list = byEvent.get(ep.event_id) ?? [];
      list.push(ep);
      byEvent.set(ep.event_id, list);
    }
    for (const [eventId, rows] of byEvent) {
      for (let i = 0; i < rows.length; i += 1) {
        for (let j = i + 1; j < rows.length; j += 1) {
          const a = rows[i]!;
          const b = rows[j]!;
          const aName = normalizeName(`${a.given_name ?? ''} ${a.family_name ?? ''}`);
          const bName = normalizeName(`${b.given_name ?? ''} ${b.family_name ?? ''}`);
          if (!aName || aName !== bName) continue;
          candidates.push(
            this.candidate('event_person_duplicate', 'medium', 1.0, {
              personIds: [a.id, b.id],
              evidence: {
                event_id: eventId,
                reasons: ['same_normalized_name_in_event'],
                persons: [
                  {
                    id: a.id,
                    given_name: a.given_name ?? null,
                    family_name: a.family_name ?? null,
                    club_id: a.club_id ?? null,
                  },
                  {
                    id: b.id,
                    given_name: b.given_name ?? null,
                    family_name: b.family_name ?? null,
                    club_id: b.club_id ?? null,
                  },
                ],
              },
            }),
          );
        }
      }
    }
    return candidates;
  }

  /**
   * Required-field gaps on event-scoped `persons` rows. One finding per
   * row even when several fields are missing — the evidence carries the
   * full list so the operator triages by row, not by field.
   */
  private findMissingFields(eventPersons: EventPersonRow[]): Candidate[] {
    const candidates: Candidate[] = [];
    for (const ep of eventPersons) {
      const missing: string[] = [];
      if (!ep.club_id) missing.push('club_id');
      if (!ep.given_name || !ep.given_name.trim()) missing.push('given_name');
      if (!ep.family_name || !ep.family_name.trim()) missing.push('family_name');
      if (missing.length === 0) continue;
      candidates.push(
        this.candidate('missing_field', 'low', 1.0, {
          personIds: [ep.id],
          evidence: {
            missing_fields: missing,
            person: {
              id: ep.id,
              event_id: ep.event_id,
              given_name: ep.given_name ?? null,
              family_name: ep.family_name ?? null,
              club_id: ep.club_id ?? null,
            },
          },
        }),
      );
    }
    return candidates;
  }

  private loadEventPersons(): Promise<EventPersonRow[]> {
    return everyRow<EventPersonRow>('the read of persons', (after) => {
      const query = this.supabase.service
        .from('persons')
        .select('id, event_id, given_name, family_name, global_person_id, club_id')
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
  }

  private async loadRegistrations(): Promise<RegistrationRow[]> {
    // Identity now flows through person_id → persons.global_person_id;
    // the legacy registrations.fighter_id column was retired in 0083.
    const rows = await everyRow<{
      id: string;
      persons: { global_person_id: string | null } | { global_person_id: string | null }[] | null;
    }>('the read of registrations', (after) => {
      const query = this.supabase.service
        .from('registrations')
        .select('id, persons!inner(global_person_id)')
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
    return rows.map((r) => {
      const link = Array.isArray(r.persons) ? r.persons[0] : r.persons;
      return { id: r.id, fighter_id: link?.global_person_id ?? null };
    });
  }

  /**
   * Build a finding row directly from a candidate, with confidence
   * pinned at 1.0 (deterministic) and a synthesized summary instead
   * of an LLM-generated one.
   */
  private toDeterministicFindingRow(scanId: string, candidate: Candidate) {
    return {
      scan_id: scanId,
      finding_type: candidate.type,
      severity: candidate.severity,
      confidence: 1.0,
      // No `status` — deliberately. The upsert conflicts on the fingerprint,
      // which is stable across scans, so any column in this payload is
      // written back on every run. A hard-coded 'open' here undid the
      // operator's dismissal at 04:00 every day. The column default supplies
      // 'open' for a new fingerprint; `reconcileFindingStatuses` owns every
      // other machine-driven transition.
      entity_ids: candidate.entityIds,
      evidence_json: candidate.evidence,
      ai_summary: synthesizeSummary(candidate),
      recommended_action: deterministicAction(candidate),
      fingerprint: candidate.fingerprint,
      updated_at: new Date().toISOString(),
    };
  }

  /**
   * Spend the AI ranking budget and build the finding rows for what it
   * paid for. Returns only the ranked slice — the caller reports the full
   * candidate total, which is what keeps the two scan modes agreeing.
   *
   * A spending limit that refuses the next call (the platform key's own
   * budget, or the platform's, which the organisations' spend can fill)
   * stops the loop, and the rankings already paid for are kept: the caller
   * saves them and ends the scan as `budget_reached` (ruling 1174). Any
   * other failure still fails the scan.
   */
  private async rankWithinBudget(
    allCandidates: Candidate[],
    activeKey: { id: string; provider: AIProvider },
    actorUserId: string,
    scanId: string,
  ): Promise<{ findings: Array<Record<string, unknown>>; budgetReached: boolean }> {
    const candidates = interleaveByType(allCandidates, AI_RANK_CAP);
    if (candidates.length < allCandidates.length) {
      this.logger.warn(
        `Data quality AI scan ranked ${candidates.length} of ${allCandidates.length} candidates (cap ${AI_RANK_CAP}); the rest are unranked this run`,
      );
    }

    const findings = [];
    for (const candidate of candidates) {
      let ranking: AIRanking;
      try {
        ranking = await this.rankCandidate(candidate, activeKey.provider, actorUserId);
      } catch (error) {
        if (!aiBudgetRefusalOf(error)) throw error;
        this.logger.warn(
          `Data quality AI scan stopped by a budget after ${findings.length} of ${candidates.length} rankings; they are saved`,
        );
        return { findings, budgetReached: true };
      }
      findings.push(this.toFindingRow(scanId, candidate, ranking));
    }
    return { findings, budgetReached: false };
  }

  /** One paid call, metered by the platform key's own door before it runs (ruling 1164). */
  private async rankCandidate(
    candidate: Candidate,
    provider: AIProvider,
    actorUserId: string,
  ): Promise<AIRanking> {
    const request: GenerationRequest = {
      system:
        'You review MyClash platform data-quality candidates. Return strict JSON only with confidence, severity, explanation, and recommendedAction. Do not ask to auto-edit records.',
      user: JSON.stringify({
        type: candidate.type,
        deterministicConfidence: candidate.confidence,
        deterministicSeverity: candidate.severity,
        entityIds: candidate.entityIds,
        evidence: candidate.evidence,
      }),
      // Bulk ranking → use the provider's cheapest model rather than a hardcoded
      // (provider-specific) id, so it stays correct across providers and models.
      model: getCheapestModel(provider).id,
      maxTokens: 500,
      temperature: 0.1,
    };

    const result = await this.platformAI.generate(request, {
      actorUserId,
      feature: 'super_admin_data_quality',
    });
    return this.parseAIRanking(result.text, candidate);
  }

  private parseAIRanking(text: string, candidate: Candidate): AIRanking {
    try {
      // Tolerant of a markdown code fence: a bare JSON.parse degraded every
      // fenced reply to the deterministic fallback below, so the scan silently
      // reported "AI summary unavailable." for findings the model HAD ranked.
      const result = parseModelJson<Partial<AIRanking>>(text);
      if (!result.ok) throw new Error(result.error);
      const parsed = result.value;
      if (typeof parsed.explanation !== 'string' || typeof parsed.recommendedAction !== 'string') {
        throw new Error('Missing AI explanation');
      }
      return {
        confidence: clampConfidence(parsed.confidence ?? candidate.confidence),
        severity: isSeverity(parsed.severity) ? parsed.severity : candidate.severity,
        explanation: parsed.explanation,
        recommendedAction: parsed.recommendedAction,
      };
    } catch {
      return {
        confidence: candidate.confidence,
        severity: candidate.severity,
        explanation: FALLBACK_AI_SUMMARY,
        recommendedAction: 'Review deterministic evidence manually.',
      };
    }
  }

  private toFindingRow(scanId: string, candidate: Candidate, ranking: AIRanking) {
    return {
      scan_id: scanId,
      finding_type: candidate.type,
      severity: ranking.severity,
      confidence: ranking.confidence,
      // No `status` — see `toDeterministicFindingRow`.
      entity_ids: candidate.entityIds,
      evidence_json: candidate.evidence,
      ai_summary: ranking.explanation,
      recommended_action: ranking.recommendedAction,
      fingerprint: candidate.fingerprint,
      updated_at: new Date().toISOString(),
    };
  }

  /**
   * The scan's end. Its findings are saved by then, so a failed write is logged and reported, not
   * thrown: the scan stays "running" in its history, and the findings are there (ruling 1155).
   */
  private async finishScan(
    scanId: string,
    status: 'completed' | 'budget_reached',
    candidateCount: number,
    findingCount: number,
  ): Promise<void> {
    const { error } = await this.supabase.service
      .from('ai_data_quality_scans')
      .update({
        status,
        candidate_count: candidateCount,
        finding_count: findingCount,
        completed_at: new Date().toISOString(),
      })
      .eq('id', scanId);
    if (error) reportDatabaseFault('the write of ai_data_quality_scans', error, SCAN_DOOR);
  }

  /** A failed scan's end. Its own failure is reported; the scan's error is what is thrown. */
  private async failScan(scanId: string, errorMessage: string): Promise<void> {
    const { error } = await this.supabase.service
      .from('ai_data_quality_scans')
      .update({
        status: 'failed',
        error_message: errorMessage,
        completed_at: new Date().toISOString(),
      })
      .eq('id', scanId);
    if (error) reportDatabaseFault('the write of ai_data_quality_scans', error, SCAN_DOOR);
  }

  private candidate(
    type: FindingType,
    severity: FindingSeverity,
    confidence: number,
    payload: {
      globalPersonIds?: string[];
      clubIds?: string[];
      refereeQualificationIds?: string[];
      personIds?: string[];
      evidence: Record<string, unknown>;
    },
  ): Candidate {
    const entityIds = {
      ...(payload.globalPersonIds ? { globalPersonIds: payload.globalPersonIds } : {}),
      ...(payload.clubIds ? { clubIds: payload.clubIds } : {}),
      ...(payload.refereeQualificationIds
        ? { refereeQualificationIds: payload.refereeQualificationIds }
        : {}),
      ...(payload.personIds ? { personIds: payload.personIds } : {}),
    };
    return {
      type,
      severity,
      confidence,
      entityIds,
      evidence: payload.evidence,
      fingerprint: fingerprint(type, entityIds, payload.evidence['gap_code']),
    };
  }

  private safeGlobalPersonEvidence(person: GlobalPersonRow) {
    return {
      id: person.id,
      displayName: person.display_name ?? personName(person),
      hemaRatingsId: person.hema_ratings_id ?? null,
      clubName: person.club_name ?? null,
      claimed: Boolean(person.claimed_by_user_id),
      referee: Boolean(person.is_referee),
      mergedIntoId: person.merged_into_id ?? null,
      deletedAt: person.deleted_at ?? null,
    };
  }

  private safeClubEvidence(club: ClubRow) {
    return {
      id: club.id,
      name: club.name,
      abbreviation: club.abbreviation ?? null,
      city: club.city ?? null,
      countryCode: club.country_code ?? null,
      // `unverified` is a TEXT flag ('true'/'false'), so compare the string —
      // Boolean('false') is truthy and would mislabel every club.
      verified: club.unverified === 'false',
      unverified: club.unverified === 'true',
    };
  }
}

type GlobalPersonRow = {
  id: string;
  given_name?: string | null;
  family_name?: string | null;
  display_name?: string | null;
  hema_ratings_id?: string | null;
  claimed_by_user_id?: string | null;
  club_name?: string | null;
  is_referee?: boolean | null;
  merged_into_id?: string | null;
  deleted_at?: string | null;
  account_deleted_at?: string | null;
};

type ClubRow = {
  id: string;
  name: string;
  abbreviation?: string | null;
  city?: string | null;
  country_code?: string | null;
  unverified?: string | null;
};

type RefereeQualificationRow = {
  id: string;
  person_id?: string | null;
  global_person_id?: string | null;
  /** Post-0063: name resolved via global_persons (person_id → global_persons.id). */
  global_persons?: {
    given_name?: string | null;
    family_name?: string | null;
    display_name?: string | null;
  } | null;
};

type EventPersonRow = {
  id: string;
  event_id: string;
  given_name?: string | null;
  family_name?: string | null;
  global_person_id?: string | null;
  club_id?: string | null;
};

type RegistrationRow = {
  id: string;
  fighter_id?: string | null;
};

function synthesizeSummary(candidate: Candidate): string {
  const evidence = candidate.evidence as Record<string, unknown>;
  switch (candidate.type) {
    case 'global_person_duplicate': {
      const reasons = (evidence['reasons'] as string[] | undefined) ?? [];
      return reasons.length > 0
        ? `Two global profiles match on ${reasons.join(', ')} — consider merging.`
        : 'Two global profiles look like duplicates — consider merging.';
    }
    case 'club_duplicate': {
      const reasons = (evidence['reasons'] as string[] | undefined) ?? [];
      return reasons.length > 0
        ? `Clubs share ${reasons.join(', ')} — consider consolidating.`
        : 'Two clubs look like duplicates — consider consolidating.';
    }
    case 'referee_unlinked':
      return 'Referee qualification has no global identity link — consider linking the matching global profile.';
    case 'identity_gap': {
      const code = (evidence['gap_code'] as string | undefined) ?? 'unknown';
      switch (code) {
        case 'global_person_no_links':
          return 'Global profile has no participant, registration, or qualification references.';
        case 'persons_unlinked':
          return 'Event participant has no global identity link.';
        case 'referee_flag_no_qualifications':
          return 'Profile is marked as referee but has no qualifications.';
        default:
          return 'Identity gap detected — review the linked records.';
      }
    }
    case 'placeholder_name': {
      const kind = (evidence['entity_kind'] as string | undefined) ?? 'record';
      const name = (evidence['name'] as string | undefined) ?? '(empty)';
      const rule = (evidence['matched_rule'] as string | undefined) ?? 'placeholder';
      return `${kind} named '${name}' looks like a placeholder (${rule}) — consider deleting or renaming.`;
    }
    case 'event_person_duplicate': {
      const reasons = (evidence['reasons'] as string[] | undefined) ?? [];
      return reasons.length > 0
        ? `Two event participants share ${reasons.join(', ')} — likely duplicate registrations.`
        : 'Two event participants look like duplicates — consider merging or removing one.';
    }
    case 'missing_field': {
      const missing = (evidence['missing_fields'] as string[] | undefined) ?? [];
      return missing.length > 0
        ? `Participant is missing required field(s): ${missing.join(', ')}.`
        : 'Participant has missing required fields.';
    }
  }
}

function deterministicAction(candidate: Candidate): string {
  switch (candidate.type) {
    case 'global_person_duplicate':
    case 'club_duplicate':
    case 'event_person_duplicate':
      return 'merge';
    case 'referee_unlinked':
      return 'link_global_person';
    case 'identity_gap':
      return 'review';
    case 'placeholder_name':
      return 'delete_or_rename';
    case 'missing_field':
      return 'fill_required_fields';
  }
}

function personName(person: {
  given_name?: string | null;
  family_name?: string | null;
  display_name?: string | null;
}): string {
  return person.display_name ?? [person.given_name, person.family_name].filter(Boolean).join(' ');
}

function normalizeName(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function samePresent(first: string | null | undefined, second: string | null | undefined): boolean {
  if (!first || !second) return false;
  return normalizeName(first) === normalizeName(second);
}

function similarity(first: string, second: string): number {
  if (!first || !second) return 0;
  if (first === second) return 1;
  const firstTokens = new Set(first.split(' '));
  const secondTokens = new Set(second.split(' '));
  const intersection = [...firstTokens].filter((token) => secondTokens.has(token)).length;
  const union = new Set([...firstTokens, ...secondTokens]).size;
  return union === 0 ? 0 : intersection / union;
}

/** One finding's key. `gapCode`: one person can hold two identity gaps, each its own finding. */
function fingerprint(
  type: FindingType,
  entityIds: Record<string, string[]>,
  gapCode: unknown,
): string {
  const stableIds = Object.entries(entityIds)
    .map(([key, ids]) => `${key}:${[...ids].sort().join(',')}`)
    .sort()
    .join('|');
  return createHash('sha256')
    .update(`${type}:${stableIds}${gapCode ? `:${String(gapCode)}` : ''}`)
    .digest('hex');
}

function clampConfidence(value: unknown): number {
  if (typeof value !== 'number' || Number.isNaN(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

function isSeverity(value: unknown): value is FindingSeverity {
  return value === 'low' || value === 'medium' || value === 'high' || value === 'critical';
}
