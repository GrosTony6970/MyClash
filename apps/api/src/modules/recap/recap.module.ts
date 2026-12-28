import { Module } from '@nestjs/common';
import { RulesetResolverModule } from '../matches/ruleset-resolver.module';
import { PersonsModule } from '../persons/persons.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { TournamentPlacementModule } from '../tournament-placement/tournament-placement.module';
import { RecapPartsModule } from './recap-parts.module';
import { RecapController } from './recap.controller';
import { RecapService } from './recap.service';

/** The recap's page. Only `AppModule` imports it, so no edge here can close a cycle: keep it that way. */
@Module({
  imports: [
    SupabaseModule,
    RecapPartsModule,
    TournamentPlacementModule,
    RulesetResolverModule,
    PersonsModule,
  ],
  controllers: [RecapController],
  providers: [RecapService],
})
export class RecapModule {}
