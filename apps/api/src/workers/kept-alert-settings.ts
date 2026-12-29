import type { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import { boundedCall } from '../common/bounded-call';
import { isFailedRead } from '../common/database-failed';
import type { RuntimeHealthAlertSettingsService } from '../modules/admin/runtime-health-alert-settings.service';
import {
  DEFAULT_ALERT_SETTINGS,
  type RuntimeHealthAlertSettings,
} from '../modules/admin/dto/runtime-health.dto';
import {
  REDIS_CHECK_TIMEOUT_MS,
  redisGaveUp,
} from '../modules/admin/runtime-health/redis-connection';

const KEPT_KEY = 'runtime-health:alert-settings';
const gaveUp = redisGaveUp('the kept alert settings');

/**
 * The monitor's alert settings for one tick. They live in the database, behind the API whose stop
 * the monitor must announce, so each read is kept in Redis, and a read that fails takes the kept
 * one: the alert still has its recipients. In Redis and not in memory, because a deploy starts a new
 * worker, and a deploy is when the database's API is most likely not to come back.
 */
export async function readAlertSettings(
  service: Pick<RuntimeHealthAlertSettingsService, 'getSettings'>,
  redis: Pick<Redis, 'get' | 'set'> | undefined,
  logger: Pick<Logger, 'warn' | 'error'>,
): Promise<RuntimeHealthAlertSettings> {
  let settings: RuntimeHealthAlertSettings;
  try {
    settings = await service.getSettings();
  } catch (err) {
    // A failed read has logged its reason. Anything else is a bug: the alert still goes out, and the log names it.
    if (!isFailedRead(err)) {
      logger.error(`Alert settings: ${err instanceof Error ? err.message : String(err)}`);
    }
    const kept = await readKept(redis);
    if (kept) logger.warn('Alert settings not read: this tick uses the last ones read');
    else logger.error('Alert settings not read, and none kept: no alert email has a recipient');
    return kept ?? { ...DEFAULT_ALERT_SETTINGS };
  }
  await keep(redis, settings, logger);
  return settings;
}

async function readKept(
  redis: Pick<Redis, 'get'> | undefined,
): Promise<RuntimeHealthAlertSettings | null> {
  if (!redis) return null;
  try {
    const raw = await boundedCall(() => redis.get(KEPT_KEY), REDIS_CHECK_TIMEOUT_MS, gaveUp);
    if (!raw) return null;
    return { ...DEFAULT_ALERT_SETTINGS, ...(JSON.parse(raw) as RuntimeHealthAlertSettings) };
  } catch {
    return null;
  }
}

async function keep(
  redis: Pick<Redis, 'set'> | undefined,
  settings: RuntimeHealthAlertSettings,
  logger: Pick<Logger, 'warn'>,
): Promise<void> {
  if (!redis) return;
  await boundedCall(
    () => redis.set(KEPT_KEY, JSON.stringify(settings)),
    REDIS_CHECK_TIMEOUT_MS,
    gaveUp,
  ).catch(() => logger.warn('Alert settings not kept: Redis did not take them'));
}
