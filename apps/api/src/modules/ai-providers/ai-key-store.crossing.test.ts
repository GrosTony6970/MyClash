import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { mockSupabase, scopedTo, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { AiKeyStore, type AiKeyScopeConfig } from './ai-key-store';

const SECRET_BUF = Buffer.from('b'.repeat(64), 'hex');
const ORG_SCOPE: AiKeyScopeConfig = {
  keyTable: 'organization_ai_keys',
  ownerColumn: 'organization_id',
  usageTable: 'ai_usage_log',
  usageKeyColumn: 'organization_ai_key_id',
  usageTimeColumn: 'called_at',
  setActiveFn: 'set_active_org_ai_key',
};

/**
 * Alice changes the model of an OpenAI key while Bob gives the same row an Anthropic key. Her write
 * landed second: an Anthropic row with an OpenAI model, and every call ran the default model.
 */
describe('a save that crosses another one', () => {
  const TABLE = 'organization_ai_keys';
  /** The stored provider read, then a write that changed `changed` rows, then the list. */
  const crossing = (stored: string, changed: unknown[]) => {
    const db = mockSupabase({
      [TABLE]: [
        { data: { provider: stored }, error: null },
        { data: changed, error: null },
        { data: [{ id: 'k1', provider: stored }], error: null },
      ],
      ai_usage_log: { data: [], error: null },
    });
    return { db, keys: new AiKeyStore(db as never, SECRET_BUF, ORG_SCOPE) };
  };

  it.each([
    ['a model', { model: 'gpt-6.1-sol' }],
    ['a new secret alone', { apiKey: 'sk-rotated-key-5678' }],
    ['a new secret and its provider', { provider: 'openai', apiKey: 'sk-rotated-key-5678' }],
    ['the provider it holds', { provider: 'openai', label: 'Prod' }],
  ] as const)('%s is written only on the provider it was read with', async (_name, input) => {
    const { db, keys } = crossing('openai', [{ id: 'k1' }]);

    await keys.update('org-1', 'k1', input);

    const [write] = writesTo(db, TABLE);
    expect(scopedTo(write, 'id')).toBe('k1');
    expect(scopedTo(write, 'organization_id')).toBe('org-1');
    expect(scopedTo(write, 'provider')).toBe('openai');
    expect(selectsFor(db.from, TABLE).slice(0, 2)).toEqual(['provider', 'id']);
  });

  it('is refused when the row moved to another provider, and says so', async () => {
    const { keys } = crossing('openai', []);
    const refused = await keys
      .update('org-1', 'k1', { model: 'gpt-6.1-sol' })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(BadRequestException);
    // The form that knows this code closes and shows the new list (`AiKeysManager`).
    expect((refused as BadRequestException).getResponse()).toMatchObject({
      code: 'ai_key_new_provider_needs_key',
    });
  });

  it('a new provider with no model of its own takes the old model off', async () => {
    const { db, keys } = crossing('openai', [{ id: 'k1' }]);
    await keys.update('org-1', 'k1', { provider: 'anthropic', apiKey: 'sk-ant-new-key-9999' });
    expect(writesTo(db, TABLE)[0]!.row).toMatchObject({ provider: 'anthropic', model: null });
  });

  it('a new secret of the same provider keeps the model', async () => {
    const { db, keys } = crossing('openai', [{ id: 'k1' }]);
    await keys.update('org-1', 'k1', { provider: 'openai', apiKey: 'sk-rotated-key-5678' });
    expect(writesTo(db, TABLE)[0]!.row).not.toHaveProperty('model');
  });
});
