import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { PoolStandingsService } from './pool-standings.service';
import {
  CORRECTED,
  CORRECTED_MID_DUEL,
  CORRECTION,
  DUELS_FORMAT,
  FOUGHT,
  LYON_PARIS,
} from './duel-points.fixtures';

/**
 * A Pool of teams fought as series of duels (slice 6 plan, calls 19, 24, 25, 26): a bout's points
 * are the sum of its duels, read under the Tournament's format of now. Lyon beat Paris 5–2, 3–5,
 * 5–4 (`duel-points.fixtures.ts`). The anti-goal: a Pool with no duels reads each bout's row, so
 * an individual best-of keeps its last round's points.
 */

const registry = createRulesetRegistry();
const resolver = {
  resolve: async (code: string, version: string) =>
    registry.has(code, version) ? registry.get(code, version) : null,
};

const team = (id: string, name: string): SupabaseRow => ({
  registration_id: null,
  team_id: id,
  registrations: null,
  teams: { id, name, color: null, logo_url: null },
});
const fighter = (id: string, given: string): SupabaseRow => ({
  registration_id: id,
  team_id: null,
  registrations: {
    id,
    persons: { id: `p-${id}`, given_name: given, family_name: 'Test', clubs: null },
  },
  teams: null,
});
const inPool = (bout: SupabaseRow): SupabaseRow => ({
  pool_id: 'pool-1',
  phase_id: 'phase-1',
  ...bout,
});

/** A Lyon forfeit of the bout: its `score_policy`, live, a forfeit (`injury`). */
const lyonForfeits = (policy: string): SupabaseRow => ({
  ...CORRECTION,
  id: 'f-lyon',
  reason: 'injury',
  score_policy: policy,
});

function standings(
  format: Record<string, unknown>,
  seats: SupabaseRow[],
  bouts: SupabaseRow[],
  forfeits: SupabaseRow[] = [],
  engine = { code: 'TF_v1', version: '1.0.0' },
) {
  const supabase = mockSupabase({
    tournaments: {
      rows: [
        {
          id: 't-1',
          ruleset_code: engine.code,
          ruleset_version: engine.version,
          ruleset_config: { matchFormat: format },
        },
      ],
    },
    phases: { rows: [{ id: 'phase-1', tournament_id: 't-1', type: 'pool' }] },
    pools: {
      rows: [
        { id: 'pool-1', name: 'Pool 1', phase_id: 'phase-1', sort_order: 0, pool_members: seats },
      ],
    },
    matches: { rows: bouts.map(inPool) },
    exchanges: { rows: [] },
    match_forfeits: { rows: forfeits },
  });
  const service = new PoolStandingsService(supabase as never, resolver as never);
  const rowsOf = async () => {
    const result = await service.getPoolStandings('t-1', 'overall', 1);
    return 'rows' in result ? result.rows : [];
  };
  const statsOf = async (entrantId: string) =>
    (await rowsOf()).find((row) => row.entrantId === entrantId)?.stats;
  return { supabase, statsOf, rowsOf };
}

const TEAMS = [team('team-lyon', 'Lyon'), team('team-paris', 'Paris')];

/** Duels 1 and 2 closed, 8–7 to Lyon; then Lyon forfeits the Match. */
const forfeitedBout = (over: SupabaseRow): SupabaseRow => ({
  ...LYON_PARIS,
  rounds_json: FOUGHT.slice(0, 2),
  red_round_wins: 1,
  blue_round_wins: 1,
  winner_team_id: 'team-paris',
  end_reason: 'forfeit',
  ...over,
});

