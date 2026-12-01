import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  FEATURE_FLAG_REGISTRY,
  isKnownFlagKey,
  type KnownFeatureFlagKey,
  type MaintenanceBannerPayload,
  type MaintenanceBannerSeverity,
  type PublicFeatureFlagsSnapshot,
  simulatedNowMs,
  TIME_SIMULATION_MODES,
  type TimeSimulationMode,
  type TimeSimulationPayload,
} from '@myclash/feature-flags';
import { SupabaseService } from '../supabase/supabase.service';
import { insertAuditLog } from '../../common/audit-log';
import type { UpsertFeatureFlagDto } from './dto/admin-feature-flags.dto';
import { databaseFailed } from '../../common/database-failed';

interface StoredFlag {
  key: string;
  description: string | null;
  enabled: boolean;
  payload_json: Record<string, unknown> | null;
  updated_at: string;
  updated_by_user_id: string | null;
}

export interface RegistryFlag {
  key: string;
  enabled: boolean;
  description: string | null;
  payloadJson: Record<string, unknown> | null;
  updated_at: string | null;
}

const VALID_SEVERITIES: readonly MaintenanceBannerSeverity[] = ['info', 'warning', 'critical'];

function parseMaintenanceBannerPayload(
  raw: Record<string, unknown> | null | undefined,
): MaintenanceBannerPayload | null {
  if (!raw) return null;
  const message = typeof raw['message'] === 'string' ? (raw['message'] as string) : null;
  const severity = raw['severity'];
  if (!message || typeof severity !== 'string') return null;
  if (!VALID_SEVERITIES.includes(severity as MaintenanceBannerSeverity)) return null;
  return { message, severity: severity as MaintenanceBannerSeverity };
}

function isTimeSimulationMode(value: unknown): value is TimeSimulationMode {
  return TIME_SIMULATION_MODES.includes(value as TimeSimulationMode);
}

function parseTimeSimulationPayload(
  raw: Record<string, unknown> | null | undefined,
): TimeSimulationPayload | null {
  if (!raw) return null;
  const simulatedNowIso =
    typeof raw['simulatedNowIso'] === 'string' ? (raw['simulatedNowIso'] as string) : null;
  const anchorRealIso =
    typeof raw['anchorRealIso'] === 'string' ? (raw['anchorRealIso'] as string) : null;
  const mode = raw['mode'];
  if (!simulatedNowIso || !anchorRealIso || !isTimeSimulationMode(mode)) return null;
  if (Number.isNaN(Date.parse(simulatedNowIso)) || Number.isNaN(Date.parse(anchorRealIso))) {
    return null;
  }
  return { simulatedNowIso, anchorRealIso, mode };
}

/**
 * What the admin may send for `time_simulation`: the instant the clock
 * should read, and whether it runs or stays there. The anchor is the
 * server's to stamp, so a body that carries one is a stale client and is
 * refused rather than silently overwritten.
 */
function parseTimeSimulationInput(
  raw: Record<string, unknown>,
): Omit<TimeSimulationPayload, 'anchorRealIso'> | null {
  if (Object.keys(raw).some((k) => k !== 'simulatedNowIso' && k !== 'mode')) return null;
  const { simulatedNowIso, mode } = raw;
  if (typeof simulatedNowIso !== 'string' || Number.isNaN(Date.parse(simulatedNowIso))) {
    return null;
  }
  if (!isTimeSimulationMode(mode)) return null;
  return { simulatedNowIso, mode };
}

const FLAG_CACHE_TTL_MS = 5_000;

@Injectable()
export class AdminFeatureFlagsService {
  private readonly logger = new Logger(AdminFeatureFlagsService.name);
  private readonly cache = new Map<string, { value: boolean; expiresAt: number }>();
  private simCache: {
    sim: PublicFeatureFlagsSnapshot['timeSimulation'];
    expiresAt: number;
  } | null = null;

  constructor(private readonly supabase: SupabaseService) {}

  /**
   * The platform's "now": real time, or the super admin's time simulation when one runs. Only
   * the doors listed on `TimeSimulationPayload` read it; the rest of the API keeps real time. The
   * flag is cached 5 s per instance, so a module that provides its own copy of this service
   * catches up with a change within that.
   */
  async platformNow(): Promise<Date> {
    const realMs = Date.now();
    if (!this.simCache || this.simCache.expiresAt <= realMs) {
      const { timeSimulation } = await this.getPublicFlagsSnapshot();
      this.simCache = { sim: timeSimulation, expiresAt: realMs + FLAG_CACHE_TTL_MS };
    }
    return new Date(simulatedNowMs(this.simCache.sim, realMs, 0));
  }

  async listFlagsWithRegistry(): Promise<RegistryFlag[]> {
    const { data, error } = await this.supabase.service
      .from('feature_flags')
      .select('key, description, enabled, payload_json, updated_at, updated_by_user_id');
    if (error) throw databaseFailed('the read of feature_flags', error);

    const stored = new Map<string, StoredFlag>();
    for (const row of (data ?? []) as StoredFlag[]) stored.set(row.key, row);

    return FEATURE_FLAG_REGISTRY.map((def) => {
      const row = stored.get(def.key);
      return {
        key: def.key,
        enabled: row?.enabled ?? def.default,
        description: row?.description ?? null,
        payloadJson: def.payload ? (row?.payload_json ?? null) : null,
        updated_at: row?.updated_at ?? null,
      };
    });
  }

