import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { liceBouts } from '../staff/lice-bouts';
import { matchSummaries, SUMMARY_TOURNAMENT_SELECT } from './match-summaries';
import { SUMMARY_BOUTS, summarySeed } from './match-summaries.fixtures';
import { MatchesService } from './matches.service';

/**
 * The summary carries the Tournament's blind line-up switch and each team bout's declared pair
 * (slice 5, Call 6): the pad's summary, the piste read and the public summary all read it here. The
 * Pool and the Swiss bout are team bouts on piste 1 (Lyon against Paris); the two others stay bouts
 * of Fighters.
 */

const team = (id: string) => ({
  id,
  tournament_id: 't1',
  name: id,
  slug: id,
  size: 1,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: [],
});

/** One place of a stored pair, as `ORDERS_SELECT` reads it, and the filter's column. */
const place = (id: string, matchId: string, teamId: string) => ({
  id,
  match_id: matchId,
  team_id: teamId,
  place: 1,
  position: 1,
  team_slot_id: null,
  client_uuid: `pair-${matchId}`,
  recorded_at: '2026-12-01T10:00:00+00:00',
  voided: false,
  team_slots: null,
});
const NOBODY = { position: 1, teamSlotId: null, name: null, removed: false };
const pairOf = (matchId: string) => ({
  clientUuid: `pair-${matchId}`,
  recordedAt: '2026-12-01T10:00:00.000Z',
  teams: [
    { teamId: 'lyon', places: [NOBODY] },
    { teamId: 'paris', places: [NOBODY] },
  ],
});

const TEAM_BOUTS = { pool: true, swiss: true } as Record<string, boolean>;

function over(teamBouts = TEAM_BOUTS, blind: Record<string, boolean> = { t1: true }) {
  const seed = summarySeed();
  const rows = (seed['matches'] as { rows: Record<string, unknown>[] }).rows.map((row) => {
    const teamed = teamBouts[row['id'] as string] === true;
    return {
      ...row,
      status: 'scheduled',
      red_team_id: teamed ? 'lyon' : null,
      blue_team_id: teamed ? 'paris' : null,
    };
  });
  const tournaments = (seed['tournaments'] as { rows: Record<string, unknown>[] }).rows.map(
    (row) => ({ ...row, blind_line_up: blind[row['id'] as string] === true }),
  );
  const db = mockSupabase({
    ...seed,
    matches: { rows },
    tournaments: { rows: tournaments },
    teams: { rows: [team('lyon'), team('paris')] },
    match_orders: {
      rows: [
        place('o-1', 'pool', 'lyon'),
        place('o-2', 'pool', 'paris'),
        place('o-3', 'swiss', 'paris'),
        place('o-4', 'swiss', 'lyon'),
        { ...place('o-5', 'pool', 'lyon'), voided: true, client_uuid: 'old' },
      ],
    },
  });
  const read = (options?: { withTeams?: boolean }, ids = SUMMARY_BOUTS) =>
    matchSummaries(db.service as never, ids, null, options);
  return { db, read };
}

let warned: () => string[];

beforeEach(() => {
  warned = warningsOf('SummaryTeams');
});
afterEach(() => vi.restoreAllMocks());

