import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { liceBouts } from '../staff/lice-bouts';
import { matchSummaries } from './match-summaries';
import { SUMMARY_BOUTS, summarySeed } from './match-summaries.fixtures';
import { MatchesService } from './matches.service';

/**
 * Both teams of a bout, on request (the plan's call 17): the pad shows who a team's members are. The
 * Pool bout is a team bout here (Lyon against Paris); the three others stay bouts of Fighters.
 */
const slot = (id: string, position: number | null, givenName: string, over: object = {}) => ({
  id,
  position,
  person_id: `person-${id}`,
  is_captain: false,
  retired_at: null,
  persons: {
    given_name: givenName,
    family_name: 'Roux',
    global_person_id: null,
    hema_ratings_id: null,
    global_persons: null,
  },
  ...over,
});
const team = (id: string, size: number, team_slots: object[]) => ({
  id,
  tournament_id: 't1',
  name: id,
  slug: id,
  size,
  seed: null,
  color: null,
  logo_url: null,
  team_slots,
});
/** Written out of order; a member who left, and a Slot of nobody, are not members. */
const LYON = team('lyon', 3, [
  slot('r-zoe', null, 'Zoé'),
  slot('s-2', 2, 'Anna'),
  slot('gone', 3, 'Tom', { retired_at: '2026-01-01T00:00:00Z' }),
  slot('r-bea', null, 'Béa'),
  slot('s-1', 1, 'Léa'),
  slot('s-3', 3, 'x', { person_id: null, persons: null }),
]);
const PARIS = team('paris', 2, []);
/** Written by hand: the database ties a bout's team to `teams` only, not to its Tournament (0282). */
const ELSEWHERE = { ...team('elsewhere', 4, [slot('e-1', 1, 'Eve')]), tournament_id: 't2' };
const LYON_WIRE = {
  size: 3,
  members: [
    { teamSlotId: 's-1', position: 1, name: 'Léa Roux' },
    { teamSlotId: 's-2', position: 2, name: 'Anna Roux' },
    { teamSlotId: 'r-bea', position: null, name: 'Béa Roux' },
    { teamSlotId: 'r-zoe', position: null, name: 'Zoé Roux' },
  ],
};

function over(sides: Record<string, object> = { pool: { red: 'lyon', blue: 'paris' } }) {
  const seed = summarySeed();
  const rows = (seed['matches'] as { rows: Record<string, unknown>[] }).rows.map((row) => {
    const { red = null, blue = null } = (sides[row['id'] as string] ?? {}) as {
      red?: string;
      blue?: string;
    };
    return { ...row, status: 'scheduled', red_team_id: red, blue_team_id: blue };
  });
  const db = mockSupabase({
    ...seed,
    matches: { rows },
    teams: { rows: [PARIS, LYON, ELSEWHERE, team('other', 9, [])] },
  });
  const read = (options?: { withTeams?: boolean }, ids = SUMMARY_BOUTS) =>
    matchSummaries(db.service as never, ids, null, options);
  return { db, read };
}
/** The lines the logs hold: ids and our words only. */
function warned(): unknown[][] {
  return vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined).mock.calls;
}

afterEach(() => vi.restoreAllMocks());

