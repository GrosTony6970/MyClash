import { describe, expect, it, vi } from 'vitest';
import { GithubClient } from '../admin/ci-health/github';
import { AgentCiService } from './agent-ci.service';

// Ops dashboard slice 6: the CI runs of `main` and of the commit production runs, as facts. The real
// GithubClient over a stub fetch: which addresses it asks for is half of what is tested.

const NOW = new Date('2026-12-23T05:05:00.000Z');
const REPO = 'owner/repo';
const PRODUCTION = 'b'.repeat(40);
const sha = (n: number) => String(n).repeat(40).slice(0, 40);

interface RunOptions {
  status?: string;
  conclusion?: string | null;
  head?: string;
  url?: string;
}
/** A run as GitHub writes it. The field `actor` stands for all it says that must not pass. */
const run = (
  id: number,
  { status = 'completed', conclusion = 'success', head, url }: RunOptions = {},
) => ({
  id,
  run_number: id,
  head_sha: head ?? sha(id),
  status,
  conclusion: status === 'completed' ? conclusion : null,
  created_at: `2026-12-23T0${id % 10}:00:00Z`,
  updated_at: `2026-12-23T0${id % 10}:26:00Z`,
  html_url: url ?? `https://github.com/${REPO}/actions/runs/${id}`,
  actor: { login: 'marker-actor' },
});
const job = (name: string, conclusion = 'success') => ({
  name,
  conclusion,
  runner_name: 'marker-runner',
  steps: [{ name: 'Lint all workspaces', conclusion, number: 3 }],
});

type Answers = Record<string, object | number | 'timeout' | 'down'>;

/** GitHub, by the first key found in the address asked for. */
function github(answers: Answers) {
  const asked: string[] = [];
  const fetchImpl = async (url: string, init: { signal: AbortSignal }) => {
    asked.push(url.replace(`https://api.github.com/repos/${REPO}/actions/`, ''));
    const key = Object.keys(answers).find((part) => url.includes(part));
    const answer = key === undefined ? { workflow_runs: [] } : answers[key];
    if (answer === 'down') throw new TypeError('marker-network');
    if (answer === 'timeout') {
      throw Object.assign(new Error('marker-abort'), { name: 'AbortError', signal: init.signal });
    }
    if (typeof answer === 'number') {
      const left = answer === 403 ? '0' : '42';
      return new Response('marker-body', {
        status: answer,
        headers: { 'x-ratelimit-remaining': left },
      });
    }
    return new Response(JSON.stringify(answer));
  };
  return { asked, client: new GithubClient(REPO, null, fetchImpl as unknown as typeof fetch) };
}

const MAIN_RUNS = 'branch=main&event=push&per_page=30';
const LAST_GREEN = 'status=success';
const OWN_RUNS = `head_sha=${PRODUCTION}`;

const read = async (answers: Answers, commit: string | null = PRODUCTION) => {
  const { asked, client } = github(answers);
  const answer = await new AgentCiService(client, 'main', () => commit).read(NOW);
  return { asked, answer };
};
const jobsOf = (...names: string[]) => ({
  total_count: names.length,
  jobs: names.map((n) => job(n)),
});

