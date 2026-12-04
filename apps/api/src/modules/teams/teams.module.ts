import { Module } from '@nestjs/common';
import { MatchesModule } from '../matches/matches.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PublicTeamsController } from './public-teams.controller';
import { PublicTeamsService } from './public-teams.service';
import { TeamsController } from './teams.controller';
import { TeamsService } from './teams.service';

@Module({
  // OrganizationsModule imports only UserDirectoryModule and PrivacyModule: no cycle. MatchesModule
  // gives the team page `ScoringService` (slice 4 plan, call 21); nothing it imports reaches this one.
  imports: [OrganizationsModule, MatchesModule],
  controllers: [TeamsController, PublicTeamsController],
  providers: [TeamsService, PublicTeamsService],
})
export class TeamsModule {}
