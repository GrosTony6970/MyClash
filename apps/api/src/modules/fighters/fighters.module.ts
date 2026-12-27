import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import {
  FightersController,
  GlobalPersonsController,
  WeaponsController,
} from './fighters.controller';
import { FightersService } from './fighters.service';
import { HemaRatingsModule } from '../hema-ratings/hema-ratings.module';
import { MedalProposalsService } from './medal-proposals.service';
import { HeadToHeadController } from './head-to-head.controller';
import { HeadToHeadService } from './head-to-head.service';
import { FighterMergeService } from './merge.service';
import { CsvImportService } from '../persons/csv-import.service';
import { TournamentPlacementModule } from '../tournament-placement/tournament-placement.module';
import { PrivacyModule } from '../privacy/privacy.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { NotificationSchedulingModule } from '../notifications/notification-scheduling.module';

@Module({
  // TournamentPlacementModule provides the shared placement service used to
  // compute career placements (computeFinalRanking parity with leagues + public).
  // PrivacyModule is a leaf (imports nothing), so its edge cannot form a cycle;
  // getBySlug uses ErasureService to answer 410 on a retired slug.
  // OrganizationsModule provides the org-role check the workshop-enrolment link
  // runs through (`assertCanManageWorkshopEnrollment`).
  // NotificationSchedulingModule is a leaf too (it imports only its own queue): a merge that
  // leaves the survivor "off" removes its followers' waiting alerts through it (ruling 212).
  imports: [
    HemaRatingsModule,
    AdminModule,
    TournamentPlacementModule,
    PrivacyModule,
    OrganizationsModule,
    NotificationSchedulingModule,
  ],
  controllers: [
    FightersController,
    WeaponsController,
    GlobalPersonsController,
    HeadToHeadController,
  ],
  providers: [
    FightersService,
    FighterMergeService,
    MedalProposalsService,
    CsvImportService,
    HeadToHeadService,
  ],
  // HeadToHeadService: the presentation of a final says how often the two met.
  exports: [FightersService, HeadToHeadService],
})
export class FightersModule {}
