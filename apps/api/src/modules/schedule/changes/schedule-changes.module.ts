import { Module } from '@nestjs/common';
import { MatchPlacementModule } from '../../matches/match-placement.module';
import { NotificationSchedulingModule } from '../../notifications/notification-scheduling.module';
import { OrganizationsModule } from '../../organizations/organizations.module';
import { ScheduleChangesController } from './schedule-changes.controller';
import { ScheduleChangesService } from './schedule-changes.service';
import { ScheduleUndoService } from './schedule-undo.service';

/**
 * A leaf module: the doors that change the plan live in the schedule and in the programme modules. One
 * instance for both, because it runs the doors of one Event one after the other.
 */
@Module({
  imports: [MatchPlacementModule, NotificationSchedulingModule, OrganizationsModule],
  controllers: [ScheduleChangesController],
  providers: [ScheduleChangesService, ScheduleUndoService],
  exports: [ScheduleChangesService],
})
export class ScheduleChangesModule {}
