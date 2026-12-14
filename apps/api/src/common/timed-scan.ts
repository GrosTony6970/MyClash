import type { Logger } from '@nestjs/common';

export interface TimedScanOptions {
  /** Names the scan in its log lines: "<name> scan every 60 s". */
  name: string;
  everyMs: number;
  /** How long a stop waits for the scan in flight, counted from the stop. */
  stopWaitMs?: number;
  logger: Pick<Logger, 'log' | 'warn'>;
}

/** The longest a stop waits for the scan in flight, counted from the stop. */
export const SCAN_STOP_WAIT_MS = 30_000;

/**
 * A scan the worker runs on a timer. The service that owns it calls `stop()` in `onModuleDestroy`
 * and awaits `settled()` in `beforeApplicationShutdown`.
 */
export class TimedScan {
  private timer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<unknown> | null = null;
  private startedAt = 0;
  private closing = false;
  private stopBy = 0;

  constructor(
    private readonly options: TimedScanOptions,
    private readonly run: () => Promise<unknown>,
  ) {}

  /**
   * The worker process alone calls it (workers/worker-role.ts, ruling 809): every process that
   * builds the module used to start its own timer, so the api and the worker both scanned and both
   * wrote.
   */
  start(): void {
    this.timer = setInterval(() => this.tick(), this.options.everyMs);
    this.options.logger.log(
      `${this.options.name} scan every ${Math.round(this.options.everyMs / 1000)} s`,
    );
  }

  /** The module is closing: the scan in flight ends before its next write. */
  stopping(): boolean {
    return this.closing;
  }

  /**
   * One scan at a time (ruling 831): the first scan after a deploy can handle a backlog for longer
   * than the tick, and a second scan beside it would read and write the same rows. The promise kept
   * is the caught one: a failed scan is a warning, never a rejection, so whoever waits for it cannot
   * fail. A skipped tick says so: a scan held by a call that does not answer (fetch gives up after
   * ~300 s) must not hide.
   */
  private tick(): void {
    const { name, logger } = this.options;
    if (this.inFlight) {
      const seconds = Math.round((Date.now() - this.startedAt) / 1000);
      logger.warn(`${name} scan still running after ${seconds} s: this tick is skipped`);
      return;
    }
    this.startedAt = Date.now();
    this.inFlight = this.run()
      .catch((err: unknown) => {
        logger.warn(`${name} scan failed: ${err instanceof Error ? err.message : err}`);
      })
      .finally(() => {
        this.inFlight = null;
      });
  }

  /**
   * A stop: no new scan, and the scan in flight ends at its next write (`stopping`). It does not
   * wait here: Nest destroys modules one at a time, the global BullModule last, and a wait here
   * would hold every queue Worker open, taking new jobs. The wait is `settled`, which Nest runs
   * after every module is destroyed, the Workers' drain included.
   */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.closing = true;
    this.stopBy = Date.now() + (this.options.stopWaitMs ?? SCAN_STOP_WAIT_MS);
  }

  /**
   * Waits for the scan in flight (ruling 831), at most until `stopWaitMs` after the stop began: it
   * ends after the write in progress, and one write has no time limit of its own. So the stop costs
   * the longer of the Workers' drain and this wait, never their sum.
   */
  async settled(): Promise<void> {
    if (!this.inFlight) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<'deadline'>((done) => {
      timer = setTimeout(() => done('deadline'), Math.max(0, this.stopBy - Date.now()));
    });
    const ended = await Promise.race([this.inFlight, deadline]);
    clearTimeout(timer);
    if (ended === 'deadline') {
      const seconds = Math.round((this.options.stopWaitMs ?? SCAN_STOP_WAIT_MS) / 1000);
      this.options.logger.warn(
        `${this.options.name} scan still running ${seconds} s after the stop: the stop goes on`,
      );
    }
  }
}
