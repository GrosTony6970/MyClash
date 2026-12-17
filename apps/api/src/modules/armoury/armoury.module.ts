import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { ArmouryController } from './armoury.controller';
import { ArmouryService } from './armoury.service';

/** The Armoury call (the multi-weapon team Tournament): a leaf, the authz deps only. */
@Module({
  imports: [SupabaseModule, OrganizationsModule],
  controllers: [ArmouryController],
  providers: [ArmouryService],
})
export class ArmouryModule {}
