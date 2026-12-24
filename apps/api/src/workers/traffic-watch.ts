import { TRAFFIC_STATE_KEY, isQuiet, wasTold } from '../modules/admin/runtime-health/traffic-state';
import { WakeNoticeBook, type NoticeOutcome, type WakeNoticesDeps } from './wake-notices';

/** What the run is told. No figure: the run reads them through the door. */
export const TRAFFIC_WAKE_TEXT = 'alert traffic';

export type TrafficOutcome = 'off' | 'not-read' | NoticeOutcome;

export interface TrafficWatchDeps extends WakeNoticesDeps {
  /** The ops runner's `GET /traffic/now`. */
  readNow: () => Promise<unknown>;
}

/**
 * The 5-minute look at whether the server copes (rulings 1635, 1639, 1640): a strain that lasted 10
 * minutes wakes the ops agent, once per strain (`wasTold`) and at most once in 3 hours (`isQuiet`): one
 * that was kept silent is in the next daily email. The runner says what a strain is, and leaves out a
 * deploy and a restore. A read that fails wakes nobody and forgets nothing.
 */
export class TrafficWatch {
  private readonly notices: WakeNoticeBook;

  constructor(private readonly deps: TrafficWatchDeps) {
    this.notices = new WakeNoticeBook(deps, {
      stateKey: TRAFFIC_STATE_KEY,
      text: TRAFFIC_WAKE_TEXT,
      name: 'traffic watch',
    });
  }

  /** Never throws: the health check of the same tick runs whatever happens here. */
  async tick(now: number): Promise<TrafficOutcome> {
    if (this.deps.wake.config !== 'configured') return 'off';
    const strain = await this.strain();
    if (strain === 'not-read') {
      this.deps.logger.warn('traffic watch: the load of the server was not read');
      return 'not-read';
    }
    if (!strain) return 'nothing';
    return this.notices.tell(
      (told) => (wasTold(told, strain) || isQuiet(told, now) ? [] : [strain]),
      now,
    );
  }

  /** When the strain that is not over yet began (ISO), or null: there is none. A fault is never quoted. */
  private async strain(): Promise<string | null> {
    try {
      const answer = (await this.deps.readNow()) as { strain?: Record<string, unknown> | null };
      if (answer.strain === null) return null;
      const from = Date.parse(String(answer.strain?.['from']));
      return Number.isFinite(from) ? new Date(from).toISOString() : 'not-read';
    } catch {
      return 'not-read';
    }
  }
}
