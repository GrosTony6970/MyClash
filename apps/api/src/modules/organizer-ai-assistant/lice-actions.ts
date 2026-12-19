/**
 * lice-actions.ts — an Event's pistes and venues, Claude's draft actions only (slice S4; rulings
 * 1049, 1050, 1057; design §4b). Marie tells Claude "add four pistes", "rename Piste 4 to Finals
 * piste", "delete Piste 3" or "use our venue Gymnase Jean Moulin". Each draft holds one action
 * (`ONE_EVENT_ACTION`), of one kind and its own draft type, so a draft never supersedes another
 * kind's: `create_lices` (`lices_add`), `rename_lice` (`lice_rename`), `delete_lice`
 * (`lice_delete`), `link_venue` (`venue_link`).
 *
 * Every check of these kinds lives here, one entry per kind in `LICE_KINDS`. The draft engine asks
 * them at the save, at an edit of the draft's actions (the PATCH), before Apply's claim and again
 * just before Apply's write; the MCP tools build their actions and ask their refusals here too. A
 * kind with no entry is no piste action yet: the draft check refuses it as unsupported.
 *
 * Before the claim, an action that no longer fits the Event refuses and the draft stays open: 409
 * `event_changed` when the Event is not as shown, else the kind's own 409 code, which the page
 * words. After the claim, at the write, any misfit is `event_changed` in Apply's words: the draft
 * is closed failed, and nothing was written, because its one action is the one refused.
 */
import { ConflictException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { LicesService } from '../lices/lices.service';
import type { VenuesService } from '../venues/venues.service';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';

type Action = Record<string, unknown>;

type LiceActionKind = 'create_lices' | 'rename_lice' | 'delete_lice' | 'link_venue';

/** The owners a piste action is applied through; each asks its own role bar. */
export interface LiceOwners {
  lices: LicesService;
  venues: VenuesService;
}

/**
 * Why Apply would refuse an action on the Event as it is now: it is not as shown (`changed`), or a
 * refusal with its own code and words, which name no id.
 */
export type LiceMisfit = { changed: true } | { conflict: { code: string; message: string } };

/** One kind of piste action: its checks and its write. */
interface LiceKind {
  /** What the draft check refuses in the action, without a read: its shape and rules. */
  faults(action: Action): string[];
  /** Why Apply would refuse the checked action on the Event as it is now; null: it may run. */
  misfit(db: SupabaseClient, eventId: string, action: Action): Promise<LiceMisfit | null>;
  /** Apply's write of the checked action, through its owner. */
  apply(owners: LiceOwners, eventId: string, actorUserId: string, action: Action): Promise<unknown>;
}

const LICE_KINDS: Partial<Record<LiceActionKind, LiceKind>> = {};

/** An own key only: a stored kind of `constructor` would find Object.prototype's. */
export const isLiceActionKind = (kind: unknown): kind is LiceActionKind =>
  Object.hasOwn(LICE_KINDS, String(kind));

/** The entry of a piste action the caller has asked `isLiceActionKind` of. */
const kindOf = (action: Action): LiceKind => LICE_KINDS[action['kind'] as LiceActionKind]!;

/** What the draft check refuses in a piste action, without a read. */
export function liceActionFaults(action: Action): string[] {
  return kindOf(action).faults(action);
}

/**
 * A misfit as Apply's refusal. Before the claim: `event_changed` when not as shown, else the kind's
 * own conflict; the draft stays open. After it (`claimed`): one refusal for either.
 */
function refusalOf(misfit: LiceMisfit, claimed: boolean): ConflictException {
  if (claimed) return eventChanged(EVENT_CHANGED_IN_APPLY);
  if ('changed' in misfit) return eventChanged(EVENT_CHANGED);
  return new ConflictException(misfit.conflict);
}

async function assertLiceActionFits(
  db: SupabaseClient,
  eventId: string,
  action: Action,
  claimed: boolean,
): Promise<void> {
  const misfit = await kindOf(action).misfit(db, eventId, action);
  if (misfit) throw refusalOf(misfit, claimed);
}

/**
 * Before Apply's claim: a draft's piste actions against the Event as it is now, so a stale draft
 * is refused and stays open. No read when the draft holds none.
 */
export async function assertLiceDraftFits(
  db: SupabaseClient,
  eventId: string,
  actions: readonly Action[],
): Promise<void> {
  for (const action of actions) {
    if (isLiceActionKind(action['kind'])) await assertLiceActionFits(db, eventId, action, false);
  }
}

/** Apply's write of one piste action, after its claim, once it is checked against the Event again. */
export async function applyLiceAction(
  db: SupabaseClient,
  owners: LiceOwners,
  eventId: string,
  actorUserId: string,
  action: Action,
): Promise<unknown> {
  await assertLiceActionFits(db, eventId, action, true);
  return kindOf(action).apply(owners, eventId, actorUserId, action);
}
