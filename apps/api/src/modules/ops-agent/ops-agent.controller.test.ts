import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ALERT_SETTINGS } from '../admin/dto/runtime-health.dto';
import { AdminSystemActionsService } from '../admin/system-actions.service';
import { AgentLogsService } from './agent-logs.service';
import { maskHealthHistory } from './mask';
import { maskBackupHistory } from './mask-backup-history';
import { OpsAgentController } from './ops-agent.controller';

/** Slice 4's doubles: the live-Event read, the system actions, the backup's trigger. */
function actionDoubles(backups: object) {
  const eventsLive = {
    read: vi.fn().mockResolvedValue({ generatedAt: 'g', live: false, events: [] }),
  };
  const systemActions = {
    runComponentAction: vi.fn().mockResolvedValue({
      ok: true,
      service: 'supabase-rest',
      action: 'restart',
      exitCode: 0,
      stdout: 'marker-out',
      stderr: 'marker-err',
    }),
    renewCertificates: vi.fn().mockResolvedValue({ ok: true, scheduled: true, exitCode: null }),
  };
  Object.assign(backups, {
    triggerBackup: vi.fn().mockResolvedValue({
      operation: { id: 'op', kind: 'backup', status: 'running', startedAt: 's', logTail: ['x'] },
    }),
  });
  return { eventsLive, systemActions };
}

function build() {
  const { runtime, host, versions, backups, tls } = readDoubles();
  const { eventsLive, systemActions } = actionDoubles(backups);
  // The real service over a stub runner: the scrub is the service's, so a double would prove
  // nothing about what the agent reads.
  const runner = { body: {} as unknown, urls: [] as string[] };
  const runnerOptions = {
    opsRunnerUrl: 'http://ops-runner:4075',
    opsRunnerSecret: 's',
    fetchImpl: (async (url: unknown) => {
      runner.urls.push(String(url));
      return new Response(JSON.stringify(runner.body));
    }) as unknown as typeof fetch,
  };
  const agentLogs = new AgentLogsService(runnerOptions);
  // The containers read is the system actions' own (ruling 900): the real one, over the same runner.
  const realActions = new AdminSystemActionsService({} as never, runnerOptions);
  Object.assign(systemActions, {
    getContainers: () => realActions.getContainers(),
    getContainerDetail: () => realActions.getContainerDetail(),
  });
  // Ruling 904: a silent run reads when the worker last pinged the outside watcher.
  const traces = { readWatcher: vi.fn().mockResolvedValue({ read: 'not_checked' }) };
  const history = historyDoubles();
  const use = maskedDoubles();
  const controller = new OpsAgentController(
    runtime as never,
    host as never,
    versions as never,
    backups as never,
    tls as never,
    agentLogs,
    eventsLive as never,
    systemActions as never,
    traces as never,
    history.samples as never,
    history.settings as never,
    use.activity as never,
    use.ci as never,
    use.waiting as never,
    use.server as never,
    use.traffic as never,
  );
  const reads = { runtime, host, versions, backups, tls };
  return { controller, runner, eventsLive, systemActions, use, ...reads, ...history };
}

/** Slices 6 to 9: these services mask their own answer, so the controller passes it on as it is. */
function maskedDoubles() {
  return {
    activity: { read: vi.fn().mockResolvedValue({ activePeople: 18 }) },
    ci: { read: vi.fn().mockResolvedValue({ main: { read: 'ok' } }) },
    waiting: { read: vi.fn().mockResolvedValue({ generatedAt: 'now' }) },
    server: { read: vi.fn().mockResolvedValue({ state: { read: 'failed' } }) },
    traffic: { read: vi.fn().mockResolvedValue({ hours: [] }) },
  };
}

/** Slice 4 of the ops dashboard: the history read and the alert settings it takes limits from. */
function historyDoubles() {
  const samples = {
    getSeries: vi.fn().mockResolvedValue({
      since: '2026-12-11T04:15:00.000Z',
      samples: [{ sampledAt: '2026-12-18T04:15:00.000Z', overall: 'healthy', diskUsePct: 79.8 }],
    }),
  };
  const settings = {
    getSettings: vi.fn().mockResolvedValue({
      ...DEFAULT_ALERT_SETTINGS,
      recipientEmails: ['someone@example.test'],
    }),
  };
  return { samples, settings };
}

