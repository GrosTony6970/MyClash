import { TRAFFIC_STATE_KEY, wasTold } from '../modules/admin/runtime-health/traffic-state';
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
 * minutes wakes the ops agent, once per strain and at most once in 3 hours (`wasTold`). The runner
 * says what a strain is, and leaves out a deploy and a restore. A read that fails wakes nobody and
 * forgets nothing.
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
    const key = new Date(strain.from).toISOString();
    return this.notices.tell((told) => (wasTold(told, strain) ? [] : [key]), now);
  }

  /** The strain that is not over yet, or null: there is none. Why it was not read is never logged. */
  private async strain(): Promise<{ from: number; to: number } | null | 'not-read'> {
    try {
      const answer = (await this.deps.readNow()) as { strain?: Record<string, unknown> | null };
      if (answer.strain === null) return null;
      const [from, to] = [answer.strain?.['from'], answer.strain?.['to']].map((time) =>
        Date.parse(String(time)),
      ) as [number, number];
      return Number.isFinite(from) && Number.isFinite(to) ? { from, to } : 'not-read';
    } catch {
      return 'not-read';
    }
  }
}
