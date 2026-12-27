import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { StaffModule } from '../staff/staff.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { PresentationController } from './presentation.controller';
import { PresentationStepService } from './presentation-step.service';
import { PresentationTextsController } from './presentation-texts.controller';
import { PresentationTextsService } from './presentation-texts.service';

@Module({
  imports: [SupabaseModule, OrganizationsModule, StaffModule],
  controllers: [PresentationController, PresentationTextsController],
  providers: [PresentationStepService, PresentationTextsService],
})
export class PresentationModule {}
