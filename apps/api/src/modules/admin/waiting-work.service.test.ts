import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import { WAITING_LISTS, WaitingWorkService, type WaitingListId } from './waiting-work.service';

// What waits for a decision (ops dashboard slice 7, rulings 1614 to 1620): the door and the bell read
// these ten lists here. The mocks ignore what a query asks for, so each test asserts the whole query.

const NOW = new Date('2026-12-23T05:05:00.000Z');
const THREE_DAYS_AGO = '2026-12-20T05:05:00.000Z';
const ROOT = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';

type Reply = { count: number | null; data?: unknown; error: { code?: string } | null };
type Step = [method: string, ...args: unknown[]];

/** A client whose queries record every step, `from` or `rpc` first, and answer what `reply` says. */
function client(reply: (query: Step[]) => Reply | Promise<Reply>) {
  const queries: Step[][] = [];
  const start =
    (method: string) =>
    (...args: unknown[]) => {
      const query: Step[] = [[method, ...args]];
      queries.push(query);
      const chain: object = new Proxy(
        {},
        {
          get: (_target, name: string) => {
            if (name === 'then') {
              const answer = Promise.resolve().then(() => reply(query));
              return answer.then.bind(answer);
            }
            return (...stepArgs: unknown[]) => {
              if (name !== 'abortSignal') query.push([name, ...stepArgs]);
              return chain;
            };
          },
        },
      );
      return chain;
    };
  const service = new WaitingWorkService({
    service: { from: start('from'), rpc: start('rpc') },
  } as never);
  return { service, queries };
}

const COUNT = { count: 'exact' };
const oldestFirst = (date: string): Step[] => [
  ['order', date, { ascending: true, nullsFirst: false }],
  ['limit', 1],
];

/** Each list's whole query, but the late count: the spec's table, "What recon found" 1. */
const QUERIES: Record<WaitingListId, { date: string | null; query: Step[] }> = {
  deletions: {
    date: 'created_at',
    query: [
      ['from', 'deletion_requests'],
      ['select', 'created_at', COUNT],
      ['eq', 'status', 'pending'],
    ],
  },
  exchangeEdits: {
    date: 'created_at',
    query: [
      ['from', 'exchange_edit_requests'],
      ['select', 'created_at', COUNT],
      ['eq', 'status', 'pending'],
    ],
  },
  clubs: {
    date: 'created_at',
    query: [
      ['from', 'club_review_requests'],
      ['select', 'created_at', COUNT],
      ['eq', 'status', 'pending'],
    ],
  },
  leagueTournaments: {
    date: 'created_at',
    query: [
      ['from', 'league_tournament_links'],
      ['select', 'created_at', COUNT],
      ['eq', 'status', 'requested'],
    ],
  },
  leagueMemberships: {
    date: 'requested_at',
    query: [
      ['from', 'league_membership_requests'],
      ['select', 'requested_at', COUNT],
      ['eq', 'status', 'requested'],
    ],
  },
  profileClaims: {
    date: 'requested_at',
    query: [
      ['from', 'global_person_claim_requests'],
      ['select', 'requested_at, global_persons!inner(id)', COUNT],
      ['eq', 'status', 'pending'],
      // The page hides a claim on an erased, deleted or merged profile (ruling 106).
      ['is', 'global_persons.deleted_at', null],
      ['is', 'global_persons.merged_into_id', null],
      ['is', 'global_persons.account_deleted_at', null],
    ],
  },
  penaltyRulesets: {
    date: 'public_visibility_requested_at',
    query: [
      ['from', 'penalty_rulesets'],
      ['select', 'public_visibility_requested_at', COUNT],
      ['eq', 'public_visibility_request_status', 'pending'],
    ],
  },
  scoringRulesets: {
    date: 'submitted_for_review_at',
    query: [
      ['from', 'custom_rulesets'],
      ['select', 'submitted_for_review_at', COUNT],
      ['not', 'submitted_for_review_at', 'is', null],
    ],
  },
  safetyReports: {
    date: 'created_at',
    query: [
      ['rpc', 'fightbook_flags_waiting', { p_callers: [ROOT, OTHER] }, COUNT],
      ['select', 'created_at'],
    ],
  },
  dataFindings: {
    date: null,
    query: [
      ['from', 'ai_data_quality_findings'],
      ['select', 'id', { count: 'exact', head: true }],
      ['eq', 'status', 'open'],
      ['in', 'severity', ['critical', 'high']],
    ],
  },
};

