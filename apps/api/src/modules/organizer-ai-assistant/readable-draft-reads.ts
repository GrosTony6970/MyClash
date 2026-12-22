/**
 * readable-draft-reads.ts — the names a draft's ids resolve to, for its words (`readable-draft.ts`).
 *
 * One read per kind of id across every draft given (the list answers up to 50 drafts), each scoped to
 * the Event: an id the Event does not have (a Match deleted since, another Event's Tournament) is not in
 * the answer, so it reads as missing, never as another Event's name. A failed read THROWS: it must not
 * read as "missing".
 */
import type { ReadableMatch, ReadablePhase, ReadablePool } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { eventZone } from '../../common/event-clock';
import { text } from '../../common/plain-text';
import { inListChunks } from '../../common/postgrest-in-list';
import { isUuidShape } from '../../common/uuid-shape';
import { ROUND_CODE_EMBEDS, roundCodeFromMatchRow } from '../matches/round-code.helper';
import { pseudonymFor } from '../privacy/erasure-redaction';
import { eventSkills } from '../referees/event-skills';
import { rosterDisplayName, type RosterPersonName } from '../referees/roster-display-name';

type Action = Record<string, unknown>;
type Row = Record<string, unknown>;

/** A row's Tournament, through an embed: its name and its Event. */
interface TournamentEmbed {
  name?: string;
  event_id?: string;
}

/** Every name the drafts' ids resolve to, at this Event. */
export interface Names {
  tournaments: Map<string, string>;
  matches: Map<string, ReadableMatch>;
  lices: Map<string, string>;
  pools: Map<string, ReadablePool>;
  phases: Map<string, ReadablePhase>;
  referees: Map<string, string>;
  skills: Map<string, string>;
  zone: string;
}

export const isAction = (value: unknown): value is Action =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The uuid ids `key` holds across the actions of `kinds`, once each. Any other value is never
 * sent: one value Postgres cannot read as a uuid refuses the whole read (22P02), and the list,
 * the draft and the chat would answer 500. The chat's model passes `"matchId": "LSW-P2-M04"`;
 * that id names no row, so it reads as missing (the draft check refuses it, and the draft is
 * `failed`). Lower-cased, as the database answers ids: the draft check stores ids lower-cased, but
 * a draft saved before that check may still hold an upper-case uuid.
 */
function idsOf(actions: readonly Action[], kinds: readonly string[], key: string): string[] {
  const ids = actions
    .filter((action) => kinds.includes(action['kind'] as string))
    .map((action) => action[key])
    .filter(isUuidShape)
    .map((id) => id.toLowerCase());
  return [...new Set(ids)];
}

/**
 * The Tournament ids a draft's Pools and bracket actions name, by `idsOf`'s rule (a made-up id
 * names none). `actions` is a draft's stored `proposed_actions_json`.
 */
export function generatedTournamentIdsOf(actions: unknown): string[] {
  const list = Array.isArray(actions) ? (actions as unknown[]).filter(isAction) : [];
  return idsOf(list, ['generate_pools', 'generate_bracket'], 'tournamentId');
}

/**
 * A draft's Tournament at this Event, as the names read it: its name, and the kind and stored team
 * rules the team rules line reads (Call 25) on the same read, so that line costs no read of its own.
 */
export interface DraftTournament {
  id: string;
  name: string;
  entrant_kind: unknown;
  team_rules: unknown;
}

/** The rows of `ids`, one read per `IN_LIST_MAX` ids; none when there is no id. Throws. */
async function readByIds(
  ids: readonly string[],
  what: string,
  read: (chunk: string[]) => PromiseLike<{ data: unknown; error: { code?: string | null } | null }>,
): Promise<Row[]> {
  const pages = await Promise.all(
    inListChunks(ids).map(async (chunk) => {
      const { data, error } = await read(chunk);
      if (error) throw databaseFailed(what, error);
      return (data ?? []) as Row[];
    }),
  );
  return pages.flat();
}

/** The Tournament an embed reaches, when it is this Event's. */
function ownTournament(embed: unknown, eventId: string): string | null {
  const tournament = embed as TournamentEmbed | null | undefined;
  return tournament?.event_id === eventId ? (tournament.name ?? '') : null;
}

async function readTournaments(db: SupabaseClient, eventId: string, ids: string[]) {
  const rows = await readByIds(ids, 'the read of tournaments', (chunk) =>
    db
      .from('tournaments')
      .select('id, name, entrant_kind, team_rules')
      .eq('event_id', eventId)
      .in('id', chunk),
  );
  return rows as unknown as DraftTournament[];
}

async function readLices(db: SupabaseClient, eventId: string, ids: string[]) {
  const rows = await readByIds(ids, 'the read of lices', (chunk) =>
    db.from('lices').select('id, name').eq('event_id', eventId).in('id', chunk),
  );
  return new Map(rows.map((row) => [row['id'] as string, row['name'] as string]));
}

/** The select of a draft's Matches: the round code's inputs, with the Tournament's name and Event. */
const DRAFT_MATCH_SELECT = `id, match_number_label, phases(config_json,tournaments(weapon,name,event_id)),${ROUND_CODE_EMBEDS}`;

