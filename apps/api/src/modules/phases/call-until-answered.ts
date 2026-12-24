import { Logger } from '@nestjs/common';
import { databaseReason } from '../../common/log-reason';
import { pause } from '../../common/pause';

/** What an `rpc()` call answers, of what is read here. */
interface Answer {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

/**
 * The waits before the next try, 18 seconds in all. Measured with ten warm connections in PostgREST. The
 * connection of the write cut alone: the second try is answered. All ten cut, or the database restarted:
 * PostgREST reads its schema again after 1, 2, 4 and 8 seconds and is back after 16, and the fifth try is
 * answered (10 runs of 10). The same cut again soon after a first one: its back-off has grown, it is back
 * after 20 to 45 seconds, and every try is lost (3 runs of 3).
 */
const WAITS_MS = [1_000, 3_000, 6_000, 8_000];

const logger = new Logger('Database');

/**
 * Did nobody say what became of the call? No code: the fetch failed, a proxy answered, or the database's
 * connection was cut at the commit, which PostgREST answers as a 400 with an empty code though the write
 * landed. So the HTTP status says nothing here. A lost connection by its code (`08…`, `57P…`), PostgREST
 * without its database (`PGRST000` to `PGRST003`), or an answer with nothing in it. Any other code IS an
 * answer: a refusal, a constraint, a deadlock, a statement ended by its time limit (57014).
 */
function unanswered({ data, error }: Answer): boolean {
  if (!error) return data === null || data === undefined;
  return !error.code || /^(08|57P|PGRST00[0-3]$)/.test(error.code);
}

/**
 * Sends one write of the database until it is answered: five tries at most (ruling 1088). ONLY for a
 * function that knows its own call when it meets it again and answers `done` without writing
 * (`generate_bracket`, 0351; `generate_pools`, 0352; `write_pool_round` with a draw, 0353): the first try
 * may have landed, or may still be running.
 *
 * It answers what the last try answered. After a try with no answer, even a refusal by the next one does
 * not say that nothing was written: the first may have landed, and somebody changed it since.
 */
export async function callUntilAnswered<A extends Answer>(
  name: string,
  send: () => PromiseLike<A>,
): Promise<A> {
  const tries = WAITS_MS.length + 1;
  for (let at = 1; ; at++) {
    const answer = await send();
    if (!unanswered(answer)) return answer;
    const wait = WAITS_MS[at - 1];
    logger.warn(
      `The call of ${name} got no answer (${databaseReason(answer.error ?? {})}), try ${at} of ${tries}` +
        (wait === undefined ? '' : `: sent again in ${wait} ms`),
    );
    if (wait === undefined) return answer;
    await pause(wait);
  }
}
