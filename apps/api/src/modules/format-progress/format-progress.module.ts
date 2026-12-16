import { Module } from '@nestjs/common';
import { FormatProgressService } from './format-progress.service';

/**
 * A leaf: it imports nothing (SupabaseModule is global), so the auto-finish and the final ranking
 * can both ask it whether a Tournament's last part is over without closing a cycle (ruling 78).
 */
@Module({
  providers: [FormatProgressService],
  exports: [FormatProgressService],
})
export class FormatProgressModule {}
