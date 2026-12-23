import type { AgentActionResultDto, AgentBackupStartedDto } from './dto/agent-actions.dto';
import {
  BACKUP_CLOUD_READS,
  type BackupActionResponseDto,
  type BackupCloudRead,
  type BackupLocation,
  type BackupOperationKind,
  type BackupOperationStatus,
  type BackupStatusDto,
} from '../admin/dto/admin-backups.dto';
import type {
  MetricStatus,
  RuntimeHealthAlertSettings,
  RuntimeHealthSeriesResponseDto,
} from '../admin/dto/runtime-health.dto';
import type { SystemVersionsResponseDto } from '../admin/dto/system-versions.dto';
import { RUNTIME_HEALTH_TIMEOUT } from '@myclash/types';

/** What stands in for an error text the door does not pass. */
export const WITHHELD_ERROR = 'withheld';

/** Error values the API itself writes as codes, not free text: they may pass. */
const ERROR_CODES: ReadonlySet<string> = new Set([RUNTIME_HEALTH_TIMEOUT]);

/**
 * Replaces every string under a key named `error`, at any depth, with `withheld`, unless it is
 * one of the API's own codes. Runtime health, host facts and certificates carry raw
 * `Error.message` texts there (a Postgres message can quote a row; the ops runner's can be shell
 * output). The field stays, so the agent still sees that a part is down. The log scrub
 * (`scrubForAgent`) does not open them: ruling 870 keeps them withheld, and the logs say why.
 */
export function withoutErrorText<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => withoutErrorText(item)) as T;
  if (value === null || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    out[key] =
      key === 'error' && typeof field === 'string'
        ? ERROR_CODES.has(field)
          ? field
          : WITHHELD_ERROR
        : withoutErrorText(field);
  }
  return out as T;
}

/**
 * What the ops agent may see of the admin reads (the ops agent's design, section 2: no person, and
 * no error text: ruling 870 keeps it withheld; the scrub is for log lines only).
 */
export type AgentVersionsDto = Omit<SystemVersionsResponseDto, 'deploy'> & {
  deploy: Omit<SystemVersionsResponseDto['deploy'], 'deployedBy'>;
  /**
   * The `GIT_COMMIT` compose gave this API container when it was (re)created, or `unknown`.
   * Every other commit here comes from the deploy manifest, which deploy.sh writes BEFORE it
   * builds: only this one says what a deploy put in the container (ruling 908). It is the env
   * value, not the image's: `redeploy.sh api --no-build` gives an old image HEAD's value.
   */
  runningCommit: string;
};

export const COMMIT = /^[0-9a-f]{40}$/u;

/** The commit this API runs (`AgentVersionsDto.runningCommit`), or null when compose gave none. */
export const runningCommitOf = (
  env: Record<string, string | undefined> = process.env,
): string | null => matching(env['GIT_COMMIT'], COMMIT);

export interface AgentBackupStatusDto {
  generatedAt: string;
  cloudConfigured: boolean;
  cloudRead: BackupCloudRead | null;
  lastBackup: {
    timestamp: string;
    status: 'success' | 'failed' | 'unknown';
    finishedAt: string | null;
    code: string | null;
    localAvailable: boolean;
    cloudAvailable: boolean | null;
  } | null;
  runningOperation: {
    id: string;
    kind: BackupOperationKind;
    status: BackupOperationStatus;
    startedAt: string;
    finishedAt: string | null;
    source: BackupLocation | null;
    backupId: string | null;
    code: string | null;
  } | null;
}

/**
 * Leaves out who deployed: the server login (`deploy.sh`'s `SUDO_USER`), in both places. Adds the
 * commit this process runs with (`runningCommit`).
 */
export function maskVersions(
  dto: SystemVersionsResponseDto,
  env: Record<string, string | undefined> = process.env,
): AgentVersionsDto {
  const { deployedBy: _deployedBy, ...deploy } = dto.deploy;
  return {
    generatedAt: dto.generatedAt,
    deploy,
    groups: dto.groups.map((group) => ({
      ...group,
      components: group.components.filter((component) => component.key !== 'deployedBy'),
    })),
    runningCommit: runningCommitOf(env) ?? 'unknown',
  };
}

/** Whether the backup bucket was read, by the runner's own three words; any other is `null`. */
export const cloudReadWord = (value: unknown): BackupCloudRead | null =>
  BACKUP_CLOUD_READS.find((word) => word === value) ?? null;

