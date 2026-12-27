import { Module } from '@nestjs/common';
import { LeaguesModule } from '../leagues/leagues.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PoolStandingsModule } from '../pool-standings/pool-standings.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { SwissCoreModule } from '../swiss/swiss-core.module';
import { TournamentCompletionModule } from '../tournament-completion/tournament-completion.module';
import { TournamentPlacementModule } from '../tournament-placement/tournament-placement.module';
import { LevelPicksController } from './level-picks.controller';
import { LevelPicksService } from './level-picks.service';

/**
 * The door of the organiser's answer about level entrants. Nothing imports it: the standings read the
 * stored answers themselves (`pool-standings/level-picks-store.ts`).
 */
@Module({
  imports: [
    SupabaseModule,
    OrganizationsModule,
    PoolStandingsModule,
    SwissCoreModule,
    TournamentPlacementModule,
    TournamentCompletionModule,
    LeaguesModule,
  ],
  controllers: [LevelPicksController],
  providers: [LevelPicksService],
})
export class LevelPicksModule {}
