import { describe, expect, it } from 'vitest';
import {
  RETENTION_DAYS,
  RuntimeHealthSamplesService,
  SERIES_PAGE,
} from './runtime-health-samples.service';
import type { RuntimeHealthResponseDto } from './dto/runtime-health.dto';

type Row = Record<string, unknown>;

/**
 * Minimal PostgREST double. Records what the service asked for so the tests can
 * assert on the query rather than on a mocked return value.
 */
interface DoubleOptions {
  rows?: Row[];
  error?: { message: string };
  /** Answers page `n` (0-based) with this error instead of rows. */
  pageError?: { page: number; message: string };
  /** Runs after page `n` is answered, on the live table: a prune landing between two pages. */
  afterPage?: (page: number, table: Row[]) => void;
}

function newCalls() {
  return {
    inserted: null as Row | null,
    deletedBefore: null as string | null,
    selectedSince: null as string | null,
    selected: null as string | null,
    after: [] as number[],
    orders: [] as [string, unknown][],
    limits: [] as number[],
  };
}

/** The series read's half of the double: `gt('id')` then `limit()` answers one page by key. */
function readMethods(opts: DoubleOptions, calls: ReturnType<typeof newCalls>, builder: unknown) {
  // Rows without an id get one by position, so the key paging has something to page by.
  const table = (opts.rows ?? []).map((row, i) => ({ id: i + 1, ...row }));
  let after = 0;
  let page = 0;
  return {
    gt: (_col: string, value: number) => {
      calls.after.push(value);
      after = value;
      return builder;
    },
    order: (col: string, options: unknown) => {
      calls.orders.push([col, options]);
      return builder;
    },
    limit: (n: number) => {
      calls.limits.push(n);
      return answer(table.filter((r) => r.id > after).slice(0, n));
    },
    // An offset read, so a test can show what paging by offset would lose.
    range: (from: number, to: number) => answer(table.slice(from, to + 1)),
  };
  function answer(data: Row[]) {
    const current = page++;
    if (opts.error) return Promise.resolve({ data: null, error: opts.error });
    if (opts.pageError?.page === current) {
      return Promise.resolve({ data: null, error: { message: opts.pageError.message } });
    }
    opts.afterPage?.(current, table);
    return Promise.resolve({ data, error: null });
  }
}

function makeSupabase(opts: DoubleOptions = {}) {
  const calls = newCalls();
  const builder: Record<string, unknown> = {};
  Object.assign(builder, readMethods(opts, calls, builder), {
    insert: (row: Row) => {
      calls.inserted = row;
      return Promise.resolve({ error: opts.error ?? null });
    },
    delete: () => builder,
    lt: (_col: string, value: string) => {
      calls.deletedBefore = value;
      return builder;
    },
    select: (cols?: string) => {
      if (cols !== undefined) calls.selected = cols;
      return builder;
    },
    gte: (_col: string, value: string) => {
      calls.selectedSince = value;
      return builder;
    },
    // delete().lt().select() resolves without a limit() call
    then: (resolve: (v: unknown) => unknown) =>
      resolve({ data: opts.rows ?? [], error: opts.error ?? null }),
  });

  const service = new RuntimeHealthSamplesService({
    service: { from: () => builder },
  } as never);

  return { service, calls };
}

const snapshot: RuntimeHealthResponseDto = {
  checkedAt: '2026-08-07T12:00:00.000Z',
  overall: 'warning',
  database: {
    status: 'warning',
    connections: {
      inUse: 42,
      max: 100,
      headroom: 58,
      byState: { active: 3, idle: 39, idleInTransaction: 0 },
    },
    databaseSizeBytes: 1234,
    longestQuerySeconds: 2.5,
    cacheHitRatio: 0.9987,
    uptimeSeconds: 999,
  },
  redis: {
    status: 'healthy',
    usedMemoryBytes: 10,
    maxMemoryBytes: 20,
    keys: 5,
    connectedClients: 1,
  },
  queues: { status: 'healthy', totalWaiting: 7, totalFailed: 1, queues: [] },
  disk: {
    status: 'healthy',
    mountpoint: '/',
    sizeBytes: 100,
    usedBytes: 50,
    availBytes: 50,
    usePercent: 50,
  },
  photoStorage: { status: 'not_configured' },
  containers: { status: 'healthy', running: 16, total: 16, problems: [] },
};

describe('RuntimeHealthSamplesService.record', () => {
  it('flattens a full snapshot into one row', async () => {
    const { service, calls } = makeSupabase();
    await expect(service.record(snapshot)).resolves.toBe(true);
    expect(calls.inserted).toMatchObject({
      sampled_at: '2026-08-07T12:00:00.000Z',
      overall: 'warning',
      conn_in_use: 42,
      conn_max: 100,
      cache_hit_ratio: 0.9987,
      queue_waiting: 7,
      disk_use_pct: 50,
    });
  });

  it('records nulls for an unavailable collector instead of losing the tick', async () => {
    // Promise.allSettled means one dead subsystem must not discard the others.
    const { service, calls } = makeSupabase();
    await service.record({
      ...snapshot,
      redis: { status: 'unavailable', error: 'conn refused' },
      disk: { status: 'unavailable', error: 'df failed' },
    });
    expect(calls.inserted).toMatchObject({
      conn_in_use: 42,
      redis_used_bytes: null,
      redis_max_bytes: null,
      disk_use_pct: null,
    });
  });

  it('reports failure without throwing, so the alert email still goes out', async () => {
    const { service } = makeSupabase({ error: { message: 'insert denied' } });
    await expect(service.record(snapshot)).resolves.toBe(false);
  });
});

