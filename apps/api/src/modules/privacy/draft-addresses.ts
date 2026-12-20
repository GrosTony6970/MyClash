/**
 * draft-addresses.ts — the one owner of "an open people draft that holds this address" (slice S6,
 * ruling 1053). Marie gives Claude 24 fighters; their addresses wait in `people_emails` for her
 * answer. One of the fighters erases their account, or asks what MyClash holds about them: this file
 * finds the draft. Or Marie never answers: the daily clean-up closes it after a day (ruling 1060).
 *
 * Either closes the WHOLE draft (ruling 1061.10), in one conditional write and with no read before
 * it. Her later yes then answers "ask for a new one". Race: an Apply landing at the same time wins or
 * loses whole. Its claim wipes the addresses, so the write finds no row; or the write comes first, and
 * the claim finds no ready draft. A draft saved after the write keeps its addresses until it is
 * answered, or until the daily clean-up.
 */

import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';
import { databaseFailed } from '../../common/database-failed';
import { OPEN_STATUSES } from '../organizer-ai-assistant/draft-closed';
import { withDraftEmails } from '../organizer-ai-assistant/draft-emails';
import type { SupabaseService } from '../supabase/supabase.service';

type Db = SupabaseService['service'];
type Action = Record<string, unknown>;

const DRAFTS = 'organizer_ai_assistant_drafts';

/** An address as a people draft stores it (`people-add-action.ts`). */
const asStored = (address: string) => address.trim().toLowerCase();

/** Drafts whose addresses hold this one: jsonb, so the value is JSON text, not a Postgres array. */
const holding = (address: string) => ['people_emails', JSON.stringify([address])] as const;

/** The write that closes people drafts and wipes their addresses: the open ones only. */
function closing(db: Db) {
  const now = new Date().toISOString();
  return db
    .from(DRAFTS)
    .update({
      status: 'rejected',
      rejected_at: now,
      rejected_by_user_id: null,
      people_emails: null,
      error: PEOPLE_DRAFT_CLOSED_CODE,
      updated_at: now,
    })
    .eq('draft_type', 'people_add')
    .in('status', OPEN_STATUSES)
    .is('applied_at', null);
}

/** Closes every open draft that holds one of the addresses. How many it closed. */
export async function closeDraftsHolding(
  db: Db,
  addresses: readonly (string | null)[],
): Promise<number> {
  const held = new Set(addresses.map((address) => asStored(address ?? '')));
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

/**
 * The same for the addresses of one profile and of the roster rows linked to it. An anonymisation
 * clears both, so it asks this first: a retry could not find them after.
 */
export async function closeDraftsOfProfile(db: Db, globalPersonId: string): Promise<number> {
  const addresses: (string | null)[] = [];
  for (const [table, column] of [
    ['global_persons', 'id'],
    ['persons', 'global_person_id'],
  ] as const) {
    const { data, error } = await db.from(table).select('email').eq(column, globalPersonId);
    if (error) throw databaseFailed(`the read of ${table}`, error);
    addresses.push(...((data ?? []) as { email: string | null }[]).map((row) => row.email));
  }
  return closeDraftsHolding(db, addresses);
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
  const own = asStored(address);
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
