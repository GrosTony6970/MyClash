import { Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { AnthropicAdapter } from './adapters/anthropic.adapter';
import { GoogleAdapter } from './adapters/google.adapter';
import { MistralAdapter } from './adapters/mistral.adapter';
import { OpenAIAdapter } from './adapters/openai.adapter';
import type {
  AIProvider,
  GenerationRequest,
  GenerationResult,
  ProviderAdapter,
} from './adapters/provider-adapter.interface';
import { loadAiKeySecret } from './ai-key-crypto';
import {
  AiKeyStore,
  type AiKeyListItem,
  type AiKeyScopeConfig,
  type CreateKeyInput,
  type UpdateKeyInput,
} from './ai-key-store';
import { meteredCall, prepareCall, type PreparedCall } from './ai-meter';
import { resolveModel, type ModelInfo } from './model-registry';
import { BudgetExceededException } from '../ai-usage/budget-exceeded.exception';
import { SupabaseService } from '../supabase/supabase.service';
import { databaseFailed } from '../../common/database-failed';

const ORG_SCOPE: AiKeyScopeConfig = {
  keyTable: 'organization_ai_keys',
  ownerColumn: 'organization_id',
  usageTable: 'ai_usage_log',
  usageKeyColumn: 'organization_ai_key_id',
  usageTimeColumn: 'called_at',
  setActiveFn: 'set_active_org_ai_key',
};

const FIGHTER_SCOPE: AiKeyScopeConfig = {
  keyTable: 'fighter_ai_keys',
  ownerColumn: 'global_person_id',
  usageTable: 'fighter_ai_usage_log',
  usageKeyColumn: 'fighter_ai_key_id',
  usageTimeColumn: 'created_at',
  setActiveFn: 'set_active_fighter_ai_key',
};

/** Org AI config (global ceiling + kill-switch flags). Keys live in organization_ai_keys. */
export type OrgAIConfig = {
  hasKey: boolean;
  monthlyBudgetEur: number | null;
  aiFeaturesDisabled: boolean;
  organizerChatDisabled: boolean;
  updatedAt: string | null;
};

@Injectable()
export class AIProvidersService implements OnModuleInit {
  private secretKey!: Buffer;
  private adapters!: Record<AIProvider, ProviderAdapter>;
  private orgKeys!: AiKeyStore;
  private fighterKeys!: AiKeyStore;

  constructor(private readonly supabase: SupabaseService) {}

  onModuleInit() {
    this.secretKey = loadAiKeySecret();
    this.adapters = {
      anthropic: new AnthropicAdapter(),
      openai: new OpenAIAdapter(),
      mistral: new MistralAdapter(),
      google: new GoogleAdapter(),
    };
    this.orgKeys = new AiKeyStore(this.supabase, this.secretKey, ORG_SCOPE);
    this.fighterKeys = new AiKeyStore(this.supabase, this.secretKey, FIGHTER_SCOPE);
  }

  // ── Organization keys (multi-key CRUD) ─────────────────────────────────────

  listKeys(orgId: string): Promise<AiKeyListItem[]> {
    return this.orgKeys.list(orgId);
  }

  createKey(orgId: string, input: CreateKeyInput, actorUserId?: string): Promise<AiKeyListItem> {
    return this.orgKeys.create(orgId, input, actorUserId);
  }

  updateKey(orgId: string, id: string, input: UpdateKeyInput): Promise<AiKeyListItem> {
    return this.orgKeys.update(orgId, id, input);
  }

  deleteKey(orgId: string, id: string): Promise<void> {
    return this.orgKeys.delete(orgId, id);
  }

  activateKey(orgId: string, id: string): Promise<void> {
    return this.orgKeys.activate(orgId, id);
  }

  hasActiveKey(orgId: string): Promise<boolean> {
    return this.orgKeys.hasActiveKey(orgId);
  }

  // ── Organization config (budget ceiling + flags) ───────────────────────────

  async getProviderConfig(orgId: string): Promise<OrgAIConfig | null> {
    const { data, error } = await this.supabase.service
      .from('organization_ai_settings')
      .select('monthly_budget_eur, ai_features_disabled, organizer_chat_disabled, updated_at')
      .eq('organization_id', orgId)
      .maybeSingle();
    // A fault is not "no ceiling, nothing switched off": the admin would save over it.
    if (error) throw databaseFailed('the read of organization_ai_settings', error);
    const hasKey = await this.orgKeys.hasActiveKey(orgId);
    if (!data && !hasKey) return null;
    const row = data as {
      monthly_budget_eur?: number | string | null;
      ai_features_disabled?: boolean | null;
      organizer_chat_disabled?: boolean | null;
      updated_at?: string | null;
    } | null;
    return {
      hasKey,
      monthlyBudgetEur: toNumberOrNull(row?.monthly_budget_eur),
      aiFeaturesDisabled: Boolean(row?.ai_features_disabled),
      organizerChatDisabled: Boolean(row?.organizer_chat_disabled),
      updatedAt: row?.updated_at ?? null,
    };
  }

  /** Update the org monthly AI ceiling (NULL = unlimited). Upserts the config row. */
  async updateBudget(orgId: string, monthlyBudgetEur: number | null): Promise<void> {
    const { error } = await this.supabase.service.from('organization_ai_settings').upsert(
      {
        organization_id: orgId,
        monthly_budget_eur: monthlyBudgetEur,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'organization_id' },
    );
    if (error) throw databaseFailed('the write of organization_ai_settings', error);
  }

  /**
   * Per-org AI availability overrides. An org can disable AI or just the chatbot
   * for itself; it can never re-enable what the platform kill-switch turned off
   * (enforced at the call sites). Upserts the config row.
   */
  async updateFlags(
    orgId: string,
    flags: { aiFeaturesDisabled?: boolean; organizerChatDisabled?: boolean },
  ): Promise<void> {
    const updates: Record<string, unknown> = {
      organization_id: orgId,
      updated_at: new Date().toISOString(),
    };
    if (flags.aiFeaturesDisabled !== undefined)
      updates['ai_features_disabled'] = flags.aiFeaturesDisabled;
    if (flags.organizerChatDisabled !== undefined)
      updates['organizer_chat_disabled'] = flags.organizerChatDisabled;
    const { error } = await this.supabase.service
      .from('organization_ai_settings')
      .upsert(updates, { onConflict: 'organization_id' });
    if (error) throw databaseFailed('the write of organization_ai_settings', error);
  }

  // ── Organization generate: prepare, then the caller's budgets, then run ────

  /**
   * The organisation's active key, the model and the call's estimate, resolved once, and the
   * key's own budget checked. The caller checks its other budgets with the same estimate, then
   * calls `run` (`AIUsageService.generateWithCap`).
   */
  async prepare(orgId: string, request: GenerationRequest): Promise<PreparedCall> {
    const active = await this.orgKeys.resolveActiveKey(orgId);
    if (!active) throw new NotFoundException('No AI provider configured for this organization');
    const prepared = prepareCall(active, request);
    await this.assertKeyBudget(this.orgKeys, prepared, 'organization-key');
    return prepared;
  }

  /** Runs a prepared call, metered to the Event and the organisation that pay for it. */
  run(
    prepared: PreparedCall,
    owner: { eventId: string; organizationId: string },
    feature: string,
  ): Promise<GenerationResult> {
    return meteredCall(
      { supabase: this.supabase, scope: ORG_SCOPE },
      prepared,
      { event_id: owner.eventId, organization_id: owner.organizationId },
      feature,
      this.adapters[prepared.active.provider],
    );
  }

  // ── Per-fighter BYOK (fighter_ai_keys) ─────────────────────────────────────

  listFighterKeys(globalPersonId: string): Promise<AiKeyListItem[]> {
    return this.fighterKeys.list(globalPersonId);
  }

  createFighterKey(globalPersonId: string, input: CreateKeyInput): Promise<AiKeyListItem> {
    return this.fighterKeys.create(globalPersonId, input);
  }

  updateFighterKey(
    globalPersonId: string,
    id: string,
    input: UpdateKeyInput,
  ): Promise<AiKeyListItem> {
    return this.fighterKeys.update(globalPersonId, id, input);
  }

  deleteFighterKey(globalPersonId: string, id: string): Promise<void> {
    return this.fighterKeys.delete(globalPersonId, id);
  }

  activateFighterKey(globalPersonId: string, id: string): Promise<void> {
    return this.fighterKeys.activate(globalPersonId, id);
  }

  hasActiveFighterKey(globalPersonId: string): Promise<boolean> {
    return this.fighterKeys.hasActiveKey(globalPersonId);
  }

  /**
   * Generate using the fighter's active key, enforcing its per-key budget and
   * metering the call to fighter_ai_usage_log (fighters have no org/event
   * budget — their key, their cost — but usage is still tracked per key).
   */
  async generateForFighter(
    globalPersonId: string,
    request: GenerationRequest,
    feature = 'fighter_insight',
  ): Promise<GenerationResult> {
    const active = await this.fighterKeys.resolveActiveKey(globalPersonId);
    if (!active) throw new NotFoundException('No AI provider configured for this fighter');
    const prepared = prepareCall(active, request);
    await this.assertKeyBudget(this.fighterKeys, prepared, 'fighter-key');
    return meteredCall(
      { supabase: this.supabase, scope: FIGHTER_SCOPE },
      prepared,
      { global_person_id: globalPersonId },
      feature,
      this.adapters[active.provider],
    );
  }

  // ── Shared internals ───────────────────────────────────────────────────────

  /** The key's monthly budget refuses a call that would go over it (ruling 1165). */
  private async assertKeyBudget(
    store: AiKeyStore,
    { active, estimateEur }: PreparedCall,
    scope: 'organization-key' | 'fighter-key',
  ): Promise<void> {
    if (active.monthlyBudgetEur === null) return;
    const spent = await store.keyMonthlySpend(active.id);
    if (spent + estimateEur > active.monthlyBudgetEur) {
      throw new BudgetExceededException(scope);
    }
  }

  /**
   * The organisation's active key's provider and model, without decrypting the key: for a cost
   * hint that runs as the organiser types. `null` when the organisation has no active key.
   */
  async activeModel(orgId: string): Promise<ModelInfo | null> {
    const { data, error } = await this.supabase.service
      .from('organization_ai_keys')
      .select('provider, model')
      .eq('organization_id', orgId)
      .eq('is_active', true)
      .maybeSingle();
    if (error) throw databaseFailed('the read of organization_ai_keys', error);
    const row = data as { provider: AIProvider; model: string | null } | null;
    return row ? resolveModel(row.provider, row.model) : null;
  }
}

/** NUMERIC columns can arrive as string or number from PostgREST. */
function toNumberOrNull(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
