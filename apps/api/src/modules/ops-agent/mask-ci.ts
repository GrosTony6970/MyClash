import type { GithubFailure, GithubJob, GithubRun } from '../admin/ci-health/github';
import { COMMIT, isoTime, matching } from './mask';

export interface AgentCiRunDto {
  sha: string | null;
  conclusion: string | null;
  startedAt: string | null;
  endedAt: string | null;
  url: string | null;
}
export interface AgentCiJobDto {
  name: string;
  conclusion: string | null;
  steps: { name: string; conclusion: string | null }[];
}
interface AgentCiHalfDto {
  read: 'ok' | 'failed';
  /** Why GitHub gave no answer, in one word. */
  reason: GithubFailure | null;
  /** The newest run that ended in success or failure. */
  run: AgentCiRunDto | null;
  jobs: AgentCiJobDto[] | null;
}

/** The CI runs of `main` and of the commit production runs (ops dashboard slice 6): no verdict. */
export interface AgentCiDto {
  generatedAt: string;
  main: AgentCiHalfDto & {
    /** What the newest run says when it is newer than `run`: nothing yet, and why. */
    newer: 'running' | 'cancelled' | null;
    lastGreen: AgentCiRunDto | null;
    /** `failed`: there may be a green run, and GitHub did not say. */
    lastGreenRead: 'ok' | 'failed';
  };
  production: AgentCiHalfDto & {
    commit: string | null;
    /** `checked` has a run; the others say why there is none. */
    state: 'checked' | 'cancelled' | 'running' | 'none' | 'unknown';
  };
}

const RUN_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+$/u;
/** GitHub's own words: `success`, `timed_out`. */
const CONCLUSION = /^[a-z_]{1,32}$/u;

export const maskRun = (run: GithubRun): AgentCiRunDto => ({
  sha: matching(run.sha, COMMIT),
  conclusion: matching(run.conclusion, CONCLUSION),
  startedAt: isoTime(run.createdAt),
  endedAt: isoTime(run.updatedAt),
  url: matching(run.url, RUN_URL),
});

/** The names are the workflow's own (`ci.yml`), public with the repo. */
export const maskJobs = (jobs: GithubJob[]): AgentCiJobDto[] =>
  jobs.map((job) => ({
    name: job.name,
    conclusion: matching(job.conclusion, CONCLUSION),
    steps: job.steps.map((step) => ({
      name: step.name,
      conclusion: matching(step.conclusion, CONCLUSION),
    })),
  }));
