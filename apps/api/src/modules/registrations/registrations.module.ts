import { Module } from '@nestjs/common';
import { RegistrationsController } from './registrations.controller';
import { RegistrationsService } from './registrations.service';
import { AssignmentsService } from './assignments.service';
import { IdentityModule } from '../identity/identity.module';
import { FrozenResultsModule } from '../matches/frozen-results.module';
import { MatchesModule } from '../matches/matches.module';
import { NotificationSchedulingModule } from '../notifications/notification-scheduling.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { TournamentCompletionModule } from '../tournament-completion/tournament-completion.module';

@Module({
  // OrganizationsModule imports only UserDirectoryModule and PrivacyModule, so
  // this edge cannot form a cycle (the same edge PersonsModule has).
  // NotificationSchedulingModule is a leaf (no import but its queue): no cycle either.
  // MatchesModule gives the status settle (slice B); nothing it reaches imports this module.
  // FrozenResultsModule is the leaf of the over-Event refusal.
  // TournamentCompletionModule is a leaf: a deleted bout may end a Tournament (S4).
  imports: [
    IdentityModule,
    OrganizationsModule,
    NotificationSchedulingModule,
    MatchesModule,
    FrozenResultsModule,
    TournamentCompletionModule,
  ],
  controllers: [RegistrationsController],
  providers: [RegistrationsService, AssignmentsService],
  exports: [RegistrationsService, AssignmentsService],
})
export class RegistrationsModule {}
