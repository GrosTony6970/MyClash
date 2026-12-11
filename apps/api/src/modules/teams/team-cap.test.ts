/**
 * An out team frees its place under the cap (slice 8, ruling 1366), as a withdrawn Fighter does.
 *
 * The story: "Team Longsword" takes at most 4 teams. Lyon Blades, Paris Fers, Nice Lames and Metz
 * Épées are in it. Marc withdrew Lyon: the page says 3 / 4, so "Add team" takes Grenoble. Lyon's
 * slug stays taken (`teams_tournament_slug_key` holds every team). With Grenoble in, the
 * Tournament is full again: bringing Lyon back is refused, with nothing written.
 */
import { ConflictException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import type * as MatchRuleset from '../phases/match-ruleset';
import {
  answer,
  BACK,
  LYON,
  LYON_PARIS_FORFEITED,
  LYON_SINCE,
  lyonRow,
  lyonsRecord,
  NO_OUT_OPPONENT,
  NOW,
  T,
  teamDoor,
} from './team-status.fixtures';
import { TeamsService } from './teams.service';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  tournamentOfBout: vi.fn(() => Promise.resolve(T)),
  matchRulesetForTournament: vi.fn(() => Promise.resolve({ match_rules_id: 'rules-longsword' })),
  restampAfterInsert: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

/** The cap's one read of the teams (`teamsUnderCap`): every slug, and each team's status. */
const CAP_READ = 'slug, out_status';

const team = (slug: string, outStatus: string | null = null) => ({
  id: `team-${slug}`,
  tournament_id: T,
  name: slug,
  slug,
  out_status: outStatus,
});
const LYON_OUT = team('lyon-blades', 'withdrawn');
const PARIS_NICE_METZ = [team('paris-fers'), team('nice-lames'), team('metz-epees')];

async function refusalOf(pending: Promise<unknown>): Promise<unknown> {
  const error = await pending.then(
    () => null,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

describe('"Add team" counts the teams still in against the cap', () => {
  const addTeam = (rows: ReturnType<typeof team>[]) => {
    const db = mockSupabase({
      tournaments: {
        rows: [
          {
            id: T,
            max_participants: 4,
            team_default_size: 3,
            entrant_kind: 'team',
            team_rules: [],
          },
        ],
      },
      teams: { rows, returning: { id: 'team-new', logo_url: null } },
    });
    const teams = new TeamsService({ service: db.service } as never, {} as never);
    return { db, teams };
  };

  it('Lyon out, 3 / 4: Grenoble is added', async () => {
    const { db, teams } = addTeam([LYON_OUT, ...PARIS_NICE_METZ]);

    await teams.create(T, { name: 'Grenoble' });

    expect(writesTo(db, 'teams').map((write) => write.row)).toEqual([
      { tournament_id: T, name: 'Grenoble', slug: 'grenoble', size: 3, color: null, seed: null },
    ]);
    expect(selectsFor(db.from, 'teams')[0]).toBe(CAP_READ);
    expect(filtersFor(db.from, 'teams', 'eq')[0]).toEqual(['tournament_id', T]);
  });

  it("an out team's slug stays taken: Lyon-Blades gets lyon-blades-2", async () => {
    const { db, teams } = addTeam([LYON_OUT, ...PARIS_NICE_METZ]);

    await teams.create(T, { name: 'Lyon-Blades' });

    expect(writesTo(db, 'teams').map((write) => write.row)).toMatchObject([
      { slug: 'lyon-blades-2' },
    ]);
  });

  it('nobody out, 4 / 4: refused tournament_full, nothing written', async () => {
    const { db, teams } = addTeam([team('lyon-blades'), ...PARIS_NICE_METZ]);

    expect(await refusalOf(teams.create(T, { name: 'Grenoble' }))).toEqual({
      reason: 'tournament_full',
      message: 'This Tournament has its maximum number of teams.',
      teamCount: 4,
      maxParticipants: 4,
    });
    expect(writesTo(db, 'teams')).toEqual([]);
  });
});

describe('"Bring back" takes a place: refused while the teams still in fill the cap', () => {
  /** Team Longsword as the door reads it, with its cap. */
  const longsword = (cap: number | null) => ({
    tournaments: {
      rows: [
        {
          id: T,
          event_id: 'e-1',
          penalty_ruleset_id: null,
          forfeit_rules: null,
          max_participants: cap,
        },
      ],
    },
  });
  /** The cap's read of the teams, answered in turn after the door's read of Lyon. */
  const capRead = (rows: ReturnType<typeof team>[]): ChainResult => ({ data: rows, error: null });

  it('Lyon out, Grenoble added, 4 / 4: team_back_full, nothing written, no audit', async () => {
    const { db, completion, press } = teamDoor({
      teams: [
        answer(lyonRow('withdrawn', LYON_SINCE)),
        capRead([LYON_OUT, ...PARIS_NICE_METZ, team('grenoble')]),
      ],
      bouts: [LYON_PARIS_FORFEITED],
      forfeits: [lyonsRecord()],
      more: longsword(4),
    });

    expect(await refusalOf(press(BACK))).toEqual({
      reason: 'team_back_full',
      message: 'This Tournament has its maximum number of teams: this team cannot come back now.',
      teamCount: 4,
      maxParticipants: 4,
    });
    expect(db.writes).toEqual([]);
    expect(completion.onBoutPutBack).not.toHaveBeenCalled();
    // The cap, then the count: after the stale checks, before the status write.
    expect(queriedTables(db.from).slice(-2)).toEqual(['tournaments', 'teams']);
    expect(selectsFor(db.from, 'tournaments').at(-1)).toBe('max_participants');
    expect(filtersFor(db.from, 'tournaments', 'eq').at(-1)).toEqual(['id', T]);
    expect(selectsFor(db.from, 'teams')).toEqual([
      'id, name, tournament_id, out_status, out_since',
      CAP_READ,
    ]);
    expect(filtersFor(db.from, 'teams', 'eq').slice(-1)).toEqual([['tournament_id', T]]);
  });

  // Closing review 8-2 M5: stale before full. Lyon is back already (another organiser), and the
  // Tournament is full: the screen's stale press is told the list changed, not that it is full.
  it('a stale Bring back on a full Tournament: team_status_changed, nothing written', async () => {
    const { db, press } = teamDoor({
      teams: [answer(lyonRow()), capRead([team('lyon-blades'), ...PARIS_NICE_METZ])],
      bouts: [LYON_PARIS_FORFEITED],
      forfeits: [lyonsRecord()],
      more: longsword(4),
    });

    expect(await refusalOf(press(BACK))).toEqual({
      reason: 'team_status_changed',
      message: 'This team changed since it was read: read the list again.',
    });
    expect(db.writes).toEqual([]);
    expect(selectsFor(db.from, 'teams')).toEqual([
      'id, name, tournament_id, out_status, out_since',
    ]);
  });

  it('Lyon out, 3 / 4: Lyon comes back and Lyon–Paris is put back', async () => {
    const { db, press } = teamDoor({
      teams: [
        answer(lyonRow('withdrawn', LYON_SINCE)),
        capRead([LYON_OUT, ...PARIS_NICE_METZ]),
        answer({ id: LYON, out_status: null, out_since: null }),
        answer(lyonRow()),
        NO_OUT_OPPONENT,
      ],
      bouts: [LYON_PARIS_FORFEITED],
      forfeits: [lyonsRecord()],
      more: longsword(4),
    });

    expect(await press(BACK)).toEqual({ outStatus: null, forfeited: 0, broughtBack: 1 });
    expect(writesTo(db, 'teams').map((write) => write.row)).toEqual([
      { out_status: null, out_since: null, updated_at: NOW },
    ]);
  });
});
