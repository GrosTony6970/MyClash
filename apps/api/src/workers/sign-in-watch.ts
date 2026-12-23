import { boundedCall } from '../common/bounded-call';
import {
  REDIS_CHECK_TIMEOUT_MS,
  redisGaveUp,
} from '../modules/admin/runtime-health/redis-connection';
import {
  SIGN_IN_STATE_KEY,
  accountHash,
  type SignInNotice,
  type SignInState,
} from '../modules/admin/runtime-health/sign-in-state';
import type { OpsAgentWake } from './ops-agent-wake';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Calls for one account before the daily run is left to say it. */
export const MAX_TRIES = 3;
/** A notice is dropped after this: its sign-in left the runner's 26 hours long ago. */
const KEEP_MS = 3 * DAY_MS;
/** What the run is told. No name, no address: the run reads them through the door. */
export const SIGN_IN_WAKE_TEXT = 'alert sign-in';

export type SignInOutcome = 'off' | 'not-read' | 'nothing' | 'told' | 'failed' | 'skipped';

interface RecentAnswer {
  read?: unknown;
  strangers?: unknown;
}
interface Stranger {
  account: string | null;
  at: number;
}

export interface SignInWatchDeps {
  wake: Pick<OpsAgentWake, 'config' | 'call'>;
  /** The ops runner's `GET /server-logins/recent`. */
  readRecent: () => Promise<unknown>;
  redis: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<unknown>;
  };
  logger: { warn(message: string): void };
}

/**
 * The 5-minute look at who signed in to the server (rulings 1628, 1631, 1632): a sign-in that is not
 * on the operator's list wakes the ops agent, once per account per day. What was told is saved
 * before the call, as the health wake-up does: a call nobody could remember would be made on every
 * tick. A call that fails is made again on the next ticks, `MAX_TRIES` in all; after that, the daily
 * run finds an account nobody was told of and says it.
 *
 * A read that fails wakes nobody and forgets nothing, so the next good read does not tell twice.
 */
export class SignInWatch {
  constructor(private readonly deps: SignInWatchDeps) {}

  /** Never throws: the health check of the same tick runs whatever happens here. */
  async tick(now: number): Promise<SignInOutcome> {
    if (this.deps.wake.config !== 'configured') return 'off';
    const strangers = await this.strangers();
    if (!strangers) return 'not-read';
    if (strangers.length === 0) return 'nothing';
    let state: SignInState;
    try {
      state = await this.read();
    } catch {
      this.deps.logger.warn('sign-in watch: what was told is unreadable, no call this tick');
      return 'skipped';
    }
    const due = dueNow(strangers, state, now);
    if (due.length === 0) return 'nothing';
    const triedAt = new Date(now).toISOString();
    const next = fresh(state, now);
    for (const hash of due) {
      const tries = (recentTries(state[hash], now) ?? 0) + 1;
      next[hash] = { toldAt: state[hash]?.toldAt ?? null, tries, triedAt };
    }
    try {
      await this.write(next);
    } catch {
      this.deps.logger.warn('sign-in watch: not saved, no call this tick');
      return 'skipped';
    }
    const status = await this.deps.wake.call(SIGN_IN_WAKE_TEXT);
    if (status === null || status < 200 || status >= 300) return 'failed';
    for (const hash of due) next[hash] = { toldAt: triedAt, tries: 0, triedAt };
    // Told, and not remembered: at worst the next tick tells it a second time.
    await this.write(next).catch(() => undefined);
    return 'told';
  }

  /** Who is not on the list, or null when that was not read. Its reason is never logged. */
  private async strangers(): Promise<Stranger[] | null> {
    try {
      const answer = (await this.deps.readRecent()) as RecentAnswer | null;
      if (answer?.read !== 'ok' || !Array.isArray(answer.strangers)) return this.unread();
      return answer.strangers.map((row: { account?: unknown; at?: unknown }) => ({
        account: typeof row.account === 'string' ? row.account : null,
        // A date of another shape is still a sign-in: it counts as now.
        at: Date.parse(String(row.at)) || Number.POSITIVE_INFINITY,
      }));
    } catch {
      return this.unread();
    }
  }

  private unread(): null {
    this.deps.logger.warn('sign-in watch: the sign-ins were not read');
    return null;
  }

  private async read(): Promise<SignInState> {
    const raw = await boundedCall(
      () => this.deps.redis.get(SIGN_IN_STATE_KEY),
      REDIS_CHECK_TIMEOUT_MS,
      redisGaveUp('sign-in state'),
    );
    if (!raw) return {};
    try {
      return JSON.parse(raw) as SignInState;
    } catch {
      return {};
    }
  }

  private async write(state: SignInState): Promise<void> {
    await boundedCall(
      () => this.deps.redis.set(SIGN_IN_STATE_KEY, JSON.stringify(state)),
      REDIS_CHECK_TIMEOUT_MS,
      redisGaveUp('sign-in state write'),
    );
  }
}

/** The calls that failed for this account in the last day, or null. */
function recentTries(notice: SignInNotice | undefined, now: number): number | null {
  return notice && now - Date.parse(notice.triedAt) < DAY_MS ? notice.tries : null;
}

/** The accounts to tell now: a sign-in newer than the last notice, and no notice for a day. */
function dueNow(strangers: Stranger[], state: SignInState, now: number): string[] {
  const due = strangers.filter(({ account, at }) => {
    const notice = state[accountHash(account)];
    if ((recentTries(notice, now) ?? 0) >= MAX_TRIES) return false;
    if (!notice?.toldAt) return true;
    const toldAt = Date.parse(notice.toldAt);
    return now - toldAt >= DAY_MS && at > toldAt;
  });
  return [...new Set(due.map(({ account }) => accountHash(account)))];
}

const fresh = (state: SignInState, now: number): SignInState =>
  Object.fromEntries(
    Object.entries(state).filter(([, notice]) => now - Date.parse(notice.triedAt) < KEEP_MS),
  );
