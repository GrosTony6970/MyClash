import { BadRequestException, Logger } from '@nestjs/common';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';
import { databaseReason, OwnWordsError, unreadable } from './log-reason';
import { captureApiException } from './observability/sentry';
import { PageReadFailed } from './read-every-row-by-id';

/**
 * What a failed database call answers (rulings 1145, 1147). The database's own text never reaches
 * the caller: it can repeat a value the call was given, and it is English written for whoever
 * reads the logs. The answer is decided by the database's code, while the request runs, because
 * one call can meet both kinds of failure:
 *
 * - A refusal that the request's data caused: a value the column cannot take (`22…`), a
 *   constraint the row breaks (`23…`), a database function's own refusal (`P0001`), or a
 *   `.single()` read that found no row (`PGRST116`). A 400 with a fixed sentence and the code
 *   `database_refused`. It stays a 400 on purpose: a 23505 on a pad's write is how the pad learns
 *   to re-read its sequence (`apps/web-staff/src/offline/sync.ts`, `answerBadRequest`).
 * - Anything else is a fault: no code (the fetch failed), a lost connection, a timeout, our own SQL
 *   or grants, PostgREST's own trouble. An `OwnWordsError`, which the exception filter answers as
 *   a scrubbed 500 and reports. Never a 503: the pad reads every 503 as "offline".
 *
 * Each logs one line in our own words: `what`, and the code in words (`databaseReason`, ruling
 * 867), never the message. `what` is a fixed phrase ("the read of phases"): no value in it.
 *
 * A call site that names its own refusal (a 409 `team_name_taken`) maps it BEFORE this, and calls
 * this for what is left. The caller throws what this returns, so TypeScript still narrows after it.
 */

const logger = new Logger('Database');

/** The sentence of every refusal: ours, so it names nothing the request sent. */
export const DATABASE_REFUSED_MESSAGE = 'The database refused this request.';

/** Postgres's data-exception and constraint families, a function's raise, "no such row". */
function isRefusal(code: string): boolean {
  return /^2[23]/.test(code) || code === 'P0001' || code === 'PGRST116';
}

export function databaseFailed(what: string, error: { code?: string | null }): Error {
  const code = error.code ?? undefined;
  const reason = databaseReason({ code });
  if (code && isRefusal(code)) {
    logger.warn(`${what} refused: ${reason}`);
    return new BadRequestException({
      code: DATABASE_REFUSED_CODE,
      message: DATABASE_REFUSED_MESSAGE,
    });
  }
  logger.error(`${what} failed: ${reason}`);
  return unreadable(what, { code });
}

/**
 * Whether `error` is what `databaseFailed` answers: a fault (`OwnWordsError`) or a refusal (its
 * 400). The one test for a caller that may go on without the rows (a best-effort line, a save that
 * takes no rating, Call 33): every other throw is a bug and stays a 500.
 */
export const isFailedRead = (error: unknown): error is OwnWordsError | BadRequestException =>
  error instanceof OwnWordsError || error instanceof BadRequestException;

/**
 * A paged read (`readEveryRowById`, `readEveryRowInChunks`) whose refused page is answered as
 * `databaseFailed` in `what`'s words, never as fewer rows. Any other error passes through.
 */
export async function pagedReadOrFault<T>(what: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof PageReadFailed) throw databaseFailed(what, err);
    throw err;
  }
}

/**
 * A counted read (`count: 'exact'`) whose page starts past its last row: PostgREST answers 416, with
 * no rows and no count. The page is empty: no fault, no refusal. An old link or a crawler asks for
 * one. A door that pages on the caller's own offset asks this BEFORE `databaseFailed`.
 */
export const isPastTheEnd = (error: { code?: string | null } | null): boolean =>
  error?.code === 'PGRST103';

/**
 * Did a unique constraint refuse the row (23505)? By the code, never by the text. `key` names the
 * constraint, where the table has more than one and the caller's sentence is about one of them: the
 * text then only says WHICH, as Postgres quotes its name there.
 */
export const isUniqueViolation = (
  error: { code?: string | null; message?: string } | null | undefined,
  key?: string,
): boolean => error?.code === '23505' && (!key || Boolean(error.message?.includes(key)));

/**
 * The log line of a row a unique key refused (23505), where the caller answers in words of its own and
 * more than one key can be the cause. The key is a name of our schema, read where Postgres quotes it:
 * never a value, and never the rest of the text.
 */
export function logUniqueRefusal(
  what: string,
  error: { code?: string; message?: string | null },
): void {
  const key = /unique constraint "(\w+)"/.exec(error.message ?? '')?.[1];
  logger.warn(`${what} refused: ${databaseReason(error)}${key ? `, ${key}` : ''}`);
}

/** The sentence of a sequence collision: ours, as `DATABASE_REFUSED_MESSAGE`. */
export const SEQUENCE_TAKEN_MESSAGE =
  "Another entry already holds this number on the bout's sheet.";

/**
 * The refusal a pad's hit, card or protest meets when its number is taken: a 23505 on the table's
 * `UNIQUE(match_id, sequence)`, mapped by the call site BEFORE `databaseFailed` (ruling 1148, the
 * plan's call 6). A 400, so the pad's cure reads the sheet again and sends once more; its code names
 * the reason when the entry is held in Review. Logged as a refusal, in our words.
 */
export function sequenceTaken(what: string): BadRequestException {
  logger.warn(`${what} refused: the sequence is taken (23505)`);
  return new BadRequestException({ code: SEQUENCE_TAKEN_CODE, message: SEQUENCE_TAKEN_MESSAGE });
}

/**
 * A call that failed beside work already done: a write that records it (a paid AI call's answer, a
 * scan's end, a bout's derived score), or a read a later step of it needs (the slots a reserve is
 * looked for in). Its failure must not undo that work or hide it from the caller, so it is logged in
 * our words and reported, never thrown (ruling 1155). `door` names the route or job for the report.
 * `error` is the database's own: a write that matched no row has none, and its caller reports it in
 * its own words.
 */
export function reportDatabaseFault(
  what: string,
  error: { code?: string | null },
  door: string,
): void {
  const code = error.code ?? undefined;
  logger.error(`${what} failed: ${databaseReason({ code })}`);
  captureApiException(unreadable(what, { code }), { door });
}
