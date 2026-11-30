import { Logger } from '@nestjs/common';
import { databaseFailed } from '../../common/database-failed';
import { databaseReason, unreadable } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import type { SupabaseService } from '../supabase/supabase.service';
import { AiCallFailure } from './adapters/ai-call-failure';
import type {
  GenerationRequest,
  GenerationResult,
  ProviderAdapter,
} from './adapters/provider-adapter.interface';
import type { AiKeyScopeConfig, ResolvedActiveKey } from './ai-key-store';
import {
  DEFAULT_MODEL_SENTINEL,
  estimateMaxCostEur,
  resolveModel,
  type ModelInfo,
} from './model-registry';

/**
 * The one meter of every paid AI call: an organisation's key, a Fighter's key, the platform's key
 * (rulings 1163, 1164, 1166).
 *
 * 1. A `pending` usage row is written BEFORE the call, holding the most the call can cost. If it
 *    cannot be written, the provider is never called: no row, no call.
 * 2. The call runs.
 * 3. It answered: the row becomes `done` with its tokens and its real cost. If that write fails,
 *    the fault is logged and reported, and the text is still returned: the provider already billed
 *    it, and the row keeps its estimate, which every budget still counts.
 * 4. It threw: the row becomes `failed`, at 0 when the provider refused it, or still at its
 *    estimate when it may have billed it (`AiCallFailure`). Then the provider's error is thrown on.
 *
 * Every budget sums `cost_eur` of every status, so a call in flight counts at its estimate. The
 * race this leaves: two calls on one key near its budget can both read the sum before either
 * writes its pending row, so both start. The pending row narrows that window from the whole
 * provider call (seconds to minutes) to the milliseconds between the read and the insert. Closing
 * it needs the check and the insert in one locked database function: a slice of its own.
 */

const logger = new Logger('AiMeter');

/** One call, resolved once: the key that pays, the model it runs on, the request, its estimate. */
export interface PreparedCall {
  active: ResolvedActiveKey;
  model: ModelInfo;
  /** The request as the adapter gets it: `model` is the resolved id. */
  request: GenerationRequest;
  /** The most the call can cost, in EUR (`estimateMaxCostEur`). */
  estimateEur: number;
}

/**
 * Resolves the model and prices the call, for a key its service resolved once (a key switch
 * between two reads would price one key and pay with another). A concrete model id in the request
 * wins; otherwise the key's stored model, then the provider's default.
 */
export function prepareCall(active: ResolvedActiveKey, request: GenerationRequest): PreparedCall {
  const requested =
    request.model && request.model !== DEFAULT_MODEL_SENTINEL ? request.model : active.model;
  const model = resolveModel(active.provider, requested);
  const resolved = { ...request, model: model.id };
  return { active, model, request: resolved, estimateEur: estimateMaxCostEur(model, resolved) };
}

/** Where a scope's calls are metered. */
export interface UsageMeter {
  supabase: SupabaseService;
  scope: Pick<AiKeyScopeConfig, 'usageTable' | 'usageKeyColumn'>;
}

/**
 * Runs a prepared call through `adapter`, metered. `owner` names who pays, in the usage table's
 * own columns (`{ event_id, organization_id }`, `{ global_person_id }`, `{ actor_user_id }`).
 */
export async function meteredCall(
  meter: UsageMeter,
  prepared: PreparedCall,
  owner: Record<string, string | null>,
  feature: string,
  adapter: ProviderAdapter,
): Promise<GenerationResult> {
  const { active, model, estimateEur } = prepared;
  const { usageTable, usageKeyColumn } = meter.scope;
  const { data, error } = await meter.supabase.service
    .from(usageTable)
    .insert({
      ...owner,
      [usageKeyColumn]: active.id,
      feature,
      provider: active.provider,
      model: model.id,
      status: 'pending',
      cost_eur: estimateEur,
    })
    .select('id')
    .single();
  if (error || !data) throw databaseFailed(`the write of ${usageTable}`, error ?? {});
  const rowId = (data as { id: string }).id;

  let result: GenerationResult;
  try {
    result = await adapter.generate(active.apiKey, prepared.request);
  } catch (failure) {
    const refused = failure instanceof AiCallFailure && failure.answered;
    await settle(meter, rowId, { status: 'failed', cost_eur: refused ? 0 : estimateEur });
    throw failure;
  }
  await settle(meter, rowId, {
    status: 'done',
    input_tokens: result.inputTokens,
    output_tokens: result.outputTokens,
    cost_eur: result.costEur,
  });
  return { ...result, model: model.id, provider: active.provider, keyId: active.id };
}

/** The row's second write. Its failure is reported, never thrown: the row keeps its estimate. */
async function settle(
  meter: UsageMeter,
  rowId: string,
  patch: Record<string, string | number>,
): Promise<void> {
  const { usageTable } = meter.scope;
  const { error } = await meter.supabase.service.from(usageTable).update(patch).eq('id', rowId);
  if (!error) return;
  const what = `the write of ${usageTable}`;
  logger.error(`${what} failed: ${databaseReason(error)}; the call stays counted at its estimate`);
  captureApiException(unreadable(what, error), { door: 'ai/usage-meter' });
}
