import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { AiSwitchedOffException } from '../../common/ai-switched-off.exception';
import { AIProvidersService } from '../ai-providers/ai-providers.service';
import { AdminFeatureFlagsService } from '../admin/admin-feature-flags.service';
import { SupabaseService } from '../supabase/supabase.service';
import type {
  GenerationRequest,
  GenerationResult,
} from '../ai-providers/adapters/provider-adapter.interface';
import { countRows, sumAndCount } from '../../common/pg-aggregate';
import { estimateMaxCostEur } from '../ai-providers/model-registry';
import { BudgetExceededException } from './budget-exceeded.exception';
import { SpendCapExceededException } from './spend-cap.exception';
import { databaseFailed } from '../../common/database-failed';

@Injectable()
export class AIUsageService {
  constructor(
    private readonly providers: AIProvidersService,
    private readonly supabase: SupabaseService,
    private readonly flags: AdminFeatureFlagsService,
  ) {}

  async generateWithCap(
    orgId: string,
    eventId: string,
    feature: string,
    request: GenerationRequest,
  ): Promise<GenerationResult> {
    // 0. Global AI kill-switch — gate the org BYOK path too (the super-admin
    // path is gated in PlatformAISettingsService; without this the org path
    // and the chatbot would keep running when the flag is flipped).
    if (await this.flags.isEnabled('disable_ai_features')) {
      throw new ServiceUnavailableException('AI features are temporarily disabled');
    }

    // 0b. Per-org AI kill-switch (org can turn AI off for itself; a global
    // disable already threw above and always wins — orgs can't re-enable).
    const orgSettings = await this.orgAiSettings(orgId);
    if (orgSettings.aiDisabled) {
      throw new AiSwitchedOffException('AI features are disabled for this organization');
    }

    // 1. The key, the model and the call's estimate, resolved once; the key's own budget.
    const prepared = await this.providers.prepare(orgId, request);

    // 2. Monthly budgets (calendar-month UTC), checked platform → org → event. Each refuses a
    // call whose estimate would take the spend over it (ruling 1165). The race: two calls near a
    // budget can both pass before either writes its pending row (see `ai-meter.ts`).
    await this.assertPlatformBudget(prepared.estimateEur);
    if (orgSettings.budget !== null) {
      const spent = await this.monthlySpend(currentMonthStartIso(), orgId);
      if (spent + prepared.estimateEur > orgSettings.budget) {
        throw new BudgetExceededException('organization');
      }
    }

    // 3. Per-event spend cap (all time, no month window).
    await this.assertEventCap(eventId, prepared.estimateEur);

    // 4. Generate, metered: the pending usage row is written before the call (ruling 1163).
    return this.providers.run(prepared, { eventId, organizationId: orgId }, feature);
  }

  /**
   * What `request` would reserve on the organisation's active key (`estimateMaxCostEur`), read
   * without decrypting the key, for a hint shown before the call. `null` when the organisation has
   * no active key.
   */
  async estimateCall(orgId: string, request: GenerationRequest): Promise<number | null> {
    const model = await this.providers.activeModel(orgId);
    return model ? estimateMaxCostEur(model, request) : null;
  }

  /**
   * The platform's monthly budget refuses a call that would go over it (rulings 1165, 1167,
   * 1171). It counts the organisations' keys AND the platform key, and it stops both: the
   * organisation path calls it, and so does the platform key's own door.
   */
  async assertPlatformBudget(estimateEur: number): Promise<void> {
    const budget = await this.platformMonthlyBudget();
    if (budget === null) return;
    if ((await this.platformMonthlySpend()) + estimateEur > budget) {
      throw new BudgetExceededException('platform');
    }
  }

  /**
   * This month's spend against the platform budget: every organisation key (`ai_usage_log`) plus
   * the platform key (`platform_ai_usage_log`), every status (ruling 1167). The one owner of the
   * number: the budget check reads it, and so do the admin screens (`GET admin/ai-settings`).
   */
  async platformMonthlySpend(): Promise<number> {
    const monthStart = currentMonthStartIso();
    const [organizations, platformKey] = await Promise.all([
      this.monthlySpend(monthStart, null),
      sumAndCount(
        (from, to) =>
          this.supabase.service
            .from('platform_ai_usage_log')
            .select('cost_eur')
            .gte('created_at', monthStart)
            .range(from, to),
        'cost_eur',
      ),
    ]);
    return organizations + platformKey.total;
  }

