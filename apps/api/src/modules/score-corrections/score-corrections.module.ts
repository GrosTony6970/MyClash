import { Module } from '@nestjs/common';
import { FrozenResultsModule } from '../matches/frozen-results.module';
import { MatchesModule } from '../matches/matches.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { StaffModule } from '../staff/staff.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { ScoreCorrectionsController } from './score-corrections.controller';
import { ScoreCorrectionsService } from './score-corrections.service';

@Module({
  // MatchesModule for the scorer, FrozenResultsModule for the over-Event guard: the service takes
  // both REQUIRED, so the API fails to start without one rather than saving points it never counts.
  imports: [SupabaseModule, MatchesModule, FrozenResultsModule, OrganizationsModule, StaffModule],
  controllers: [ScoreCorrectionsController],
  providers: [ScoreCorrectionsService],
})
export class ScoreCorrectionsModule {}
