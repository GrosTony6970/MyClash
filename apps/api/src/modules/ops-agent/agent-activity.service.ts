import { Injectable } from '@nestjs/common';
import { boundedCall, BoundedCallTimeout } from '../../common/bounded-call';
import { reportDatabaseFault } from '../../common/database-failed';
import { OperationalUnavailableException } from '../../common/operational-exception';
import { SupabaseService } from '../supabase/supabase.service';
import { maskActivity, type AgentActivityDto } from './mask-activity';

export const ACTIVITY_UNREADABLE_CODE = 'ACTIVITY_UNREADABLE';

/**
 * The run gives each read 60 s and takes a longer silence for a dead platform: it stops the round and
 * wakes the operator (`door.mjs`). A slow count must stay one failed read.
 */
const READ_LIMIT_MS = 20_000;
/** What Postgres itself says of a query cut for its time. */
const CUT = { code: '57014' };

/**
 * How much MyClash is used, for the ops dashboard's Activity page (slice 6). One call of
 * `platform_activity` (0349) answers every figure or none: the console's counts
 * (`AdminDashboardStatsService`) answer 0 when a read fails, and here that would read "nobody uses
 * MyClash".
 */
@Injectable()
export class AgentActivityService {
  constructor(private readonly supabase: SupabaseService) {}

  async read(now: Date = new Date()): Promise<AgentActivityDto> {
    const { data, error } = await boundedCall(
      async () =>
        await this.supabase.service.rpc('platform_activity', { p_now: now.toISOString() }),
      READ_LIMIT_MS,
      (ms) => `platform_activity gave no answer in ${ms} ms`,
    ).catch((failure: unknown) => {
      if (failure instanceof BoundedCallTimeout) return { data: null, error: CUT };
      throw failure;
    });
    if (error || !data) {
      reportDatabaseFault('the read of platform_activity', error ?? {}, 'ops-agent/activity');
      throw new OperationalUnavailableException({
        code: ACTIVITY_UNREADABLE_CODE,
        message: 'The use figures could not be read.',
      });
    }
    return maskActivity(data, now);
  }
}