/**
 * Built field by field: the ops runner's JSON reaches `AdminBackupsService` untyped, so a spread
 * would pass on whatever it adds. The shell's log lines and both error texts stay out.
 */
export function maskBackups(dto: BackupStatusDto): AgentBackupStatusDto {
  const last = dto.lastBackup;
  const op = dto.runningOperation;
  return {
    generatedAt: dto.generatedAt,
    cloudConfigured: dto.cloudConfigured,
    cloudRead: cloudReadWord(dto.cloudRead),
    lastBackup: last
      ? {
          timestamp: last.timestamp,
          status: last.status,
          finishedAt: last.finishedAt ?? null,
          code: last.code ?? null,
          localAvailable: last.localAvailable,
          cloudAvailable: last.cloudAvailable,
        }
      : null,
    runningOperation: op
      ? {
          id: op.id,
          kind: op.kind,
          status: op.status,
          startedAt: op.startedAt,
          finishedAt: op.finishedAt ?? null,
          source: op.source ?? null,
          backupId: op.backupId ?? null,
          code: op.code ?? null,
        }
      : null,
  };
}

/** Each of the container detail's four Docker reads: answered, or failed (its figures `null`). */
export type ContainerDetailRead = 'ok' | 'failed';

export interface AgentContainerDetailDto {
  generatedAt: string | null;
  reads: Record<'stats' | 'networks' | 'restarts' | 'disk', ContainerDetailRead>;
  containers: {
    name: string | null;
    service: string | null;
    networks: { network: string; address: string }[];
    ports: { published: number; target: number; protocol: 'tcp' | 'udp'; loopback: boolean }[];
    cpuPercent: number | null;
    memUsedBytes: number | null;
    memLimitBytes: number | null;
    /** Restarts Docker made under the restart policy since the container was created. */
    restarts: number | null;
    startedAt: string | null;
  }[];
  dockerDisk:
    | {
        type: string | null;
        total: number | null;
        active: number | null;
        sizeBytes: number | null;
        reclaimableBytes: number | null;
      }[]
    | null;
}

const DOCKER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/u;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/u;
const DISK_TYPE = /^[A-Za-z ]{1,30}$/u;

export const asList = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => v !== null && typeof v === 'object')
    : [];
export const matching = (value: unknown, pattern: RegExp): string | null =>
  typeof value === 'string' && pattern.test(value) ? value : null;
export const amount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
export const whole = (value: unknown): number | null =>
  Number.isInteger(value) && (value as number) >= 0 ? (value as number) : null;
const portNumber = (value: unknown): number | null =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535
    ? (value as number)
    : null;

function containerDetailRow(
  row: Record<string, unknown>,
): AgentContainerDetailDto['containers'][number] {
  const networks = asList(row['networks']).flatMap((n) => {
    const network = matching(n['network'], DOCKER_NAME);
    const address = matching(n['address'], IPV4);
    return network && address ? [{ network, address }] : [];
  });
  type Port = AgentContainerDetailDto['containers'][number]['ports'][number];
  const ports = asList(row['ports']).flatMap((p): Port[] => {
    const published = portNumber(p['published']);
    const target = portNumber(p['target']);
    const raw = p['protocol'];
    const protocol = raw === 'tcp' || raw === 'udp' ? raw : null;
    return published && target && protocol
      ? [{ published, target, protocol, loopback: p['loopback'] === true }]
      : [];
  });
  return {
    name: matching(row['name'], DOCKER_NAME),
    service: matching(row['service'], DOCKER_NAME),
    networks,
    ports,
    cpuPercent: amount(row['cpuPercent']),
    memUsedBytes: amount(row['memUsedBytes']),
    memLimitBytes: amount(row['memLimitBytes']),
    restarts: whole(row['restarts']),
    startedAt: matching(row['startedAt'], ISO_TIME),
  };
}

/**
 * The ops runner's container detail (ops dashboard slice 3), built field by field: its JSON
 * arrives untyped (`AdminSystemActionsService.getContainerDetail`), so whatever the runner adds
 * later never passes, and a value of the wrong shape reads `null` or is dropped.
 */
