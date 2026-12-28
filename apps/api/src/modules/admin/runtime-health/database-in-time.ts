import { Logger } from '@nestjs/common';
import { boundedCall, BoundedCallTimeout } from '../../../common/bounded-call';
import { OwnWordsError } from '../../../common/log-reason';

const logger = new Logger('Database');

/** Longer than Redis's (`redis-connection.ts`): a database under load still answers its figures late. */
const DATABASE_CHECK_TIMEOUT_MS = 10_000;

/**
 * A database call of the runtime health, held to a limit. An API that hangs does not fail, and the
 * monitor that must announce it waited with it. No answer in time is a failed read in our own words
 * (`isFailedRead`), logged as `databaseFailed` logs one, so a caller treats the two alike.
 */
export async function databaseInTime<T>(what: string, call: () => PromiseLike<T>): Promise<T> {
  try {
    return await boundedCall(
      async () => await call(),
      DATABASE_CHECK_TIMEOUT_MS,
      (ms) => `${what}: no answer in ${ms} ms`,
    );
  } catch (err) {
    if (!(err instanceof BoundedCallTimeout)) throw err;
    logger.error(err.message);
    throw new OwnWordsError(err.message);
  }
}
