import { Module } from '@nestjs/common';
import { FrozenResultsModule } from '../matches/frozen-results.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { StaffModule } from '../staff/staff.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

@Module({
  // FrozenResultsModule is the only provider of the over-Event guard, which the service takes
  // REQUIRED: dropped from here, the API fails to start rather than taking orders in silence.
  imports: [SupabaseModule, FrozenResultsModule, OrganizationsModule, StaffModule],
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
