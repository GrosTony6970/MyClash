/**
 * The message at the draw of pool round 2 (`pool-round-notice.ts`; S2 part 2, Task 14). Round 1
 * ranked Ann, Ben, Cleo, Dan, Eve and Finn. Ann and Ben go on to Pool 5, their bout on Piste 1 at
 * 13:30 in Paris; Cleo and Dan to Pool 6, whose bout has no piste and no time yet. Eve did not go
 * on. Finn withdrew. Dan has no account.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { oneRoundAfter } from '../../phases/ranking-after.fixtures';
import type { ScheduledNotificationJob } from '../../../workers/notification-scheduler.worker';
import { tellRoundDrawn, type SeatWords } from './pool-round-notice';

type SendBulk = (
  jobs: ScheduledNotificationJob[],
  options?: { replace?: boolean },
) => Promise<void>;

const T = 't-1';
const RANKED = ['ann', 'ben', 'cleo', 'dan', 'eve', 'finn'];
const AT = '2026-12-19T12:30:00Z';
const ACCOUNT: Record<string, string | null> = {
  ann: 'u-ann',
  ben: 'u-ben',
  cleo: 'u-cleo',
  dan: null,
  eve: 'u-eve',
  finn: 'u-finn',
};

const bout = (red: string, blue: string, at: string | null, piste: string | null) => ({
  red_registration_id: red,
  blue_registration_id: blue,
  scheduled_at: at,
  lices: piste ? { name: piste } : null,
});
const pool = (name: string, ids: string[], bouts: SupabaseRow[], tier: string | null) => ({
  phase_id: 'r2',
  name,
  tier,
  pool_members: ids.map((id) => ({ registration_id: id })),
  matches: bouts,
});

/** The round's phase, with its Tournament and Event as the message reads them. */
const roundRow = (eventStatus: string, eventKind: string, round: number) => ({
  id: 'r2',
  round,
  tournaments: {
    id: T,
    name: 'Longsword',
    slug: 'longsword',
    status: 'published',
    entrant_kind: 'individual',
    events: {
      slug: 'winter-games',
      status: eventStatus,
      event_kind: eventKind,
      timezone: 'Europe/Paris',
    },
  },
});

/** The round's phase, its Pools, and the Registrations; `out` withdrawn; `tiered`: 5 Upper, 6 Lower. */
function tables(
  eventStatus: string,
  eventKind: string,
  round: number,
  out: string[],
  tiered: boolean,
) {
  return {
    phases: { rows: [roundRow(eventStatus, eventKind, round)] },
    pools: {
      rows: [
        pool(
          'Pool 5',
          ['ann', 'ben'],
          [bout('ann', 'ben', AT, 'Piste 1')],
          tiered ? 'upper' : null,
        ),
        pool('Pool 6', ['cleo', 'dan'], [bout('cleo', 'dan', null, null)], tiered ? 'lower' : null),
      ],
    },
    registrations: {
      rows: RANKED.map((id) => ({
        id,
        tournament_id: T,
        status: out.includes(id) ? 'withdrawn' : 'registered',
        out_since: out.includes(id) ? AT : null,
        persons: { claimed_by_user_id: ACCOUNT[id], email: `${id}@example.com` },
      })),
    },
  };
}

/** The ranking after the round before; drawing round 3, Eve was cut after round 1. */
function rankingOf(round: number) {
  const ranked = oneRoundAfter(RANKED, [{ poolId: 'pool-1', ids: RANKED }]);
  if (round === 2) return ranked;
  const rows = ranked.rows.map((row) => ({ ...row, lastRound: row.entrantId === 'eve' ? 1 : 2 }));
  return { ...ranked, rows };
}

function world(
  eventStatus = 'published',
  eventKind = 'standard',
  round = 2,
  out = ['finn'],
  tiered = false,
) {
  const supabase = mockSupabase(tables(eventStatus, eventKind, round, out, tiered));
  const scheduler = { sendImmediateBulk: vi.fn<SendBulk>(async () => undefined) };
  const after = rankingOf(round);
  const deps = {
    db: supabase.service as never,
    scheduler,
    rankingAfter: vi.fn<(id: string, round: number) => Promise<typeof after>>(async () => after),
  };
  return { deps, scheduler, supabase };
}

/** Each job sent, by its account: its body, and the page it opens. */
function told(scheduler: { sendImmediateBulk: Mock<SendBulk> }) {
  const jobs = scheduler.sendImmediateBulk.mock.calls.flatMap(([sent]) => sent);
  return Object.fromEntries(jobs.map((job) => [job.userId, [job.body, job.url]]));
}

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const ANN =
  'Vous passez au tour de poules 2 : Pool 5, Piste 1, sam. 19 déc., 13:30. / ' +
  'You go on to pool round 2: Pool 5, Piste 1, Sat 19 Dec, 13:30.';
const CLEO = 'Vous passez au tour de poules 2 : Pool 6. / You go on to pool round 2: Pool 6.';
const EVE =
  'Le tour de poules 1 est terminé : vous êtes 5 sur 6. / Pool round 1 is over: you are 5 of 6.';
const POOLS = '/e/winter-games/t/longsword#pools';
const STANDINGS = '/e/winter-games/t/longsword#standings';