  async upsertFlag(key: string, dto: UpsertFeatureFlagDto, actorUserId: string): Promise<void> {
    if (!isKnownFlagKey(key)) {
      throw new BadRequestException(`Unknown feature flag: ${key}`);
    }

    // Only flags with `payload` declared accept a payload_json. For any
    // other key we silently drop the payload so a bad client can't
    // smuggle structured data into a boolean flag row.
    const def = FEATURE_FLAG_REGISTRY.find((f) => f.key === key);
    const now = new Date().toISOString();
    let payload: Record<string, unknown> | null = null;
    if (def?.payload === 'maintenance_banner' && dto.payloadJson) {
      const parsed = parseMaintenanceBannerPayload(dto.payloadJson);
      if (!parsed) {
        throw new BadRequestException(
          'maintenance_banner payload must be { message: string, severity: info|warning|critical }',
        );
      }
      payload = { ...parsed };
    }
    if (def?.payload === 'time_simulation' && dto.payloadJson) {
      const parsed = parseTimeSimulationInput(dto.payloadJson);
      if (!parsed) {
        throw new BadRequestException(
          'time_simulation payload must be { simulatedNowIso: ISO string, mode: running|frozen }; the server sets the anchor',
        );
      }
      const stored: TimeSimulationPayload = { ...parsed, anchorRealIso: now };
      payload = { ...stored };
    }

    const { error } = await this.supabase.service.from('feature_flags').upsert({
      key,
      description: dto.description ?? null,
      enabled: dto.enabled,
      payload_json: payload,
      updated_by_user_id: actorUserId,
      updated_at: now,
    });
    if (error) throw databaseFailed('the write of feature_flags', error);

    this.cache.delete(key);
    if (key === 'time_simulation') this.simCache = null;

    await this.writeAuditLog(actorUserId, 'feature_flag.upsert', 'feature_flag', key, {
      enabled: dto.enabled,
    });
  }

  /**
   * Shape returned by `GET /api/v1/public/feature-flags`. Reads only
   * the two FE-relevant flag rows in one query and never leaks other
   * keys (e.g. `read_only_mode`, `admin_lockdown`). Defaults to
   * "everything off" if the rows don't exist yet.
   */
  async getPublicFlagsSnapshot(): Promise<PublicFeatureFlagsSnapshot> {
    const serverNowIso = new Date().toISOString();
    const empty: PublicFeatureFlagsSnapshot = {
      maintenanceBanner: { enabled: false, message: null, severity: null },
      realtimeDisabled: false,
      timeSimulation: { enabled: false, simulatedNowIso: null, anchorRealIso: null, mode: null },
      serverNowIso,
    };

    try {
      const { data, error } = await this.supabase.service
        .from('feature_flags')
        .select('key, enabled, payload_json')
        .in('key', ['maintenance_banner', 'disable_realtime', 'time_simulation']);
      if (error) throw new Error(error.message);

      const rows = (data ?? []) as Array<{
        key: string;
        enabled: boolean;
        payload_json: Record<string, unknown> | null;
      }>;
      const banner = rows.find((r) => r.key === 'maintenance_banner');
      const realtime = rows.find((r) => r.key === 'disable_realtime');
      const timeSim = rows.find((r) => r.key === 'time_simulation');
      const payload = banner?.enabled ? parseMaintenanceBannerPayload(banner.payload_json) : null;
      const simPayload = timeSim?.enabled ? parseTimeSimulationPayload(timeSim.payload_json) : null;

      return {
        maintenanceBanner: {
          enabled: !!banner?.enabled,
          message: payload?.message ?? null,
          severity: payload?.severity ?? null,
        },
        realtimeDisabled: !!realtime?.enabled,
        timeSimulation: {
          enabled: !!timeSim?.enabled,
          simulatedNowIso: simPayload?.simulatedNowIso ?? null,
          anchorRealIso: simPayload?.anchorRealIso ?? null,
          mode: simPayload?.mode ?? null,
        },
        serverNowIso,
      };
    } catch (err) {
      // Whatever was thrown (`null` has no `.message`): the fallback itself must not throw.
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Public flags read failed, served all off: ${reason}`);
      return empty;
    }
  }

  async isEnabled(key: KnownFeatureFlagKey): Promise<boolean> {
    const cached = this.cache.get(key);
    const now = Date.now();
    if (cached && cached.expiresAt > now) return cached.value;

    const def = FEATURE_FLAG_REGISTRY.find((f) => f.key === key);
    const fallback = def?.default ?? false;

    try {
      const { data, error } = await this.supabase.service
        .from('feature_flags')
        .select('enabled')
        .eq('key', key)
        .maybeSingle();
      if (error) {
        this.cache.set(key, { value: fallback, expiresAt: now + FLAG_CACHE_TTL_MS });
        return fallback;
      }
      const value = (data as { enabled?: boolean } | null)?.enabled ?? fallback;
      this.cache.set(key, { value, expiresAt: now + FLAG_CACHE_TTL_MS });
      return value;
    } catch {
      this.cache.set(key, { value: fallback, expiresAt: now + FLAG_CACHE_TTL_MS });
      return fallback;
    }
  }

  private async writeAuditLog(
    actorUserId: string,
    action: string,
    entityType: string,
    entityId: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const { error } = await insertAuditLog(this.supabase.service, {
      actorUserId,
      action,
      entityType,
      entityId,
      payload,
    });
    if (error) {
      this.logger.warn(`Could not write audit log for ${action} on ${entityType}:${entityId}`);
    }
  }
}
