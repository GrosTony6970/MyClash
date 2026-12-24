/**
 * read-piste-queue.ts — the reads behind a bout's place on its piste (`piste-queue.ts`): the bout with its
 * piste, the pistes of some bouts, and the bouts of a piste on one day of its Event.
 *
 * The day and the Tournament are part of the queue. A bout left unplayed yesterday, or one of a draft
 * Tournament, would make the piste read as late all day.
 *
 * A read that fails throws: "the piste could not be read" is not "the piste is on time".
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { addDays, dayStartUtcIso, zonedDay } from '@myclash/time';
import { eventZone } from '../common/event-clock';
import { databaseReason, OwnWordsError } from '../common/log-reason';
import { inListChunks } from '../common/postgrest-in-list';
import { ROUND_CODE_EMBEDS, ROUND_CODE_INPUTS } from '../modules/matches/round-code.helper';
import { one, tournamentRings } from './alert-visibility';
import { boutWaits, inPisteOrder, type PisteBout } from './piste-queue';

type Db = Pick<SupabaseClient, 'from'>;

/** A piste, with the zone its Event's days are measured in. */
export interface Piste {
  id: string;
  /** As the organiser typed it: "Piste 2". Nothing goes in front of it. */
  name: string | null;
  zone: string;
}

/** A bout of the queue, with the inputs of its code (`roundCodeOrNull`). */
export interface QueueBout extends PisteBout, Record<string, unknown> {
  red_registration_id: string | null;
  blue_registration_id: string | null;
  ended_at: string | null;
  end_reason: string | null;
}

const BOUT =
  'id, status, scheduled_at, started_at, match_number_label, red_registration_id, blue_registration_id, ended_at, end_reason';
const PISTE = 'lice_id, lices(name,events(timezone))';
export const BOUT_AT_PISTE_COLUMNS = `${BOUT}, ${PISTE}, ${ROUND_CODE_INPUTS}`;
/** One `phases` embed for the code and the Tournament's status: named twice, one of the two is dropped. */
export const PISTE_QUEUE_COLUMNS = `${BOUT}, phases(config_json,tournaments(weapon,status,events(status))), ${ROUND_CODE_EMBEDS}`;

/**
 * A bout that still waits in a Tournament already completed will not be fought: the organiser closed it with
 * bouts left. On the piste, it is not there.
 */
const willNotBeFought = (bout: QueueBout, tournament: ReturnType<typeof one>): boolean =>
  boutWaits(bout) && tournament?.['status'] === 'completed';

/** Said in our own words: the step logs it, and a database's message can echo what it was given. */
const failed = (what: string, error: Parameters<typeof databaseReason>[0]) =>
  new OwnWordsError(`${what} read failed: ${databaseReason(error)}`);

/** The piste of a row that carries `PISTE`; null when the bout is on none. */
function pisteOf(row: Record<string, unknown>): Piste | null {
  const lice = one(row['lices']);
  const id = row['lice_id'];
  if (typeof id !== 'string' || !lice) return null;
  const { zone } = eventZone(one(lice['events'])?.['timezone']);
  return { id, name: (lice['name'] as string | null) ?? null, zone };
}

/** The bout with its piste, null when it is on none; null when the bout is gone. */
export async function readBoutAtPiste(
  db: Db,
  boutId: string,
): Promise<{ bout: QueueBout; piste: Piste | null } | null> {
  const { data, error } = await db
    .from('matches')
    .select(BOUT_AT_PISTE_COLUMNS)
    .eq('id', boutId)
    .maybeSingle();
  if (error) throw failed('alert bout at its piste', error);
  if (!data) return null;
  const bout = data as unknown as QueueBout;
  return { bout, piste: pisteOf(bout) };
}

/** The pistes these bouts are on, each once. */
export async function readPistesOf(db: Db, boutIds: readonly string[]): Promise<Piste[]> {
  const pistes = new Map<string, Piste>();
  for (const ids of inListChunks([...new Set(boutIds)])) {
    const { data, error } = await db.from('matches').select(PISTE).in('id', ids);
    if (error) throw failed('pistes of the bouts', error);
    for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
      const piste = pisteOf(row);
      if (piste) pistes.set(piste.id, piste);
    }
  }
  return [...pistes.values()];
}

/** The bouts of a piste on the Event's day of `at`, in the order they are fought. */
export async function readPisteQueue(db: Db, piste: Piste, at: string): Promise<QueueBout[]> {
  const day = zonedDay(at, piste.zone);
  // Each end on its own: a day has 23 or 25 hours when the clocks change.
  const start = day && dayStartUtcIso(day, piste.zone);
  const end = day && dayStartUtcIso(addDays(day, 1) ?? '', piste.zone);
  if (!start || !end) throw new Error(`queue of piste ${piste.id}: no day at ${at}`);
  const { data, error } = await db
    .from('matches')
    .select(PISTE_QUEUE_COLUMNS)
    .eq('lice_id', piste.id)
    .neq('status', 'voided')
    .gte('scheduled_at', start)
    .lt('scheduled_at', end);
  if (error) throw failed(`queue of piste ${piste.id}`, error);
  const bouts = (data ?? []) as unknown as QueueBout[];
  return inPisteOrder(
    bouts.filter((bout) => {
      const tournament = one(one(bout['phases'])?.['tournaments']);
      return tournamentRings(tournament) && !willNotBeFought(bout, tournament);
    }),
  );
}
