/**
 * lice-delete-action.ts — `delete_lice`, Claude's draft that deletes one piste (slice S4; rulings
 * 1049, 1050, 1057 choices 3 and 4; review M1, B1). Marie tells Claude "delete Piste 3". The
 * draft stores the piste's name and what its delete reaches as counted then: the bouts not yet
 * fought, which lose their piste, and the scoring logins given it, which lose it. Apply refuses
 * when the piste or either count changed since it was shown, and a piste where a bout has been
 * fought is refused at every door (`LicesService.delete`). Its entry is plugged into `LICE_KINDS`.
 */
import type { ReadableDraftAction } from '@myclash/types';
import { NotFoundException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { readEventPistes, type EventPiste } from '../lices/lice-by-name';
import { FOUGHT_PISTE, pisteReach, type PisteReach } from '../lices/piste-bouts';
import { EVENT_CHANGED_IN_APPLY, eventChanged } from './event-actions';
import type { LiceKind, LiceMisfit } from './lice-actions';
import { plainText } from './plain-text';

type Action = Record<string, unknown>;

/**
 * The `delete_lice` action of `piste`, with its name and what its delete reaches as read now.
 * Apply refuses when the piste is renamed or either count changed since (not as shown); the words
 * read the stored values.
 */
export function deleteLiceAction(piste: EventPiste, reach: PisteReach): Action {
  const { bouts, staffLogins } = reach;
  return { kind: 'delete_lice', liceId: piste.id, name: piste.name, bouts, staffLogins };
}

const isCount = (value: unknown): value is number => Number.isInteger(value) && Number(value) >= 0;

/** The piste it names (its id is checked by `checkIds`), the name it had, and the two counts. */
function deleteLiceFaults(action: Action): string[] {
  const faults: string[] = [];
  if (typeof action['liceId'] !== 'string') faults.push('A piste delete names its piste');
  if (typeof action['name'] !== 'string' || action['name'] === '') {
    faults.push('A piste delete must hold the name the piste had when it was made');
  }
  if (!isCount(action['bouts']) || !isCount(action['staffLogins'])) {
    faults.push('A piste delete must hold what it reaches: its bouts and its scoring logins');
  }
  return faults;
}

/**
 * Why a checked delete does not fit the piste as it is now: it is gone, another Event's or renamed
 * (not as shown); a bout there has been fought (the owner's own refusal, review M1); a count
 * changed (not as shown). The fought bout is asked before the counts: its words say why.
 */
async function deleteMisfit(
  db: SupabaseClient,
  eventId: string,
  action: Action,
): Promise<LiceMisfit | null> {
  const pistes = await readEventPistes(db, eventId);
  const piste = pistes.find((one) => one.id === action['liceId']);
  if (!piste || piste.name !== action['name']) return { changed: true };
  const reach = await pisteReach(db, piste.id);
  if (reach.fought) return { conflict: { ...FOUGHT_PISTE } };
  const same = reach.bouts === action['bouts'] && reach.staffLogins === action['staffLogins'];
  return same ? null : { changed: true };
}

/**
 * Apply's write, through the owner. The races: a bout started between Apply's last check and the
 * owner's is refused by the owner, before any write; one started between the owner's check and
 * its delete loses its piste (named there). A piste deleted between Apply's last check and the
 * owner's bar is the owner's 404, which names the piste by its id: it is "the Event changed" in
 * Apply's words instead, and nothing was written.
 */
async function deleteLice(
  lices: { delete(liceId: string, userId: string): Promise<void> },
  actorUserId: string,
  action: Action,
): Promise<void> {
  try {
    await lices.delete(String(action['liceId']), actorUserId);
  } catch (error) {
    if (error instanceof NotFoundException) throw eventChanged(EVENT_CHANGED_IN_APPLY);
    throw error;
  }
}

export const DELETE_LICE: LiceKind = {
  faults: deleteLiceFaults,
  misfit: deleteMisfit,
  apply: (owners, _eventId, actorUserId, action) => deleteLice(owners.lices, actorUserId, action),
};

/** A `delete_lice` action by name: the piste's name and its counts, as the draft stored them. */
export function readableDeleteLice(action: Action): ReadableDraftAction {
  return {
    kind: 'delete_lice',
    name: plainText(action['name']),
    bouts: isCount(action['bouts']) ? action['bouts'] : 0,
    staffLogins: isCount(action['staffLogins']) ? action['staffLogins'] : 0,
  };
}
