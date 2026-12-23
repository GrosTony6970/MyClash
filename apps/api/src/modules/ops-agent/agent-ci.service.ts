import { Logger } from '@nestjs/common';
import { boundedCall, BoundedCallTimeout } from '../../common/bounded-call';
import {
  GithubError,
  type GithubClient,
  type GithubFailure,
  type GithubRun,
} from '../admin/ci-health/github';
import { COMMIT, matching, runningCommitOf } from './mask';
import { maskJobs, maskRun, type AgentCiDto, type AgentCiJobDto } from './mask-ci';

/** The conclusions that say the commit was checked. A cancelled run checked nothing to its end. */
const VERDICTS = new Set(['success', 'failure', 'timed_out', 'startup_failure']);

const hasVerdict = (run: GithubRun): boolean =>
  run.status === 'completed' && run.conclusion !== null && VERDICTS.has(run.conclusion);
const waitingState = (run: GithubRun): 'running' | 'cancelled' =>
  run.status === 'completed' ? 'cancelled' : 'running';

/**
 * Per half, both read at once. `GithubClient` bounds a request until its answer begins, not to its
 * end, and past 60 s the run calls the whole platform unreachable (`door.mjs`).
 */
const HALF_LIMIT_MS = 25_000;
const bounded = <T>(read: () => Promise<T>): Promise<T> =>
  boundedCall(read, HALF_LIMIT_MS, (ms) => `GitHub was not read in ${ms} ms`);

type JobsOf = (run: GithubRun) => Promise<AgentCiJobDto[]>;

/**
 * The CI runs behind the ops dashboard's CI page (slice 6): facts, no verdict. The run's script
 * judges them with the list of checks of each run's own commit; the API holds only the list it was
 * built with, and the console's card, which judges `main` by it, calls a renamed check "never
 * reported" until the next deploy.
 *
 * A newer push cancels the run of an older commit, so the newest run often says nothing, and the
 * commit production runs may never have been checked to the end: both are said, never guessed.
 */
export class AgentCiService {
  private readonly logger = new Logger(AgentCiService.name);

  constructor(
    private readonly github: GithubClient,
    private readonly branch: string,
    private readonly running: () => string | null = () => runningCommitOf(),
  ) {}

  async read(now: Date = new Date()): Promise<AgentCiDto> {
    const jobsOf = this.jobsOnce();
    const commit = matching(this.running(), COMMIT);
    const failed = { read: 'failed', run: null, jobs: null } as const;
    // The two halves fail apart: a budget that ends half-way leaves the other one readable.
    const [main, production] = await Promise.all([
      bounded(() => this.main(jobsOf)).catch((error: unknown) => ({
        ...failed,
        reason: this.reasonOf(error, 'main'),
        newer: null,
        lastGreen: null,
        lastGreenRead: 'failed' as const,
      })),
      bounded(() => this.production(commit, jobsOf)).catch((error: unknown) => ({
        ...failed,
        reason: this.reasonOf(error, 'production'),
        commit,
        state: 'unknown' as const,
      })),
    ]);
    return { generatedAt: now.toISOString(), main, production };
  }

  private async main(jobsOf: JobsOf): Promise<AgentCiDto['main']> {
    const runs = await this.github.recentRuns(this.branch);
    const at = runs.findIndex(hasVerdict);
    const run = runs[at];
    const newest = runs[0];
    return {
      read: 'ok',
      reason: null,
      run: run ? maskRun(run) : null,
      jobs: run ? await jobsOf(run) : null,
      newer: newest && at !== 0 ? waitingState(newest) : null,
      ...(await this.lastGreen(runs)),
    };
  }

  /** Asked apart when no recent run is green: its failure must not hide that `main` is red. */
  private async lastGreen(
    runs: GithubRun[],
  ): Promise<Pick<AgentCiDto['main'], 'lastGreen' | 'lastGreenRead'>> {
    try {
      const green =
        runs.find((run) => hasVerdict(run) && run.conclusion === 'success') ??
        (await this.github.lastAllGreenRun(this.branch)).data;
      return { lastGreen: green ? maskRun(green) : null, lastGreenRead: 'ok' };
    } catch (error) {
      this.reasonOf(error, 'the last green one');
      return { lastGreen: null, lastGreenRead: 'failed' };
    }
  }

  private async production(
    commit: string | null,
    jobsOf: JobsOf,
  ): Promise<AgentCiDto['production']> {
    const none = { read: 'ok', reason: null, commit, run: null, jobs: null } as const;
    if (!commit) return { ...none, state: 'unknown' };
    const runs = await this.github.runsForCommit(commit);
    const run = runs.find(hasVerdict);
    if (!run) return { ...none, state: runs[0] ? waitingState(runs[0]) : 'none' };
    return { ...none, state: 'checked', run: maskRun(run), jobs: await jobsOf(run) };
  }

  /** One request per run: just after a redeploy, production runs the newest commit of `main`. */
  private jobsOnce(): JobsOf {
    const asked = new Map<number, Promise<AgentCiJobDto[]>>();
    return (run) => {
      const jobs =
        asked.get(run.id) ?? this.github.jobsForRun(run.id).then((reply) => maskJobs(reply.data));
      asked.set(run.id, jobs);
      return jobs;
    };
  }

  private reasonOf(error: unknown, half: string): GithubFailure {
    const late = error instanceof BoundedCallTimeout;
    if (!late && !(error instanceof GithubError)) throw error;
    this.logger.warn(`the CI runs of ${half} are unreadable: ${error.message}`);
    return late ? 'timeout' : error.reason;
  }
}