const OLD = '2026-12-18T09:00:00+00:00';
const answering =
  (count: number) =>
  (query: Step[]): Reply => {
    const date = (query.find(([method]) => method === 'order')?.[1] ?? 'none') as string;
    return { count, data: count > 0 ? [{ [date]: OLD }] : [], error: null };
  };
const isLate = (query: Step[]) => query.some(([method]) => method === 'lte');
const sourceOf = (query: Step[]) => String(query[0]?.[1]);

describe('WaitingWorkService', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it.each(WAITING_LISTS)('%s: the rows that wait, by the date they wait since', async (id) => {
    const { service, queries } = client(answering(2));
    const { date, query } = QUERIES[id];

    const [list] = await service.read([id], { callers: [ROOT, OTHER] });

    expect(queries).toEqual([date === null ? query : [...query, ...oldestFirst(date)]]);
    expect(list).toEqual({
      id,
      count: 2,
      oldest: date === null ? null : '2026-12-18T09:00:00.000Z',
      late: null,
    });
  });

  it.each(WAITING_LISTS)('%s: how many waited 3 full days, when asked', async (id) => {
    const { service, queries } = client((query) => answering(isLate(query) ? 1 : 4)(query));
    const { date, query } = QUERIES[id];

    const [list] = await service.read([id], { callers: [ROOT, OTHER], lateAt: NOW });

    if (date === null) {
      // Nobody waits for a data finding: a number, with no date and never late (ruling 1620).
      expect(queries).toEqual([query]);
      expect(list).toEqual({ id, count: 4, oldest: null, late: null });
      return;
    }
    expect(queries.filter(isLate)).toEqual([
      [...query, ['lte', date, THREE_DAYS_AGO], ...oldestFirst(date)],
    ]);
    expect(queries).toHaveLength(2);
    expect(list).toMatchObject({ count: 4, late: 1 });
  });

  it('gives the lists asked for, in the order asked', async () => {
    const { service } = client(answering(0));
    const lists = await service.read(['clubs', 'deletions'], { callers: [] });
    expect(lists).toEqual([
      { id: 'clubs', count: 0, oldest: null, late: null },
      { id: 'deletions', count: 0, oldest: null, late: null },
    ]);
  });

  it.each([
    ['refuses', () => ({ count: null, error: { code: '42501' } })],
    ['answers no count', () => ({ count: null, error: null })],
    ['refuses beside a count', () => ({ count: 1, error: { code: '42501' } })],
    ['throws', () => Promise.reject(new Error('marker-message'))],
  ])('a list whose read %s is not read, and the nine others are', async (_name, fault) => {
    const { service } = client((query) =>
      sourceOf(query) === 'global_person_claim_requests' ? fault() : answering(1)(query),
    );
    const lists = await service.read(WAITING_LISTS, { callers: [ROOT], lateAt: NOW });
    expect(lists.find((list) => list.id === 'profileClaims')).toEqual({
      id: 'profileClaims',
      count: null,
      oldest: null,
      late: null,
    });
    expect(lists.filter((list) => list.count === 1)).toHaveLength(9);
    const said = JSON.stringify(vi.mocked(Logger.prototype.warn).mock.calls);
    expect(said).toContain('profileClaims');
    expect(said).not.toContain('marker-message');
  });

  it('a late count that failed is a list not read, never "0 late"', async () => {
    const { service } = client((query) =>
      isLate(query) ? { count: null, error: { code: '57014' } } : answering(3)(query),
    );
    const lists = await service.read(['clubs'], { callers: [], lateAt: NOW });
    expect(lists).toEqual([{ id: 'clubs', count: null, oldest: null, late: null }]);
  });

  it('gives a silent list 10 seconds, all at the same time', async () => {
    vi.useFakeTimers();
    const { service, queries } = client((query) =>
      ['custom_rulesets', 'club_review_requests'].includes(sourceOf(query))
        ? new Promise<Reply>(() => undefined)
        : answering(1)(query),
    );
    let lists: Awaited<ReturnType<WaitingWorkService['read']>> | null = null;
    void service.read(WAITING_LISTS, { callers: [ROOT] }).then((answer) => (lists = answer));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(queries).toHaveLength(10);
    expect(lists).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(lists!.filter((list) => list.count === null).map((list) => list.id)).toEqual([
      'clubs',
      'scoringRulesets',
    ]);
  });

  it('counts no safety report for nobody: not read, and the database is not asked', async () => {
    const { service, queries } = client(answering(5));
    const lists = await service.read(['safetyReports'], { callers: [], lateAt: NOW });
    expect(lists).toEqual([{ id: 'safetyReports', count: null, oldest: null, late: null }]);
    expect(queries).toEqual([]);
  });
});
