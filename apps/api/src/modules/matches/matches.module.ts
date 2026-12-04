import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';
import { WorkersModule } from '../../workers/workers.module';
import { StaffModule } from '../staff/staff.module';
import { PhasesModule } from '../phases/phases.module';
import { RefereesModule } from '../referees/referees.module';
import { ClockService } from './clock.service';
import { FighterStatusService } from './fighter-status.service';
import { FrozenResultsModule } from './frozen-results.module';
import { LeagueRescoreService } from './league-rescore.service';
import { LeaguesModule } from '../leagues/leagues.module';
import { MatchAuditService } from './match-audit.service';
import { MatchAutoLockService } from './match-auto-lock.service';
import { MatchForfeitsService } from './match-forfeits.service';
import { MatchPlacementModule } from './match-placement.module';
import { MatchesController } from './matches.controller';
import { MatchesService } from './matches.service';
import { RulesetResolverModule } from './ruleset-resolver.module';
import { ScoringService } from './scoring.service';
import { TeamScorersController } from './team-scorers.controller';

@Module({
  // RulesetResolver now arrives via RulesetResolverModule rather than being a
  // private provider here, so PoolStandingsModule can inject it without
  // importing MatchesModule (which would close a cycle through PhasesModule).
  // FrozenResultsModule is the same move for the same reason — see its header.
  imports: [
    WorkersModule,
    StaffModule,
    PhasesModule,
    RulesetResolverModule,
    FrozenResultsModule,
    OrganizationsModule,
    MatchPlacementModule,
    // The per-bout crew door asks the referee checker (ADR-016). Exports are not
    // transitive: PhasesModule imports RefereesModule but does not re-export it.
    RefereesModule,
    // LeagueRescoreService asks LeaguesService (ruling 248). No new edge in the
    // graph: WorkersModule above already imports LeaguesModule.
    LeaguesModule,
  ],
  controllers: [MatchesController, TeamScorersController],
  providers: [
    MatchesService,
    MatchAuditService,
    ScoringService,
    LeagueRescoreService,
    ClockService,
    MatchAutoLockService,
    MatchForfeitsService,
    FighterStatusService,
  ],
  exports: [
    MatchesService,
    ScoringService,
    ClockService,
    MatchForfeitsService,
    FighterStatusService,
  ],
})
export class MatchesModule {}
