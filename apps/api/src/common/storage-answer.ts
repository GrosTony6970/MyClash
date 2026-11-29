import { BadRequestException, Logger } from '@nestjs/common';
import { STORAGE_REFUSED_CODE } from '@myclash/types/storage-refused';
import { OwnWordsError } from './log-reason';

/**
 * Whether a storage call got no answer at all: storage is down, or the storage timeout
 * (modules/supabase/storage-timeout-fetch.ts) stopped it. storage-js returns what storage
 * answered (a 404, a 413) as a StorageApiError; no answer comes back in `{ error }` as a
 * StorageUnknownError, or, for a body that stalls mid-read, is thrown as a TimeoutError.
 * Read by name, so a second copy of the library cannot defeat an `instanceof`.
 *
 * Anything else (a body cut mid-read, `TypeError: terminated`) is about that one object.
 * A loop over many objects stops asking after the first "no answer": each further call
 * would wait out the whole limit again. storage-js also returns a StorageUnknownError for a
 * connection reset or a 2xx body that is not JSON, so one such hiccup ends the loop too; what
 * is skipped is still reported (an image left out, an old link kept), never lost.
 */
export function storageGaveNoAnswer(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'StorageUnknownError' || error.name === 'TimeoutError';
}

const logger = new Logger('Storage');

/** The sentence of every refusal: ours, so it names nothing the request sent. */
export const STORAGE_REFUSED_MESSAGE = 'The file store refused this file.';

/**
 * The store's codes for a refusal the FILE caused (storage-api `src/internal/errors/codes.ts`):
 * larger than the bucket takes, a type it does not take, a name a file or bucket already has.
 */
const FILE_REFUSALS: ReadonlySet<string> = new Set([
  'EntityTooLarge',
  'InvalidMimeType',
  'KeyAlreadyExists',
  'ResourceAlreadyExists',
]);

/** The store's code and its real status, never its message: `EntityTooLarge (413)`. */
function storageReason(code: string, error: object): string {
  if (!code) return 'no code';
  const status = 'statusCode' in error ? error.statusCode : undefined;
  return typeof status === 'string' && /^\d{3}$/u.test(status) ? `${code} (${status})` : code;
}

/**
 * What a failed file-store call answers. The store's own text never reaches the caller: it is
 * English, and it can repeat the file's type or name. The answer is decided by the store's
 * `code`, not its reply status: storage-api answers HTTP 400 for every error that is not a 500,
 * and carries the real number only in the body (`statusCode`).
 *
 * - A refusal the file caused (`FILE_REFUSALS`): a 400 with a fixed sentence and the code
 *   `storage_refused`.
 * - Anything else is a fault: no code (no answer, or not storage-api's body), our key
 *   (`InvalidJWT`), the bucket's policy (`AccessDenied`), our setup (`NoSuchBucket`), the store's
 *   own trouble. An `OwnWordsError`, which the exception filter answers as a scrubbed 500 and
 *   reports.
 *
 * Each logs one line in our own words: `what` and the code, never the message. `what` is a fixed
 * phrase ("the upload of a club logo"): no value in it. A site that takes an answer as success
 * (a bucket "already exists", a list of a folder "not found") checks that BEFORE this.
 */
export function storageFailed(what: string, error: object): Error {
  const code = 'code' in error && typeof error.code === 'string' && error.code ? error.code : '';
  const reason = storageReason(code, error);
  if (FILE_REFUSALS.has(code)) {
    logger.warn(`${what} refused: ${reason}`);
    return new BadRequestException({
      code: STORAGE_REFUSED_CODE,
      message: STORAGE_REFUSED_MESSAGE,
    });
  }
  logger.error(`${what} failed: ${reason}`);
  return new OwnWordsError(`${what}: ${reason}`);
}
