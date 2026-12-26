import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../../organizations/organizations.module';
import { ScheduleChangesService } from './schedule-changes.service';

/**
 * A leaf module: the doors that change the plan live in the schedule and in the programme modules. One
 * instance for both, because it runs the doors of one Event one after the other.
 */
@Module({
  imports: [OrganizationsModule],
  providers: [ScheduleChangesService],
  exports: [ScheduleChangesService],
})
export class ScheduleChangesModule {}
