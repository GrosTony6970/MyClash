import { Injectable } from '@nestjs/common';
import { reportDatabaseFault } from '../../common/database-failed';
import { OperationalUnavailableException } from '../../common/operational-exception';
import { SupabaseService } from '../supabase/supabase.service';
import { maskActivity, type AgentActivityDto } from './mask-activity';

export const ACTIVITY_UNREADABLE_CODE = 'ACTIVITY_UNREADABLE';

/**
 * How much MyClash is used, for the ops dashboard's Activity page (slice 6). One call of
 * `platform_activity` (0348) answers every figure or none: the console's counts
 * (`AdminDashboardStatsService`) answer 0 when a read fails, and here that would read "nobody uses
 * MyClash".
 */
@Injectable()
export class AgentActivityService {
  constructor(private readonly supabase: SupabaseService) {}

  async read(now: Date = new Date()): Promise<AgentActivityDto> {
    const { data, error } = await this.supabase.service.rpc('platform_activity', {
      p_now: now.toISOString(),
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
