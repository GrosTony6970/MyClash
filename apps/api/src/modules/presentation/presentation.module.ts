import { Module } from '@nestjs/common';
import { FightersModule } from '../fighters/fighters.module';
import { HemaRatingsModule } from '../hema-ratings/hema-ratings.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { StaffModule } from '../staff/staff.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { TournamentPlacementModule } from '../tournament-placement/tournament-placement.module';
import { PresentationContentService } from './presentation-content.service';
import { PresentationController } from './presentation.controller';
import { PresentationNumbersService } from './presentation-numbers.service';
import { PresentationStepService } from './presentation-step.service';
import { PresentationTextsController } from './presentation-texts.controller';
import { PresentationTextsService } from './presentation-texts.service';

@Module({
  // Nothing imports this module, so none of these edges can close a cycle: keep it that way.
  // The last three: a Fighter's numbers on the big screen.
  imports: [
    SupabaseModule,
    OrganizationsModule,
    StaffModule,
    FightersModule,
    HemaRatingsModule,
    TournamentPlacementModule,
  ],
  controllers: [PresentationController, PresentationTextsController],
  providers: [
    PresentationStepService,
    PresentationTextsService,
    PresentationContentService,
    PresentationNumbersService,
  ],
})
export class PresentationModule {}