export function maskContainerDetail(answer: Record<string, unknown>): AgentContainerDetailDto {
  const reads = (answer['reads'] ?? {}) as Record<string, unknown>;
  const read = (key: string): ContainerDetailRead => (reads[key] === 'ok' ? 'ok' : 'failed');
  return {
    generatedAt: matching(answer['generatedAt'], ISO_TIME),
    reads: {
      stats: read('stats'),
      networks: read('networks'),
      restarts: read('restarts'),
      disk: read('disk'),
    },
    containers: asList(answer['containers']).map(containerDetailRow),
    dockerDisk: Array.isArray(answer['dockerDisk'])
      ? asList(answer['dockerDisk']).map((d) => ({
          type: matching(d['type'], DISK_TYPE),
          total: whole(d['total']),
          active: whole(d['active']),
          sizeBytes: amount(d['sizeBytes']),
          reclaimableBytes: amount(d['reclaimableBytes']),
        }))
      : null,
  };
}

/** An action's answer on the door (slice 4): built by name, so no shell output or error text passes. */
export function maskActionResult(
  result: { ok?: unknown; exitCode?: unknown; timedOut?: unknown; scheduled?: unknown },
  service: string,
  action: string,
): AgentActionResultDto {
  return {
    ok: result.ok === true,
    service,
    action,
    exitCode: typeof result.exitCode === 'number' ? result.exitCode : null,
    timedOut: result.timedOut === true,
    scheduled: result.scheduled === true,
  };
}

/** The eight numbers of the alert settings the door may pass (ruling 1043). */
const HISTORY_LIMITS = [
  'diskWarnPct',
  'diskCritPct',
  'connWarnPct',
  'connCritPct',
  'redisWarnPct',
  'redisCritPct',
  'queueBacklogWarn',
  'queueBacklogCrit',
] as const;
type HistoryLimit = (typeof HISTORY_LIMITS)[number];
const METRIC_STATUSES: ReadonlySet<string> = new Set([
  'healthy',
  'warning',
  'critical',
  'unavailable',
]);

/** The door's history read (ops dashboard slice 4): the readings by name, and eight limits. */
export interface AgentHealthHistoryDto {
  since: string | null;
  samples: {
    sampledAt: string | null;
    overall: MetricStatus;
    connInUse: number | null;
    connMax: number | null;
    dbSizeBytes: number | null;
    longestQuerySeconds: number | null;
    cacheHitRatio: number | null;
    redisUsedBytes: number | null;
    redisMaxBytes: number | null;
    queueWaiting: number | null;
    queueFailed: number | null;
    diskUsePct: number | null;
  }[];
  limits: Record<HistoryLimit, number | null>;
}

/** Any time Date can read, as ISO in Z form: PostgREST writes `+00:00`, never `Z`. */
export const isoTime = (value: unknown): string | null => {
  const t = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/**
 * The monitor's readings of the last 7 days for the dashboard's History, copied field by field.
 * Of the alert settings only the eight limit numbers pass (ruling 1043): the settings also list
 * who receives the alerts, and those addresses never cross the door.
 */
export function maskHealthHistory(
  series: RuntimeHealthSeriesResponseDto,
  settings: RuntimeHealthAlertSettings,
): AgentHealthHistoryDto {
  const s = settings as unknown as Record<string, unknown>;
  const limits = Object.fromEntries(HISTORY_LIMITS.map((k) => [k, amount(s[k])])) as Record<
    HistoryLimit,
    number | null
  >;
  return {
    since: isoTime(series.since),
    samples: asList(series.samples).map((r) => ({
      sampledAt: isoTime(r['sampledAt']),
      overall: (METRIC_STATUSES.has(r['overall'] as string)
        ? r['overall']
        : 'unavailable') as MetricStatus,
      connInUse: amount(r['connInUse']),
      connMax: amount(r['connMax']),
      dbSizeBytes: amount(r['dbSizeBytes']),
      longestQuerySeconds: amount(r['longestQuerySeconds']),
      cacheHitRatio: amount(r['cacheHitRatio']),
      redisUsedBytes: amount(r['redisUsedBytes']),
      redisMaxBytes: amount(r['redisMaxBytes']),
      queueWaiting: amount(r['queueWaiting']),
      queueFailed: amount(r['queueFailed']),
      diskUsePct: amount(r['diskUsePct']),
    })),
    limits,
  };
}

/** A backup the door started: the operation to watch, never its shell lines or error text. */
export function maskBackupStarted(dto: BackupActionResponseDto): AgentBackupStartedDto {
  const { id, kind, status, startedAt } = dto.operation;
  return { operation: { id, kind, status, startedAt } };
}
