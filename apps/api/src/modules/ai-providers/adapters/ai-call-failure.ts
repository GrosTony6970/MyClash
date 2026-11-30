/**
 * A provider call that threw, as the usage meter reads it (ruling 1166).
 *
 * - `answered`: the provider answered with an HTTP status from 400 to 599 that is not a timeout.
 *   It refused the call (a bad key, a bad request, an overload) and does not bill it: the meter
 *   records 0.
 * - Anything else is unanswered, and the meter keeps the call's estimate: a timeout status (below),
 *   no status at all (a lost connection, a timeout or an abort in the SDK), a 200 that failed the
 *   SDK's schema (Mistral's `ResponseValidationError`, a billed answer), an error that is not the
 *   SDK's. An error thrown before anything was sent is over-counted by one estimate: the cautious
 *   side.
 *
 * Each adapter reads the status of its own SDK's error class: two of the four SDKs load by dynamic
 * import, so one central `instanceof` cannot see them. And each adapter turns its SDK's retries off
 * (ruling 1170): a retry hides the first attempt's timeout behind the second attempt's refusal, so
 * each attempt is its own metered call.
 */

/** Statuses that say "it took too long": the provider may have worked, and billed, meanwhile. */
const TIMEOUT_STATUSES = new Set([
  408, // Request Timeout
  499, // Client Closed Request (Anthropic's `ClientClosedRequestError`)
  504, // Gateway Timeout
  522, // Cloudflare: Connection Timed Out
  524, // Cloudflare: A Timeout Occurred (the origin was still working)
]);

export class AiCallFailure extends Error {
  readonly answered: boolean;

  constructor(answered: boolean, cause: unknown) {
    super(cause instanceof Error ? cause.message : 'The AI provider call failed.', { cause });
    this.name = 'AiCallFailure';
    this.answered = answered;
  }
}

/** Did the provider refuse the call with this status, unbilled? */
export function refusedByProvider(status: unknown): boolean {
  return (
    typeof status === 'number' && status >= 400 && status <= 599 && !TIMEOUT_STATUSES.has(status)
  );
}

/**
 * Runs one provider call. A throw comes out as an `AiCallFailure`, classified by the status that
 * `statusOf` reads off the SDK's own error (undefined when it is not one).
 */
export async function classifiedCall<T>(
  call: () => Promise<T>,
  statusOf: (error: unknown) => unknown,
): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new AiCallFailure(refusedByProvider(await statusOf(error)), error);
  }
}