  private async assertEventCap(eventId: string, estimateEur: number): Promise<void> {
    const { data: eventData, error } = await this.supabase.service
      .from('events')
      .select('ai_spend_cap_eur')
      .eq('id', eventId)
      .maybeSingle();
    // A cap that cannot be read is not "no cap": the call is refused before it is paid.
    if (error) throw databaseFailed('the read of events', error);
    const cap = (eventData as { ai_spend_cap_eur: number | null } | null)?.ai_spend_cap_eur ?? null;
    if (cap === null) return;
    const { total: spent } = await sumAndCount(
      (from, to) =>
        this.supabase.service
          .from('ai_usage_log')
          .select('cost_eur')
          .eq('event_id', eventId)
          .range(from, to),
      'cost_eur',
    );
    if (spent + estimateEur > cap) throw new SpendCapExceededException();
  }

  /** A failed read refuses the call: a budget that cannot be read is not "no budget". */
  private async platformMonthlyBudget(): Promise<number | null> {
    const { data, error } = await this.supabase.service
      .from('platform_ai_settings')
      .select('monthly_budget_eur')
      .eq('setting_key', 'super_admin')
      .maybeSingle();
    if (error) throw databaseFailed('the read of platform_ai_settings', error);
    return numOrNull((data as { monthly_budget_eur: unknown } | null)?.monthly_budget_eur);
  }