describe('AgentCiService: main', () => {
  it('gives the newest run that ended, its jobs, and nothing GitHub says besides', async () => {
    const { asked, answer } = await read({
      [MAIN_RUNS]: { workflow_runs: [run(7), run(6)] },
      'runs/7/jobs': jobsOf('Lint'),
    });
    expect(answer.generatedAt).toBe('2026-12-23T05:05:00.000Z');
    const seven = {
      sha: sha(7),
      conclusion: 'success',
      startedAt: '2026-12-23T07:00:00.000Z',
      endedAt: '2026-12-23T07:26:00.000Z',
      url: `https://github.com/${REPO}/actions/runs/7`,
    };
    expect(answer.main).toEqual({
      read: 'ok',
      reason: null,
      run: seven,
      jobs: [
        {
          name: 'Lint',
          conclusion: 'success',
          steps: [{ name: 'Lint all workspaces', conclusion: 'success' }],
        },
      ],
      newer: null,
      lastGreen: seven,
      lastGreenRead: 'ok',
    });
    expect(JSON.stringify(answer)).not.toContain('marker');
    expect(asked).toContain(`workflows/ci.yml/runs?${MAIN_RUNS}`);
  });

  it.each([
    ['running', { status: 'in_progress' }],
    ['running', { status: 'queued' }],
    ['cancelled', { conclusion: 'cancelled' }],
  ])('passes over newer runs that say nothing yet (%s)', async (newer, options) => {
    const { answer } = await read({
      [MAIN_RUNS]: {
        workflow_runs: [
          run(9, options),
          run(8, { conclusion: 'cancelled' }),
          run(7, { conclusion: 'failure' }),
          run(6),
        ],
      },
      'runs/7/jobs': jobsOf('Lint'),
    });
    expect(answer.main.run).toMatchObject({ sha: sha(7), conclusion: 'failure' });
    expect(answer.main.newer).toBe(newer);
    // The last green one is in the same list: GitHub is not asked again.
    expect(answer.main.lastGreen).toMatchObject({ sha: sha(6) });
  });

  it.each(['failure', 'timed_out', 'startup_failure'])('%s is a verdict', async (conclusion) => {
    const { answer } = await read({
      [MAIN_RUNS]: { workflow_runs: [run(7, { conclusion }), run(6)] },
      'runs/7/jobs': jobsOf('Lint'),
    });
    expect(answer.main.run).toMatchObject({ sha: sha(7), conclusion });
  });

  it('asks for the last green run when the recent ones hold none', async () => {
    const { answer, asked } = await read({
      [LAST_GREEN]: { workflow_runs: [run(2)] },
      [MAIN_RUNS]: { workflow_runs: [run(7, { conclusion: 'failure' })] },
      'runs/7/jobs': jobsOf('Lint'),
    });
    expect(answer.main.lastGreen).toMatchObject({ sha: sha(2) });
    expect(asked.filter((url) => url.includes(LAST_GREEN))).toHaveLength(1);
  });

  it('says so when no run has ended', async () => {
    const { answer } = await read({
      [MAIN_RUNS]: { workflow_runs: [run(9, { status: 'in_progress' })] },
    });
    expect(answer.main).toMatchObject({
      read: 'ok',
      run: null,
      jobs: null,
      newer: 'running',
      lastGreen: null,
      lastGreenRead: 'ok',
    });
  });

  it('keeps a red main when only the last green run cannot be read', async () => {
    const { answer } = await read({
      [LAST_GREEN]: 403,
      [MAIN_RUNS]: { workflow_runs: [run(7, { conclusion: 'failure' })] },
      'runs/7/jobs': jobsOf('Lint'),
    });
    expect(answer.main).toMatchObject({
      read: 'ok',
      run: { conclusion: 'failure' },
      lastGreen: null,
      lastGreenRead: 'failed',
    });
  });

  it('keeps no address that is not a run on GitHub', async () => {
    const { answer } = await read({
      [MAIN_RUNS]: { workflow_runs: [run(7, { url: 'https://example.test/actions/runs/7' })] },
      'runs/7/jobs': jobsOf('Lint'),
    });
    expect(answer.main.run?.url).toBeNull();
  });
});

