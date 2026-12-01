import { describe, it, expect } from 'vitest';
import { OwnWordsError } from '../../../common/log-reason';
import { collectDb } from './db-collector';

function mockSupabase(rpcResult: unknown, error: unknown = null) {
  return { service: { rpc: async () => ({ data: rpcResult, error }) } } as never;
}

describe('collectDb', () => {
  it('maps the rpc jsonb payload', async () => {
    const supabase = mockSupabase({
      maxConnections: 100,
      connectionsByState: { active: 8, idle: 31, idleInTransaction: 3, total: 42 },
      longestQuerySeconds: 2,
      databaseSizeBytes: 1932735283,
      cacheHitRatio: 0.994,
      uptimeSeconds: 1048320,
    });
    const result = await collectDb(supabase);
    expect(result.maxConnections).toBe(100);
    expect(result.connectionsByState.total).toBe(42);
    expect(result.cacheHitRatio).toBe(0.994);
  });

  it('throws in our words when the rpc returns an error: the tile shows it', async () => {
    const refused = { message: 'permission denied for function of db.internal', code: '42501' };
    await expect(collectDb(mockSupabase(null, refused))).rejects.toEqual(
      new OwnWordsError('the call of admin_runtime_db_stats: insufficient_privilege (42501)'),
    );
  });
});
