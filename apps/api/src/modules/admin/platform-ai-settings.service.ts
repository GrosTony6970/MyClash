import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AnthropicAdapter } from '../ai-providers/adapters/anthropic.adapter';
import { GoogleAdapter } from '../ai-providers/adapters/google.adapter';
import { MistralAdapter } from '../ai-providers/adapters/mistral.adapter';
import { OpenAIAdapter } from '../ai-providers/adapters/openai.adapter';
import type {
  AIProvider,
  GenerationRequest,
  GenerationResult,
  ProviderAdapter,
} from '../ai-providers/adapters/provider-adapter.interface';
import { loadAiKeySecret } from '../ai-providers/ai-key-crypto';
import {
  AiKeyStore,
  type AiKeyListItem,
  type AiKeyScopeConfig,
  type CreateKeyInput,
  type UpdateKeyInput,
} from '../ai-providers/ai-key-store';
import { meteredCall, prepareCall } from '../ai-providers/ai-meter';
import { AIUsageService } from '../ai-usage/ai-usage.service';
import { BudgetExceededException } from '../ai-usage/budget-exceeded.exception';
import { UUID_SHAPE as UUID_RE } from '../../common/uuid-shape';
import { databaseFailed } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { SupabaseService } from '../supabase/supabase.service';
import { AdminFeatureFlagsService } from './admin-feature-flags.service';

const SETTING_KEY = 'super_admin';

const PLATFORM_SCOPE: AiKeyScopeConfig = {
  keyTable: 'platform_ai_keys',
  ownerColumn: null,
  usageTable: 'platform_ai_usage_log',
  usageKeyColumn: 'platform_ai_key_id',
  usageTimeColumn: 'created_at',
  setActiveFn: 'set_active_platform_ai_key',
};

/** Platform-wide global ceiling config (keys live in `platform_ai_keys`). */
export type PlatformAIConfig = {
  monthlyBudgetEur: number | null;
  /**
   * This month's spend against that ceiling: the organisations' keys plus the platform key
   * (`AIUsageService.platformMonthlySpend`, the number the budget check reads, ruling 1167).
   */
  spentMtdEur: number;
  updatedAt: string | null;
};

/** The answer to a saved ceiling: its spend is null when only the read after the save failed. */
export type SavedPlatformBudget = Omit<PlatformAIConfig, 'spentMtdEur'> & {
  spentMtdEur: number | null;
};

@Injectable()
export class PlatformAISettingsService implements OnModuleInit {
  private readonly logger = new Logger(PlatformAISettingsService.name);
  private secretKey!: Buffer;
  private adapters!: Record<AIProvider, ProviderAdapter>;
  private keys!: AiKeyStore;

  constructor(
    private readonly supabase: SupabaseService,
    private readonly flags: AdminFeatureFlagsService,
    private readonly usage: AIUsageService,
  ) {}

  onModuleInit() {
    this.secretKey = loadAiKeySecret();
    this.adapters = {
      anthropic: new AnthropicAdapter(),
      openai: new OpenAIAdapter(),
      mistral: new MistralAdapter(),
      google: new GoogleAdapter(),
    };
    this.keys = new AiKeyStore(this.supabase, this.secretKey, PLATFORM_SCOPE);
  }

  // ── Keys (multi-key CRUD) ──────────────────────────────────────────────────

  listKeys(): Promise<AiKeyListItem[]> {
    return this.keys.list(null);
  }

  createKey(input: CreateKeyInput, actorUserId: string): Promise<AiKeyListItem> {
    return this.keys.create(null, input, actorUserId);
  }

  updateKey(id: string, input: UpdateKeyInput): Promise<AiKeyListItem> {
    return this.keys.update(null, id, input);
  }

  deleteKey(id: string): Promise<void> {
    return this.keys.delete(null, id);
  }

  activateKey(id: string): Promise<void> {
    return this.keys.activate(null, id);
  }

  /** Active key's id + provider (no decrypt) — for callers that pick a model. */
  async getActiveKeyInfo(): Promise<{ id: string; provider: AIProvider } | null> {
    const { data, error } = await this.supabase.service
      .from('platform_ai_keys')
      .select('id, provider')
      .eq('is_active', true)
      .maybeSingle();
    // A failed read is a fault, not "no key configured" (a 400 that tells the operator to add one).
    if (error) throw databaseFailed('the read of platform_ai_keys', error);
    if (!data) return null;
    const row = data as { id: string; provider: AIProvider };
    return { id: row.id, provider: row.provider };
  }

  // ── Global monthly ceiling (config-only row) ───────────────────────────────

