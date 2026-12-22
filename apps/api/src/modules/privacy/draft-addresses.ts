/**
 * draft-addresses.ts — the one owner of "an open people draft that holds this address" (slice S6,
 * ruling 1053). Marie gives Claude 24 fighters; their addresses wait in `people_emails` for her
 * answer. One of the fighters erases their account, or asks what MyClash holds about them: this file
 * finds the draft. Or Marie never answers: the daily clean-up closes it after a day (ruling 1060).
 *
 * Either closes the WHOLE draft (ruling 1061.10), in one conditional write. Her later yes then answers
 * "ask for a new one". An erasure takes the person's entry out in the same write (ruling 1067): the
 * addresses are stored by place, so the entry at the place of theirs is taken for them, whatever its name,
 * and once the addresses are gone nothing says so. When a parent gave one address for two people, it is the
 * first of them: the second was skipped, and has no place. Marie may have written the person twice, once
 * with no address: an entry with none and the same whole name goes too. The others of the list stay.
 *
 * Race: an Apply landing at the same time wins or loses whole. Its claim wipes the addresses and moves
 * `updated_at`, so the write finds no row, and the draft, read again, holds none; or the write comes first,
 * and the claim finds no ready draft. An erasure asks twice for each address: before it clears it, and
 * once more when its passes are done, for a draft saved meanwhile. What is left: a draft saved after
 * that second time; and a draft saved meanwhile when that second time fails, for a retry no longer
 * finds the addresses the passes cleared (a deletion's finds one, the address the account confirmed;
 * an anonymisation's none). Such a draft keeps its addresses until it is answered, or until the daily
 * clean-up.
 */

import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';
import { databaseFailed } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { OPEN_STATUSES } from '../organizer-ai-assistant/draft-closed';
import {
  peopleOf,
  storedAddress,
  withDraftEmails,
  type PeopleEmails,
} from '../organizer-ai-assistant/draft-emails';
import type { SupabaseService } from '../supabase/supabase.service';
import { nameKeyIn, unnamed } from './draft-name-walk';
import type { RedactionCounts } from './erasure-redaction';

type Db = SupabaseService['service'];
type Action = Record<string, unknown>;

const DRAFTS = 'organizer_ai_assistant_drafts';

/** What the erasures of a draft share: the addresses' here, the names' in `draft-names.ts`. */
export interface DraftErasure {
  /** What stands in place of the name (`pseudonymFor`). */
  marker: string;
  /** The drafts that lost the name: one that is written twice is one draft in the receipt. */
  renamed: Set<string>;
  /** The Events whose drafts may name the person: the names are looked for in each. */
  eventIds: Set<string>;
  /**
   * By Event, the whole names at the places of their addresses, as `sameNameKey` folds them. Asked for only
   * when no roster row and no profile gives a name: a parent gives one address for two people.
   */
  entryNames: Map<string, Set<string>>;
}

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

/** A draft that changes at each of this many tries has a writer that does not stop. */
const MAX_TRIES = 5;

/**
 * Writes what an erasure takes out of one draft, on the row as it was read, else reads it again
 * (`columns`): every writer of a draft moves `updated_at`. What `changeOf` said, or null when it said the
 * draft needs nothing (any more).
 */
export async function writeDraftAsRead<
  Draft extends { id: string; updated_at: string },
  Change extends { patch: Record<string, unknown> },
>(
  db: Db,
  read: Draft,
  columns: string,
  changeOf: (draft: Draft) => Change | null,
): Promise<Change | null> {
  let draft: Draft | null = read;
  for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
    const change = draft && changeOf(draft);
    if (!draft || !change) return null;
    const { data, error } = await db
      .from(DRAFTS)
      .update(change.patch)
      .eq('id', draft.id)
      .eq('updated_at', draft.updated_at)
      .select('id');
    if (error) throw databaseFailed(`the write of ${DRAFTS}`, error);
    if ((data ?? []).length > 0) return change;
    const again = await db.from(DRAFTS).select(columns).eq('id', draft.id).maybeSingle();
    if (again.error) throw databaseFailed(`the read of ${DRAFTS}`, again.error);
    draft = again.data as Draft | null;
  }
  throw new OwnWordsError('a draft kept changing while a person was taken out of it');
}

interface AddressedDraft {
  id: string;
  event_id: string;
  updated_at: string;
  people_emails: PeopleEmails | null;
  proposed_actions_json: Action[];
}
const ADDRESSED = 'id, event_id, updated_at, people_emails, proposed_actions_json';

/** The whole names of the entries at the places of `held`. */
function namesHeld(draft: AddressedDraft, held: ReadonlySet<unknown>): Set<string> {
  const isTheirs = (_: Action, place: number) => held.has(draft.people_emails?.[place]);
  const entries = draft.proposed_actions_json.flatMap((action) =>
    (peopleOf(action) ?? []).filter(isTheirs),
  );
  return new Set(entries.flatMap((entry) => nameKeyIn(entry) ?? []));
}