describe('matchSummaries, with the teams', () => {
  it('gives a team side its size and members, the Slot holders then the Reserves', async () => {
    const summary = (await over().read({ withTeams: true })).get('pool');
    expect(summary?.redTeam).toEqual(LYON_WIRE);
  });

  it('gives a team with no names no members', async () => {
    const summary = (await over().read({ withTeams: true })).get('pool');
    expect(summary?.blueTeam).toEqual({ size: 2, members: [] });
  });

  it('gives a side that is no team, or nobody yet, null', async () => {
    const { read } = over({ pool: { blue: 'lyon' } });
    const summaries = await read({ withTeams: true });
    expect(summaries.get('pool')).toMatchObject({ redTeam: null, blueTeam: LYON_WIRE });
    for (const id of ['bracket', 'swiss', 'bare'])
      expect(summaries.get(id)).toMatchObject({ redTeam: null, blueTeam: null });
  });

  it('lays the teams over the summary, and changes nothing else of it', async () => {
    const { redTeam, blueTeam, orders, ...rest } = (await over().read({ withTeams: true })).get(
      'pool',
    )!;
    expect([redTeam, blueTeam, orders]).not.toContain(undefined);
    expect(rest).toEqual((await over().read()).get('pool'));
  });

  it('a team deleted since its bout was read is null, and the other one is not', async () => {
    const lines = warned();
    const { read } = over({ pool: { red: 'deleted', blue: 'lyon' } });
    const summary = (await read({ withTeams: true })).get('pool');
    expect(summary).toMatchObject({ redTeam: null, blueTeam: LYON_WIRE });
    expect(lines).toEqual([
      ['the roster of team deleted on bout pool did not come back, so its members are not sent'],
    ]);
  });

  it('a team of another Tournament is null, and no member of it is named', async () => {
    const lines = warned();
    const { read } = over({ pool: { red: 'lyon', blue: 'elsewhere' } });
    const summary = (await read({ withTeams: true })).get('pool');
    expect(summary).toMatchObject({ redTeam: LYON_WIRE, blueTeam: null });
    expect(lines).toEqual([
      [
        'the roster of team elsewhere on bout pool is of another Tournament, so its members are not sent',
      ],
    ]);
  });

  it('the Tournament is the one of each bout', async () => {
    // The bracket bout is of t2: the team of there is its own, and Lyon is not.
    const lines = warned();
    const { read } = over({
      pool: { red: 'lyon', blue: 'paris' },
      bracket: { red: 'elsewhere', blue: 'lyon' },
    });
    const summaries = await read({ withTeams: true });
    expect(summaries.get('pool')).toMatchObject({ redTeam: LYON_WIRE });
    expect(summaries.get('bracket')).toMatchObject({ redTeam: { size: 4 }, blueTeam: null });
    expect(lines).toEqual([
      [
        'the roster of team lyon on bout bracket is of another Tournament, so its members are not sent',
      ],
    ]);
  });

  it('reads the rosters once for all the bouts, each team once', async () => {
    const { db, read } = over({
      pool: { red: 'lyon', blue: 'paris' },
      swiss: { red: 'paris', blue: 'lyon' },
    });
    const summaries = await read({ withTeams: true });
    expect(summaries.get('swiss')?.blueTeam).toEqual(LYON_WIRE);

    // One page of rows, and the empty page that ends it.
    expect(selectsFor(db.from, 'teams')).toEqual(
      Array(2).fill(
        'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))',
      ),
    );
    const asked = filtersFor(db.from, 'teams', 'in')[0] as [string, string[]];
    expect([asked[0], [...asked[1]].sort()]).toEqual(['id', ['lyon', 'paris']]);
    expect(selectsFor(db.from, 'matches')[0]).toMatch(/, red_team_id, blue_team_id,/);
  });

  it('a list with no team side reads no roster', async () => {
    const { db, read } = over({});
    const summaries = await read({ withTeams: true });
    expect(summaries.get('pool')).toMatchObject({ redTeam: null, blueTeam: null });
    expect(queriedTables(db.from)).not.toContain('teams');
  });

  it('a failed read of the rosters makes a team side unknown, not null, warns, and the summary is answered', async () => {
    // Null says "no team": a pad that keeps a copy would drop the members it holds on one failed read.
    const lines = warned();
    const { db, read } = over({ pool: { red: 'lyon', blue: 'paris' }, swiss: { blue: 'lyon' } });
    const asked = failCall(db.from, { table: 'teams', verb: 'select' });
    const summaries = await read({ withTeams: true });
    expect(asked()).toBe(true);
    expect(summaries.get('pool')).toMatchObject({
      redName: 'Red pool',
      redTeam: 'unknown',
      blueTeam: 'unknown',
    });
    // A side that is no team is still null: the read could not have changed that.
    expect(summaries.get('swiss')).toMatchObject({ redTeam: null, blueTeam: 'unknown' });
    for (const id of ['bracket', 'bare'])
      expect(summaries.get(id)).toMatchObject({ redTeam: null, blueTeam: null });
    expect(summaries.size).toBe(SUMMARY_BOUTS.length);
    // Our words and the code: a database's text can hold a value.
    expect(lines).toEqual([
      ['the rosters of the teams lyon, paris were not read: connection_failure (08006)'],
    ]);
  });
});