describe('RuntimeHealthSamplesService.prune', () => {
  it('deletes strictly older than the retention window', async () => {
    const { service, calls } = makeSupabase({ rows: [{}, {}] });
    const now = new Date('2026-08-07T12:00:00.000Z');
    const removed = await service.prune(now);

    const expected = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    expect(calls.deletedBefore).toBe(expected);
    expect(removed).toBe(2);
  });
});

describe('RuntimeHealthSamplesService.getSeries', () => {
  it('coerces PostgREST numeric strings so the chart is not flat', async () => {
    // numeric comes back as a STRING to preserve precision; charting that
    // silently yields a flat line.
    const { service } = makeSupabase({
      rows: [
        {
          sampled_at: '2026-08-07T11:00:00.000Z',
          overall: 'healthy',
          conn_in_use: 10,
          conn_max: 100,
          db_size_bytes: 5,
          longest_query_seconds: '1.250',
          cache_hit_ratio: '0.9987',
          redis_used_bytes: 1,
          redis_max_bytes: 2,
          queue_waiting: 0,
          queue_failed: 0,
          disk_use_pct: '61.40',
        },
      ],
    });

    const { samples } = await service.getSeries(24);
    expect(samples[0]).toMatchObject({
      longestQuerySeconds: 1.25,
      cacheHitRatio: 0.9987,
      diskUsePct: 61.4,
    });
  });

  it('clamps the window to the retention period', async () => {
    const { service, calls } = makeSupabase();
    const now = new Date('2026-08-07T12:00:00.000Z');
    await service.getSeries(24 * 365, now);

    const earliest = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
    expect(calls.selectedSince).toBe(earliest);
  });

  it('floors a nonsense window at one hour rather than rejecting it', async () => {
    const { service, calls } = makeSupabase();
    const now = new Date('2026-08-07T12:00:00.000Z');
    await service.getSeries(0, now);
    expect(calls.selectedSince).toBe('2026-08-07T11:00:00.000Z');
  });
});

/** `n` rows a minute apart, ids 1..n, every figure null but the disk (its id, to follow rows). */
function minuteRows(n: number): Row[] {
  const start = Date.parse('2026-08-01T00:00:00.000Z');
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    sampled_at: new Date(start + i * 60_000).toISOString(),
    overall: 'healthy',
    disk_use_pct: i + 1,
  }));
}
const diskIds = (samples: { diskUsePct: number | null }[]) => samples.map((s) => s.diskUsePct);

describe('RuntimeHealthSamplesService.getSeries, past 1,000 rows (ops dashboard slice 4)', () => {
  it('reads past 1,000 rows by key, whole and in time order', async () => {
    const rows = minuteRows(2300);
    // Row 11 carries an earlier time than row 10: the series is in time order, not id order.
    rows[10]!.sampled_at = '2026-08-01T00:08:30.000Z';
    const { service, calls } = makeSupabase({ rows });
    const { samples } = await service.getSeries(168);

    expect(samples).toHaveLength(2300);
    expect(calls.after).toEqual([0, 1000, 2000]);
    expect(calls.limits).toEqual([SERIES_PAGE, SERIES_PAGE, SERIES_PAGE]);
    expect(SERIES_PAGE).toBe(1000);
    expect(calls.orders).toEqual(Array(3).fill(['id', { ascending: true }]));
    expect(diskIds(samples).slice(8, 12)).toEqual([9, 11, 10, 12]);
    expect(samples.every((s) => !('id' in s))).toBe(true);
  });

  it('breaks a tie of time by the id', async () => {
    const rows = minuteRows(3);
    rows[2]!.sampled_at = rows[1]!.sampled_at;
    const { service } = makeSupabase({ rows: [rows[2]!, rows[0]!, rows[1]!] });
    const { samples } = await service.getSeries(168);
    expect(diskIds(samples)).toEqual([1, 2, 3]);
  });

  it('asks for the id with the figures', async () => {
    const { service, calls } = makeSupabase();
    await service.getSeries(168);
    expect(calls.selected).toBe(
      'id, sampled_at, overall, conn_in_use, conn_max, db_size_bytes, longest_query_seconds, cache_hit_ratio, redis_used_bytes, redis_max_bytes, queue_waiting, queue_failed, disk_use_pct',
    );
  });

  it('a prune between two pages skips nothing still kept', async () => {
    const { service } = makeSupabase({
      rows: minuteRows(1500),
      // The monitor prunes on the tick that writes: the 300 oldest go after the first page.
      afterPage: (page, table) => {
        if (page === 0) table.splice(0, 300);
      },
    });
    const { samples } = await service.getSeries(168);
    expect(diskIds(samples)).toEqual(Array.from({ length: 1500 }, (_, i) => i + 1));
  });

  it('a page error throws', async () => {
    const { service } = makeSupabase({
      rows: minuteRows(1200),
      pageError: { page: 1, message: 'boom' },
    });
    await expect(service.getSeries(168)).rejects.toThrow('boom');
  });
});
