import { Module } from '@nestjs/common';
import { HemaRatingsModule } from '../hema-ratings/hema-ratings.module';
import { MatchesModule } from '../matches/matches.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PublicTeamsController } from './public-teams.controller';
import { PublicTeamsService } from './public-teams.service';
import { TeamCompositionService } from './team-composition.service';
import { TeamsController } from './teams.controller';
import { TeamsService } from './teams.service';

@Module({
  // OrganizationsModule imports only UserDirectoryModule and PrivacyModule: no cycle. MatchesModule
  // gives the team page `ScoringService` (slice 4 plan, call 21); nothing it imports reaches this one.
  // HemaRatingsModule gives the members write `HemaRatingsService`, to freeze ratings (slice 7a);
  // it imports BullMQ's queue and OrganizationsModule only.
  imports: [OrganizationsModule, MatchesModule, HemaRatingsModule],
  controllers: [TeamsController, PublicTeamsController],
  providers: [TeamsService, TeamCompositionService, PublicTeamsService],
})
export class TeamsModule {}
