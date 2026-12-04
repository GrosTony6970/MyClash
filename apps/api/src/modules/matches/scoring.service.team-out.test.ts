import { describe, expect, it } from 'vitest';
import {
  BOUT,
  OVER_EVENT,
  phase,
  RUNNING_EVENT,
  setup,
} from './scoring.service.corrections.fixtures';
import { lyonHits, parisHits, teamBout } from './scoring.service.survivor.fixtures';

/**
 * A team out ends the Match and names its winner (slice 3 plan, S3; rulings 1231, 1232, 1297).
 *
 * Paris (red) against Lyon (blue), teams of 3, "each team on its own, 5 points". The side that is
 * not out wins at once. Both out on one hit (an afterblow): the higher board wins; a level board
 * is a draw in a Pool and plays on in a bracket. A void of the hit that put a team out hands the
 * bout back to its referee while the Event runs; once the Event is over, the board decides, as
 * when the clock runs out.
 */

/** Each team hits the other's three Fighters for 5, 5 and 4: 14-14, nobody out yet. */
const fourteenAll = () => [
  parisHits(1, 5, 1),
  parisHits(2, 5, 2),
  parisHits(3, 4, 3),
  lyonHits(4, 5, 1),
  lyonHits(5, 5, 2),
  lyonHits(6, 4, 3),
];

/** Paris strikes Lyon's number 3 for `paris`, and Lyon's number 3 hits back for `lyon`. */
const afterblow = (seq: number, paris: number, lyon: number) => ({
  ...parisHits(seq, paris, 3),
  type: 'afterblow',
  afterblow_value: lyon,
  red_position: 3,
});

describe('the hit that puts a team out names the winner', () => {
  it('Lyon out: the bout ends team_out, and Paris (the side not out) wins', async () => {
    const { service, written, matchCompletion } = setup(
      teamBout(),
      [parisHits(1, 5, 1), parisHits(2, 5, 2), parisHits(3, 5, 3)],
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      red_score: 15,
      status: 'completed',
      end_reason: 'team_out',
      winner_registration_id: null,
      winner_team_id: 'team-paris',
    });
    expect(matchCompletion.onMatchCompleted).toHaveBeenCalledWith(BOUT);
  });

  it('Paris out: Lyon (the side not out) wins', async () => {
    const { service, written } = setup(
      teamBout(),
      [lyonHits(1, 5, 1), lyonHits(2, 5, 2), lyonHits(3, 5, 3)],
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({ end_reason: 'team_out', winner_team_id: 'team-lyon' });
  });
});

describe('both teams out on one hit (ruling 1232)', () => {
  it('the higher board wins: 16-15', async () => {
    const { service, written } = setup(
      teamBout(),
      [...fourteenAll(), afterblow(7, 2, 1)],
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      red_score: 16,
      blue_score: 15,
      status: 'completed',
      end_reason: 'team_out',
      winner_team_id: 'team-paris',
    });
  });

  it('a level board in a Pool is a draw: completed team_out with no winner', async () => {
    const { service, written } = setup(
      teamBout(),
      [...fourteenAll(), afterblow(7, 1, 1)],
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      red_score: 15,
      blue_score: 15,
      status: 'completed',
      end_reason: 'team_out',
      winner_registration_id: null,
      winner_team_id: null,
    });
  });

  it('a level board in a bracket plays on until the next hit puts someone ahead', async () => {
    const { service, written, matchCompletion } = setup(
      teamBout({ phases: phase('single_elim') }),
      [...fourteenAll(), afterblow(7, 1, 1)],
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({ red_score: 15, blue_score: 15 });
    expect(written()?.row).not.toHaveProperty('status');
    expect(matchCompletion.onMatchCompleted).not.toHaveBeenCalled();
  });
});

describe('a correction after team_out: the referee while the Event runs, the board once it is over (ruling 1297)', () => {
  /** Paris (red, 4 Fighters) won 15-14 on the hit that put Lyon out; that hit is now voided. */
  const parisWonTeamOut = () =>
    teamBout({
      red_team: { size: 4 },
      status: 'completed',
      winner_team_id: 'team-paris',
      end_reason: 'team_out',
      red_score: 15,
      blue_score: 14,
    });
  /** The sheet without the voided hit: Paris 13 on Lyon's three, Lyon 14 on Paris's. */
  const afterTheVoid = (lyonLast: number) => [
    parisHits(1, 5, 1),
    parisHits(2, 5, 2),
    parisHits(3, 3, 3),
    lyonHits(4, 5, 1),
    lyonHits(5, 5, 2),
    lyonHits(6, lyonLast, 3),
  ];

  it('a running Event with no later bout fought: the same void hands the bout back to the referee', async () => {
    const { service, written, matchCompletion } = setup(
      parisWonTeamOut(),
      afterTheVoid(4),
      RUNNING_EVENT,
    );

    await service.recomputeMatchScore(BOUT);

    expect(matchCompletion.onMatchUncompleted).toHaveBeenCalledWith(
      BOUT,
      expect.objectContaining({ discardDependents: false }),
    );
    expect(written()?.row).toMatchObject({
      red_score: 13,
      blue_score: 14,
      status: 'paused',
      winner_team_id: null,
      end_reason: null,
    });
    expect(matchCompletion.onResultChanged).not.toHaveBeenCalled();
  });

  it('the board decides: Lyon, the team that was out, now leads 14-13 and wins time_limit', async () => {
    const { service, written } = setup(parisWonTeamOut(), afterTheVoid(4), OVER_EVENT);

    await service.recomputeMatchScore(BOUT);

    expect(written()?.row).toMatchObject({
      red_score: 13,
      blue_score: 14,
      winner_registration_id: null,
      winner_team_id: 'team-lyon',
      end_reason: 'time_limit',
    });
  });
});
