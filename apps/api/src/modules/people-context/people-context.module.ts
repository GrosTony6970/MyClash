import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { PoolStandingsModule } from '../pool-standings/pool-standings.module';
import { TournamentPlacementModule } from '../tournament-placement/tournament-placement.module';
import { FollowsModule } from '../follows/follows.module';
import { MePeopleController } from './me-people.controller';
import { PeopleContextService } from './people-context.service';

/**
 * People-hub enrichment: live tournament context for a set of global persons,
 * and the caller's persistent "Following" list. Composes FollowsService
 * (follow state) with PoolRoundsService (rank) and TournamentPlacementService (final rank
 * from the one owner of the final places) over shared Supabase reads.
 */
@Module({
  imports: [SupabaseModule, PoolStandingsModule, TournamentPlacementModule, FollowsModule],
  controllers: [MePeopleController],
  providers: [PeopleContextService],
  exports: [PeopleContextService],
})
export class PeopleContextModule {}