describe('the first draw of round 2', () => {
  it('tells each who goes on her Pool, piste and time, and who did not her place', async () => {
    const { deps, scheduler } = world();

    await tellRoundDrawn(deps, 'r2', null);

    expect(told(scheduler)).toEqual({
      'u-ann': [ANN, POOLS],
      'u-ben': [ANN, POOLS],
      // A bout with no piste and no time yet: her Pool alone.
      'u-cleo': [CLEO, POOLS],
      'u-eve': [EVE, STANDINGS],
      // Dan has no account; Finn withdrew: neither is told.
    });
    expect(deps.rankingAfter.mock.calls).toEqual([[T, 1]]);
    const [jobs, options] = scheduler.sendImmediateBulk.mock.calls[0]!;
    expect(options).toEqual({ replace: false });
    expect(jobs[0]).toMatchObject({
      kind: 'pool_round_drawn',
      entityId: 'r2',
      preference: 'swiss_round_published',
      email: 'ann@example.com',
      title: 'Longsword — tour de poules 2 / Longsword — pool round 2',
      emailSubject: 'Longsword : le tour de poules 2 est tiré / Longsword: pool round 2 is drawn',
    });
  });

  it.each([
    ['draft', 'standard'],
    ['test', 'test'],
  ])('a %s Event tells nobody, and the log says so', async (_, kind) => {
    const { deps, scheduler } = world(kind === 'test' ? 'published' : 'draft', kind);

    await tellRoundDrawn(deps, 'r2', null);

    expect(scheduler.sendImmediateBulk).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Dropped pool_round_drawn for r2: hidden');
  });
});

// S2 part 3, Task 14: Pool 5 is round 2's Upper Pool, Pool 6 its Lower one.
describe('the draw of a round with levels', () => {
  it("names the level of each Fighter's Pool", async () => {
    const { deps, scheduler, supabase } = world('published', 'standard', 2, ['finn'], true);

    await tellRoundDrawn(deps, 'r2', null);

    expect(told(scheduler)['u-ann']?.[0]).toBe(
      'Vous passez au tour de poules 2 : Pool 5 (niveau supérieur), Piste 1, sam. 19 déc., 13:30. / ' +
        'You go on to pool round 2: Pool 5 (Upper), Piste 1, Sat 19 Dec, 13:30.',
    );
    expect(told(scheduler)['u-cleo']?.[0]).toBe(
      'Vous passez au tour de poules 2 : Pool 6 (niveau inférieur). / ' +
        'You go on to pool round 2: Pool 6 (Lower).',
    );
    expect(selectsFor(supabase.from, 'pools')[0]).toMatch(/^name, tier, /);
  });

  // The round was prepared again with other sizes: "Pool 6" was an Upper Pool, it is a Lower one.
  it('tells again one whose Pool kept its name and changed its level', async () => {
    const { deps, scheduler } = world('published', 'standard', 2, ['finn'], true);
    const before = new Map<string, SeatWords>([
      ['ann', { pool: 'Pool 5', tier: 'upper', piste: 'Piste 1', at: AT }],
      ['ben', { pool: 'Pool 5', tier: 'upper', piste: 'Piste 1', at: AT }],
      ['cleo', { pool: 'Pool 6', tier: 'upper', piste: null, at: null }],
      ['dan', { pool: 'Pool 6', tier: 'upper', piste: null, at: null }],
    ]);

    await tellRoundDrawn(deps, 'r2', before);

    expect(Object.keys(told(scheduler))).toEqual(['u-cleo']);
  });
});

describe('a Fighter who is out', () => {
  it('Ben withdrew while the draw ran: he sits in Pool 5, and is told nothing', async () => {
    const { deps, scheduler } = world('published', 'standard', 2, ['finn', 'ben']);

    await tellRoundDrawn(deps, 'r2', null);

    expect(Object.keys(told(scheduler)).sort()).toEqual(['u-ann', 'u-cleo', 'u-eve']);
  });
});

describe('the first draw of round 3', () => {
  it('a Fighter cut after round 1 is not told that round 2 is over', async () => {
    const { deps, scheduler } = world('published', 'standard', 3);

    await tellRoundDrawn(deps, 'r2', null);

    expect(Object.keys(told(scheduler)).sort()).toEqual(['u-ann', 'u-ben', 'u-cleo']);
    expect(deps.rankingAfter.mock.calls).toEqual([[T, 2]]);
  });
});

describe('a new draw of round 2', () => {
  it('tells again only those it moved, took in or took out, replacing the first message', async () => {
    const { deps, scheduler } = world();
    const before = new Map<string, SeatWords>([
      // Ann: the same Pool, piste and time.
      ['ann', { pool: 'Pool 5', tier: null, piste: 'Piste 1', at: AT }],
      // Ben: the same Pool and piste, half an hour earlier.
      ['ben', { pool: 'Pool 5', tier: null, piste: 'Piste 1', at: '2026-12-19T12:00:00Z' }],
      // Cleo was in Pool 5 before.
      ['cleo', { pool: 'Pool 5', tier: null, piste: 'Piste 1', at: AT }],
      // Eve went on before; she does not now.
      ['eve', { pool: 'Pool 6', tier: null, piste: null, at: null }],
    ]);

    await tellRoundDrawn(deps, 'r2', before);

    expect(told(scheduler)).toEqual({
      'u-ben': [ANN, POOLS],
      'u-cleo': [CLEO, POOLS],
      'u-eve': [EVE, STANDINGS],
    });
    expect(scheduler.sendImmediateBulk.mock.calls[0]![1]).toEqual({ replace: true });
  });

  it('nobody moved: nothing is sent', async () => {
    const { deps, scheduler } = world();
    const before = new Map<string, SeatWords>([
      ['ann', { pool: 'Pool 5', tier: null, piste: 'Piste 1', at: AT }],
      ['ben', { pool: 'Pool 5', tier: null, piste: 'Piste 1', at: AT }],
      ['cleo', { pool: 'Pool 6', tier: null, piste: null, at: null }],
      ['dan', { pool: 'Pool 6', tier: null, piste: null, at: null }],
    ]);

    await tellRoundDrawn(deps, 'r2', before);

    expect(scheduler.sendImmediateBulk).not.toHaveBeenCalled();
  });
});
