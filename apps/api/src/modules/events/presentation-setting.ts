import type { SupabaseClient } from '@supabase/supabase-js';
import type { PresentationFrom } from '@myclash/types/presentation';
import { databaseReason } from '../../common/log-reason';

/**
 * A save that changes which bouts can be presented ends the presentations of that Tournament (ruling
 * 1823), after the save. The TVs hear a change on the bouts' rows and none on the Tournament's: a TV on
 * a healthy live link would keep the final on its screen after the organiser turned the setting off.
 *
 * A save that does not change it ends nothing. Best effort: the setting is saved, and every TV obeys it
 * at its next read (`displayPresentationOf`), so a failure here is logged and never refuses the save.
 */
export async function endPresentationsOnChange(
  db: SupabaseClient,
  read: Record<string, unknown>,
  next: PresentationFrom | undefined,
  logger: { warn: (message: string) => void },
): Promise<void> {
  if (next === undefined || next === read['presentation_from']) return;
  const id = String(read['id']);
  const phases = await db.from('phases').select('id').eq('tournament_id', id);
  const { error } = phases.error
    ? phases
    : await db
        .from('matches')
        .update({ presentation_step: null })
        .in(
          'phase_id',
          (phases.data ?? []).map((phase) => (phase as { id: string }).id),
        )
        .eq('status', 'scheduled')
        .not('presentation_step', 'is', null);
  if (error) {
    logger.warn(`The presentations of Tournament ${id} were not ended: ${databaseReason(error)}`);
  }
}
