import { describe, expect, it, vi } from 'vitest';
import { OperationalUnavailableException } from '../../common/operational-exception';
import { ACTIVITY_UNREADABLE_CODE, AgentActivityService } from './agent-activity.service';
import { maskActivity } from './mask-activity';

// Ops dashboard slice 6: who uses MyClash, as numbers. A database that does not answer is a failed
// read, never a zero: "nobody uses MyClash" is the one thing the page must not say by accident.

const NOW = new Date('2026-12-23T05:05:00.000Z');
const twelve = (last: number) => [...Array<number>(11).fill(0), last];

const ANSWER = {
  // PostgREST and jsonb write a zone as `+00:00`, never `Z`.
  since: '2026-12-18T21:16:06.123456+00:00',
  weeks: {
    registrations: twelve(34),
    accounts: twelve(5),
    organizations: twelve(1),
    events: twelve(1),
    tournaments: twelve(2),
    matches: twelve(112),
    exchanges: twelve(760),
  },
  activePeople: 18,
  announcements: { recipients: 214, undelivered: 12 },
  ai: {
    platform: { costEur: 4.205, calls: 61, failedCalls: 2 },
    others: { costEur: 0.3, calls: 4, failedCalls: 0 },
  },
  totals: { organizations: 9, events: 14, tournaments: 31, accounts: 312, fighters: 1240 },
};

describe('maskActivity', () => {
  it('passes every figure, and the date in one form', () => {
    expect(maskActivity(ANSWER, NOW)).toEqual({
      ...ANSWER,
      generatedAt: '2026-12-23T05:05:00.000Z',
      since: '2026-12-18T21:16:06.123Z',
    });
  });

  it('passes no field it does not name, at any depth', () => {
    const more = {
      ...ANSWER,
      name: 'marker-top',
      weeks: { ...ANSWER.weeks, names: ['marker-weeks'] },
      announcements: { ...ANSWER.announcements, last: 'marker-announcement' },
      ai: {
        ...ANSWER.ai,
        byOrg: 'marker-ai',
        platform: { ...ANSWER.ai.platform, key: 'marker-key' },
      },
      totals: { ...ANSWER.totals, who: 'marker-totals' },
    };
    expect(maskActivity(more, NOW)).toEqual(maskActivity(ANSWER, NOW));
  });

  it.each([
    ['eleven weeks', Array<number>(11).fill(0)],
    ['thirteen weeks', Array<number>(13).fill(0)],
    ['a negative number', twelve(-1)],
    ['half a Fighter', twelve(0.5)],
    ['a text', [...Array<number>(11).fill(0), '34']],
    ['nothing', undefined],
  ])('gives no bars for %s, and keeps the other series', (_name, registrations) => {
    const answer = maskActivity({ ...ANSWER, weeks: { ...ANSWER.weeks, registrations } }, NOW);
    expect(answer.weeks.registrations).toBeNull();
    expect(answer.weeks.accounts).toEqual(twelve(5));
  });

  it('says null, not 0, for each figure that is missing', () => {
    const empty = maskActivity({}, NOW);
    expect(empty.activePeople).toBeNull();
    expect(empty.since).toBeNull();
    expect(empty.announcements).toEqual({ recipients: null, undelivered: null });
    expect(empty.ai.platform).toEqual({ costEur: null, calls: null, failedCalls: null });
    expect(empty.ai.others).toEqual({ costEur: null, calls: null, failedCalls: null });
    expect(Object.values(empty.totals)).toEqual([null, null, null, null, null]);
    expect(Object.values(empty.weeks)).toEqual([null, null, null, null, null, null, null]);
  });
});

describe('AgentActivityService', () => {
  const build = (reply: object) => {
    const rpc = vi.fn().mockResolvedValue(reply);
    return { rpc, service: new AgentActivityService({ service: { rpc } } as never) };
  };

  it('asks for the 12 weeks that end now, in one call', async () => {
    const { rpc, service } = build({ data: ANSWER, error: null });
    await expect(service.read(NOW)).resolves.toEqual(maskActivity(ANSWER, NOW));
    expect(rpc.mock.calls).toEqual([['platform_activity', { p_now: '2026-12-23T05:05:00.000Z' }]]);
  });

  it('gives up at 20 s: past 60 s the run would call the whole platform unreachable', async () => {
    vi.useFakeTimers();
    try {
      const rpc = vi.fn(() => new Promise(() => undefined));
      const service = new AgentActivityService({ service: { rpc } } as never);
      const failure = service.read(NOW).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(19_999);
      await expect(Promise.race([failure, Promise.resolve('waiting')])).resolves.toBe('waiting');
      await vi.advanceTimersByTimeAsync(1);
      await expect(failure).resolves.toBeInstanceOf(OperationalUnavailableException);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['the database refuses', { data: null, error: { code: '57014', message: 'marker-message' } }],
    ['the function answers nothing', { data: null, error: null }],
  ])('is a failed read, with a code and no database text, when %s', async (_name, reply) => {
    const { service } = build(reply);
    const failure = await service.read(NOW).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(OperationalUnavailableException);
    const body = (failure as OperationalUnavailableException).getResponse();
    expect(body).toMatchObject({ code: ACTIVITY_UNREADABLE_CODE });
    expect(JSON.stringify(body)).not.toContain('marker-message');
  });
});