describe('AgentCiService: the commit production runs', () => {
  const main = { [MAIN_RUNS]: { workflow_runs: [run(7)] }, 'runs/7/jobs': jobsOf('Lint') };

  it('gives its own newest run that ended, with its jobs', async () => {
    const { answer } = await read({
      ...main,
      [OWN_RUNS]: {
        workflow_runs: [
          run(5, { head: PRODUCTION, conclusion: 'cancelled' }),
          run(4, { head: PRODUCTION, conclusion: 'failure' }),
        ],
      },
      'runs/4/jobs': jobsOf('Trivy'),
    });
    expect(answer.production).toMatchObject({
      read: 'ok',
      commit: PRODUCTION,
      state: 'checked',
      run: { conclusion: 'failure' },
      jobs: [{ name: 'Trivy' }],
    });
  });

  it.each([
    ['cancelled', [run(5, { head: PRODUCTION, conclusion: 'cancelled' })]],
    ['running', [run(5, { head: PRODUCTION, status: 'in_progress' })]],
    ['none', []],
  ])('says %s when no run of it ended, never that it was checked', async (state, runs) => {
    const { answer } = await read({ ...main, [OWN_RUNS]: { workflow_runs: runs } });
    expect(answer.production).toMatchObject({ read: 'ok', state, run: null, jobs: null });
  });

  it.each([null, 'unknown', 'b'.repeat(39)])(
    'asks nothing for a commit it does not know (%s)',
    async (commit) => {
      const { answer, asked } = await read(main, commit);
      expect(answer.production).toMatchObject({ read: 'ok', state: 'unknown', commit: null });
      expect(asked.some((url) => url.includes('head_sha'))).toBe(false);
    },
  );

  it('asks once for the jobs when production runs the newest commit of main', async () => {
    const { asked, answer } = await read({
      ...main,
      [OWN_RUNS]: { workflow_runs: [run(7)] },
    });
    expect(asked.filter((url) => url.includes('/jobs'))).toHaveLength(1);
    expect(answer.production.jobs).toEqual(answer.main.jobs);
  });
});

describe('AgentCiService: GitHub does not answer', () => {
  it.each([
    ['timeout', 'timeout' as const],
    ['unreachable', 'down' as const],
    ['rate_limited', 403],
    ['rate_limited', 429],
    ['refused', 500],
    ['refused', 404],
  ])('%s is one word, with none of its text', async (reason, failure) => {
    const { answer } = await read({ 'api.github.com': failure });
    const failed = { read: 'failed', reason, run: null, jobs: null };
    expect(answer.main).toEqual({
      ...failed,
      newer: null,
      lastGreen: null,
      lastGreenRead: 'failed',
    });
    expect(answer.production).toEqual({ ...failed, commit: PRODUCTION, state: 'unknown' });
    expect(JSON.stringify(answer)).not.toContain('marker');
  });

  it('gives up on each half at 25 s, though an answer that began has no bound of its own', async () => {
    vi.useFakeTimers();
    try {
      const never = { json: () => new Promise(() => undefined), ok: true, headers: new Headers() };
      const client = new GithubClient(REPO, null, (async () => never) as unknown as typeof fetch);
      const answer = new AgentCiService(client, 'main', () => PRODUCTION).read(NOW);
      await vi.advanceTimersByTimeAsync(24_999);
      await expect(Promise.race([answer, Promise.resolve('waiting')])).resolves.toBe('waiting');
      await vi.advanceTimersByTimeAsync(1);
      const { main, production } = await answer;
      expect([main.reason, production.reason]).toEqual(['timeout', 'timeout']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps main when only the read of production fails, and the other way round', async () => {
    const good = { [MAIN_RUNS]: { workflow_runs: [run(7)] }, 'runs/7/jobs': jobsOf('Lint') };
    const own = {
      [OWN_RUNS]: { workflow_runs: [run(4, { head: PRODUCTION })] },
      'runs/4/jobs': jobsOf('Lint'),
    };
    const first = await read({ ...good, [OWN_RUNS]: 403 });
    expect([first.answer.main.read, first.answer.production.read]).toEqual(['ok', 'failed']);
    const second = await read({ ...own, [MAIN_RUNS]: 500 });
    expect([second.answer.main.read, second.answer.production.read]).toEqual(['failed', 'ok']);
  });
});
