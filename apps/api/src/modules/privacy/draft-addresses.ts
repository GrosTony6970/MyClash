/**
 * draft-addresses.ts — the one owner of "an open people draft that holds this address" (slice S6,
 * ruling 1053). Marie gives Claude 24 fighters; their addresses wait in `people_emails` for her
 * answer. One of the fighters erases their account, or asks what MyClash holds about them: this file
 * finds the draft. Or Marie never answers: the daily clean-up closes it after a day (ruling 1060).
 *
 * Either closes the WHOLE draft (ruling 1061.10), in one conditional write and with no read before
 * it. Her later yes then answers "ask for a new one". Race: an Apply landing at the same time wins or
 * loses whole. Its claim wipes the addresses, so the write finds no row; or the write comes first, and
 * the claim finds no ready draft. An erasure writes twice for each address: before it clears it, and
 * once more when its passes are done, for a draft saved meanwhile. What is left: a draft saved after
 * that second write; and a draft saved meanwhile when that second write fails, for a retry no longer
 * finds the addresses the passes cleared (a deletion's finds one, the address the account confirmed;
 * an anonymisation's none). Such a draft keeps its addresses until it is answered, or until the daily
 * clean-up.
 */

import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';
import { databaseFailed } from '../../common/database-failed';
import { OPEN_STATUSES } from '../organizer-ai-assistant/draft-closed';
import { storedAddress, withDraftEmails } from '../organizer-ai-assistant/draft-emails';
import type { SupabaseService } from '../supabase/supabase.service';

type Db = SupabaseService['service'];
type Action = Record<string, unknown>;

const DRAFTS = 'organizer_ai_assistant_drafts';

/** Drafts whose addresses hold this one: jsonb, so the value is JSON text, not a Postgres array. */
const holding = (address: string) => ['people_emails', JSON.stringify([address])] as const;

/** What a draft MyClash closes itself becomes, whoever finds it (`draft-names.ts` too). */
export function closedDraft() {
  const now = new Date().toISOString();
  return {
    status: 'rejected',
    rejected_at: now,
    rejected_by_user_id: null,
    people_emails: null,
    error: PEOPLE_DRAFT_CLOSED_CODE,
    updated_at: now,
  };
}

/** The write that closes people drafts and wipes their addresses: the open ones only. */
function closing(db: Db) {
  return db
    .from(DRAFTS)
    .update(closedDraft())
    .eq('draft_type', 'people_add')
    .in('status', OPEN_STATUSES)
    .is('applied_at', null);
}

/** Closes every open draft that holds one of the addresses. How many it closed. */
export async function closeDraftsHolding(
  db: Db,
  addresses: readonly (string | null)[],
): Promise<number> {
  const held = new Set(addresses.map((address) => storedAddress(address ?? '')));
  held.delete('');
  let closed = 0;
  for (const address of held) {
    const { data, error } = await closing(db)
      .contains(...holding(address))
      .select('id');
    if (error) throw databaseFailed(`the write of ${DRAFTS}`, error);
    closed += (data ?? []).length;
  }
  return closed;
}

/** The addresses on the rows of `table` whose `column` is one of `ids`: a person's, so a few. */
async function addressesOn(
  db: Db,
  table: 'global_persons' | 'persons',
  column: string,
  ids: readonly string[],
): Promise<string[]> {
  const { data, error } = await db.from(table).select('email').in(column, ids);
  if (error) throw databaseFailed(`the read of ${table}`, error);
  return ((data ?? []) as { email: string | null }[]).flatMap(({ email }) => email ?? []);
}

/**
 * The same for an account that is deleted: the addresses in `held` (its confirmed one), those of the
 * roster rows it claims, and those of its profiles (`globalPersonIds`: the one it claims and the ones
 * merged into it). Its deletion clears them all. They are added to `held`, for the erasure's second
 * write. Asked before a pass clears them: a retry could not find them after.
 */
export async function closeDraftsOfAccount(
  db: Db,
  uid: string,
  globalPersonIds: readonly string[],
  held: Set<string>,
): Promise<number> {
  const own = [
    ...(await addressesOn(db, 'persons', 'claimed_by_user_id', [uid])),
    ...(await addressesOn(db, 'global_persons', 'id', globalPersonIds)),
  ];
  for (const address of own) held.add(address);
  return closeDraftsHolding(db, [...held]);
}

/**
 * The same for the addresses of one profile and of the roster rows linked to it, added to `held` too.
 * An anonymisation clears both, so it asks this first.
 */
export async function closeDraftsOfProfile(
  db: Db,
  globalPersonId: string,
  held: Set<string>,
): Promise<number> {
  const own = [
    ...(await addressesOn(db, 'global_persons', 'id', [globalPersonId])),
    ...(await addressesOn(db, 'persons', 'global_person_id', [globalPersonId])),
  ];
  for (const address of own) held.add(address);
  return closeDraftsHolding(db, own);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Closes every people draft nobody answered for a day, with addresses or without (ruling 1060). How
 * many it closed. The job is daily, so an address waits two days at most.
 */
export async function closeUnansweredDrafts(db: Db): Promise<number> {
  const { data, error } = await closing(db)
    .lt('created_at', new Date(Date.now() - DAY_MS).toISOString())
    .select('id');
  if (error) throw databaseFailed(`the write of ${DRAFTS}`, error);
  return (data ?? []).length;
}

interface HoldingDraft {
  proposed_actions_json: Action[];
  people_emails: unknown;
  created_at: string;
  events: { name: string } | null;
}

/**
 * What the open drafts hold about the person of this address, for their own export: their entry and
 * the Event, never the other people of the list (Art. 15(4)).
 */
export async function draftEntriesOf(db: Db, address: string | null): Promise<Action[]> {
  if (!address) return [];
  const own = storedAddress(address);
  const { data, error } = await db
    .from(DRAFTS)
    .select('proposed_actions_json, people_emails, created_at, events(name)')
    .contains(...holding(own));
  if (error) throw databaseFailed(`the read of ${DRAFTS}`, error);
  return ((data ?? []) as unknown as HoldingDraft[]).flatMap((draft) =>
    withDraftEmails(draft)
      .proposed_actions_json.flatMap((action) => (action['people'] ?? []) as Action[])
      .filter((person) => person['email'] === own)
      .map((person) => ({
        event: draft.events?.name ?? null,
        created_at: draft.created_at,
        given_name: person['givenName'],
        family_name: person['familyName'],
        club: person['club'] ?? null,
        hema_ratings_id: person['hemaRatingsId'] ?? null,
        email: own,
      })),
  );
}
