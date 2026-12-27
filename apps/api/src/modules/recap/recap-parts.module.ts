import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { RecapPartsService } from './recap-parts.service';

/** A leaf, so that `MeModule` and the worker can both take it: it imports the database and nothing else. */
@Module({
  imports: [SupabaseModule],
  providers: [RecapPartsService],
  exports: [RecapPartsService],
})
export class RecapPartsModule {}
