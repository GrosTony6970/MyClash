import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { PlatformRole } from '@myclash/types';
import { NotificationsSummaryController } from './notifications-summary.controller';
import { NotificationsSummaryService } from './notifications-summary.service';
import type { WaitingListId } from './waiting-work.service';

// The bell counts what the ops dashboard counts, and a source it could not read is named, never a 0
// (ops dashboard slice 7, operator ruling 1619).

const ME = '00000000-0000-4000-8000-000000000001';
const COUNTS: Record<WaitingListId, number | null> = {
  deletions: 1,
  exchangeEdits: 2,
  clubs: 3,
  leagueTournaments: 4,
  leagueMemberships: 5,
  profileClaims: 6,
  penaltyRulesets: 7,
  scoringRulesets: 8,
  safetyReports: 9,
  dataFindings: 10,
};

/** A table whose count never comes. */
const SILENT = -1;

function build(
  counts: Partial<Record<WaitingListId, number | null>> = {},
  failed: Record<string, number | null> = {},
) {
  const read = vi.fn((ids: readonly WaitingListId[], _options: { callers: readonly string[] }) =>
    Promise.resolve(
      ids.map((id) => ({
        id,
        count: id in counts ? counts[id]! : COUNTS[id],
        oldest: null,
        late: null,
      })),
    ),
  );
  const tables: Record<string, number | null> = {
    event_broadcast_recipients: 20,
    ai_data_quality_scans: 30,
    ...failed,
  };
  const queries: unknown[][] = [];
  const from = vi.fn((table: string) => ({
    select: (...columns: unknown[]) => ({
      eq: (...filter: unknown[]) => ({
        abortSignal: () => {
          queries.push([table, ...columns, ...filter]);
          const count = tables[table] ?? null;
          if (count === SILENT) return new Promise(() => undefined);
          return Promise.resolve({ count, error: count === null ? { code: '42P01' } : null });
        },
      }),
    }),
  }));
  const service = new NotificationsSummaryService(
    { service: { from } } as never,
    { read } as never,
  );
  return { service, read, queries };
}

const asked = (role: PlatformRole | null) => ({ userId: ME, role });

describe('NotificationsSummaryService', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('adds up the lists of each source, and the sources', async () => {
    const { service, queries } = build();
    await expect(service.getSummary(asked('super_admin'))).resolves.toEqual({
      reviewQueue: 15,
      profileClaims: 6,
      penaltyRulesets: 7,
      scoringRulesets: 8,
      safetyReports: 9,
      aiFindings: 10,
      broadcastFailures: 20,
      aiScanCrashes: 30,
      notRead: [],
      total: 105,
    });
    expect(queries).toEqual([
      [
        'event_broadcast_recipients',
        'id',
        { count: 'exact', head: true },
        'delivery_status',
        'failed',
      ],
      ['ai_data_quality_scans', 'id', { count: 'exact', head: true }, 'status', 'failed'],
    ]);
  });

  it('counts the safety reports for the person who asks, and nobody else', async () => {
    const { service, read } = build();
    await service.getSummary(asked('super_admin'));
    expect(read).toHaveBeenCalledOnce();
    expect(read.mock.calls[0]![0]).toContain('safetyReports');
    // No late count: the bell asks every minute, and shows no age.
    expect(read.mock.calls[0]![1]).toEqual({ callers: [ME] });
  });

  it.each(['platform_admin', 'platform_viewer', null] as const)(
    'never tells a %s that safety reports exist',
    async (role) => {
      const { service, read } = build({ safetyReports: null });
      const summary = await service.getSummary(asked(role));
      expect(read.mock.calls[0]![0]).not.toContain('safetyReports');
      expect(Object.keys(summary)).not.toContain('safetyReports');
      expect(summary.notRead).toEqual([]);
      expect(summary.total).toBe(96);
    },
  );

  it('a source read in part shows what was read, and says it is not whole', async () => {
    const { service } = build({ clubs: null });
    const summary = await service.getSummary(asked('super_admin'));
    expect(summary).toMatchObject({ reviewQueue: 12, notRead: ['reviewQueue'], total: 102 });
  });

  it('gives a silent count 10 seconds, and still answers with the others', async () => {
    vi.useFakeTimers();
    try {
      const { service } = build({}, { ai_data_quality_scans: SILENT });
      const answer = service.getSummary(asked('super_admin'));
      await vi.advanceTimersByTimeAsync(9_999);
      await expect(Promise.race([answer, Promise.resolve('waiting')])).resolves.toBe('waiting');
      await vi.advanceTimersByTimeAsync(1);
      await expect(answer).resolves.toMatchObject({
        broadcastFailures: 20,
        aiScanCrashes: null,
        notRead: ['aiScanCrashes'],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('a source not read at all is null, never 0', async () => {
    const { service } = build(
      { penaltyRulesets: null, scoringRulesets: null, dataFindings: null },
      { event_broadcast_recipients: null, ai_data_quality_scans: null },
    );
    await expect(service.getSummary(asked('super_admin'))).resolves.toEqual({
      reviewQueue: 15,
      profileClaims: 6,
      penaltyRulesets: null,
      scoringRulesets: null,
      safetyReports: 9,
      aiFindings: null,
      broadcastFailures: null,
      aiScanCrashes: null,
      notRead: [
        'penaltyRulesets',
        'scoringRulesets',
        'aiFindings',
        'broadcastFailures',
        'aiScanCrashes',
      ],
      total: 30,
    });
  });
});

describe('NotificationsSummaryController', () => {
  it('hands over who asks and their tier, as the guard stamped them', async () => {
    const getSummary = vi.fn().mockResolvedValue({ total: 0 });
    const controller = new NotificationsSummaryController({ getSummary } as never);
    await controller.getSummary({ actorUserId: ME, platformRole: 'platform_viewer' } as never);
    expect(getSummary.mock.calls).toEqual([[{ userId: ME, role: 'platform_viewer' }]]);
  });
});