  /**
   * One read for both the org monthly budget and the per-org AI kill-switch. A failed read refuses
   * the call: an organisation that switched AI off is never read as "on", nor a budget as "none".
   */
  private async orgAiSettings(
    orgId: string,
  ): Promise<{ budget: number | null; aiDisabled: boolean }> {
    const { data, error } = await this.supabase.service
      .from('organization_ai_settings')
      .select('monthly_budget_eur, ai_features_disabled')
      .eq('organization_id', orgId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of organization_ai_settings', error);
    const row = data as { monthly_budget_eur?: unknown; ai_features_disabled?: boolean } | null;
    return {
      budget: numOrNull(row?.monthly_budget_eur),
      aiDisabled: Boolean(row?.ai_features_disabled),
    };
  }

  private async monthlySpend(monthStartIso: string, orgId: string | null): Promise<number> {
    const { total } = await sumAndCount((from, to) => {
      const base = this.supabase.service
        .from('ai_usage_log')
        .select('cost_eur')
        .gte('called_at', monthStartIso);
      return (orgId ? base.eq('organization_id', orgId) : base).range(from, to);
    }, 'cost_eur');
    return total;
  }

  async getUsageSummary(eventId: string): Promise<{
    totalSpendEur: number;
    cap: number | null;
    remainingEur: number | null;
    callCount: number;
  }> {
    // The spend sums every status, as the cap does; the count skips a `failed` call (one counting
    // rule, `isCountedCall`).
    const [eventRes, usage, callCount] = await Promise.all([
      this.supabase.service
        .from('events')
        .select('ai_spend_cap_eur')
        .eq('id', eventId)
        .maybeSingle(),
      sumAndCount(
        (from, to) =>
          this.supabase.service
            .from('ai_usage_log')
            .select('cost_eur')
            .eq('event_id', eventId)
            .range(from, to),
        'cost_eur',
      ),
      countRows((from, to) =>
        this.supabase.service
          .from('ai_usage_log')
          .select('id')
          .eq('event_id', eventId)
          .neq('status', FAILED)
          .range(from, to),
      ),
    ]);

    // A cap that cannot be read is not "no cap": the meter, and the query panel's hint, would
    // say a question fits.
    if (eventRes.error) throw databaseFailed('the read of events', eventRes.error);
    const cap =
      (eventRes.data as { ai_spend_cap_eur: number | null } | null)?.ai_spend_cap_eur ?? null;
    const totalSpendEur = usage.total;
    const remainingEur = cap !== null ? Math.max(0, cap - totalSpendEur) : null;

    return { totalSpendEur, cap, remainingEur, callCount };
  }

  /** Consumption rollup for one org (dashboard Usage tab). */
  async getOrgUsageRollup(orgId: string, fromIso?: string, toIso?: string) {
    const { rows, truncated } = await this.fetchUsageRows({ orgId, fromIso, toIso });
    const byEvent = await this.attachNames(
      groupCost(rows, (r) => r.event_id ?? 'unknown'),
      'events',
    );
    return { ...aggregate(rows), byEvent, truncated };
  }

  /** Global consumption rollup + per-org breakdown (super-admin dashboard). */
  async getPlatformUsageRollup(fromIso?: string, toIso?: string) {
    const { rows, truncated } = await this.fetchUsageRows({ fromIso, toIso });
    const byOrg = await this.attachNames(
      groupCost(rows, (r) => r.organization_id ?? 'unknown'),
      'organizations',
    );
    return { ...aggregate(rows), byOrg, truncated };
  }

  /**
   * Resolve id-keyed buckets to human-readable names (no raw UUIDs in the UI).
   * Buckets stay keyed by id (stable grouping); a display `label` is attached.
   */
  private async attachNames(
    buckets: Bucket[],
    table: 'events' | 'organizations',
  ): Promise<Bucket[]> {
    const ids = buckets.map((b) => b.key).filter((k) => k && k !== 'unknown');
    if (ids.length === 0) return buckets;
    // Strict, as the usage read is (`fetchUsageRows`): the dashboard fails rather than shows
    // buckets with no names.
    const { data, error } = await this.supabase.service
      .from(table)
      .select('id, name')
      .in('id', ids);
    if (error) throw databaseFailed(`the read of ${table}`, error);
    const names = new Map<string, string>();
    for (const row of (data ?? []) as { id: string; name: string }[]) {
      names.set(row.id, row.name);
    }
    return buckets.map((b) => ({ ...b, label: names.get(b.key) ?? b.label }));
  }

  /**
   * Page through ai_usage_log so rollup totals stay correct for high-volume
   * orgs — the old single `.limit(5000)` silently dropped rows (wrong totals
   * with no signal). Bounded by a safety ceiling; if hit, `truncated` is set so
   * the dashboard can say "showing first N" instead of lying.
   */
  private async fetchUsageRows(opts: {
    orgId?: string;
    fromIso?: string;
    toIso?: string;
  }): Promise<{ rows: UsageRow[]; truncated: boolean }> {
    const PAGE = 1000;
    const MAX_ROWS = 100_000;
    const rows: UsageRow[] = [];
    for (let offset = 0; offset < MAX_ROWS; offset += PAGE) {
      let q = this.supabase.service
        .from('ai_usage_log')
        .select(
          'organization_id, event_id, feature, model, provider, input_tokens, output_tokens, cost_eur, called_at, status',
        )
        .order('called_at', { ascending: false })
        .range(offset, offset + PAGE - 1);
      if (opts.orgId) q = q.eq('organization_id', opts.orgId);
      if (opts.fromIso) q = q.gte('called_at', opts.fromIso);
      if (opts.toIso) q = q.lte('called_at', opts.toIso);
      const { data, error } = await q;
      if (error) throw databaseFailed('the read of ai_usage_log', error);
      const batch = (data ?? []) as UsageRow[];
      rows.push(...batch);
      if (batch.length < PAGE) return { rows, truncated: false };
    }
    // Reached the ceiling with full pages — more rows may exist beyond it.
    return { rows, truncated: true };
  }
}

interface UsageRow {
  organization_id?: string | null;
  event_id?: string | null;
  feature?: string | null;
  model?: string | null;
  provider?: string | null;
  input_tokens?: number | null;
  output_tokens?: number | null;
  cost_eur?: number | string | null;
  called_at?: string | null;
  status?: string | null;
}

export interface Bucket {
  key: string;
  /** Human-readable name for id-keyed buckets (event/org); UI renders label ?? key. */
  label?: string;
  costEur: number;
  inputTokens: number;
  outputTokens: number;
  calls: number;
}

const FAILED = 'failed';

/**
 * The one counting rule of AI calls: a `failed` row is not a call (the provider refused it, or
 * never answered). Every SUM still keeps it: an unanswered call keeps its estimate (ruling 1166).
 */
function isCountedCall(row: UsageRow): boolean {
  return row.status !== FAILED;
}

function num(v: unknown): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

function groupCost(rows: UsageRow[], keyFn: (r: UsageRow) => string): Bucket[] {
  const map = new Map<string, Bucket>();
  for (const r of rows) {
    const key = keyFn(r) || 'unknown';
    const b = map.get(key) ?? { key, costEur: 0, inputTokens: 0, outputTokens: 0, calls: 0 };
    b.costEur += num(r.cost_eur);
    b.inputTokens += num(r.input_tokens);
    b.outputTokens += num(r.output_tokens);
    b.calls += isCountedCall(r) ? 1 : 0;
    map.set(key, b);
  }
  return Array.from(map.values()).sort((a, b) => b.costEur - a.costEur);
}

function aggregate(rows: UsageRow[]) {
  const total = rows.reduce(
    (acc, r) => ({
      costEur: acc.costEur + num(r.cost_eur),
      inputTokens: acc.inputTokens + num(r.input_tokens),
      outputTokens: acc.outputTokens + num(r.output_tokens),
      calls: acc.calls + (isCountedCall(r) ? 1 : 0),
    }),
    { costEur: 0, inputTokens: 0, outputTokens: 0, calls: 0 },
  );
  return {
    total,
    byFeature: groupCost(rows, (r) => r.feature ?? 'unknown'),
    byModel: groupCost(rows, (r) => r.model ?? 'unknown'),
    byProvider: groupCost(rows, (r) => r.provider ?? 'unknown'),
    byDay: groupCost(rows, (r) => (r.called_at ?? '').slice(0, 10) || 'unknown').sort((a, b) =>
      a.key.localeCompare(b.key),
    ),
  };
}

function currentMonthStartIso(): string {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
