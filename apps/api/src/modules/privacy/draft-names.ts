/**
 * draft-names.ts — an erased person's name leaves the history of Claude's drafts (ruling 1067). The
 * story: Marie's Event has a draft "register Paul Martin (Lyon) in Longsword Open". Paul is erased. The
 * draft then says "Removed profile 1a2b3c4d", and one that still waited for Marie's answer is closed, so
 * nobody applies it to them. The addresses of a draft are `draft-addresses.ts`'s; the write that closes a
 * draft is its `closedDraft`, one owner.
 *
 * Which drafts: every draft of the Events where they have a Person, or are on the referee list or have a
 * role (a referee may have no Person there). Who is them in it: `draft-name-walk.ts`.
 *
 * An erasure asks twice, as for the addresses: before it clears what finds them, and once more when its
 * passes are done, for a draft saved meanwhile. The races: an answer to a draft, or another person's
 * erasure, that lands between the read of a draft and its write. Each writes `updated_at`, and so does this
 * one: the write then finds no row, and the draft is read again.
 *
 * Not touched: `prompt`, `summary`, `validation_state` and `error`. An organiser or an AI wrote a name
 * there, or nobody did: MyClash puts none.
 */
import { removedProfileCode } from '@myclash/types/removed-profile';
import { databaseFailed } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { isUuidShape } from '../../common/uuid-shape';
import { storedHemaRatingsId } from '../identity/hema-ratings-number';
import { sameNameKey } from '../identity/same-name';
import { OPEN_STATUSES, type DraftStatus } from '../organizer-ai-assistant/draft-closed';
import type { SupabaseService } from '../supabase/supabase.service';
import { closedDraft } from './draft-addresses';
import {
  idsBesideTheirName,
  namesBesideTheirIds,
  withoutPerson,
  type ErasedPerson,
} from './draft-name-walk';
import { reachesNothing, type ErasureReach } from './erasure-reach';
import { pseudonymFor, type RedactionCounts } from './erasure-redaction';

type Db = SupabaseService['service'];

const DRAFTS = 'organizer_ai_assistant_drafts';
const COLUMNS = 'id, status, applied_at, updated_at, proposed_actions_json';

/** Who is erased, and the Events whose drafts may name them. It grows with what the erasure reaches. */
export interface NamedInDrafts extends ErasedPerson {
  ids: Set<string>;
  names: Set<string>;
  hemaRatingsIds: Set<unknown>;
  goneIds: Set<string>;
  eventIds: Set<string>;
}

/** Nothing known yet but what replaces the name: made from the profile, or the account that has none. */
export const namedInDrafts = (ownId: string): NamedInDrafts => ({
  marker: pseudonymFor(ownId),
  ids: new Set(),
  names: new Set(),
  hemaRatingsIds: new Set(),
  goneIds: new Set(),
  eventIds: new Set(),
});

type Row = Record<string, string | null>;

/** The rows of one table about one person, so a few. Nothing is read for no id. */
async function rowsAbout(
  table: string,
  ids: readonly string[],
  read: (ids: readonly string[]) => PromiseLike<{ data: unknown; error: { code?: string } | null }>,
): Promise<Row[]> {
  if (ids.length === 0) return [];
  const { data, error } = await read(ids);
  if (error) throw databaseFailed(`the read of ${table}`, error);
  return (data ?? []) as Row[];
}

/** Adds what drafts may know the reached rows by: read before an erasure clears or renames it. */
async function learn(db: Db, who: NamedInDrafts, reach: ErasureReach): Promise<void> {
  const { globalPersonIds: profiles, personIds } = reach;
  const persons = await rowsAbout('persons', personIds, (ids) =>
    db.from('persons').select('event_id, given_name, family_name, hema_ratings_id').in('id', ids),
  );
  const own = await rowsAbout('global_persons', profiles, (ids) =>
    db
      .from('global_persons')
      .select('display_name, given_name, family_name, hema_ratings_id')
      .in('id', ids),
  );
  const entries = await rowsAbout('registrations', personIds, (ids) =>
    db.from('registrations').select('id').in('person_id', ids),
  );
  const listed = await rowsAbout('event_referees', profiles, (ids) =>
    db.from('event_referees').select('event_id').in('person_id', ids),
  );
  const roles = await rowsAbout('referee_qualifications', profiles, (ids) =>
    db.from('referee_qualifications').select('event_id').in('person_id', ids),
  );

  for (const id of [...profiles, ...personIds, ...entries.map((entry) => entry['id']!)])
    who.ids.add(id.toLowerCase());
  for (const { event_id } of [...persons, ...listed, ...roles])
    if (event_id) who.eventIds.add(event_id);
  for (const { given_name, family_name, display_name, hema_ratings_id } of [...persons, ...own]) {
    addName(who, `${given_name ?? ''} ${family_name ?? ''}`);
    addName(who, display_name ?? '');
    const hemaRatingsId = storedHemaRatingsId(hema_ratings_id);
    if (hemaRatingsId) who.hemaRatingsIds.add(hemaRatingsId);
  }
}

/** A whole name of theirs, but one an earlier try has replaced already. Whether it is one. */
function addName(who: NamedInDrafts, name: string): boolean {
  const key = sameNameKey({ givenName: name, familyName: null });
  if (key === null || removedProfileCode(name) !== null) return false;
  who.names.add(key);
  return true;
}

