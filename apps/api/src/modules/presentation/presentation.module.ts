import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { StaffModule } from '../staff/staff.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { PresentationController } from './presentation.controller';
import { PresentationStepService } from './presentation-step.service';

@Module({
  imports: [SupabaseModule, OrganizationsModule, StaffModule],
  controllers: [PresentationController],
  providers: [PresentationStepService],
})
export class PresentationModule {}
