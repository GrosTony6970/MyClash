import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ALERT_SETTINGS,
  type RuntimeHealthSeriesResponseDto,
} from '../admin/dto/runtime-health.dto';
import { maskHealthHistory } from './mask';

// Ops dashboard slice 4: the door's history read copies the readings by name, and of the alert
// settings only the eight limit numbers (ruling 1043): never who receives the alerts.

const SAMPLE = {
  sampledAt: '2026-12-18T04:15:00.000Z',
  overall: 'warning',
  connInUse: 18,
  connMax: 100,
  dbSizeBytes: 4_200_000_000,
  longestQuerySeconds: 0.4,
  cacheHitRatio: 0.998,
  redisUsedBytes: 210_000_000,
  redisMaxBytes: 512_000_000,
  queueWaiting: 0,
  queueFailed: 3,
  diskUsePct: 79.8,
} as const;

const SETTINGS = {
  ...DEFAULT_ALERT_SETTINGS,
  recipientEmails: ['someone@example.test'],
  enabled: true,
};

const series = (samples: object[], since = '2026-12-11T04:15:00.000Z') =>
  ({ since, samples }) as unknown as RuntimeHealthSeriesResponseDto;

const LIMITS = [
  'connCritPct',
  'connWarnPct',
  'diskCritPct',
  'diskWarnPct',
  'queueBacklogCrit',
  'queueBacklogWarn',
  'redisCritPct',
  'redisWarnPct',
];

describe('maskHealthHistory', () => {
  it('copies the ten figures, the time and the status by name', () => {
    const answer = maskHealthHistory(series([{ ...SAMPLE, secret: 'x' }]), SETTINGS);
    expect(answer.since).toBe('2026-12-11T04:15:00.000Z');
    expect(answer.samples).toEqual([SAMPLE]);
    expect(Object.keys(answer.samples[0]!).sort()).toEqual(Object.keys(SAMPLE).sort());
  });

  it('reads an odd status as unavailable and a bad number as null', () => {
    const odd = { ...SAMPLE, overall: 'exploded', sampledAt: 'today' };
    const bad = ['61', -1, Number.NaN, Number.POSITIVE_INFINITY, null, undefined];
    const answer = maskHealthHistory(
      series([odd, ...bad.map((diskUsePct) => ({ ...SAMPLE, diskUsePct }))], 'yesterday'),
      SETTINGS,
    );
    expect(answer.since).toBeNull();
    expect(answer.samples[0]).toMatchObject({ overall: 'unavailable', sampledAt: null });
    expect(answer.samples.slice(1).map((s) => s.diskUsePct)).toEqual(bad.map(() => null));
    for (const word of ['healthy', 'warning', 'critical', 'unavailable']) {
      const [s] = maskHealthHistory(series([{ ...SAMPLE, overall: word }]), SETTINGS).samples;
      expect(s!.overall).toBe(word);
    }
  });

  it("reads PostgREST's +00:00 time as the same instant in Z form", () => {
    const answer = maskHealthHistory(
      series([{ ...SAMPLE, sampledAt: '2026-12-18T04:15:00.123+00:00' }]),
      SETTINGS,
    );
    expect(answer.samples[0]!.sampledAt).toBe('2026-12-18T04:15:00.123Z');
  });

  it('limits are the eight numbers, never the recipients', () => {
    const answer = maskHealthHistory(series([SAMPLE]), SETTINGS);
    expect(Object.keys(answer.limits).sort()).toEqual(LIMITS);
    expect(answer.limits).toMatchObject({
      diskWarnPct: 80,
      connWarnPct: 70,
      queueBacklogWarn: 500,
    });
    const json = JSON.stringify(answer);
    expect(json).not.toContain('someone@example.test');
    expect(json).not.toContain('enabled');
    expect(json).not.toContain('recipient');
  });

  it('a limit that is not a number at or above 0 is null', () => {
    const settings = { ...SETTINGS, diskWarnPct: '80', redisWarnPct: -5 } as never;
    const { limits } = maskHealthHistory(series([]), settings);
    expect(limits.diskWarnPct).toBeNull();
    expect(limits.redisWarnPct).toBeNull();
    expect(limits.diskCritPct).toBe(90);
  });

  it('answers no samples when the series holds none', () => {
    const answer = maskHealthHistory({ since: 'x', samples: null } as never, SETTINGS);
    expect(answer.samples).toEqual([]);
  });
});
