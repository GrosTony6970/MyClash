/**
 * draft-names.ts — an erased person's name leaves the history of Claude's drafts (ruling 1067). The
 * story: Marie's Event has a draft "register Paul Martin (Lyon) in Longsword Open". Paul is erased. The
 * draft then says "Removed profile 1a2b3c4d", and one that still waited for Marie's answer is closed, so
 * nobody applies it to them. The addresses of a draft are `draft-addresses.ts`'s; the write that closes a
 * draft is its `closedDraft`, and the write on a draft as it was read its `writeDraftAsRead`, one owner each.
 *
 * Which drafts: every draft of the Events where they have a Person, or are on the referee list or have a
 * role (a referee may have no Person there), or where an open draft held their address
 * (`closeDraftsHolding` adds those). Who is them in it: `draft-name-walk.ts`.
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
import { fold } from '../../common/fold';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { isUuidShape } from '../../common/uuid-shape';
import { storedHemaRatingsId } from '../identity/hema-ratings-number';
import { sameNameKey } from '../identity/same-name';
import { OPEN_STATUSES, type DraftStatus } from '../organizer-ai-assistant/draft-closed';
import type { SupabaseService } from '../supabase/supabase.service';
import { closedDraft, writeDraftAsRead, type DraftErasure } from './draft-addresses';
import {
  idsBesideTheirName,
  namesBesideTheirIds,
  withoutPerson,
  type ErasedPerson,
} from './draft-name-walk';
import type { ErasureReach } from './erasure-reach';
import { pseudonymFor, type RedactionCounts } from './erasure-redaction';

type Db = SupabaseService['service'];

const DRAFTS = 'organizer_ai_assistant_drafts';
const COLUMNS = 'id, event_id, status, applied_at, updated_at, proposed_actions_json';

/** Who is erased, and the Events whose drafts may name them. It grows with what the erasure reaches. */
export interface NamedInDrafts extends ErasedPerson, DraftErasure {
  ids: Set<string>;
  names: Set<string>;
  /** The words of the names the roster and the profile give them: a name a draft gives must share one. */
  ownWords: Set<string>;
  hemaRatingsIds: Set<unknown>;
  goneIds: Set<string>;
}

/** Nothing known yet but what replaces the name: made from the profile, or the account that has none. */
export const namedInDrafts = (ownId: string): NamedInDrafts => ({
  marker: pseudonymFor(ownId),
  renamed: new Set(),
  ids: new Set(),
  names: new Set(),
  ownWords: new Set(),
  hemaRatingsIds: new Set(),
  goneIds: new Set(),
  eventIds: new Set(),
  entryNames: new Map(),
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
    addOwnName(who, `${given_name ?? ''} ${family_name ?? ''}`);
    addOwnName(who, display_name ?? '');
    const hemaRatingsId = storedHemaRatingsId(hema_ratings_id);
    if (hemaRatingsId) who.hemaRatingsIds.add(hemaRatingsId);
  }
}

/** A whole name as drafts are asked for it; null for none, or for one an earlier try has replaced already. */
const nameKey = (name: string): string | null =>
  removedProfileCode(name) === null ? sameNameKey({ givenName: name, familyName: null }) : null;

/** The words of such a name, for a look at one word: "Soren" and "Søren" are one here. */
const wordsOf = (key: string): string[] => fold(key).split(' ');

/** Adds a whole name the roster or their profile gives them. */
function addOwnName(who: NamedInDrafts, name: string): void {
  const key = nameKey(name);
  if (key === null) return;
  who.names.add(key);
  for (const word of wordsOf(key)) who.ownWords.add(word);
}

