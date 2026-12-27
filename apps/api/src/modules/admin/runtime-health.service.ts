// runtime-health.service.ts
import { Injectable } from '@nestjs/common';
import { RUNTIME_HEALTH_TIMEOUT } from '@myclash/types';
import { BoundedCallTimeout } from '../../common/bounded-call';
import { isFailedRead } from '../../common/database-failed';
import type { RuntimeHealthAlertSettingsService } from './runtime-health-alert-settings.service';
import { DEFAULT_ALERT_SETTINGS } from './dto/runtime-health.dto';
import type {
  ContainersMetric,
  DbMetric,
  DiskMetric,
  MetricStatus,
  PhotoStorageMetric,
  QueueMetric,
  RedisMetric,
  RuntimeHealthAlertSettings,
  RuntimeHealthResponseDto,
} from './dto/runtime-health.dto';
import type { ContainersReading } from './runtime-health/containers-collector';
import type { PhotoStorageReading } from './runtime-health/photo-storage-collector';
import type { QueueRow } from './runtime-health/queue-collector';
import { deriveStatus, worstStatus } from './runtime-health/status';

interface Collectors {
  collectDb: () => Promise<{
    maxConnections: number;
    connectionsByState: { active: number; idle: number; idleInTransaction: number; total: number };
    longestQuerySeconds: number;
    databaseSizeBytes: number;
    cacheHitRatio: number;
    uptimeSeconds: number;
  }>;
  collectRedis: () => Promise<{
    usedMemoryBytes: number;
    maxMemoryBytes: number;
    keys: number;
    connectedClients: number;
  }>;
  collectQueues: () => Promise<{ totalWaiting: number; totalFailed: number; queues: QueueRow[] }>;
  collectDisk: () => Promise<{
    mountpoint: string;
    sizeBytes: number;
    usedBytes: number;
    availBytes: number;
    usePercent: number;
  }>;
  collectPhotoStorage: () => Promise<PhotoStorageReading>;
  collectContainers: () => Promise<ContainersReading>;
}

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : 'collector failed';
}

/**
 * A Redis-backed tile's error: the code `timeout` when Redis did not answer within its bound
 * (ruling 842; a code, not prose: the card translates it), the raw message otherwise. Only the
 * Redis and queue tiles use it: the photo probe's own timeout stays its prose.
 */
function redisErrorText(reason: unknown): string {
  return reason instanceof BoundedCallTimeout ? RUNTIME_HEALTH_TIMEOUT : errorText(reason);
}

/** A metric that is not configured here is left out of `overall`; any other status counts. */
function configuredStatus(metric: { status: MetricStatus | 'not_configured' }): MetricStatus[] {
  return metric.status === 'not_configured' ? [] : [metric.status];
}

@Injectable()
export class AdminRuntimeHealthService {
  constructor(
    private readonly settingsService: RuntimeHealthAlertSettingsService,
    private readonly collectors: Collectors,
  ) {}

  /** `given`: the monitor's own reading of the settings, so one tick judges and emails by one set. */
  async collect(given?: RuntimeHealthAlertSettings): Promise<RuntimeHealthResponseDto> {
    const settings = given ?? (await this.limits());
    const [db, redis, queues, disk, photos, containerRows] = await Promise.allSettled([
      this.collectors.collectDb(),
      this.collectors.collectRedis(),
      this.collectors.collectQueues(),
      this.collectors.collectDisk(),
      this.collectors.collectPhotoStorage(),
      this.collectors.collectContainers(),
    ]);

    const database = this.mapDb(db, settings);
    const redisMetric = this.mapRedis(redis, settings);
    const queueMetric = this.mapQueues(queues, settings);
    const diskMetric = this.mapDisk(disk, settings);
    const photoStorage = this.mapPhotoStorage(photos);
    const containers = this.mapContainers(containerRows);

    return {
      checkedAt: new Date().toISOString(),
      overall: worstStatus(
        database.status,
        redisMetric.status,
        queueMetric.status,
        diskMetric.status,
        ...configuredStatus(photoStorage),
        ...configuredStatus(containers),
      ),
      database,
      redis: redisMetric,
      queues: queueMetric,
      disk: diskMetric,
      photoStorage,
      containers,
    };
  }

  /**
   * The limits the tiles are judged by. With the database out of reach they are the default ones: the
   * page that says the database does not answer must still load. The failed read is in the log.
   */
  private async limits(): Promise<RuntimeHealthAlertSettings> {
    try {
      return await this.settingsService.getSettings();
    } catch (err) {
      if (!isFailedRead(err)) throw err;
      return { ...DEFAULT_ALERT_SETTINGS };
    }
  }

