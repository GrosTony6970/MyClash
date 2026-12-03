import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { selectsFor, supabaseChain } from '../../common/testing/supabase-chain';
import {
  BOUT,
  hit,
  RUNNING_EVENT,
  setup,
  storedBout,
} from './scoring.service.corrections.fixtures';
import { MATCH_ROW_SELECT } from './scoring.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

afterEach(() => vi.restoreAllMocks());

/**
 * Survivor on the server (slice 3 plan, S2): the scorer reads each hit's stamp and both team
 * sizes, and the bout ends `team_out` on the hit that puts a team out. Who wins is S3's
 * (`endWinnerSideId`), so no case here names a winner.
 *
 * Paris (red) hits Lyon (blue). Teams of 3, "each team on its own, 5 points": Lyon is out when
 * each of its three Fighters has taken 5. The cap of 10 is hidden under survivor, so it must not
 * end these bouts; on a bout not under survivor it does.
 */

/** The bout's copy of its rules, with survivor's rule in it; `bestOf` for every phase. */
const survivorRules = (bestOf = 1) => ({
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: {
    matchFormat: {
      pointCap: 10,
      bestOf: { pool: bestOf, bracket: bestOf, finals: bestOf },
      levelAtTime: {
        pool: [{ kind: 'draw' }],
        bracket: [{ kind: 'sudden_death' }],
        finals: [{ kind: 'sudden_death' }],
      },
      teamSwap: { count: 'points', every: 5, who: 'own' },
    },
  },
  scoring_config_json: {},
});

/** A team bout in play, each team's size as the read embeds it. */
const teamBout = (over: Record<string, unknown> = {}) =>
  storedBout({
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: 'team-paris',
    blue_team_id: 'team-lyon',
    red_team: { size: 3 },
    blue_team: { size: 3 },
    status: 'running',
    winner_registration_id: null,
    winner_team_id: null,
    end_reason: null,
    red_score: 0,
    blue_score: 0,
    match_rules: survivorRules(),
    ...over,
  });

/** Paris hits Lyon's Fighter number `position` for `value`; no `position`: the hit has no stamp. */
const parisHits = (seq: number, value: number, position?: number) => ({
  ...hit(seq, 'red', value),
  red_position: null,
  blue_position: position ?? null,
});

/** Paris's hits on Lyon's numbers, in order: `[value, position]`. */
const sheet = (hits: Array<[number, number?]>) =>
  hits.map(([value, position], i) => parisHits(i + 1, value, position));

describe('ScoringService.recomputeMatchScore — survivor reads the stamps and the team sizes', () => {
  it('Anna 5, Ben 5, Chloé 4 plays on past the cap; the hit that crosses ends it team_out', async () => {
    const before = setup(
      teamBout(),
      sheet([
        [5, 1],
        [5, 2],
        [4, 3],
      ]),
      RUNNING_EVENT,
    );
    await expect(before.service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 14,
      blueScore: 0,
    });
    expect(before.written()?.row).not.toHaveProperty('status');
    expect(before.matchCompletion.onMatchCompleted).not.toHaveBeenCalled();

    const crossed = setup(
      teamBout(),
      sheet([
        [5, 1],
        [5, 2],
        [4, 3],
        [1, 3],
      ]),
      RUNNING_EVENT,
    );
    await crossed.service.recomputeMatchScore(BOUT);
    expect(crossed.written()?.row).toMatchObject({
      red_score: 15,
      status: 'completed',
      end_reason: 'team_out',
    });
    expect(crossed.matchCompletion.onMatchCompleted).toHaveBeenCalledWith(BOUT);
    // The bout's row with both team sizes, and every column of each hit (its stamps among them).
    expect(selectsFor(crossed.db.from, 'matches')).toEqual([MATCH_ROW_SELECT]);
    expect(selectsFor(crossed.db.from, 'exchanges')).toEqual(['*']);
  });

  it('counts each Fighter up to 5: Anna 7, Ben 5, Chloé 3 is 15 on the board and not out', async () => {
    const stamped = setup(
      teamBout(),
      sheet([
        [7, 1],
        [5, 2],
        [3, 3],
      ]),
      RUNNING_EVENT,
    );
    await expect(stamped.service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 15,
      blueScore: 0,
    });
    expect(stamped.written()?.row).not.toHaveProperty('status');
    expect(stamped.matchCompletion.onMatchCompleted).not.toHaveBeenCalled();
  });

  it('the same hits with no stamps count 15 in total: Lyon is out', async () => {
    const unstamped = setup(teamBout(), sheet([[7], [5], [3]]), RUNNING_EVENT);
    await unstamped.service.recomputeMatchScore(BOUT);
    expect(unstamped.written()?.row).toMatchObject({
      red_score: 15,
      status: 'completed',
      end_reason: 'team_out',
    });
  });

  it('a team bout whose copy plays best-of 3 (a re-pin) has no survivor: its cap closes the round', async () => {
    // Both sizes are read; survivor is refused with best-of 3, so the cap of 10 stands.
    const series = teamBout({
      match_rules: survivorRules(3),
      current_round: 1,
      rounds_json: [],
      red_round_wins: 0,
      blue_round_wins: 0,
      awaiting_round_advance: false,
    });
    const { service, written } = setup(
      series,
      sheet([
        [5, 1],
        [5, 2],
      ]),
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      rounds_json: [{ round: 1, redScore: 10, blueScore: 0, endReason: 'first_to_points' }],
      red_round_wins: 1,
      awaiting_round_advance: true,
    });
  });

  it('a bout of an individual Tournament reads no team and ends at its cap, as before', async () => {
    // A club ruleset's survivor rule seeded into an individual Tournament: never read (call 8).
    const individual = storedBout({
      red_team: null,
      blue_team: null,
      status: 'running',
      winner_registration_id: null,
      end_reason: null,
      red_score: 0,
      blue_score: 0,
      match_rules: survivorRules(),
    });
    const { service, written } = setup(
      individual,
      [hit(1, 'red', 5), hit(2, 'red', 5)],
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      red_score: 10,
      status: 'completed',
      winner_registration_id: 'red',
      end_reason: 'first_to_points',
    });
  });

  it('a read of the bout the database refuses (an unknown embed: a 400) is reported, and nothing is written', async () => {
    const logged: string[] = [];
    vi.spyOn(Logger.prototype, 'error').mockImplementation((line: unknown) => {
      logged.push(String(line));
    });
    vi.mocked(captureApiException).mockClear();
    const { service, db, written } = setup(teamBout(), sheet([[5, 1]]), RUNNING_EVENT);
    const unknownEmbed = {
      data: null,
      error: { code: 'PGRST200', message: "Could not find a relationship between 'matches'" },
    };
    const real = db.service.from;
    db.service.from = vi.fn((name: string) =>
      name === 'matches' ? supabaseChain(unknownEmbed) : real(name),
    ) as never;

    await expect(service.recomputeMatchScore(BOUT)).resolves.toEqual({
      redScore: 0,
      blueScore: 0,
    });

    expect(written()).toBeUndefined();
    expect(vi.mocked(captureApiException).mock.calls.map(([, at]) => at)).toEqual([
      { door: 'scoring/score-read' },
    ]);
    // Our own words and the code, never the database's message.
    expect(logged).toEqual(['the read of matches failed: postgrest_schema_cache_error (PGRST200)']);
  });
});
