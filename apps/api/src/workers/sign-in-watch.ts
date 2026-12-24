import {
  SIGN_IN_STATE_KEY,
  accountHash,
  isCovered,
} from '../modules/admin/runtime-health/sign-in-state';
import { WakeNoticeBook, type NoticeOutcome, type WakeNoticesDeps } from './wake-notices';

/** What the run is told. No name, no address: the run reads them through the door. */
export const SIGN_IN_WAKE_TEXT = 'alert sign-in';

export type SignInOutcome = 'off' | 'not-read' | NoticeOutcome;

interface RecentAnswer {
  read?: unknown;
  strangers?: unknown;
}
interface Stranger {
  account: string | null;
  at: number;
}

export interface SignInWatchDeps extends WakeNoticesDeps {
  /** The ops runner's `GET /server-logins/recent`. */
  readRecent: () => Promise<unknown>;
}

/**
 * The 5-minute look at who signed in to the server (rulings 1628, 1631, 1632): a sign-in that is not
 * on the operator's list wakes the ops agent, once per account per day (`wake-notices.ts` remembers
 * and tries again). When its tries failed, the daily run finds an account nobody was told of and
 * says it.
 *
 * A read that fails wakes nobody and forgets nothing, so the next good read does not tell twice.
 */
export class SignInWatch {
  private readonly notices: WakeNoticeBook;

  constructor(private readonly deps: SignInWatchDeps) {
    this.notices = new WakeNoticeBook(deps, {
      stateKey: SIGN_IN_STATE_KEY,
      text: SIGN_IN_WAKE_TEXT,
      name: 'sign-in watch',
    });
  }

  /** Never throws: the health check of the same tick runs whatever happens here. */
  async tick(now: number): Promise<SignInOutcome> {
    if (this.deps.wake.config !== 'configured') return 'off';
    const strangers = await this.strangers(now);
    if (!strangers) return 'not-read';
    if (strangers.length === 0) return 'nothing';
    return this.notices.tell(
      (told) =>
        strangers
          .map(({ account, at }) => ({ hash: accountHash(account), at }))
          .filter(({ hash, at }) => !isCovered(told[hash], at))
          .map(({ hash }) => hash),
      now,
    );
  }

  /** Who is not on the list, or null when that was not read. Its reason is never logged. */
  private async strangers(now: number): Promise<Stranger[] | null> {
    try {
      const answer = (await this.deps.readRecent()) as RecentAnswer | null;
      if (answer?.read !== 'ok' || !Array.isArray(answer.strangers)) return this.unread();
      return answer.strangers.map((row: { account?: unknown; at?: unknown }) => ({
        account: typeof row.account === 'string' ? row.account : null,
        // A date of another shape is still a sign-in: it counts as now.
        at: Date.parse(String(row.at)) || now,
      }));
    } catch {
      return this.unread();
    }
  }

  private unread(): null {
    this.deps.logger.warn('sign-in watch: the sign-ins were not read');
    return null;
  }
}