describe('the two reads that ask for the teams', () => {
  it("the bout's summary", async () => {
    const { db } = over();
    const none = {} as never;
    const service = new MatchesService(db as never, none, none, none, none);
    const summary = await service.getMatchSummary('pool');
    expect(summary).toMatchObject({ redTeam: LYON_WIRE, blueTeam: { size: 2, members: [] } });
  });

  it("the bout's summary when the rosters are not read: a team side is unknown, no team is null", async () => {
    warned();
    const { db } = over({ pool: { blue: 'lyon' } });
    const asked = failCall(db.from, { table: 'teams', verb: 'select' });
    const none = {} as never;
    const service = new MatchesService(db as never, none, none, none, none);
    const summary = await service.getMatchSummary('pool');
    expect(asked()).toBe(true);
    expect(summary).toMatchObject({ redTeam: null, blueTeam: 'unknown' });
  });

  it("the pad's read of a piste", async () => {
    const { db } = over();
    const { bouts } = await liceBouts(db.service as never, 'lice-1', undefined, { warn: vi.fn() });
    const summaryOf = (id: string) => bouts.find(({ match }) => match['id'] === id)?.summary;
    expect(summaryOf('pool')).toMatchObject({
      redTeam: LYON_WIRE,
      blueTeam: { size: 2, members: [] },
    });
    expect(summaryOf('swiss')).toMatchObject({ redTeam: null, blueTeam: null });
  });

  it("the pad's read of a piste is answered when the rosters are not read, and asks them once", async () => {
    const lines = warned();
    const { db } = over({
      pool: { red: 'lyon', blue: 'paris' },
      swiss: { red: 'paris' },
    });
    const asked = failCall(db.from, { table: 'teams', verb: 'select' });
    const { bouts } = await liceBouts(db.service as never, 'lice-1', undefined, { warn: vi.fn() });
    expect(asked()).toBe(true);
    // A team side not read is unknown (the pad keeps what it holds); a side that is no team is null.
    expect(bouts.map(({ match, summary }) => [match['id'], summary]).sort()).toEqual([
      [
        'pool',
        expect.objectContaining({
          matchLabel: 'L1-P1-M3',
          redTeam: 'unknown',
          blueTeam: 'unknown',
        }),
      ],
      [
        'swiss',
        expect.objectContaining({ matchLabel: 'L1-P1-M3', redTeam: 'unknown', blueTeam: null }),
      ],
    ]);
    expect(selectsFor(db.from, 'teams')).toHaveLength(1);
    expect(lines).toHaveLength(1);
  });
});

// Slice 4 plan, A8: the public bout page links each team's name to the team's page, whose address is
// the Tournament's slug and the team's (`teamLinksOf`). A Fighter's side has no team, so no slug.
describe("matchSummaries, the slugs of a team's page", () => {
  it("gives each team side its team's slug and the bout its Tournament's slug", async () => {
    const seed = summarySeed();
    const rows = (seed['matches'] as { rows: Record<string, unknown>[] }).rows;
    const teamEmbeds = {
      red_team: { logo_url: null, slug: 'lyon-blades' },
      blue_team: { logo_url: null, slug: 'paris-rapiers' },
    };
    const db = mockSupabase({
      ...seed,
      matches: {
        rows: rows.map((row) => (row['id'] === 'pool' ? { ...row, ...teamEmbeds } : row)),
      },
    });

    const summaries = await matchSummaries(db.service as never, ['pool', 'bracket'], null);

    expect(summaries.get('pool')).toMatchObject({
      redTeamSlug: 'lyon-blades',
      blueTeamSlug: 'paris-rapiers',
      tournamentSlug: 'open-longsword',
    });
    expect(summaries.get('bracket')).toMatchObject({
      redTeamSlug: null,
      blueTeamSlug: null,
      tournamentSlug: 'sabre',
    });
  });
});

// The delete report and the AI tools ask for a bout's name: no roster, no member's name.
describe('matchSummaries, without the teams', () => {
  it.each([undefined, {}, { withTeams: false }])(
    'reads no roster and answers no team (%j)',
    async (options) => {
      const { db, read } = over();
      const summaries = await read(options);
      expect(queriedTables(db.from)).not.toContain('teams');
      expect(queriedTables(db.from)).not.toContain('team_slots');
      for (const summary of summaries.values()) {
        expect(summary).not.toHaveProperty('redTeam');
        expect(summary).not.toHaveProperty('blueTeam');
      }
    },
  );
});
