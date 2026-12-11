import { Module } from '@nestjs/common';
import { MatchesModule } from '../matches/matches.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PhasesModule } from '../phases/phases.module';
import { TeamsModule } from '../teams/teams.module';
import { BoutWritesController, BoutWritesMatchesController } from './bout-writes.controller';
import { BoutWritesService } from './bout-writes.service';

@Module({
  // Above Phases, Matches and Teams (slice 9's architecture call): the out entrants' follow
  // reaches `MatchCompletionService`, which injects `PhasesService`, so the writer cannot call
  // it from below. Nothing these four import reaches this module back.
  imports: [PhasesModule, MatchesModule, TeamsModule, OrganizationsModule],
  controllers: [BoutWritesController, BoutWritesMatchesController],
  providers: [BoutWritesService],
  exports: [BoutWritesService],
})
export class BoutWritesModule {}
