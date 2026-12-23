import { amount, isoTime, whole } from './mask';

/** The seven series of the Activity page, in the order `platform_activity` (0348) answers them. */
const SERIES = [
  'registrations',
  'accounts',
  'organizations',
  'events',
  'tournaments',
  'matches',
  'exchanges',
] as const;
const TOTALS = ['organizations', 'events', 'tournaments', 'accounts', 'fighters'] as const;
const WEEKS = 12;

interface AiSpendDto {
  costEur: number | null;
  calls: number | null;
  failedCalls: number | null;
}

/** How much MyClash is used (ops dashboard slice 6): numbers and one date, never a name or an id. */
export interface AgentActivityDto {
  generatedAt: string;
  /** The oldest account: what the figures can go back to after a wipe (ruling 1613). */
  since: string | null;
  /** Per series, 12 numbers, the oldest week first; the last is the 7 days that end now. */
  weeks: Record<(typeof SERIES)[number], number[] | null>;
  activePeople: number | null;
  announcements: { recipients: number | null; undelivered: number | null };
  /** The last 30 days: on the key the operator pays, and on everybody else's. */
  ai: { platform: AiSpendDto; others: AiSpendDto };
  totals: Record<(typeof TOTALS)[number], number | null>;
}

type Fields = Record<string, unknown>;
const fieldsOf = (value: unknown): Fields =>
  value !== null && typeof value === 'object' ? (value as Fields) : {};

/** Twelve whole numbers, or null: a list with a hole would draw a quiet week that never was. */
function weeksOf(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== WEEKS) return null;
  const counts = value.map(whole);
  return counts.every((n): n is number => n !== null) ? counts : null;
}

const spendOf = (value: unknown): AiSpendDto => {
  const spend = fieldsOf(value);
  return {
    costEur: amount(spend['costEur']),
    calls: whole(spend['calls']),
    failedCalls: whole(spend['failedCalls']),
  };
};

/** Copied field by field; a figure that is not one is null ("not read"), never 0. */
export function maskActivity(answer: unknown, now: Date): AgentActivityDto {
  const a = fieldsOf(answer);
  const weeks = fieldsOf(a['weeks']);
  const announcements = fieldsOf(a['announcements']);
  const ai = fieldsOf(a['ai']);
  const totals = fieldsOf(a['totals']);
  return {
    generatedAt: now.toISOString(),
    since: isoTime(a['since']),
    weeks: Object.fromEntries(
      SERIES.map((series) => [series, weeksOf(weeks[series])]),
    ) as AgentActivityDto['weeks'],
    activePeople: whole(a['activePeople']),
    announcements: {
      recipients: whole(announcements['recipients']),
      undelivered: whole(announcements['undelivered']),
    },
    ai: { platform: spendOf(ai['platform']), others: spendOf(ai['others']) },
    totals: Object.fromEntries(
      TOTALS.map((total) => [total, whole(totals[total])]),
    ) as AgentActivityDto['totals'],
  };
}
