import { unreadable } from '../../../common/log-reason';
import type { SupabaseService } from '../../supabase/supabase.service';
import { databaseInTime } from './database-in-time';

interface DbStatsPayload {
  maxConnections: number;
  connectionsByState: { active: number; idle: number; idleInTransaction: number; total: number };
  longestQuerySeconds: number;
  databaseSizeBytes: number;
  cacheHitRatio: number;
  uptimeSeconds: number;
}

export async function collectDb(supabase: SupabaseService): Promise<DbStatsPayload> {
  const { data, error } = await databaseInTime('the call of admin_runtime_db_stats', () =>
    supabase.service.rpc('admin_runtime_db_stats'),
  );
  // The tile shows this error in a 200: our words, never the database's.
  if (error) throw unreadable('the call of admin_runtime_db_stats', error);
  if (!data) throw new Error('admin_runtime_db_stats returned no data');
  return data as DbStatsPayload;
}
