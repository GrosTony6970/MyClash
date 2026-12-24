import { boundedCall } from '../common/bounded-call';
import {
  REDIS_CHECK_TIMEOUT_MS,
  redisGaveUp,
} from '../modules/admin/runtime-health/redis-connection';
import type { WakeNotice, WakeNotices } from '../modules/admin/runtime-health/wake-notice-state';
import type { OpsAgentWake } from './ops-agent-wake';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Calls for one thing before the daily run is left to say it. */
export const MAX_TRIES = 3;
/** A notice is dropped after this: what it tells of is out of the daily run's 26 hours long ago. */
const KEEP_MS = 3 * DAY_MS;

export type NoticeOutcome = 'nothing' | 'told' | 'failed' | 'skipped';

export interface WakeNoticesDeps {
  wake: Pick<OpsAgentWake, 'config' | 'call'>;
  redis: {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<unknown>;
  };
  logger: { warn(message: string): void };
}

/**
 * Wakes the ops agent once for each thing worth it, and remembers it. What is told is saved before the
 * call, as the health wake-up does: a call nobody could remember would be made on every tick. A call
 * that fails is made again on the next ticks, `MAX_TRIES` in all; after that the daily run says it.
 */
export class WakeNoticeBook {
  constructor(
    private readonly deps: WakeNoticesDeps,
    /** The Redis key, the words the run is told, and the name in this worker's log. */
    private readonly about: { stateKey: string; text: string; name: string },
  ) {}

  /** `untold` names, from what was told, what is still to tell. One call for all of them. */
  async tell(untold: (state: WakeNotices) => string[], now: number): Promise<NoticeOutcome> {
    let state: WakeNotices;
    try {
      state = await this.read();
    } catch {
      return this.skipped('what was told is unreadable');
    }
    const due = [...new Set(untold(state))].filter(
      (key) => (recentTries(state[key], now) ?? 0) < MAX_TRIES,
    );
    if (due.length === 0) return 'nothing';
    const triedAt = new Date(now).toISOString();
    const next = fresh(state, now);
    for (const key of due) {
      const tries = (recentTries(state[key], now) ?? 0) + 1;
      next[key] = { toldAt: state[key]?.toldAt ?? null, tries, triedAt };
    }
    try {
      await this.write(next);
    } catch {
      return this.skipped('not saved');
    }
    const status = await this.deps.wake.call(this.about.text);
    if (status === null || status < 200 || status >= 300) return 'failed';
    for (const key of due) next[key] = { toldAt: triedAt, tries: 0, triedAt };
    // Told, and not remembered: at worst the next tick tells it a second time.
    await this.write(next).catch(() => undefined);
    return 'told';
  }

  private skipped(why: string): 'skipped' {
    this.deps.logger.warn(`${this.about.name}: ${why}, no call this tick`);
    return 'skipped';
  }

  private async read(): Promise<WakeNotices> {
    const raw = await boundedCall(
      () => this.deps.redis.get(this.about.stateKey),
      REDIS_CHECK_TIMEOUT_MS,
      redisGaveUp(`${this.about.name} state`),
    );
    if (!raw) return {};
    try {
      return JSON.parse(raw) as WakeNotices;
    } catch {
      return {};
    }
  }

  private async write(state: WakeNotices): Promise<void> {
    await boundedCall(
      () => this.deps.redis.set(this.about.stateKey, JSON.stringify(state)),
      REDIS_CHECK_TIMEOUT_MS,
      redisGaveUp(`${this.about.name} state write`),
    );
  }
}

/** The calls that failed for this in the last day, or null. */
function recentTries(notice: WakeNotice | undefined, now: number): number | null {
  return notice && now - Date.parse(notice.triedAt) < DAY_MS ? notice.tries : null;
}

const fresh = (state: WakeNotices, now: number): WakeNotices =>
  Object.fromEntries(
    Object.entries(state).filter(([, notice]) => now - Date.parse(notice.triedAt) < KEEP_MS),
  );
