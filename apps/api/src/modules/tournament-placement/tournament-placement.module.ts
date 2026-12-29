import { Module } from '@nestjs/common';
import { FormatProgressModule } from '../format-progress/format-progress.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PhasesModule } from '../phases/phases.module';
import { PoolStandingsModule } from '../pool-standings/pool-standings.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { SwissCoreModule } from '../swiss/swiss-core.module';
import { TournamentCompletionModule } from '../tournament-completion/tournament-completion.module';
import { KeptPlacementsService } from './kept-placements.service';
import { TournamentPlacementController } from './tournament-placement.controller';
import { TournamentPlacementService } from './tournament-placement.service';

/**
 * Shared tournament-placement authority. Imports the bracket and the ranking over the pool rounds,
 * and exports a single `TournamentPlacementService` that the careers, the League scoring, a
 * person's page, the statistics and the recap consume, and that `GET final-ranking` serves to both
 * final ranking pages: every surface derives a finish from the same `computeFinalRanking`.
 * `KeptPlacementsService` keeps its answers some minutes, for the big screen and a person's recap of an Event.
 */
@Module({
  // SwissCoreModule (the LEAF), never SwissModule: this module is reachable
  // from PhasesModule, so the full Swiss module would close a cycle.
  // OrganizationsModule: the controller shows a hidden Tournament to its club's members.
  imports: [
    SupabaseModule,
    OrganizationsModule,
    PhasesModule,
    PoolStandingsModule,
    SwissCoreModule,
    // The leaf that says when the format's last part is over (ruling 78), as for the auto-finish.
    FormatProgressModule,
    // A leaf too: it is handed "do the places wait for the organiser?" (`onModuleInit`).
    TournamentCompletionModule,
  ],
  controllers: [TournamentPlacementController],
  providers: [TournamentPlacementService, KeptPlacementsService],
  exports: [TournamentPlacementService, KeptPlacementsService],
})
export class TournamentPlacementModule {}
