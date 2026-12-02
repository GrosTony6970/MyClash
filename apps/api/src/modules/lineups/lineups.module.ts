import { Module } from '@nestjs/common';
import { FrozenResultsModule } from '../matches/frozen-results.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { StaffModule } from '../staff/staff.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { LineupsController } from './lineups.controller';
import { LineupsService } from './lineups.service';

@Module({
  // FrozenResultsModule is the only provider of the over-Event guard, which the service takes
  // REQUIRED: dropped from here, the API fails to start rather than taking line-ups in silence.
  imports: [SupabaseModule, FrozenResultsModule, OrganizationsModule, StaffModule],
  controllers: [LineupsController],
  providers: [LineupsService],
})
export class LineupsModule {}
