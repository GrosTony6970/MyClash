import type {
  ClockSnapshot,
  DisplayMatch,
  ExchangeRow,
  MatchProtest,
  MatchScoreCorrection,
  Penalty,
} from '../types/match-events';

/**
 * The six reads behind a live scoreboard (`useLiveMatch`), run together.
 *
 * The bout decides: a refused bout is an error, reported in the API's own
 * words. A side read that fails is left out, so the scoreboard keeps what it
 * last had for it, of the same bout (`side-rows.ts`). Every read sends the login: a club member's screen shows the
 * bouts the public cannot see (rulings 81-83, 89).
 *
 * A failed read hands on the clock when that one answered: the table can start
 * a bout that the TV presents, and then the presentation must end (ruling 1829).
 *
 * NOT `apiRequest` on purpose: this package ships CJS with no tree-shaking, so
 * a workspace dependency here is paid for by all three apps.
 */
export type LiveMatchRead =
  | {
      ok: true;
      match: DisplayMatch;
      penalties?: Penalty[];
      corrections?: MatchScoreCorrection[];
      protests?: MatchProtest[];
      exchanges?: ExchangeRow[];
      clock?: ClockSnapshot;
    }
  | { ok: false; error: { status: number; message: string }; clock?: ClockSnapshot };

const READ: RequestInit = { cache: 'no-store', credentials: 'include' };

/** The longest that the failure of a lost read waits for the clock beside it. */
export const CLOCK_WAIT_MS = 1_000;

/**
 * Did this read fail in passing (no network, a time-out, too many requests, a server fault)? Then it
 * says nothing of the bout. Any other failure refuses it: the reader may not see it, or it is gone.
 */
export const isPassingFailure = (status: number) =>
  status === 0 || status === 408 || status === 429 || status >= 500;

/** The clock, or nothing: refused, or its request lost. */
const clockOf = (request: Promise<Response>) =>
  request
    .then(async (res) => (res.ok ? ((await res.json()) as ClockSnapshot) : undefined))
    .catch(() => undefined);

/**
 * `detail` first: it is the member RFC 9457 specifies, and `message` is
 * the compatibility extension the API fills with the same string today.
 */
async function errorOf(res: Response): Promise<{ status: number; message: string }> {
  const body = (await res.json().catch(() => null)) as {
    detail?: string;
    message?: string;
  } | null;
  return { status: res.status, message: body?.detail ?? body?.message ?? res.statusText };
}

export async function readLiveMatch(
  apiBaseUrl: string,
  matchId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LiveMatchRead> {
  const ask = (path: string) => fetchImpl(`${apiBaseUrl}/api/v1/matches/${matchId}/${path}`, READ);
  const clockRequest = ask('clock');
  // Read apart: a request that is lost must not take the clock's answer with it.
  const clockRead = clockOf(clockRequest);
  try {
    const [matchRes, penaltyRes, correctionRes, protestRes, exchangeRes] = await Promise.all([
      ask('display'),
      ask('penalties'),
      ask('score-corrections'),
      ask('protests'),
      ask('exchanges'),
      clockRequest,
    ]);
    if (!matchRes.ok) {
      return { ok: false, error: await errorOf(matchRes), clock: await clockRead };
    }
    const read: LiveMatchRead = { ok: true, match: (await matchRes.json()) as DisplayMatch };
    if (penaltyRes.ok) read.penalties = (await penaltyRes.json()) as Penalty[];
    if (correctionRes.ok) read.corrections = (await correctionRes.json()) as MatchScoreCorrection[];
    if (protestRes.ok) read.protests = (await protestRes.json()) as MatchProtest[];
    if (exchangeRes.ok) read.exchanges = (await exchangeRes.json()) as ExchangeRow[];
    const clock = await clockRead;
    if (clock) read.clock = clock;
    return read;
  } catch (err) {
    return {
      ok: false,
      error: { status: 0, message: err instanceof Error ? err.message : 'Network error' },
      clock: await Promise.race([
        clockRead,
        new Promise<undefined>((done) => setTimeout(done, CLOCK_WAIT_MS)),
      ]),
    };
  }
}
