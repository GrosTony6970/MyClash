import { Module } from '@nestjs/common';
import { AIUsageModule } from '../ai-usage/ai-usage.module';
import { BoutWritesModule } from '../bout-writes/bout-writes.module';
import { EventsModule } from '../events/events.module';
import { LicesModule } from '../lices/lices.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { PersonsModule } from '../persons/persons.module';
import { PhasesModule } from '../phases/phases.module';
import { MatchPlacementModule } from '../matches/match-placement.module';
import { RefereesModule } from '../referees/referees.module';
import { RegistrationsModule } from '../registrations/registrations.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { TeamsModule } from '../teams/teams.module';
import { VenuesModule } from '../venues/venues.module';
import { OrganizerAIAssistantController } from './organizer-ai-assistant.controller';
import { OrganizerAIAssistantService } from './organizer-ai-assistant.service';

@Module({
  // The placement LEAF: `schedule_match` puts a bout on a piste, and that door
  // belongs to `MatchPlacementService` like every other. It owes the fighters'
  // alerts a refresh too, which the placement service does for it.
  imports: [
    SupabaseModule,
    AIUsageModule,
    OrganizationsModule,
    EventsModule,
    PhasesModule,
    MatchPlacementModule,
    // assign_referee asks the referee checker (ADR-016), and Claude's referee drafts (S8) apply through
    // the owners of the referee list and of the board; PhasesModule does not re-export it.
    RefereesModule,
    // generate_pools writes through the one caller of the Pool writers, which re-checks the out
    // entrants after the write (ruling 1375).
    BoutWritesModule,
    // Claude's piste drafts (S4) apply through the owners of an Event's pistes and venues.
    // Neither module imports this one.
    LicesModule,
    VenuesModule,
    // Claude's people drafts (S6) apply through the owners of the roster and of the entries.
    // Neither module imports this one.
    PersonsModule,
    RegistrationsModule,
    // Claude's drafts of teams (S9) are checked and applied through the teams' owners. TeamsModule imports
    // nothing that reaches this one (`module-graph.test.ts`).
    TeamsModule,
  ],
  controllers: [OrganizerAIAssistantController],
  providers: [OrganizerAIAssistantService],
  exports: [OrganizerAIAssistantService],
})
export class OrganizerAIAssistantModule {}
