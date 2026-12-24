import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { PROGRAMME_CONFIG_DEFAULTS } from '../programme/dto/programme.dto';
import { readDutyStarts } from './duty-starts';
import { resolveDutyWindows, resolvePhaseBouts, resolvePoolBouts } from './duty-windows';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

/**
 * The seeded double, which applies `.in()`, and decoys: another Pool with an
 * earlier Match, and a Match of the duty's Pool nobody has placed. A read that
 * lost its `.in()` is caught by the `filtersFor` checks — the helper filters
 * again per duty, so the decoy alone would not show it. The decoys and the
 * several-Pools case below hold that per-duty filter. The real `match-lengths`
 * runs underneath, so the lengths are the sheet's. No Match here has a piste and
 * no bar is set, so where a sheet cannot be read, no next bout ends a Match
 * either — `duty-windows.fallback.test.ts` holds that fallback.
 */

const EVENT_A = 'event-a';
const EVENT_B = 'event-b';
const MATCH_COLUMNS =
  'id, pool_id, lice_id, phase_id, scheduled_at, planned_duration_override_minutes';

function match(
  id: string,
  poolId: string | null,
  scheduledAt: string | null,
  over: { phaseId?: string; override?: number | null } = {},
) {
  return {
    id,
    pool_id: poolId,
    lice_id: null,
    phase_id: over.phaseId ?? 'phase-a',
    scheduled_at: scheduledAt,
    planned_duration_override_minutes: over.override ?? null,
  };
}

/** A read is asked again for what follows its last row, until a page comes back empty. */
const pages = <T>(read: T): T[] => [read, read];

const MATCHES = [
  match('a1', 'pool-a', '2026-06-01T10:05:00+00:00'),
  match('a2', 'pool-a', '2026-06-01T10:00:00+00:00'),
  match('a3', 'pool-a', '2026-06-01T14:00:00+00:00'),
  match('a-unplaced', 'pool-a', null),
  match('decoy', 'pool-decoy', '2026-06-01T08:00:00+00:00'),
  match('b1', 'pool-b', '2026-06-02T09:00:00+00:00', { phaseId: 'phase-b' }),
];

function db(over: { sheets?: unknown[]; matches?: unknown } = {}) {
  const supabase = mockSupabase({
    event_programme_configs: {
      rows: (over.sheets ?? [
        { event_id: EVENT_A, config_json: PROGRAMME_CONFIG_DEFAULTS },
        {
          event_id: EVENT_B,
          config_json: { ...PROGRAMME_CONFIG_DEFAULTS, poolMatchDurationMinutes: 11 },
        },
      ]) as Array<Record<string, unknown>>,
    },
    phases: {
      rows: [
        { id: 'phase-a', type: 'pool', tournament_id: 't-a' },
        { id: 'phase-b', type: 'pool', tournament_id: 't-b' },
      ],
    },
    matches: (over.matches ?? { rows: MATCHES }) as Parameters<typeof mockSupabase>[0][string],
    events: {
      rows: [
        { id: EVENT_A, start_date: '2026-06-01', timezone: 'UTC' },
        { id: EVENT_B, start_date: '2026-06-01', timezone: 'UTC' },
      ],
    },
    event_programme_blocks: { rows: [] },
  });
  return { client: supabase.service as unknown as SupabaseClient, supabase };
}

const logger = () => ({ warn: vi.fn() });

/** One duty's next bout, as the many-duty read answers it. */
async function startOf(client: SupabaseClient, duty: Parameters<typeof readDutyStarts>[1][number]) {
  return (await readDutyStarts(client, [duty])).get(duty.id)?.next;
}

