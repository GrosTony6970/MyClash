import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PhasesModule } from '../phases/phases.module';
import { PoolStandingsModule } from '../pool-standings/pool-standings.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { SwissCoreModule } from '../swiss/swiss-core.module';
import { TournamentPlacementController } from './tournament-placement.controller';
import { TournamentPlacementService } from './tournament-placement.service';

/**
 * Shared tournament-placement authority. Imports the bracket and the ranking over the pool rounds,
 * and exports a single `TournamentPlacementService` that the careers, the League scoring, a
 * person's page, the statistics and the recap consume, and that `GET final-ranking` serves to both
 * final ranking pages: every surface derives a finish from the same `computeFinalRanking`.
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
  ],
  controllers: [TournamentPlacementController],
  providers: [TournamentPlacementService],
  exports: [TournamentPlacementService],
})
export class TournamentPlacementModule {}