describe('a Pool of duel bouts: the points are the sum of the duels', () => {
  it("Lyon–Paris 5–2, 3–5, 5–4: Lyon's Points scored 13, conceded 11, Differential 2", async () => {
    const { statsOf } = standings(DUELS_FORMAT, TEAMS, [LYON_PARIS]);

    expect(await statsOf('team-lyon')).toMatchObject({ ptsScored: 13, ptsConceded: 11, diff: 2 });
    expect(await statsOf('team-paris')).toMatchObject({ ptsScored: 11, ptsConceded: 13 });
  });

  it('reads the duels and the live forfeit policy, whole', async () => {
    const { supabase, statsOf } = standings(DUELS_FORMAT, TEAMS, [LYON_PARIS]);

    await statsOf('team-lyon');

    expect(selectsFor(supabase.from, 'matches')).toEqual([
      'id, pool_id, status, red_registration_id, blue_registration_id, red_team_id, blue_team_id, red_score, blue_score, winner_registration_id, winner_team_id, end_reason, rounds_json, current_round',
    ]);
    expect(selectsFor(supabase.from, 'match_forfeits')).toEqual([
      'match_id, forfeiting_registration_id, forfeiting_team_id, score_policy, reason',
    ]);
    expect(filtersFor(supabase.from, 'match_forfeits', 'is')).toEqual([
      ['voided_at', null],
      ['replaced_at', null],
    ]);
  });

  // Paris is given the Match while duel 3 stands at 2–1 (ruling 2055): the score stays, so do its points.
  it('a winner decision keeps the points of the open duel, and is no forfeit of anybody', async () => {
    const bout = { ...CORRECTED_MID_DUEL, red_score: 2, blue_score: 1 };
    const decision = { ...CORRECTION, reason: 'referee_decision', score_policy: 'keep_current' };
    const { statsOf } = standings(DUELS_FORMAT, TEAMS, [bout], [decision]);

    expect(await statsOf('team-lyon')).toMatchObject({ ptsScored: 10, ptsConceded: 8, F: 0 });
    const lost = standings(DUELS_FORMAT, TEAMS, [bout], [{ ...decision, reason: 'injury' }]);
    expect(await lost.statsOf('team-lyon'), 'a forfeit is one').toMatchObject({ F: 1 });
    const typed = standings(DUELS_FORMAT, TEAMS, [CORRECTED_MID_DUEL], [CORRECTION]);
    expect(await typed.statsOf('team-lyon')).toMatchObject({ ptsScored: 8, ptsConceded: 7 });
  });

  it('a whole-Match forfeit in duel 3 adds the open duel, its 0–10: 8–17', async () => {
    const bout = forfeitedBout({ current_round: 3, red_score: 0, blue_score: 10 });
    const { statsOf } = standings(DUELS_FORMAT, TEAMS, [bout], [lyonForfeits('fixed_loss')]);

    expect(await statsOf('team-lyon')).toMatchObject({ ptsScored: 8, ptsConceded: 17 });
  });

  it('a forfeit at the break before duel 3 under fixed_loss adds its 0–10 as a duel: 8–17', async () => {
    const bout = forfeitedBout({ current_round: 2, red_score: 0, blue_score: 10 });
    const { statsOf } = standings(DUELS_FORMAT, TEAMS, [bout], [lyonForfeits('fixed_loss')]);

    expect(await statsOf('team-lyon')).toMatchObject({ ptsScored: 8, ptsConceded: 17 });
  });

  it('the same break under keep_current adds nothing: the row is duel 2 again, 8–7', async () => {
    const bout = forfeitedBout({ current_round: 2, red_score: 3, blue_score: 5 });
    const { statsOf } = standings(DUELS_FORMAT, TEAMS, [bout], [lyonForfeits('keep_current')]);

    expect(await statsOf('team-lyon')).toMatchObject({ ptsScored: 8, ptsConceded: 7 });
  });

  it('an admin_correction of 0–10 moves the result, never the points: 13 scored, 11 conceded', async () => {
    const { statsOf } = standings(DUELS_FORMAT, TEAMS, [CORRECTED], [CORRECTION]);

    expect(await statsOf('team-lyon')).toMatchObject({
      W: 0,
      L: 1,
      ptsScored: 13,
      ptsConceded: 11,
    });
  });

  it('the same correction while duel 3 runs at 2–1 never enters the points either: 8–7', async () => {
    const { statsOf } = standings(DUELS_FORMAT, TEAMS, [CORRECTED_MID_DUEL], [CORRECTION]);

    expect(await statsOf('team-lyon')).toMatchObject({ L: 1, ptsScored: 8, ptsConceded: 7 });
  });
});

describe('a Points cap Pool of duel bouts ranks on the summed points', () => {
  /** A duel closed on time, as `rounds_json` holds it. */
  const won = (round: number, redScore: number, blueScore: number) => ({
    round,
    redScore,
    blueScore,
    winnerColor: redScore > blueScore ? 'red' : 'blue',
    endReason: 'time_limit',
  });
  /** `red` beats Nice 2 duels to 1; the row holds its last duel. */
  const beatsNice = (id: string, red: string, duels: ReturnType<typeof won>[]): SupabaseRow => ({
    ...LYON_PARIS,
    id,
    red_team_id: red,
    blue_team_id: 'team-nice',
    winner_team_id: red,
    red_score: duels[2]!.redScore,
    blue_score: duels[2]!.blueScore,
    rounds_json: duels,
  });

  it('Lyon and Paris each beat Nice: Lyon first on Differential 9 to 7, though it lost its last duel', async () => {
    // Lyon 5–0, 5–0, 0–1: 10–1, Differential 9; its last duel alone reads −1.
    // Paris 1–0, 1–0, 5–0: 7–0, Differential 7; its last duel alone reads 5.
    const lyon = beatsNice('m-lyon', 'team-lyon', [won(1, 5, 0), won(2, 5, 0), won(3, 0, 1)]);
    const paris = beatsNice('m-paris', 'team-paris', [won(1, 1, 0), won(2, 1, 0), won(3, 5, 0)]);
    const teams = [...TEAMS, team('team-nice', 'Nice')];
    const pointsCap = { code: 'Generic_PointsCap', version: '1.1.0' };
    const { rowsOf } = standings(DUELS_FORMAT, teams, [lyon, paris], [], pointsCap);

    const rows = await rowsOf();

    expect(rows.map((row) => [row.entrantId, row.stats['W'], row.stats['diff']])).toEqual([
      ['team-lyon', 1, 9],
      ['team-paris', 1, 7],
      ['team-nice', 0, -16],
    ]);
  });
});

describe('a Pool with no duels (the anti-goal)', () => {
  it('an individual best-of 3, 5–2 and 5–4: Points scored 5, its last round', async () => {
    const bout: SupabaseRow = {
      id: 'm-best-of',
      status: 'completed',
      red_registration_id: 'reg-ana',
      blue_registration_id: 'reg-bea',
      winner_registration_id: 'reg-ana',
      end_reason: 'time_limit',
      red_score: 5,
      blue_score: 4,
      current_round: 2,
      rounds_json: [FOUGHT[0], { ...FOUGHT[2], round: 2 }],
    };
    const fighters = [fighter('reg-ana', 'Ana'), fighter('reg-bea', 'Bea')];
    const { statsOf } = standings({ bestOf: { pool: 3, bracket: 1, finals: 1 } }, fighters, [bout]);

    expect(await statsOf('reg-ana')).toMatchObject({ ptsScored: 5, ptsConceded: 4 });
  });
});