describe('readDutyStarts', () => {
  it("starts a Pool duty at its own Pool's earliest placed Match", async () => {
    const { client, supabase } = db();

    const start = await startOf(client, { id: 'd1', matchId: null, poolId: 'pool-a' });

    expect(start).toBe('2026-06-01T10:00:00.000Z');
    expect(selectsFor(supabase.from, 'matches')).toEqual(
      pages(`${MATCH_COLUMNS}, status, started_at, ended_at, end_reason`),
    );
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual(pages(['pool_id', ['pool-a']]));
  });

  it('goes on at the earliest Match that waits, once some have started, and forgets a voided one', async () => {
    const played = (id: string, hour: number, status: string) => ({
      ...match(id, 'pool-a', `2026-06-01T${hour}:00:00+00:00`),
      status,
    });
    const rows = [played('m-1', 10, 'completed'), played('m-2', 11, 'voided')];
    const pool = { id: 'd1', matchId: null, poolId: 'pool-a' };
    const read = async (...more: typeof rows) =>
      (await readDutyStarts(db({ matches: { rows: [...rows, ...more] } }).client, [pool])).get(
        'd1',
      );

    expect(await read(played('m-3', 13, 'scheduled'), played('m-4', 12, 'scheduled'))).toEqual({
      next: '2026-06-01T12:00:00.000Z',
      underWay: true,
      begun: true,
      boutStarts: {
        'm-1': '2026-06-01T10:00:00+00:00',
        'm-3': '2026-06-01T13:00:00+00:00',
        'm-4': '2026-06-01T12:00:00+00:00',
      },
      waiting: ['m-3', 'm-4'],
    });
    expect(await read(played('m-3', 13, 'running'))).toMatchObject({ next: null, underWay: true });
  });

  it('starts a Match duty at its own Match, even when a Pool is named too', async () => {
    const { client, supabase } = db();

    const start = await startOf(client, { id: 'd1', matchId: 'a3', poolId: 'pool-a' });

    expect(start).toBe('2026-06-01T14:00:00.000Z');
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual(pages(['id', ['a3']]));
  });

  it('has no start when nothing it covers is placed', async () => {
    const { client } = db();

    expect(await startOf(client, { id: 'd1', matchId: 'a-unplaced', poolId: null })).toBeNull();
  });

  it('reads nothing for a duty that names neither a Match nor a Pool', async () => {
    const { client, supabase } = db();

    expect(await startOf(client, { id: 'd1', matchId: null, poolId: null })).toBeNull();
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('throws when the Matches cannot be read', async () => {
    const { client } = db({ matches: { data: null, error: { message: 'matches exploded' } } });

    await expect(startOf(client, { id: 'd1', matchId: null, poolId: 'pool-a' })).rejects.toThrow(
      'the read of matches: no code',
    );
  });

  it('times many duties in two reads: each its own, a bout of a Pool apart from the Pool', async () => {
    const { client, supabase } = db();

    const starts = await readDutyStarts(client, [
      { id: 'pool', matchId: null, poolId: 'pool-a' },
      { id: 'bout-of-the-pool', matchId: 'a3', poolId: null },
      { id: 'same-bout', matchId: 'a3', poolId: null },
      { id: 'other-pool', matchId: null, poolId: 'pool-b' },
    ]);

    expect(Object.fromEntries([...starts].map(([id, { next }]) => [id, next]))).toEqual({
      pool: '2026-06-01T10:00:00.000Z',
      'bout-of-the-pool': '2026-06-01T14:00:00.000Z',
      'same-bout': '2026-06-01T14:00:00.000Z',
      'other-pool': '2026-06-02T09:00:00.000Z',
    });
    const reads = filtersFor(supabase.from, 'matches', 'in');
    expect(reads).toHaveLength(4);
    expect(new Set(reads.map((read) => JSON.stringify(read)))).toEqual(
      new Set(['["id",["a3"]]', '["pool_id",["pool-a","pool-b"]]']),
    );
  });

  it('reads the bouts past the first 1000 the database answers', async () => {
    // Two bouts to a page here. Pool B's one bout sorts last: read as one page, it had no start.
    const matches = { rows: MATCHES, maxRows: 2 };
    const starts = await readDutyStarts(db({ matches }).client, [
      { id: 'pool', matchId: null, poolId: 'pool-a' },
      { id: 'other-pool', matchId: null, poolId: 'pool-b' },
    ]);
    expect(starts.get('pool')?.next).toBe('2026-06-01T10:00:00.000Z');
    expect(starts.get('other-pool')?.next).toBe('2026-06-02T09:00:00.000Z');
  });
});

describe('resolveDutyWindows', () => {
  it('reads nothing for no duties', async () => {
    const { client, supabase } = db();

    expect(await resolveDutyWindows(client, logger(), [])).toEqual(new Map());
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("gives a Match duty its Match's window, with the Match's own length beating the sheet", async () => {
    const { client } = db({
      matches: {
        rows: [
          match('plain', 'pool-a', '2026-06-01T10:00:00+00:00'),
          match('long', 'pool-a', '2026-06-01T11:00:00+00:00', { override: 17 }),
        ],
      },
    });

    const windows = await resolveDutyWindows(client, logger(), [
      { id: 'd-plain', eventId: EVENT_A, matchId: 'plain', poolId: null },
      { id: 'd-long', eventId: EVENT_A, matchId: 'long', poolId: null },
    ]);

    expect(windows.get('d-plain')).toEqual({
      startsAt: '2026-06-01T10:00:00.000Z',
      endsAt: '2026-06-01T10:05:00.000Z',
    });
    expect(windows.get('d-long')).toEqual({
      startsAt: '2026-06-01T11:00:00.000Z',
      endsAt: '2026-06-01T11:17:00.000Z',
    });
  });

  it("spans a Pool duty over its own Pool's placed Matches, straggler included", async () => {
    const { client, supabase } = db();

    const windows = await resolveDutyWindows(client, logger(), [
      { id: 'd-pool', eventId: EVENT_A, matchId: null, poolId: 'pool-a' },
    ]);

    // Earliest start 10:00; the 14:00 straggler ends at 14:05. The decoy Pool's
    // 08:00 Match and the unplaced Match add nothing.
    expect(windows.get('d-pool')).toEqual({
      startsAt: '2026-06-01T10:00:00.000Z',
      endsAt: '2026-06-01T14:05:00.000Z',
    });
    expect(selectsFor(supabase.from, 'matches')).toEqual(pages(MATCH_COLUMNS));
  });

  it('gives each of several Pool duties, read together, its own Pool only', async () => {
    const { client } = db();

    const windows = await resolveDutyWindows(client, logger(), [
      { id: 'd-a', eventId: EVENT_A, matchId: null, poolId: 'pool-a' },
      { id: 'd-decoy', eventId: EVENT_A, matchId: null, poolId: 'pool-decoy' },
      { id: 'd-b', eventId: EVENT_B, matchId: null, poolId: 'pool-b' },
    ]);

    expect(windows.get('d-a')).toEqual({
      startsAt: '2026-06-01T10:00:00.000Z',
      endsAt: '2026-06-01T14:05:00.000Z',
    });
    expect(windows.get('d-decoy')).toEqual({
      startsAt: '2026-06-01T08:00:00.000Z',
      endsAt: '2026-06-01T08:05:00.000Z',
    });
    expect(windows.get('d-b')).toEqual({
      startsAt: '2026-06-02T09:00:00.000Z',
      endsAt: '2026-06-02T09:11:00.000Z',
    });
  });

  it('splits a long list of Matches into reads of 200', async () => {
    const { client, supabase } = db();
    const duties = Array.from({ length: 201 }, (_, i) => ({
      id: `d-${i}`,
      eventId: EVENT_A,
      matchId: `m-${i}`,
      poolId: null,
    }));

    await resolveDutyWindows(client, logger(), duties);

    const reads = filtersFor(supabase.from, 'matches', 'in') as Array<[string, string[]]>;
    expect(reads.map(([column, ids]) => [column, ids.length])).toEqual([
      ['id', 200],
      ['id', 1],
    ]);
  });

  it('gives a duty with nothing placed, or no Match and no Pool, no times and reads no sheet', async () => {
    const { client, supabase } = db();

    const windows = await resolveDutyWindows(client, logger(), [
      { id: 'd-unplaced', eventId: EVENT_A, matchId: 'a-unplaced', poolId: null },
      { id: 'd-lice', eventId: EVENT_A, matchId: null, poolId: null },
    ]);

    expect(windows.get('d-unplaced')).toEqual({ startsAt: null, endsAt: null });
    expect(windows.get('d-lice')).toEqual({ startsAt: null, endsAt: null });
    expect(selectsFor(supabase.from, 'event_programme_configs')).toEqual([]);
  });

  it("reads each Event's lengths from that Event's own sheet", async () => {
    const { client, supabase } = db();
    const log = logger();

    const windows = await resolveDutyWindows(client, log, [
      { id: 'd-a', eventId: EVENT_A, matchId: 'a2', poolId: null },
      { id: 'd-b', eventId: EVENT_B, matchId: 'b1', poolId: null },
    ]);

    expect(windows.get('d-a')?.endsAt).toBe('2026-06-01T10:05:00.000Z');
    expect(windows.get('d-b')?.endsAt).toBe('2026-06-02T09:11:00.000Z');
    expect(log.warn).not.toHaveBeenCalled();
    expect(filtersFor(supabase.from, 'event_programme_configs', 'eq')).toEqual(
      expect.arrayContaining([
        ['event_id', EVENT_A],
        ['event_id', EVENT_B],
      ]),
    );
  });

  it("keeps one Event's times when another Event's sheet cannot be read, and says which", async () => {
    const { client } = db({
      sheets: [
        // A stored value the schema refuses: the sheet read throws, by design.
        { event_id: EVENT_A, config_json: { poolMatchDurationMinutes: 0 } },
        { event_id: EVENT_B, config_json: PROGRAMME_CONFIG_DEFAULTS },
      ],
    });
    const log = logger();

    const windows = await resolveDutyWindows(client, log, [
      { id: 'd-a', eventId: EVENT_A, matchId: null, poolId: 'pool-a' },
      { id: 'd-b', eventId: EVENT_B, matchId: 'b1', poolId: null },
    ]);

    // A's duty keeps its start (no length needed) and loses only its end.
    expect(windows.get('d-a')).toEqual({ startsAt: '2026-06-01T10:00:00.000Z', endsAt: null });
    expect(windows.get('d-b')).toEqual({
      startsAt: '2026-06-02T09:00:00.000Z',
      endsAt: '2026-06-02T09:05:00.000Z',
    });
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(String(log.warn.mock.calls[0]?.[0])).toContain(EVENT_A);
    expect(String(log.warn.mock.calls[0]?.[0])).not.toContain(EVENT_B);
  });

  it('answers every duty untimed, and says so, when the Matches cannot be read', async () => {
    const { client } = db({ matches: { data: null, error: { message: 'matches exploded' } } });
    const log = logger();

    const windows = await resolveDutyWindows(client, log, [
      { id: 'd1', eventId: EVENT_A, matchId: 'a1', poolId: null },
      { id: 'd2', eventId: EVENT_B, matchId: null, poolId: 'pool-b' },
    ]);

    expect([...windows.entries()]).toEqual([
      ['d1', { startsAt: null, endsAt: null }],
      ['d2', { startsAt: null, endsAt: null }],
    ]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(String(log.warn.mock.calls[0]?.[0])).toContain('the read of matches: no code');
    expect(String(log.warn.mock.calls[0]?.[0])).toContain(EVENT_A);
  });
});

const at = (iso: string) => Date.parse(iso);

/** A fighter's block reads the status, and the teams and result (ruling 1275). */
const BLOCK_COLUMNS = `${MATCH_COLUMNS}, status, red_team_id, blue_team_id, winner_team_id, end_reason`;

/** A bout's window as the block reads answer it. */
const windowOf = (
  row: ReturnType<typeof match> & { status: string; [team: string]: unknown },
  endMs: number | null,
) => ({
  id: row.id,
  poolId: row.pool_id,
  phaseId: row.phase_id,
  status: row.status,
  startMs: row.scheduled_at === null ? null : at(row.scheduled_at),
  endMs,
  teams: {
    red: row['red_team_id'] ?? null,
    blue: row['blue_team_id'] ?? null,
    winner: row['winner_team_id'] ?? null,
    endReason: row['end_reason'] ?? null,
  },
});

describe('resolvePoolBouts', () => {
  /**
   * Pool X's earliest start and latest end both sit in MIDDLE rows, so neither "first row" nor
   * "last row" can pass for the span. Pool Y is read in the same call; the decoy Pool, earlier
   * and later than both, is never asked about. A voided row comes back too, with its status:
   * the span (`blockSpans`) skips it.
   */
  const live = (row: ReturnType<typeof match>) => ({ ...row, status: 'scheduled' });
  const x1 = live(match('x1', 'pool-x', '2026-06-01T10:30:00+00:00'));
  const x2 = live(match('x2', 'pool-x', '2026-06-01T10:00:00+00:00'));
  const x3 = live(match('x3', 'pool-x', '2026-06-01T11:10:00+00:00'));
  const xVoid = { ...match('x4-void', 'pool-x', '2026-06-01T12:00:00+00:00'), status: 'voided' };
  const xUnplaced = live(match('x9-unplaced', 'pool-x', null));
  const y1 = live(match('y1', 'pool-y', '2026-06-01T15:00:00+00:00'));
  const decoy = live(match('decoy', 'pool-decoy', '2026-06-01T08:00:00+00:00'));
  const POOLS = [x1, x2, x3, xVoid, xUnplaced, y1, decoy];

  it('answers every bout of each Pool, whoever fights it, with its planned window and status', async () => {
    const { client, supabase } = db({ matches: { rows: POOLS } });

    const bouts = await resolvePoolBouts(client, logger(), EVENT_A, ['pool-x', 'pool-y']);

    // Five minutes each, from Event A's sheet.
    expect(bouts).toEqual([
      windowOf(x1, at('2026-06-01T10:35:00Z')),
      windowOf(x2, at('2026-06-01T10:05:00Z')),
      windowOf(x3, at('2026-06-01T11:15:00Z')),
      windowOf(xVoid, at('2026-06-01T12:05:00Z')),
      windowOf(xUnplaced, null),
      windowOf(y1, at('2026-06-01T15:05:00Z')),
    ]);
    // The duties' columns and `status`: the person page's span skips a voided row.
    expect(selectsFor(supabase.from, 'matches')).toEqual(pages(BLOCK_COLUMNS));
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual(
      pages(['pool_id', ['pool-x', 'pool-y']]),
    );
  });

  it('reads nothing for a fighter in no Pool', async () => {
    const { client, supabase } = db();

    expect(await resolvePoolBouts(client, logger(), EVENT_A, [])).toEqual([]);
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('keeps every start and, with no next bout, loses every end, and says so, when the sheet cannot be read', async () => {
    const { client } = db({
      matches: { rows: POOLS },
      sheets: [{ event_id: EVENT_A, config_json: { poolMatchDurationMinutes: 0 } }],
    });
    const log = logger();

    const bouts = await resolvePoolBouts(client, log, EVENT_A, ['pool-x', 'pool-y']);

    expect(bouts.map((bout) => [bout.id, bout.startMs, bout.endMs])).toEqual([
      ['x1', at('2026-06-01T10:30:00Z'), null],
      ['x2', at('2026-06-01T10:00:00Z'), null],
      ['x3', at('2026-06-01T11:10:00Z'), null],
      ['x4-void', at('2026-06-01T12:00:00Z'), null],
      ['x9-unplaced', null, null],
      ['y1', at('2026-06-01T15:00:00Z'), null],
    ]);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(String(log.warn.mock.calls[0]?.[0])).toContain(EVENT_A);
    expect(String(log.warn.mock.calls[0]?.[0])).toContain('Pool spans');
  });

  it('throws when the Matches cannot be read: a Pool read as empty would look free (ruling 1138)', async () => {
    const { client } = db({ matches: { data: null, error: { message: 'matches exploded' } } });
    const log = logger();

    await expect(resolvePoolBouts(client, log, EVENT_A, ['pool-x'])).rejects.toThrow(
      'the read of matches: no code',
    );
    expect(log.warn).not.toHaveBeenCalled();
  });
});

describe('resolvePhaseBouts', () => {
  /**
   * A bracket phase reaches its Final, whoever fights it (operator, 2026-11-23). Its voided row
   * comes back with its status, for the span to skip (a replayed slot keeps one beside its live
   * Match). Phase B, a Swiss phase, is read in the same call.
   */
  // A team bout: Paris beat Lyon, and the bout says so.
  const f1 = {
    ...match('f1', null, '2026-06-01T10:30:00+00:00'),
    status: 'completed',
    red_team_id: 'team-lyon',
    blue_team_id: 'team-paris',
    winner_team_id: 'team-paris',
    end_reason: 'points',
  };
  const fVoid = { ...match('f2-void', null, '2026-06-01T18:00:00+00:00'), status: 'voided' };
  const g1 = {
    ...match('g1', null, '2026-06-01T16:00:00+00:00', { phaseId: 'phase-b' }),
    status: 'scheduled',
  };
  const PHASES = [f1, fVoid, g1];

  it('answers every bout of each phase, voided ones too, with its planned window and status', async () => {
    const { client, supabase } = db({ matches: { rows: PHASES } });

    const bouts = await resolvePhaseBouts(client, logger(), EVENT_A, ['phase-a', 'phase-b']);

    expect(bouts).toEqual([
      windowOf(f1, at('2026-06-01T10:35:00Z')),
      windowOf(fVoid, at('2026-06-01T18:05:00Z')),
      windowOf(g1, at('2026-06-01T16:05:00Z')),
    ]);
    expect(selectsFor(supabase.from, 'matches')).toEqual(pages(BLOCK_COLUMNS));
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual(
      pages(['phase_id', ['phase-a', 'phase-b']]),
    );
  });

  it('throws when the Matches cannot be read: a bracket read as empty would look free (ruling 1138)', async () => {
    const { client } = db({ matches: { data: null, error: { message: 'matches exploded' } } });
    const log = logger();

    await expect(resolvePhaseBouts(client, log, EVENT_A, ['phase-a'])).rejects.toThrow(
      'the read of matches: no code',
    );
    expect(log.warn).not.toHaveBeenCalled();
  });
});
