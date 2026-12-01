import { describe, expect, it } from 'vitest';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import { mockSupabase, scopedTo, writesTo } from '../../common/testing/supabase-chain';
import { ReviewQueueService } from './review-queue.service';

/**
 * The stamp of a rejected request. `club_review_requests` has no `reviewed_at` (only
 * `deletion_requests` does), and PostgREST refuses the whole write over a column a table lacks: no
 * club request could be rejected.
 */
const REASON = 'The club is already in the directory.';

async function reject(type: 'deletion' | 'club_review', table: string) {
  const db = mockSupabase({
    [table]: { data: { status: 'pending' }, error: null },
    audit_log: { data: null, error: null },
  });
  const service = new ReviewQueueService(
    { service: db } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  await service.reject(type, 'req-1', 'actor-1', REASON);
  const [write] = writesTo(db, table);
  return write;
}

describe('a rejected review request is stamped with the columns its table has', () => {
  it.each([
    ['club_review', 'club_review_requests', {}],
    ['deletion', 'deletion_requests', { reviewed_at: expect.any(String) }],
  ] as const)('%s', async (type, table, stamp) => {
    const write = await reject(type, table);

    expect(write!.row).toEqual({
      status: 'rejected',
      rejection_reason: REASON,
      reviewed_by_user_id: 'actor-1',
      updated_at: expect.any(String),
      ...stamp,
    });
    expect(scopedTo(write, 'id')).toBe('req-1');
    const columns = buildMigrationSchema().columns.get(table)!;
    expect(Object.keys(write!.row as object).filter((column) => !columns.has(column))).toEqual([]);
  });
});
