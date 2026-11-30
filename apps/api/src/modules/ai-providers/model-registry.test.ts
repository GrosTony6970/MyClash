import { describe, expect, it } from 'vitest';
import type { ChatMessage } from './adapters/provider-adapter.interface';
import {
  ALWAYS_ON_THINKING_HEADROOM,
  estimateMaxCostEur,
  estTokens,
  findModel,
  getModels,
  maxOutputTokens,
  MODEL_REGISTRY,
  type ModelInfo,
} from './model-registry';

describe('model registry', () => {
  // Anthropic API 2026-10-21 answers 400 to `temperature` on every model, and the adapter no
  // longer sends it. The flag is also served to the key form (GET /ai/models), so it must say
  // so for every Anthropic row.
  it('marks every Anthropic model as taking no temperature', () => {
    const anthropic = getModels('anthropic');
    expect(anthropic.length).toBeGreaterThan(0);
    expect(anthropic.filter((m) => m.supportsTemperature).map((m) => m.id)).toEqual([]);
  });

  // Current Anthropic models think by default, and the thinking counts against `max_tokens`:
  // a row with no thinking rule would truncate MyClash's short replies.
  it('says how every Anthropic model keeps thinking out of the reply', () => {
    expect(getModels('anthropic').filter((m) => !m.anthropicThinking)).toEqual([]);
  });

  it('keeps the Anthropic-only fields on Anthropic rows', () => {
    const others = (['openai', 'mistral', 'google'] as const).flatMap((p) => MODEL_REGISTRY[p]);
    expect(others.filter((m) => m.anthropicThinking || m.rejectsForcedToolChoice)).toEqual([]);
  });

  it('gives every provider exactly one default', () => {
    for (const provider of Object.keys(MODEL_REGISTRY) as (keyof typeof MODEL_REGISTRY)[]) {
      expect(getModels(provider).filter((m) => m.isDefault)).toHaveLength(1);
    }
  });
});

// The most a call can cost before it runs (ruling 1163): what the pending usage row reserves.
describe('estimateMaxCostEur', () => {
  const sonnet = findModel('anthropic', 'claude-sonnet-5-5')!;
  const opus = findModel('anthropic', 'claude-opus-5-5')!;
  const price = (model: ModelInfo, input: number, output: number) =>
    input * model.pricing.input + output * model.pricing.output;
  // 40 characters of system prompt, 20 of user prompt: 15 input tokens at four a token.
  const single = {
    system: 's'.repeat(40),
    user: 'u'.repeat(20),
    model: 'claude-sonnet-5-5',
    maxTokens: 100,
    temperature: 0,
  };

  it('prices the system and user prompts as input and maxTokens as output', () => {
    expect(estimateMaxCostEur(sonnet, single)).toBeCloseTo(price(sonnet, 15, 100), 12);
  });

  it('adds the thinking headroom on a model that cannot turn thinking off', () => {
    expect(estimateMaxCostEur(opus, single)).toBeCloseTo(
      price(opus, 15, 100 + ALWAYS_ON_THINKING_HEADROOM),
      12,
    );
    expect(maxOutputTokens(opus, 100)).toBe(100 + ALWAYS_ON_THINKING_HEADROOM);
  });

  it('counts the tool definitions as input', () => {
    const tools = [{ name: 'list_pools', description: 'd', parameters: {} }];
    const chars = 60 + JSON.stringify(tools).length;
    expect(estimateMaxCostEur(sonnet, { ...single, tools })).toBeCloseTo(
      price(sonnet, Math.ceil(chars / 4), 100),
      12,
    );
  });

  it('counts every message of a transcript, and not the user prompt it supersedes', () => {
    const messages: ChatMessage[] = [
      { role: 'user', content: 'q'.repeat(8) },
      { role: 'assistant', toolCalls: [{ id: 't1', name: 'list_pools', arguments: {} }] },
    ];
    const transcript = messages.reduce((sum, m) => sum + estTokens(m), 0);
    expect(estimateMaxCostEur(sonnet, { ...single, messages })).toBeCloseTo(
      price(sonnet, 10 + transcript, 100),
      12,
    );
  });
});
