import {
  BACKUP_FREQUENCIES,
  type BackupCloudRead,
  type BackupFrequency,
} from '../admin/dto/admin-backups.dto';
import { amount, asList, cloudReadWord, isoTime, matching, whole } from './mask';

/** What a set holds in one place (the VPS or the bucket). */
interface BackupPlaceDto {
  database: boolean;
  images: boolean;
  bytes: number | null;
}

/** The door's backup history (ops dashboard slice 5): facts only, the ops run judges them. */
export interface AgentBackupHistoryDto {
  generatedAt: string | null;
  schedule: {
    enabled: boolean | null;
    frequency: BackupFrequency | null;
    hourUtc: number | null;
    minuteUtc: number | null;
    dayOfWeek: number | null;
    dayOfMonth: number | null;
    retentionCountLocal: number | null;
    retentionCountCloud: number | null;
    timingSince: string | null;
  };
  nextRunAt: string | null;
  history: {
    kind: 'backup' | 'restore' | null;
    status: 'success' | 'failed' | null;
    scheduled: boolean;
    startedAt: string | null;
    finishedAt: string | null;
    dueAt: string | null;
    bucketUsed: boolean | null;
    code: string | null;
  }[];
  historyFull: boolean;
  historyRead: 'ok' | 'none' | 'failed' | null;
  running: { startedAt: string | null } | null;
  cloudConfigured: boolean | null;
  cloudRead: BackupCloudRead | null;
  sets: { timestamp: string; vps: BackupPlaceDto; bucket: BackupPlaceDto }[];
}

const SET_TIME = /^\d{8}T\d{6}Z$/u;
/** The codes of a night that never started (\`scheduled-backup.mjs\`): why, in one word each. */
const MISSED_CODE = /^scheduled_backup_missed(?:_deploy)?$/u;

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);
const oneOf = <T extends string>(words: readonly T[], value: unknown): T | null =>
  words.find((word) => word === value) ?? null;

const place = (value: unknown): BackupPlaceDto => {
  const p = asRecord(value);
  return {
    database: p['database'] === true,
    images: p['images'] === true,
    bytes: amount(p['bytes']),
  };
};

/**
 * Copied field by field: the runner's JSON arrives untyped (`AdminBackupsService.getHistory`), so
 * whatever it adds later never passes. No error text, file name or path is among the fields.
 */
export function maskBackupHistory(answer: Record<string, unknown>): AgentBackupHistoryDto {
  const s = asRecord(answer['schedule']);
  return {
    generatedAt: isoTime(answer['generatedAt']),
    schedule: {
      enabled: flag(s['enabled']),
      frequency: oneOf(BACKUP_FREQUENCIES, s['frequency']),
      hourUtc: whole(s['hourUtc']),
      minuteUtc: whole(s['minuteUtc']),
      dayOfWeek: whole(s['dayOfWeek']),
      dayOfMonth: whole(s['dayOfMonth']),
      retentionCountLocal: whole(s['retentionCountLocal']),
      retentionCountCloud: whole(s['retentionCountCloud']),
      timingSince: isoTime(s['timingSince']),
    },
    nextRunAt: isoTime(answer['nextRunAt']),
    history: asList(answer['history']).map((r) => ({
      kind: oneOf(['backup', 'restore'], r['kind']),
      status: oneOf(['success', 'failed'], r['status']),
      scheduled: r['scheduled'] === true,
      startedAt: isoTime(r['startedAt']),
      finishedAt: isoTime(r['finishedAt']),
      dueAt: isoTime(r['dueAt']),
      bucketUsed: flag(r['bucketUsed']),
      code: matching(r['code'], MISSED_CODE),
    })),
    historyFull: answer['historyFull'] === true,
    historyRead: oneOf(['ok', 'none', 'failed'], answer['historyRead']),
    running: answer['running']
      ? { startedAt: isoTime(asRecord(answer['running'])['startedAt']) }
      : null,
    cloudConfigured: flag(answer['cloudConfigured']),
    cloudRead: cloudReadWord(answer['cloudRead']),
    sets: asList(answer['sets']).flatMap((set) => {
      const timestamp = matching(set['timestamp'], SET_TIME);
      return timestamp ? [{ timestamp, vps: place(set['vps']), bucket: place(set['bucket']) }] : [];
    }),
  };
}
