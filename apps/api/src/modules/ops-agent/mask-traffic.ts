import { wasTold } from '../admin/runtime-health/traffic-state';
import type { WakeNotices } from '../admin/runtime-health/wake-notice-state';
import { EXPECTED_SERVICES } from './expected-services';
import { isoTime, whole } from './mask';

const SITES = ['public', 'api', 'admin', 'staff', 'marketing', 'other'] as const;
const REASONS = ['processor', 'memory', 'slow', 'errors'] as const;
const COUNTS = ['requests', 'gets', 'slow', 'errors'] as const;

/** Requests, never people. `slow`: the `GET`s that took over a second, among `gets`. */
export type AgentTrafficCounts = Record<(typeof COUNTS)[number], number>;

export interface AgentTrafficHourDto {
  hour: string;
  /** The minutes read, and those of a deploy or a restore. */
  read: number | null;
  marked: number | null;
  /** The highest minute, in percent. */
  cpu: number | null;
  memory: number | null;
  /** The container that stayed closest to its own processor limit for 10 minutes. */
  nearest: { service: string; percent: number; processors: number } | null;
  sites: Record<(typeof SITES)[number], AgentTrafficCounts> | null;
}

export interface AgentTrafficDayDto extends AgentTrafficCounts {
  day: string;
  /** The minutes whose requests were read; with none, its counts say nothing. */
  read: number | null;
  peakHour: string | null;
  peakRequests: number | null;
  cpu: number | null;
  memory: number | null;
}

export interface AgentStrainDto {
  from: string;
  to: string;
  minutes: number | null;
  reasons: (typeof REASONS)[number][];
  /** Whether the ops agent was woken for it (`wasTold`). */
  told: boolean;
}

/** How busy MyClash was and whether the server coped (ops dashboard slice 8). */
export interface AgentTrafficDto {
  generatedAt: string;
  read: 'ok' | 'failed';
  since: string | null;
  hours: AgentTrafficHourDto[];
  days: AgentTrafficDayDto[];
  strains: AgentStrainDto[];
}

type Fields = Record<string, unknown>;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const fieldsOf = (value: unknown): Fields =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : {};
const rowsOf = (value: unknown): Fields[] => (Array.isArray(value) ? value.map(fieldsOf) : []);
const share = (value: unknown): number | null =>
  typeof value === 'number' && value >= 0 && value <= 100 ? value : null;

function countsOf(value: unknown): AgentTrafficCounts | null {
  const row = fieldsOf(value);
  const counts = COUNTS.map((key) => [key, whole(row[key])] as const);
  return counts.some(([, count]) => count === null)
    ? null
    : (Object.fromEntries(counts) as AgentTrafficCounts);
}

/** One site that was not read makes the whole hour unread: a smaller sum would be a lie. */
function sitesOf(value: unknown): AgentTrafficHourDto['sites'] {
  const row = fieldsOf(value);
  const sites = SITES.map((site) => [site, countsOf(row[site])] as const);
  return sites.some(([, counts]) => counts === null)
    ? null
    : (Object.fromEntries(sites) as AgentTrafficHourDto['sites']);
}

function nearestOf(value: unknown): AgentTrafficHourDto['nearest'] {
  const row = fieldsOf(value);
  const service = EXPECTED_SERVICES.find((name) => name === row['service']);
  const percent = share(row['percent']);
  const processors = row['processors'];
  if (!service || percent === null) return null;
  if (typeof processors !== 'number' || !(processors > 0) || processors > 1024) return null;
  return { service, percent, processors };
}

function hourOf(row: Fields): AgentTrafficHourDto[] {
  const hour = isoTime(row['hour']);
  if (!hour) return [];
  return [
    {
      hour,
      read: whole(row['read']),
      marked: whole(row['marked']),
      cpu: share(row['cpu']),
      memory: share(row['memory']),
      nearest: nearestOf(row['nearest']),
      sites: sitesOf(row['sites']),
    },
  ];
}

function dayOf(row: Fields): AgentTrafficDayDto[] {
  const { day } = row;
  const counts = countsOf(row);
  if (typeof day !== 'string' || !DAY.test(day) || !counts) return [];
  return [
    {
      day,
      read: whole(row['read']),
      ...counts,
      peakHour: isoTime(row['peakHour']),
      peakRequests: whole(row['peakRequests']),
      cpu: share(row['cpu']),
      memory: share(row['memory']),
    },
  ];
}

function strainOf(row: Fields, told: WakeNotices): AgentStrainDto[] {
  const [from, to] = [isoTime(row['from']), isoTime(row['to'])];
  if (!from || !to) return [];
  const given: unknown[] = Array.isArray(row['reasons']) ? row['reasons'] : [];
  return [
    {
      from,
      to,
      minutes: whole(row['minutes']),
      reasons: REASONS.filter((reason) => given.includes(reason)),
      told: wasTold(told, from),
    },
  ];
}

/** The runner's `GET /traffic`, field by field: numbers, times, and words of our own lists. */
export function maskTraffic(answer: unknown, told: WakeNotices, now: Date): AgentTrafficDto {
  const traffic = fieldsOf(answer);
  const read = Array.isArray(traffic['hours']) && Array.isArray(traffic['days']);
  return {
    generatedAt: now.toISOString(),
    read: read ? 'ok' : 'failed',
    since: read ? isoTime(traffic['since']) : null,
    hours: read ? rowsOf(traffic['hours']).flatMap(hourOf) : [],
    days: read ? rowsOf(traffic['days']).flatMap(dayOf) : [],
    strains: read ? rowsOf(traffic['strains']).flatMap((row) => strainOf(row, told)) : [],
  };
}
