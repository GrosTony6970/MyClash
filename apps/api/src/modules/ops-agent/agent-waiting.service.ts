import { Injectable, Logger } from '@nestjs/common';
import { boundedCall, BoundedCallTimeout } from '../../common/bounded-call';
import { databaseReason } from '../../common/log-reason';
import { WAITING_LISTS, WaitingWorkService } from '../admin/waiting-work.service';
import { SupabaseService } from '../supabase/supabase.service';
import { maskWaiting, type AgentWaitingDto } from './mask-waiting';

/** With the lists' own 10 s after it, well under the 60 s the run gives a read (`door.mjs`). */
const READERS_LIMIT_MS = 10_000;

/**
 * What waits for a decision, for the ops dashboard's Decisions page and the morning email (slice 7).
 * The lists and their rules are `WaitingWorkService`'s, which the console's bell counts by too.
 */
@Injectable()
export class AgentWaitingService {
  private readonly logger = new Logger(AgentWaitingService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly waiting: WaitingWorkService,
  ) {}

  async read(now: Date = new Date()): Promise<AgentWaitingDto> {
    const callers = await this.superAdmins();
    return maskWaiting(await this.waiting.read(WAITING_LISTS, { callers, lateAt: now }), now);
  }

  /**
   * Who may read the dashboard: the run cannot tell which super admin does, so a safety report counts
   * only when all of them may see it (ruling 692). None when that is not known, and then the safety
   * reports are "not read", never 0.
   */
  private async superAdmins(): Promise<string[]> {
    const { data, error } = await boundedCall(
      async (signal) =>
        await this.supabase.service
          .from('platform_roles')
          .select('user_id')
          .eq('role', 'super_admin')
          .abortSignal(signal),
      READERS_LIMIT_MS,
      (ms) => `no answer in ${ms} ms`,
    ).catch((failure: unknown) => {
      if (failure instanceof BoundedCallTimeout) return { data: null, error: { code: '57014' } };
      throw failure;
    });
    if (error) this.logger.warn(`super admins not read: ${databaseReason(error)}`);
    return error ? [] : ((data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id);
  }
}
