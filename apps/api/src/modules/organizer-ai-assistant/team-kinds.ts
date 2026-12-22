/**
 * team-kinds.ts — what Claude's draft kinds of the teams share (slice S9, ruling 1080): why Apply would
 * refuse one on the Tournament as it is now, and what a write refused after the yes says. Each kind is a
 * file of its own; one builder of it makes the action for the tool and for Apply (ruling 1080.1).
 */
import { ConflictException, type HttpException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isOver } from '../../common/live-status';
import { refusalCodeOf } from '../../common/refusal-code';
import { ownerRefusal, sameAction } from './pool-round-action';
import type { RowMisfit, RowOwners } from './row-actions';
import { readTeamsGround, type TeamsGround } from './teams-save-ground';

type Action = Record<string, unknown>;

/** The refusal of the teams of a Tournament that is over, by each tool and before Apply's claim. */
export const TEAMS_OVER = {
  code: 'teams_over',
  message: 'This Tournament has ended or been archived: its teams can no longer be changed.',
} as const;

/** A write refused after the yes: nothing was written, and the message names nobody (ruling 1080.8). */
export const TEAMS_CHANGED_MEANWHILE = {
  code: 'teams_changed_meanwhile',
  message:
    'Something about these teams or their people changed while this draft was applied, so none of it was ' +
    'saved. Read the teams again, then ask for a new draft.',
} as const;

/**
 * Why Apply would refuse a draft of the teams now, or null. Its Tournament first: gone, or over. Then the
 * action `build` makes from the ground of now, compared whole: whatever differs is "not as shown", and so
 * is a draft that could not be made any more.
 */
export async function teamsGroundMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  owners: Pick<RowOwners, 'teams'>,
  build: (ground: TeamsGround) => Promise<{ action: Action } | object>,
): Promise<RowMisfit | null> {
  const ground = await readTeamsGround(db, owners, eventId, String(action['tournamentId']));
  if (!ground) return { changed: true };
  if (isOver(ground.tournament.status)) return { conflict: { ...TEAMS_OVER } };
  const built = await build(ground);
  return 'action' in built && sameAction(action, built.action) ? null : { changed: true };
}

/**
 * Apply's write of a draft of the teams, all of it or nothing. The race: a roster, a name, a Match or a rule
 * that moves between Apply's last check and the write. The owner refuses then, and its refusal, which may
 * name a person, is ours; the names are in its `params`.
 */
export async function teamsWritten<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!ownerRefusal(error)) throw error;
    const { params } = (error as HttpException).getResponse() as { params?: Action };
    const why = { ...params, reason: refusalCodeOf(error) };
    throw new ConflictException({ ...TEAMS_CHANGED_MEANWHILE, params: why });
  }
}
