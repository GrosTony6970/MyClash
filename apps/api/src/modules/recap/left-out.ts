import { reportDatabaseFault } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';

/**
 * A part of a card that could not be read is left out, and reported (ruling 1922): never guessed, and never a
 * reason to answer no recap. Only the places are not read through this: a recap without them would look wrong.
 */
export async function orLeftOut<T>(what: string, read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch (error) {
    reportDatabaseFault(`${what} (${logReason(error)})`, {}, 'me/events/recap');
    return undefined;
  }
}
