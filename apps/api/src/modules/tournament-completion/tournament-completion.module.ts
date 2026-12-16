import { Module } from '@nestjs/common';
import { FormatProgressModule } from '../format-progress/format-progress.module';
import { NotificationSchedulingModule } from '../notifications/notification-scheduling.module';
import { TournamentCompletionService } from './tournament-completion.service';

/**
 * A leaf: it imports only two leaves, notification scheduling and format progress (SupabaseModule
 * is global), so the phases side (a bout ends), the events side (an organiser completes an Event),
 * the Swiss side (a phase finalised) and the status ticker can all import it without closing a
 * cycle.
 */
@Module({
  imports: [NotificationSchedulingModule, FormatProgressModule],
  providers: [TournamentCompletionService],
  exports: [TournamentCompletionService],
})
export class TournamentCompletionModule {}
