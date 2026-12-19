/**
 * tournament-status-action.ts — `set_tournament_status`, Claude's draft that publishes a Tournament
 * or puts it back to draft (slice S5; rulings 1049, 1050, 1058, 1059.7). Marie tells Claude
 * "publish the Longsword Open": until then it is a hidden draft, and nobody can register. The draft
 * stores the Tournament's name, the status asked, the status it had when drafted (`before`) and
 * whether its Event was on the public pages then (`eventPublic`, the words only: "once the Event is
 * published"). Its entry is plugged into the row kinds' frame (`row-actions.ts`).
 *
 * The rule is the switch's (`statusToggle`, the Event's too): draft → published, published →
 * draft, nothing else. Starting, completing and archiving a Tournament stay in MyClash. Apply
 * refuses when the Tournament is gone, renamed or switched since it was shown (not as shown), and
 * with the owner's own 409 `tournament_status_changed` when it has started or ended since. It
 * writes through `publishTournament` or `unpublishTournament`, which hold to the same rule.
 */
import { statusToggle, type ReadableDraftAction } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isPublicEvent } from '../../common/auth/event-read-gate';
import { databaseFailed } from '../../common/database-failed';
import { plainText } from '../../common/plain-text';
import { statusChangedBody } from '../events/event-status-switch';
import type { RowKind, RowMisfit } from './row-actions';

type Action = Record<string, unknown>;

/** A Tournament as the draft and its Apply read it. */
export interface TournamentNow {
  id: string;
  name: string;
  status: string;
}

export const TOURNAMENT_NOW_SELECT = 'id, name, status';

/** The status rule's words (`statusToggle`): what a Tournament status draft may do. */
export const TOURNAMENT_STATUS_RULE =
  'Only a draft Tournament can be published, and only a published one put back to draft. ' +
  'Starting, completing or archiving a Tournament is done in MyClash';

/** The Event's Tournament `tournamentId` as it is now; null when the Event has none of that id. */
export async function readTournamentNow(
  db: SupabaseClient,
  eventId: string,
  tournamentId: string,
): Promise<TournamentNow | null> {
  const { data, error } = await db
    .from('tournaments')
    .select(TOURNAMENT_NOW_SELECT)
    .eq('id', tournamentId)
    .eq('event_id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  return data as TournamentNow | null;
}

/** Is the Event on the public pages now (`isPublicEvent`: not a draft, not a test Event)? */
export async function eventIsPublic(db: SupabaseClient, eventId: string): Promise<boolean> {
  const { data, error } = await db
    .from('events')
    .select('status, event_kind')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  return isPublicEvent(data as { status?: unknown; event_kind?: unknown } | null);
}

/** The `set_tournament_status` action to `status` from the Tournament as it is now. */
export function tournamentStatusAction(
  tournament: TournamentNow,
  status: 'published' | 'draft',
  eventPublic: boolean,
): Action {
  return {
    kind: 'set_tournament_status',
    tournamentId: tournament.id,
    name: tournament.name,
    status,
    before: tournament.status,
    eventPublic,
  };
}

/** The Tournament it names (its id is checked by `checkIds`), its name, the rule, the words. */
function statusFaults(action: Action): string[] {
  const { tournamentId, name, status, before, eventPublic } = action;
  const faults: string[] = [];
  if (typeof tournamentId !== 'string')
    faults.push('A Tournament status draft names its Tournament');
  if (typeof name !== 'string' || name === '') {
    faults.push('A Tournament status draft must hold the name the Tournament had when it was made');
  }
  if (status !== 'published' && status !== 'draft') {
    faults.push('A Tournament status draft publishes the Tournament or puts it back to draft');
  } else if (statusToggle(before) !== status) faults.push(TOURNAMENT_STATUS_RULE);
  if (typeof eventPublic !== 'boolean') {
    faults.push('A Tournament status draft must say whether its Event was public when it was made');
  }
  return faults;
}

/**
 * Why a checked status draft does not fit the Tournament as it is now: it is gone, another Event's
 * or renamed (not as shown); it has started or ended since (the owner's own refusal, with its
 * status now); it was switched in between (not as shown). Null: it may run. The Event's own
 * visibility is not asked: Marie may publish the Event between the draft and her yes, and the
 * words "once the Event is published" then came true.
 */
async function statusMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
): Promise<RowMisfit | null> {
  const now = await readTournamentNow(db, eventId, String(action['tournamentId']));
  if (!now || now.name !== action['name']) return { changed: true };
  if (now.status === action['before']) return null;
  const to = action['status'] as 'published' | 'draft';
  return statusToggle(now.status) === null
    ? { conflict: statusChangedBody('tournaments', now.status, to) }
    : { changed: true };
}

/**
 * Apply's write, through the owner, which asks the admin bar and writes only from the status the
 * rule allows. The race: a Tournament that moves between Apply's last check and the owner's write
 * (it completes on its own, or the status menu starts it) is the owner's 409
 * `tournament_status_changed`, and nothing is written. One deleted in
 * between is the owner's 404, which `applyRowAction` words as "the Event changed".
 */
export const SET_TOURNAMENT_STATUS: RowKind = {
  faults: statusFaults,
  misfit: statusMisfit,
  apply: (owners, _eventId, actorUserId, action) => {
    const tournamentId = String(action['tournamentId']);
    return action['status'] === 'published'
      ? owners.events.publishTournament(tournamentId, actorUserId)
      : owners.events.unpublishTournament(tournamentId, actorUserId);
  },
};

/**
 * A `set_tournament_status` action by name, as the draft stored it: the Tournament's name, the
 * status asked and whether its Event was public then. One of no known status is unsupported.
 */
export function readableTournamentStatus(action: Action): ReadableDraftAction {
  const status = action['status'];
  if (status !== 'published' && status !== 'draft') return { kind: 'unsupported' };
  return {
    kind: 'set_tournament_status',
    tournament: plainText(action['name']),
    status,
    eventPublic: action['eventPublic'] === true,
  };
}