/** The admin services the door's health reads pass through. */
function readDoubles() {
  const runtime = { collect: vi.fn().mockResolvedValue({ overall: 'ok' }) };
  const host = { collect: vi.fn().mockResolvedValue({ hostname: 'vps' }) };
  const versions = {
    getSystemVersions: vi.fn().mockResolvedValue({
      generatedAt: 'g',
      deploy: {
        kind: 'deploy',
        previousCommit: 'a',
        deployedCommit: 'b',
        deployedAt: 't',
        deployedBy: 'someone',
        backupFile: 'f',
      },
      groups: [],
    }),
  };
  const backups = {
    getHistory: vi.fn().mockResolvedValue({
      historyRead: 'ok',
      history: [{ kind: 'backup', status: 'failed', error: 'marker-error' }],
    }),
    getStatus: vi.fn().mockResolvedValue({
      generatedAt: 'g',
      cloudConfigured: false,
      lastBackup: null,
      runningOperation: {
        id: 'o',
        kind: 'backup',
        status: 'running',
        startedAt: 's',
        logTail: ['x'],
      },
    }),
  };
  const tls = { probeAll: vi.fn().mockResolvedValue({ minDays: 40 }) };
  return { runtime, host, versions, backups, tls };
}

describe('OpsAgentController', () => {
  it('passes runtime health, host facts and certificates through unchanged', async () => {
    const { controller, runtime, host, tls } = build();
    await expect(controller.runtimeHealth()).resolves.toEqual({
      overall: 'ok',
      agentWatcher: { read: 'not_checked' },
    });
    await expect(controller.host()).resolves.toEqual({ hostname: 'vps' });
    await expect(controller.tls()).resolves.toEqual({ minDays: 40 });
    expect(runtime.collect).toHaveBeenCalledTimes(1);
    expect(host.collect).toHaveBeenCalledTimes(1);
    expect(tls.probeAll).toHaveBeenCalledTimes(1);
  });

  it('withholds the error text of runtime health, host facts and certificates', async () => {
    const { controller, runtime, host, tls } = build();
    runtime.collect.mockResolvedValue({ disk: { status: 'unavailable', error: 'marker-1' } });
    host.collect.mockResolvedValue({ hostname: 'vps', error: 'marker-2' });
    tls.probeAll.mockResolvedValue({ hosts: [{ reachable: false, error: 'marker-3' }] });
    const text = JSON.stringify([
      await controller.runtimeHealth(),
      await controller.host(),
      await controller.tls(),
    ]);
    expect(text).not.toContain('marker');
  });

  it('masks versions and backups on the way out', async () => {
    const { controller, versions, backups } = build();
    const v = await controller.versions();
    const b = await controller.backups();
    expect(versions.getSystemVersions).toHaveBeenCalledTimes(1);
    expect(backups.getStatus).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(v)).not.toContain('someone');
    expect(JSON.stringify(b)).not.toContain('logTail');
  });

  it('versions carries the commit the API process runs with (ruling 908)', async () => {
    const commit = 'fedcba9876543210fedcba9876543210fedcba98';
    vi.stubEnv('GIT_COMMIT', commit);
    try {
      const { controller } = build();
      expect((await controller.versions()).runningCommit).toBe(commit);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // Slice 4: each action is the key's own account's, in the audit row the service writes.
  it('a container action goes out under the key account, by its UI key, masked', async () => {
    const { controller, systemActions } = build();
    const answer = await controller.containerAction(
      { service: 'supabase-rest', action: 'restart' },
      'agent-user',
    );
    expect(systemActions.runComponentAction).toHaveBeenCalledWith(
      'postgrest',
      'restart',
      'agent-user',
    );
    expect(Object.keys(answer).sort()).toEqual(
      ['action', 'exitCode', 'ok', 'scheduled', 'service', 'timedOut'].sort(),
    );
  });

  it('a backup and a renewal go out under the key account, masked', async () => {
    const { controller, systemActions, backups } = build();
    const started = await controller.runBackup('agent-user');
    expect(
      (backups as unknown as { triggerBackup: ReturnType<typeof vi.fn> }).triggerBackup,
    ).toHaveBeenCalledWith('agent-user');
    expect(JSON.stringify(started)).not.toContain('logTail');
    const renewed = await controller.renewCertificates('agent-user');
    expect(systemActions.renewCertificates).toHaveBeenCalledWith('agent-user');
    expect(renewed).toMatchObject({ service: 'traefik', action: 'renew-certs', scheduled: true });
  });

  it('the backup history goes out masked: no error text', async () => {
    const { controller, backups } = build();
    const answer = await controller.backupHistory();
    expect(answer).toEqual(maskBackupHistory(await backups.getHistory()));
    expect(answer.history[0]).toMatchObject({ kind: 'backup', status: 'failed' });
    expect(JSON.stringify(answer)).not.toContain('marker-error');
  });

  it('the use figures, the CI runs and what waits go out as their services masked them, read now', async () => {
    const { controller, use } = build();
    await expect(controller.activity()).resolves.toEqual({ activePeople: 18 });
    await expect(controller.ci()).resolves.toEqual({ main: { read: 'ok' } });
    await expect(controller.waiting()).resolves.toEqual({ generatedAt: 'now' });
    await expect(controller.server()).resolves.toEqual({ state: { read: 'failed' } });
    await expect(controller.traffic()).resolves.toEqual({ hours: [] });
    for (const { read } of Object.values(use)) expect(read.mock.calls).toEqual([[]]);
  });

  it('health history reads the 7 days the table keeps, masked, with no recipient', async () => {
    const { controller, samples, settings } = build();
    const answer = await controller.healthHistory();
    expect(samples.getSeries).toHaveBeenCalledWith(168);
    expect(answer).toEqual(
      maskHealthHistory(
        await samples.getSeries.mock.results[0]!.value,
        await settings.getSettings.mock.results[0]!.value,
      ),
    );
    expect(answer.samples[0]).toMatchObject({ diskUsePct: 79.8, connMax: null });
    expect(JSON.stringify(answer)).not.toContain('someone@example.test');
  });

  it('answers the live-Event read of its service as it is', async () => {
    const { controller, eventsLive } = build();
    expect(await controller.eventsLive()).toEqual({ generatedAt: 'g', live: false, events: [] });
    expect(eventsLive.read).toHaveBeenCalledTimes(1);
  });

  it("copies the runner's container detail field by field: an environment never passes", async () => {
    const { controller, runner } = build();
    runner.body = {
      generatedAt: '2026-12-15T21:00:00.000Z',
      reads: { stats: 'ok', networks: 'ok', restarts: 'ok', disk: 'failed' },
      containers: [
        {
          name: 'myclash-api',
          service: 'api',
          networks: [{ network: 'myclash', address: '172.18.0.5' }],
          ports: [],
          cpuPercent: 0.5,
          memUsedBytes: 100,
          memLimitBytes: 200,
          restarts: 1,
          startedAt: '2026-12-15T02:00:00Z',
          Config: { Env: ['OPS_RUNNER_SECRET=marker-secret'] },
        },
      ],
      dockerDisk: null,
    };
    // The runner's route, waited on past its own 25 s (infra:review holds the order).
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const detail = await controller.containerDetail();
    expect(runner.urls).toEqual(['http://ops-runner:4075/container-detail']);
    expect(timeout).toHaveBeenCalledWith(35_000);
    timeout.mockRestore();
    expect(JSON.stringify(detail)).not.toContain('marker');
    expect(detail.containers).toEqual([
      {
        name: 'myclash-api',
        service: 'api',
        networks: [{ network: 'myclash', address: '172.18.0.5' }],
        ports: [],
        cpuPercent: 0.5,
        memUsedBytes: 100,
        memLimitBytes: 200,
        restarts: 1,
        startedAt: '2026-12-15T02:00:00Z',
      },
    ]);
    expect(detail.reads.disk).toBe('failed');
  });

  it("passes no person's address, phone or full IP in the container reads", async () => {
    const { controller, runner } = build();
    runner.body = {
      generatedAt: 'g',
      containers: [{ name: 'myclash-api', service: 'api', state: 'running', Labels: 'marker-x' }],
    };
    const containers = await controller.containers();
    runner.body = {
      generatedAt: 'g',
      lines: ['to marker@example.com, call 06 12 34 56 78, from 203.0.113.77'],
      truncated: false,
    };
    const log = await controller.log({ service: 'api' }, { lines: 10, errors: false });

    const text = JSON.stringify([containers, log]);
    expect(text).not.toMatch(/marker|06 12 34|203\.0\.113\.77/);
    expect(log.lines).toEqual(['to [redacted-email], call [redacted-phone], from 203.0.x.x']);
  });
});