/** A Match has no `event_id`: its Event is its phase's Tournament's, compared per row. */
export async function readMatches(db: SupabaseClient, eventId: string, ids: string[]) {
  const rows = await readByIds(ids, 'the read of matches', (chunk) =>
    db.from('matches').select(DRAFT_MATCH_SELECT).in('id', chunk),
  );
  const named = new Map<string, ReadableMatch>();
  for (const row of rows) {
    const phase = row['phases'] as { tournaments?: unknown } | null;
    const tournament = ownTournament(phase?.tournaments, eventId);
    if (tournament === null) continue;
    named.set(row['id'] as string, { code: roundCodeFromMatchRow(row), tournament });
  }
  return named;
}

/** A Pool reaches its Event through its phase's Tournament, compared per row. */
async function readPools(db: SupabaseClient, eventId: string, ids: string[]) {
  const rows = await readByIds(ids, 'the read of pools', (chunk) =>
    db.from('pools').select('id, sort_order, phases(tournaments(name, event_id))').in('id', chunk),
  );
  const named = new Map<string, ReadablePool>();
  for (const row of rows) {
    const phase = row['phases'] as { tournaments?: unknown } | null;
    const tournament = ownTournament(phase?.tournaments, eventId);
    if (tournament === null) continue;
    named.set(row['id'] as string, { number: (row['sort_order'] as number) + 1, tournament });
  }
  return named;
}

/** A phase reaches its Event through its Tournament, compared per row. */
async function readPhases(db: SupabaseClient, eventId: string, ids: string[]) {
  const rows = await readByIds(ids, 'the read of phases', (chunk) =>
    db.from('phases').select('id, type, round, tournaments(name, event_id)').in('id', chunk),
  );
  const named = new Map<string, ReadablePhase>();
  for (const row of rows) {
    const tournament = ownTournament(row['tournaments'], eventId);
    if (tournament === null) continue;
    // Every phase has a round; only a later pool round has one above 1 (0313, S2 part 2).
    named.set(row['id'] as string, {
      type: row['type'] as string,
      tournament,
      round: row['round'] as number,
    });
  }
  return named;
}

/** A referee's name as the roster reads it, and whether the person was erased. */
type RefereeProfile = RosterPersonName & { account_deleted_at: string | null };

/**
 * A referee is a person on the Event's referee roster, named as the roster names them. A deleted account
 * keeps its name on the roster, for the results: the drafts say the marker, as those that store a name do
 * (ruling 1067).
 */
async function readReferees(db: SupabaseClient, eventId: string, ids: string[]) {
  const rows = await readByIds(ids, 'the read of event_referees', (chunk) =>
    db
      .from('event_referees')
      .select(
        'person_id, global_persons(given_name, family_name, display_name, account_deleted_at)',
      )
      .eq('event_id', eventId)
      .in('person_id', chunk),
  );
  return new Map(
    rows.map((row) => {
      // A many-to-one embed has come back as an object and as a one-row array.
      const embed = row['global_persons'] as RefereeProfile | RefereeProfile[] | null;
      const person = Array.isArray(embed) ? (embed[0] ?? null) : embed;
      const id = row['person_id'] as string;
      return [id, person?.account_deleted_at ? pseudonymFor(id) : rosterDisplayName(person)];
    }),
  );
}

async function readSkills(db: SupabaseClient, eventId: string, needed: boolean) {
  if (!needed) return new Map<string, string>();
  return new Map((await eventSkills(db, eventId)).map((skill) => [skill.id, skill.name]));
}

/** The kinds whose words hold a start. */
const TIMED_KINDS: ReadonlySet<unknown> = new Set(['schedule_match', 'auto_assign_referees']);

/** The Event's zone, read only when a draft's words hold a start. */
async function readZone(db: SupabaseClient, eventId: string, needed: boolean): Promise<string> {
  if (!needed) return eventZone(null).zone;
  const { data, error } = await db
    .from('events')
    .select('timezone')
    .eq('id', eventId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of events', error);
  return eventZone((data as { timezone?: unknown } | null)?.timezone).zone;
}

export async function readNames(
  db: SupabaseClient,
  eventId: string,
  actions: Action[],
): Promise<{ names: Names; tournaments: DraftTournament[] }> {
  const ids = (kinds: string[], key: string) => idsOf(actions, kinds, key);
  const [tournaments, matches, lices, pools, phases, referees, skills, zone] = await Promise.all([
    readTournaments(db, eventId, generatedTournamentIdsOf(actions)),
    readMatches(db, eventId, ids(['schedule_match', 'assign_referee'], 'matchId')),
    readLices(db, eventId, ids(['schedule_match'], 'liceId')),
    readPools(db, eventId, ids(['assign_referee'], 'poolId')),
    readPhases(db, eventId, ids(['generate_bracket'], 'poolPhaseId')),
    readReferees(db, eventId, ids(['assign_referee'], 'userId')),
    // A role is a `referee_skills.id`, a text key (`custom-…`), not a uuid: not filtered by shape.
    readSkills(
      db,
      eventId,
      actions.some((action) => action['kind'] === 'assign_referee' && text(action['role'])),
    ),
    readZone(
      db,
      eventId,
      actions.some((action) => TIMED_KINDS.has(action['kind'])),
    ),
  ]);
  const names = new Map(tournaments.map((row) => [row.id, row.name]));
  return {
    names: { tournaments: names, matches, lices, pools, phases, referees, skills, zone },
    tournaments,
  };
}