/**
 * Adds the names the drafts give them beside an id of theirs: "Paul Martn" of the first list, corrected on
 * the roster since, stands with no id in another draft. The drafts, those that teach no name first: when a
 * write fails half-way, the name is still where the next try learns it.
 */
function learnNamesOf(who: NamedInDrafts, drafts: readonly DraftRow[]): DraftRow[] {
  const teaches = (draft: DraftRow) =>
    namesBesideTheirIds(draft.proposed_actions_json, who).filter((name) => addName(who, name))
      .length > 0;
  const teaching = new Set(drafts.filter(teaches));
  return [...drafts.filter((draft) => !teaching.has(draft)), ...teaching];
}

type DraftRow = {
  id: string;
  status: DraftStatus;
  applied_at: string | null;
  updated_at: string;
  proposed_actions_json: unknown;
};

/**
 * Adds the ids beside their name that no Person and no profile has any more: a draft holds a `personId` of
 * either. An id that is no uuid names nobody, and is never sent.
 */
async function learnGoneIds(db: Db, who: NamedInDrafts, drafts: readonly DraftRow[]) {
  const beside = drafts.flatMap((draft) => idsBesideTheirName(draft.proposed_actions_json, who));
  const ids = [...new Set(beside)];
  const held = new Set<string>();
  for (const table of ['persons', 'global_persons'] as const) {
    const rows = await readEveryRowOfListOrFault<{ id: string }>(
      `the read of ${table}`,
      ids.filter(isUuidShape),
      (piece) => db.from(table).select('id').in('id', piece),
    );
    for (const { id } of rows) held.add(id);
  }
  for (const id of ids) if (!held.has(id)) who.goneIds.add(id);
}

/** The write a draft needs, or null when it is not about them or says nothing of them any more. */
function changeOf(draft: DraftRow, who: NamedInDrafts) {
  const { actions, isNamed } = withoutPerson(draft.proposed_actions_json, who);
  if (!isNamed) return null;
  const isRenamed = JSON.stringify(actions) !== JSON.stringify(draft.proposed_actions_json);
  const isOpen = OPEN_STATUSES.includes(draft.status) && draft.applied_at === null;
  if (!isRenamed && !isOpen) return null;
  // A closed draft keeps its date in the Platform log, but for the millisecond that tells a concurrent
  // write that it changed.
  const touched = new Date(Date.parse(draft.updated_at) + 1).toISOString();
  const patch = {
    ...(isOpen ? closedDraft() : { updated_at: touched }),
    proposed_actions_json: actions,
  };
  return { patch, isOpen, isRenamed };
}

/** A draft that changes at each of this many tries has a writer that does not stop. */
const MAX_TRIES = 5;

/** Writes what one draft needs, on the row as it was read; read again when it changed since. */
async function eraseFrom(db: Db, read: DraftRow, who: NamedInDrafts) {
  let draft: DraftRow | null = read;
  for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
    const change = draft && changeOf(draft, who);
    if (!draft || !change) return null;
    const { data, error } = await db
      .from(DRAFTS)
      .update(change.patch)
      .eq('id', draft.id)
      .eq('updated_at', draft.updated_at)
      .select('id');
    if (error) throw databaseFailed(`the write of ${DRAFTS}`, error);
    if ((data ?? []).length > 0) return change;
    const again = await db.from(DRAFTS).select(COLUMNS).eq('id', draft.id).maybeSingle();
    if (again.error) throw databaseFailed(`the read of ${DRAFTS}`, again.error);
    draft = again.data as DraftRow | null;
  }
  throw new OwnWordsError('a draft kept changing while a name was taken out of it');
}

/**
 * Takes the erased person out of the drafts of their Events, and closes the open ones that are about
 * them. `reach`: rows not known yet, added to `who` first; none for the erasure's second time. The
 * receipt counts the drafts closed beside those closed for an address, and the drafts that lost a name.
 *
 * Every draft is read before the first write, not page by page: a name learned from the last page can stand
 * with no id on the first.
 */
export async function eraseFromDrafts(
  db: Db,
  who: NamedInDrafts,
  reach?: ErasureReach,
): Promise<RedactionCounts> {
  if (reach) {
    if (reachesNothing(reach)) return {};
    await learn(db, who, reach);
  }
  const read = await readEveryRowOfListOrFault<DraftRow>(
    `the read of ${DRAFTS}`,
    [...who.eventIds],
    (piece) => db.from(DRAFTS).select(COLUMNS).in('event_id', piece),
  );
  const drafts = learnNamesOf(who, read);
  await learnGoneIds(db, who, drafts);
  const counts = { [DRAFTS]: 0, [`${DRAFTS}.names`]: 0 };
  for (const draft of drafts) {
    const change = await eraseFrom(db, draft, who);
    if (change?.isOpen) counts[DRAFTS]! += 1;
    if (change?.isRenamed) counts[`${DRAFTS}.names`]! += 1;
  }
  return counts;
}

/** The same for one profile and every roster row linked to it: what an anonymisation renames. */
export async function eraseProfileFromDrafts(
  db: Db,
  globalPersonId: string,
  who: NamedInDrafts,
): Promise<RedactionCounts> {
  const linked = await rowsAbout('persons', [globalPersonId], (ids) =>
    db.from('persons').select('id').in('global_person_id', ids),
  );
  const personIds = linked.map((row) => row['id']!);
  return eraseFromDrafts(db, who, { globalPersonIds: [globalPersonId], personIds });
}
