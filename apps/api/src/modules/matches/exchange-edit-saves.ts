import { ConflictException, Logger } from '@nestjs/common';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import type { SupabaseService } from '../supabase/supabase.service';
import { assertSavedAfterLastReset, type SavedHit } from './hit-before-reset';
import { alreadyVoided } from './pad-refusals';
import { rescoreAfterSave } from './rescore-after-save';
import type { ScoringService } from './scoring.service';

/**
 * The two writes of an edited hit, and what is left when one of them fails (ruling 1153): the old
 * hit is voided, then its replacement is inserted. There is no transaction. A refused or failed edit
 * must leave nothing behind (ruling 226).
 *
 * THE RACES. Two edits of one hit: the void names the state it expects, so the second one meets a
 * hit already void and is refused; unnamed, both voided it and both replacements counted. A Reset,
 * or an undo from a pad, between the void and its put-back: the put-back names the void THIS edit
 * wrote, and asks whether the bout was reset since, so it brings back no hit another hand took.
 * Left open: a void of the same hit under this edit's own reason (an undo's, or another edit's
 * default `edited`) that lands as this edit's void fails: the put-back takes it for its own, and the
 * old hit counts again, beside the other edit's replacement. And an answer lost while the read that
 * looks for it fails too (the old hit is put back beside a replacement that may have landed).
 */

type Client = SupabaseService['service'];
interface Deps {
  db: Client;
  scoring: Pick<ScoringService, 'recomputeKeepingResult'>;
}

const DOOR = 'matches/exchange-edit';
const WRITE = 'the write of exchanges';

const logger = new Logger('ExchangeEdit');

/** Void the hit an edit replaces. Nothing else is saved yet: a failed void stops the edit here. */
export async function voidForEdit(
  deps: Deps,
  hit: SavedHit & { id: string },
  reason: string,
): Promise<void> {
  const { data, error } = await deps.db
    .from('exchanges')
    .update({ voided: true, voided_reason: reason })
    .eq('id', hit.id)
    .eq('voided', false)
    .select('id');
  if (error) {
    // Its answer may be what was lost: the void is taken back if it landed.
    await putVoidBack(deps, hit, reason);
    throw databaseFailed(WRITE, error);
  }
  if ((data ?? []).length === 0) throw alreadyVoided('Exchange');
}

/**
 * The replacement, when its insert failed: an answer can be lost over a hit that landed, and an old
 * hit put back beside it would count twice. Null: it is not there, or nobody can say.
 */
export async function replacementSaved(
  db: Client,
  clientUuid: string,
): Promise<Record<string, unknown> | null> {
  const { data, error } = await db
    .from('exchanges')
    .select('*')
    .eq('client_uuid', clientUuid)
    .maybeSingle();
  if (error) reportDatabaseFault('the read of exchanges', error, DOOR);
  return (data as Record<string, unknown> | null) ?? null;
}

/**
 * An edit whose replacement was not saved: its void is taken back, so the old hit counts again and
 * no hit is lost. Then the bout is scored from its sheet: a pad's hit may have scored it while the
 * old hit was void. Its result is KEPT, as a colour swap's (ruling 1206): the sheet is as it was
 * before the edit, and a judged recompute hands back any bout ended on time in a running Event,
 * changed or not. A failed put-back is reported and the old hit stays void. Never throws: the edit's
 * own failure is the answer.
 */
export async function putVoidBack(
  deps: Deps,
  hit: SavedHit & { id: string },
  reason: string,
): Promise<void> {
  if (await wasReset(deps.db, hit)) {
    logger.log(`Exchange ${hit.id} stays void: its bout was reset while it was edited`);
    return;
  }
  const { data, error } = await deps.db
    .from('exchanges')
    .update({ voided: false, voided_reason: null })
    .eq('id', hit.id)
    .eq('voided', true)
    .eq('voided_reason', reason)
    .select('id');
  if (error) reportDatabaseFault(WRITE, error, DOOR);
  else if ((data ?? []).length === 0) {
    logger.log(`Exchange ${hit.id} is not put back: it is not void by this edit`);
    return;
  }
  await rescoreAfterSave(hit.match_id, DOOR, () =>
    deps.scoring.recomputeKeepingResult(hit.match_id),
  );
}

/** A reset that cannot be read is none: a hit lost is the likelier harm. */
async function wasReset(db: Client, hit: SavedHit): Promise<boolean> {
  try {
    await assertSavedAfterLastReset(db, hit);
    return false;
  } catch (err) {
    return err instanceof ConflictException;
  }
}
