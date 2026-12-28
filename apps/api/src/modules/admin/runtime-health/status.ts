import type { MetricStatus } from '../dto/runtime-health.dto';

/** Ascending metric (higher value = worse). warn/crit are inclusive lower bounds. */
export function deriveStatus(
  value: number,
  warn: number,
  crit: number,
): 'healthy' | 'warning' | 'critical' {
  if (value >= crit) return 'critical';
  if (value >= warn) return 'warning';
  return 'healthy';
}

/** "Cannot be read" outranks a warning: a database that does not answer is no yellow light. */
const RANK: Record<MetricStatus, number> = {
  healthy: 0,
  warning: 1,
  unavailable: 2,
  critical: 3,
};

export function worstStatus(...statuses: MetricStatus[]): MetricStatus {
  return statuses.reduce<MetricStatus>(
    (worst, s) => (RANK[s] > RANK[worst] ? s : worst),
    'healthy',
  );
}
