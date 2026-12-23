import { Module } from '@nestjs/common';
import { HemaRatingsModule } from '../hema-ratings/hema-ratings.module';
import { FrozenResultsModule } from '../matches/frozen-results.module';
import { MatchesModule } from '../matches/matches.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PhasesModule } from '../phases/phases.module';
import { TournamentCompletionModule } from '../tournament-completion/tournament-completion.module';
import { PublicTeamsController } from './public-teams.controller';
import { PublicTeamsService } from './public-teams.service';
import { TeamCompositionService } from './team-composition.service';
import { TeamDrawService } from './team-draw.service';
import { TeamsController } from './teams.controller';
import { TeamsService } from './teams.service';
import { TeamRostersService } from './team-rosters.service';
import { TeamStatusService } from './team-status.service';

@Module({
  // OrganizationsModule imports only UserDirectoryModule and PrivacyModule: no cycle. MatchesModule
  // gives the team page `ScoringService` (slice 4 plan, call 21); nothing it imports reaches this one.
  // HemaRatingsModule gives the members write `HemaRatingsService`, to freeze ratings (slice 7a);
  // it imports BullMQ's queue and OrganizationsModule only.
  // PhasesModule gives the team status door `MatchCompletionService`, and FrozenResultsModule its
  // over-Event guard (slice 8, Call 84). TournamentCompletionModule, a leaf, tells its check doors
  // whether a press will complete the Tournament (slice S9 of the MCP server). It exports `TeamStatusService` to `BoutWritesModule`
  // (the follow after a Pool write, slice 9), the only module above it besides the app's root:
  // nothing this module imports reaches either (`module-graph.test.ts`). The four other owners it
  // exports are the assistant's (slice S9 of the MCP server): each has a check door beside its write.
  imports: [
    OrganizationsModule,
    MatchesModule,
    HemaRatingsModule,
    PhasesModule,
    FrozenResultsModule,
    TournamentCompletionModule,
  ],
  controllers: [TeamsController, PublicTeamsController],
  providers: [
    TeamsService,
    TeamCompositionService,
    PublicTeamsService,
    TeamStatusService,
    TeamDrawService,
    TeamRostersService,
  ],
  exports: [
    TeamStatusService,
    TeamsService,
    TeamCompositionService,
    TeamDrawService,
    TeamRostersService,
  ],
})
export class TeamsModule {}