  async getConfig(): Promise<PlatformAIConfig> {
    const { data, error } = await this.supabase.service
      .from('platform_ai_settings')
      .select('monthly_budget_eur, updated_at')
      .eq('setting_key', SETTING_KEY)
      .maybeSingle();
    // A fault is not "no ceiling": the operator would save over the one that is set.
    if (error) throw databaseFailed('the read of platform_ai_settings', error);
    const row = data as { monthly_budget_eur: number | string | null; updated_at: string } | null;
    return {
      monthlyBudgetEur: numOrNull(row?.monthly_budget_eur),
      spentMtdEur: await this.usage.platformMonthlySpend(),
      updatedAt: row?.updated_at ?? null,
    };
  }

  /** Update the platform monthly AI ceiling (NULL = unlimited). Upserts the row. */
  async updateBudget(monthlyBudgetEur: number | null): Promise<void> {
    const { error } = await this.supabase.service.from('platform_ai_settings').upsert(
      {
        setting_key: SETTING_KEY,
        monthly_budget_eur: monthlyBudgetEur,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'setting_key' },
    );
    if (error) throw databaseFailed('the write of platform_ai_settings', error);
  }

  /**
   * Saves the ceiling, then answers the settings. The read after the save never fails it: its
   * failure is reported (ruling 1155), and the answer says what was saved without the spend.
   */
  async saveBudget(monthlyBudgetEur: number | null): Promise<SavedPlatformBudget> {
    await this.updateBudget(monthlyBudgetEur);
    try {
      return await this.getConfig();
    } catch (err) {
      this.logger.error(`The platform AI budget was saved, not read back: ${logReason(err)}`);
      captureApiException(err, { door: 'admin/ai-settings/budget' });
      return { monthlyBudgetEur, spentMtdEur: null, updatedAt: null };
    }
  }

  // ── Model-sync support (registry ↔ live drift) ─────────────────────────────

  /**
   * Resolve a provider + live model list for the model-sync drift report:
   * `apiKeyOverride` probes an ad-hoc key; `keyId` probes a specific stored key;
   * otherwise the active platform key is used. Read-only.
   */
  async listLiveModels(opts: {
    keyId?: string | null;
    providerOverride?: AIProvider | null;
    apiKeyOverride?: string | null;
  }): Promise<{ provider: AIProvider; live: string[] }> {
    let provider: AIProvider;
    let apiKey: string;
    if (opts.apiKeyOverride) {
      if (!opts.providerOverride) {
        throw new BadRequestException('provider is required when an apiKey is supplied');
      }
      provider = opts.providerOverride;
      apiKey = opts.apiKeyOverride;
    } else {
      const resolved = opts.keyId
        ? await this.keys.resolveKeyById(null, opts.keyId)
        : await this.keys.resolveActiveKey(null);
      if (!resolved) throw new NotFoundException('No super admin AI provider configured');
      provider = resolved.provider;
      apiKey = resolved.apiKey;
    }
    const live = await this.adapters[provider].listModels(apiKey);
    return { provider, live };
  }

  // ── Generate (uses the active platform key) ────────────────────────────────

  /**
   * One paid call on the platform key, metered to `platform_ai_usage_log` before it runs (ruling
   * 1164). `actorUserId` is whoever started it, when a person did: the cron has none, and an
   * unresolved identity arrives as 'unknown'.
   */
  async generate(
    request: GenerationRequest,
    meta: { actorUserId: string | null; feature: string },
  ): Promise<GenerationResult> {
    if (await this.flags.isEnabled('disable_ai_features')) {
      throw new ServiceUnavailableException('AI features are temporarily disabled');
    }
    const active = await this.keys.resolveActiveKey(null);
    if (!active) throw new NotFoundException('No super admin AI provider configured');
    const prepared = prepareCall(active, request);

    // Per-key monthly budget (calendar-month UTC), then the platform's monthly budget, which the
    // platform key's own calls count toward and are stopped by (ruling 1171). Each refuses a call
    // whose estimate would take the spend over it (ruling 1165).
    if (active.monthlyBudgetEur !== null) {
      const spent = await this.keys.keyMonthlySpend(active.id);
      if (spent + prepared.estimateEur > active.monthlyBudgetEur) {
        throw new BudgetExceededException('platform-key');
      }
    }
    await this.usage.assertPlatformBudget(prepared.estimateEur);

    return meteredCall(
      { supabase: this.supabase, scope: PLATFORM_SCOPE },
      prepared,
      { actor_user_id: toActorUuid(meta.actorUserId) },
      meta.feature,
      this.adapters[active.provider],
    );
  }
}

/**
 * Coerce an actor identifier to a value the UUID `actor_user_id`
 * columns (scans, usage log) will accept. The daily cron has no human
 * actor, and the controller falls back to the string 'unknown' when
 * identity is unresolved — neither is a UUID, and Postgres rejects the
 * insert outright ("invalid input syntax for type uuid"). Anything that
 * isn't a UUID is stored as NULL; both columns are nullable FKs to
 * auth.users, and NULL already means "no linked user".
 */
export function toActorUuid(actorUserId: string | null): string | null {
  return actorUserId && UUID_RE.test(actorUserId) ? actorUserId : null;
}

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