/**
 * The write that closes a draft with an address of `held`, its entries replaced; null when it has none.
 * One of the same whole name as such an entry goes too when no address says who it is, an entry with none or
 * somebody skipped: the names' pass misses them when the account has no profile, or the list spells the name
 * another way. This write leaves an entry with another address, and the others of the list; the look for
 * the names that follows then takes a namesake among them too, for the list no longer holds an address.
 */
function closedWithout(draft: AddressedDraft, held: ReadonlySet<unknown>, marker: string) {
  const emails = draft.people_emails ?? [];
  if (!emails.some((email) => held.has(email))) return null;
  const names: ReadonlySet<unknown> = namesHeld(draft, held);
  const proposed_actions_json = draft.proposed_actions_json.map((action) => {
    const people = peopleOf(action);
    if (!people) return action;
    const without = (one: Action, place?: number) => {
      const email = place === undefined ? null : emails[place];
      return held.has(email) || (!email && names.has(nameKeyIn(one))) ? unnamed(one, marker) : one;
    };
    const skipped = ((action['skipped'] ?? []) as Action[]).map((skip) => without(skip));
    return { ...action, people: people.map(without), skipped };
  });
  return { patch: { ...closedDraft(), proposed_actions_json } };
}

/**
 * Closes every open draft that holds one of the addresses, and puts the marker in place of the person's name
 * there. The receipt's counts. A draft that holds an address is open: the database refuses any other
 * (0334). An organiser has one at an Event, so an address is in a few.
 *
 * The Event of each, and the name at the address, are added to `who` before the write, whatever the write
 * finds: the person may be nowhere else there. The names' pass, which every caller runs after this one, then
 * takes them out of what no address leads to: the skipped of the same list, the list this one superseded, a
 * draft an Apply won.
 */
export async function closeDraftsHolding(
  db: Db,
  addresses: Iterable<string>,
  who: DraftErasure,
): Promise<RedactionCounts> {
  const before = who.renamed.size;
  const held = new Set([...addresses].map(storedAddress));
  held.delete('');
  let closed = 0;
  for (const address of held) {
    const { data, error } = await db
      .from(DRAFTS)
      .select(ADDRESSED)
      .contains(...holding(address));
    if (error) throw databaseFailed(`the read of ${DRAFTS}`, error);
    for (const draft of (data ?? []) as unknown as AddressedDraft[]) {
      who.eventIds.add(draft.event_id);
      const known = who.entryNames.get(draft.event_id) ?? [];
      who.entryNames.set(draft.event_id, new Set([...known, ...namesHeld(draft, held)]));
      const closing = (read: AddressedDraft) => closedWithout(read, held, who.marker);
      if (!(await writeDraftAsRead(db, draft, ADDRESSED, closing))) continue;
      closed += 1;
      who.renamed.add(draft.id);
    }
  }
  return { [DRAFTS]: closed, [`${DRAFTS}.names`]: who.renamed.size - before };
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
 * time. Asked before a pass clears them: a retry could not find them after.
 */
export async function closeDraftsOfAccount(
  db: Db,
  uid: string,
  globalPersonIds: readonly string[],
  held: Set<string>,
  who: DraftErasure,
): Promise<RedactionCounts> {
  const own = [
    ...(await addressesOn(db, 'persons', 'claimed_by_user_id', [uid])),
    ...(await addressesOn(db, 'global_persons', 'id', globalPersonIds)),
  ];
  for (const address of own) held.add(address);
  return closeDraftsHolding(db, held, who);
}

/**
 * The same for the addresses of the profiles of one person and of the roster rows linked to them, added to
 * `held` too. An anonymisation clears them all, so it asks this first; of every profile at once, for a list
 * that has the person twice, by two addresses, is closed by the first.
 */
export async function closeDraftsOfProfiles(
  db: Db,
  globalPersonIds: readonly string[],
  held: Set<string>,
  who: DraftErasure,
): Promise<RedactionCounts> {
  const own = [
    ...(await addressesOn(db, 'global_persons', 'id', globalPersonIds)),
    ...(await addressesOn(db, 'persons', 'global_person_id', globalPersonIds)),
  ];
  for (const address of own) held.add(address);
  return closeDraftsHolding(db, held, who);
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Closes every people draft nobody answered for a day, with addresses or without (ruling 1060). How
 * many it closed. The job is daily, so an address waits two days at most.
 */
export async function closeUnansweredDrafts(db: Db): Promise<number> {
  const { data, error } = await db
    .from(DRAFTS)
    .update(closedDraft())
    .eq('draft_type', 'people_add')
    .in('status', OPEN_STATUSES)
    .is('applied_at', null)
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