/**
 * Adds a whole name a draft gives beside an id of theirs, when it shares a word with one of their own.
 * Whether it did. The story: Anna Blanc cancels, and Marie types "Paul Martin" over Anna's row, which keeps
 * its id. The old draft says "Anna Blanc" beside what is Paul's id now, and Anna stays in the old lists. The
 * word is of their OWN names, not of one a draft taught: "Paul Blanc" would bring in "Anna Blanc". With no
 * own name known, any is learned: an anonymisation that stopped half-way has renamed the roster and the
 * profile already, and the name of a draft saved since is all the next try has.
 */
function addTaughtName(who: NamedInDrafts, name: string): boolean {
  const key = nameKey(name);
  if (key === null) return false;
  const { ownWords } = who;
  if (ownWords.size > 0 && !wordsOf(key).some((word) => ownWords.has(word))) return false;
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
    namesBesideTheirIds(draft.proposed_actions_json, who).filter((name) => addTaughtName(who, name))
      .length > 0;
  const teaching = new Set(drafts.filter(teaches));
  return [...drafts.filter((draft) => !teaching.has(draft)), ...teaching];
}

type DraftRow = {
  id: string;
  event_id: string;
  status: DraftStatus;
  applied_at: string | null;
  updated_at: string;
  proposed_actions_json: unknown;
};

/**
 * Who they are to this draft. When neither the roster nor a profile gives a name, theirs is also the one a
 * list of the draft's Event gave at their address, beside any a draft taught. It is looked for in no other
 * Event.
 */
const namedIn = ({ event_id }: DraftRow, who: NamedInDrafts): ErasedPerson =>
  who.ownWords.size > 0
    ? who
    : { ...who, names: new Set([...who.names, ...(who.entryNames.get(event_id) ?? [])]) };

/**
 * Adds the ids beside their name that no Person and no profile has any more: a draft holds a `personId` of
 * either. An id that is no uuid names nobody, and is never sent.
 */
async function learnGoneIds(db: Db, who: NamedInDrafts, drafts: readonly DraftRow[]) {
  const beside = drafts.flatMap((draft) =>
    idsBesideTheirName(draft.proposed_actions_json, namedIn(draft, who)),
  );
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
  const { actions, isNamed } = withoutPerson(draft.proposed_actions_json, namedIn(draft, who));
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

/**
 * Takes the erased person out of the drafts of their Events, and closes the open ones that are about
 * them. `reach`: rows not known yet, added to `who` first; none when they are all known. The receipt
 * counts the drafts closed beside those closed for an address, and the drafts that lost a name, each once
 * in an erasure.
 *
 * Every draft is read before the first write, not page by page: a name learned from the last page can stand
 * with no id on the first.
 */
export async function eraseFromDrafts(
  db: Db,
  who: NamedInDrafts,
  reach?: ErasureReach,
): Promise<RedactionCounts> {
  if (reach) await learn(db, who, reach);
  const read = await readEveryRowOfListOrFault<DraftRow>(
    `the read of ${DRAFTS}`,
    [...who.eventIds],
    (piece) => db.from(DRAFTS).select(COLUMNS).in('event_id', piece),
  );
  const drafts = learnNamesOf(who, read);
  await learnGoneIds(db, who, drafts);
  const before = who.renamed.size;
  let closed = 0;
  for (const draft of drafts) {
    const change = await writeDraftAsRead(db, draft, COLUMNS, (now) => changeOf(now, who));
    if (change?.isOpen) closed += 1;
    if (change?.isRenamed) who.renamed.add(draft.id);
  }
  return { [DRAFTS]: closed, [`${DRAFTS}.names`]: who.renamed.size - before };
}

/** The same for the profiles of one person and every roster row linked to them: what an anonymisation renames. */
export async function eraseProfilesFromDrafts(
  db: Db,
  globalPersonIds: string[],
  who: NamedInDrafts,
): Promise<RedactionCounts> {
  const linked = await rowsAbout('persons', globalPersonIds, (ids) =>
    db.from('persons').select('id').in('global_person_id', ids),
  );
  const personIds = linked.map((row) => row['id']!);
  return eraseFromDrafts(db, who, { globalPersonIds, personIds });
}