describe('the declared pair on the summary', () => {
  it("is each team bout's pair, read once for all the bouts", async () => {
    const { db, read } = over();

    const summaries = await read({ withTeams: true });

    expect(summaries.get('pool')?.orders).toEqual(pairOf('pool'));
    expect(summaries.get('swiss')?.orders).toEqual(pairOf('swiss'));
    expect(summaries.get('bracket')?.orders).toBeNull();
    expect(summaries.get('bare')?.orders).toBeNull();
    // One page of rows, and the empty page that ends it: never a read per bout.
    const asked = filtersFor(db.from, 'match_orders', 'in') as Array<[string, string[]]>;
    expect(asked.map(([column, ids]) => [column, [...ids].sort()])).toEqual([
      ['match_id', ['pool', 'swiss']],
      ['match_id', ['pool', 'swiss']],
    ]);
    expect(selectsFor(db.from, 'match_orders')).toEqual(
      Array(2).fill(
        'id, match_id, team_id, place, position, team_slot_id, client_uuid, recorded_at, team_slots(person_id, persons(given_name, family_name))',
      ),
    );
    expect(filtersFor(db.from, 'match_orders', 'eq')).toEqual(Array(2).fill(['voided', false]));
    expect(warned()).toEqual([]);
  });

  it('is null on a team bout with no pair', async () => {
    const { read } = over({ ...TEAM_BOUTS, bare: true });

    const summaries = await read({ withTeams: true });

    expect(summaries.get('bare')).toMatchObject({ redTeam: { size: 1 }, orders: null });
    expect(summaries.get('pool')?.orders).toEqual(pairOf('pool'));
  });

  it('is not read for bouts of Fighters only', async () => {
    const { db, read } = over({});

    const summaries = await read({ withTeams: true });

    for (const id of SUMMARY_BOUTS) expect(summaries.get(id)?.orders).toBeNull();
    expect(queriedTables(db.from)).not.toContain('match_orders');
  });

  it('a failed read makes each team bout’s pair unknown, logs it once, and the summary stays', async () => {
    const { db, read } = over();
    const asked = failCall(db.from, { table: 'match_orders', verb: 'select' });

    const summaries = await read({ withTeams: true });

    expect(asked()).toBe(true);
    expect(summaries.get('pool')).toMatchObject({
      redName: 'Red pool',
      redTeam: { size: 1, members: [] },
      orders: 'unknown',
    });
    expect(summaries.get('swiss')?.orders).toBe('unknown');
    expect(summaries.get('bracket')?.orders).toBeNull();
    expect(summaries.size).toBe(SUMMARY_BOUTS.length);
    // The bout ids and the code: no name, no database text.
    expect(warned()).toEqual([
      'the declared orders of the bouts pool, swiss were not read: connection_failure (08006)',
    ]);
  });

  it('is not on a summary read without the teams', async () => {
    const { db, read } = over();

    const summary = (await read()).get('pool');

    expect(summary).not.toHaveProperty('orders');
    expect(queriedTables(db.from)).not.toContain('match_orders');
  });

  it("is on the bout's summary and on the pad's read of a piste", async () => {
    const { db } = over();
    const none = {} as never;
    const service = new MatchesService(db as never, none, none, none, none);
    expect(await service.getMatchSummary('pool')).toMatchObject({ orders: pairOf('pool') });

    const { bouts } = await liceBouts(db.service as never, 'lice-1', undefined, { warn: vi.fn() });
    const summaryOf = (id: string) => bouts.find(({ match }) => match['id'] === id)?.summary;
    expect(summaryOf('pool')).toMatchObject({ orders: pairOf('pool') });
    expect(summaryOf('swiss')).toMatchObject({ orders: pairOf('swiss') });
  });
});

describe('the blind line-up switch on the summary', () => {
  it("is the bout's Tournament's, on every summary, and read by its select", async () => {
    const { db, read } = over(TEAM_BOUTS, { t1: true });

    const summaries = await read();

    expect(summaries.get('pool')?.blindLineUp).toBe(true);
    // The bracket bout is of t2, whose switch is off.
    expect(summaries.get('bracket')?.blindLineUp).toBe(false);
    expect(selectsFor(db.from, 'tournaments')).toEqual([SUMMARY_TOURNAMENT_SELECT]);
    expect(SUMMARY_TOURNAMENT_SELECT).toBe(
      'id, weapon, name, slug, scoring_config_json, blind_line_up, seat_weapons, armoury, presentation_from, events(status)',
    );
  });

  it('is off when the Tournament says off, or says nothing', async () => {
    const { read } = over(TEAM_BOUTS, {});

    const summaries = await read();

    expect(summaries.get('pool')?.blindLineUp).toBe(false);
  });
});
