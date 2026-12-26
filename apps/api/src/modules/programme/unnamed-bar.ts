import { BadRequestException, NotFoundException } from '@nestjs/common';
import { BAR_CHANGED_CODE } from '@myclash/types';
import { namesItself, type BlockNameKind, type NamedBlock } from '@myclash/types/programme-names';
import type { SupabaseService } from '../supabase/supabase.service';
import { databaseFailed } from '../../common/database-failed';
import { NO_NAME } from './dto/programme.dto';

/** Refuses a change of a bar that is not there: most often, somebody deleted it meanwhile. */
export const blockNotFound = (eventId: string, blockId: string) =>
  new NotFoundException({
    message: `Block ${blockId} not found for event ${eventId}`,
    code: BAR_CHANGED_CODE,
  });

/**
 * A typed name taken away (`label: null`) from one stored block: refused unless the block names
 * itself (ruling 85). The rename body carries neither the block's type nor its kind, so they are
 * read here. Without this read the write broke 0323's `event_programme_blocks_named`, and the route
 * answered "not found".
 */
export async function assertNamesItself(
  db: SupabaseService['service'],
  eventId: string,
  blockId: string,
): Promise<void> {
  const { data, error } = await db
    .from('event_programme_blocks')
    .select('block_type, name_kind')
    .eq('id', blockId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of event_programme_blocks', error);
  if (!data) throw blockNotFound(eventId, blockId);
  const row = data as { block_type: NamedBlock['blockType']; name_kind: BlockNameKind | null };
  if (!namesItself({ blockType: row.block_type, nameKind: row.name_kind })) {
    throw new BadRequestException(NO_NAME);
  }
}