  private mapPhotoStorage(r: PromiseSettledResult<PhotoStorageReading>): PhotoStorageMetric {
    if (r.status === 'rejected') return { status: 'unavailable', error: errorText(r.reason) };
    if (!r.value.configured) return { status: 'not_configured' };
    return { status: 'healthy', bucket: r.value.bucket, latencyMs: r.value.latencyMs };
  }

  /** A crashed, unhealthy or missing container is critical (ruling 900). */
  private mapContainers(r: PromiseSettledResult<ContainersReading>): ContainersMetric {
    if (r.status === 'rejected') return { status: 'unavailable', error: errorText(r.reason) };
    if (!r.value.configured) return { status: 'not_configured' };
    const { running, total, problems } = r.value;
    return { status: problems.length > 0 ? 'critical' : 'healthy', running, total, problems };
  }

  private mapDb(
    r: PromiseSettledResult<Awaited<ReturnType<Collectors['collectDb']>>>,
    s: RuntimeHealthAlertSettings,
  ): DbMetric {
    if (r.status === 'rejected') return { status: 'unavailable', error: errorText(r.reason) };
    const v = r.value;
    const pct = (v.connectionsByState.total / v.maxConnections) * 100;
    return {
      status: deriveStatus(pct, s.connWarnPct, s.connCritPct),
      connections: {
        inUse: v.connectionsByState.total,
        max: v.maxConnections,
        headroom: v.maxConnections - v.connectionsByState.total,
        byState: {
          active: v.connectionsByState.active,
          idle: v.connectionsByState.idle,
          idleInTransaction: v.connectionsByState.idleInTransaction,
        },
      },
      databaseSizeBytes: v.databaseSizeBytes,
      longestQuerySeconds: v.longestQuerySeconds,
      cacheHitRatio: v.cacheHitRatio,
      uptimeSeconds: v.uptimeSeconds,
    };
  }

  private mapRedis(
    r: PromiseSettledResult<Awaited<ReturnType<Collectors['collectRedis']>>>,
    s: RuntimeHealthAlertSettings,
  ): RedisMetric {
    if (r.status === 'rejected') return { status: 'unavailable', error: redisErrorText(r.reason) };
    const v = r.value;
    // maxmemory 0 = unlimited → no memory-pressure signal.
    const pct = v.maxMemoryBytes > 0 ? (v.usedMemoryBytes / v.maxMemoryBytes) * 100 : 0;
    return {
      status: deriveStatus(pct, s.redisWarnPct, s.redisCritPct),
      usedMemoryBytes: v.usedMemoryBytes,
      maxMemoryBytes: v.maxMemoryBytes,
      keys: v.keys,
      connectedClients: v.connectedClients,
    };
  }

  private mapQueues(
    r: PromiseSettledResult<Awaited<ReturnType<Collectors['collectQueues']>>>,
    s: RuntimeHealthAlertSettings,
  ): QueueMetric {
    if (r.status === 'rejected') return { status: 'unavailable', error: redisErrorText(r.reason) };
    const v = r.value;
    const backlogStatus = deriveStatus(v.totalWaiting, s.queueBacklogWarn, s.queueBacklogCrit);
    // Any failed job is at least a warning, independent of backlog size. A queue nobody works is
    // critical (ruling 830); one whose consumers could not be read is a warning.
    // worstStatus() returns the 4-value MetricStatus (incl. 'unavailable'), but every input here
    // is 3-value, so the result is safely narrowable to QueueMetricOk['status'].
    const status = worstStatus(
      backlogStatus,
      v.totalFailed > 0 ? 'warning' : 'healthy',
      v.queues.some((q) => q.reason === 'no_consumer') ? 'critical' : 'healthy',
      v.queues.some((q) => q.reason === 'consumers_unreadable') ? 'warning' : 'healthy',
    ) as 'healthy' | 'warning' | 'critical';
    return { status, totalWaiting: v.totalWaiting, totalFailed: v.totalFailed, queues: v.queues };
  }

  private mapDisk(
    r: PromiseSettledResult<Awaited<ReturnType<Collectors['collectDisk']>>>,
    s: RuntimeHealthAlertSettings,
  ): DiskMetric {
    if (r.status === 'rejected') return { status: 'unavailable', error: errorText(r.reason) };
    const v = r.value;
    return {
      status: deriveStatus(v.usePercent, s.diskWarnPct, s.diskCritPct),
      mountpoint: v.mountpoint,
      sizeBytes: v.sizeBytes,
      usedBytes: v.usedBytes,
      availBytes: v.availBytes,
      usePercent: v.usePercent,
    };
  }
}
