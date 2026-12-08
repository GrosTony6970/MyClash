import { describe, expect, it } from 'vitest';
import {
  bestOfPlan,
  boutPlanOf,
  DEFAULT_MATCH_FORMAT_CONFIG,
  DEFAULT_SCORING_CONFIG,
  type MatchFormatConfig,
  type TournamentScoringConfig,
} from '@myclash/types';
import { padSeries } from '../offline/pad-series';
import { bout, closedRound, FORMAT, ROUND_1 } from '../offline/pad-series.fixtures';
import type { PadBoutRules } from './bout-read';
import { forfeitAsksOnPad, rulesOnPad, settledConfig, type HeldMatchConfig } from './bout-rules';

const button = (value: number) => ({ label: `+${value}`, value, visible: true });

/** The bout's own copy: +3, deductive, cap 5. */
const RULES: PadBoutRules = {
  matchFormat: { ...DEFAULT_MATCH_FORMAT_CONFIG, pointCap: 5 },
  afterblowMode: 'deductive',
  buttons: { clean: [button(3), button(1)], afterblow: [] },
  cardRulesetId: 'cards-a',
};

/** Its Tournament now: +2, full, cap 7, and its own colours and quick penalties. */
const TOURNAMENT = {
  afterblowMode: 'full',
  buttons: { clean: [button(2), button(1)], afterblow: [] },
  display: { sideColors: { red: 'white', blue: 'black' }, quickPenalties: ['3'] },
} as unknown as TournamentScoringConfig;
const config = (fresh: boolean): HeldMatchConfig => ({
  scoringConfig: TOURNAMENT,
  matchFormat: { ...DEFAULT_MATCH_FORMAT_CONFIG, pointCap: 7 } as MatchFormatConfig,
  fresh,
});

describe('rulesOnPad', () => {
  // A bout keeps the rules it started under (ruled); display stays on the Tournament (ruled).
  it('scores with the bout’s own rules under its Tournament’s display, and says nothing', () => {
    const on = rulesOnPad(RULES, config(true));

    expect(on.scoringConfig).toEqual({
      afterblowMode: 'deductive',
      buttons: RULES.buttons,
      display: TOURNAMENT.display,
    });
    expect(on.matchFormat.pointCap).toBe(5);
    expect(on.stale).toBe(false);
  });

  it('scores a venues bout with one +1 button, whatever buttons the copy stored', () => {
    const venues = { ...RULES.matchFormat, scoringUnit: 'venues' as const };
    const own = rulesOnPad({ ...RULES, matchFormat: venues }, config(true));
    expect(own.scoringConfig.buttons.clean).toEqual([{ label: '+1', value: 1, visible: true }]);
    // A bout read with no rules scores with its Tournament's, in force the same way.
    const tournament = rulesOnPad(undefined, { ...config(true), matchFormat: venues });
    expect(tournament.scoringConfig.buttons.clean).toEqual([
      { label: '+1', value: 1, visible: true },
    ]);
  });

  // A copy kept on the tablet before venues existed holds none of the venues keys: it scores as
  // points, as it did, and every reader downstream sees a whole format.
  it('reads a kept format with no venues keys as points, with the default venues', () => {
    const {
      scoringUnit: _u,
      venuesPerRound: _v,
      stopWhenDecided: _s,
      ...old
    } = DEFAULT_MATCH_FORMAT_CONFIG;
    const kept = old as MatchFormatConfig;
    for (const on of [
      rulesOnPad({ ...RULES, matchFormat: kept }, config(true)),
      rulesOnPad(undefined, { ...config(false), matchFormat: kept }),
    ]) {
      expect(on.matchFormat).toMatchObject({
        scoringUnit: 'points',
        venuesPerRound: DEFAULT_MATCH_FORMAT_CONFIG.venuesPerRound,
        stopWhenDecided: DEFAULT_MATCH_FORMAT_CONFIG.stopWhenDecided,
      });
      expect(on.scoringConfig.buttons.clean.length).toBeGreaterThan(1);
    }
  });

  it('says so when the display came off the tablet', () => {
    expect(rulesOnPad(RULES, config(false))).toMatchObject({ stale: true });
  });

  it('scores with the bout’s own rules under the default display when none is held, and says so', () => {
    const on = rulesOnPad(RULES, null);

    expect(on.scoringConfig.buttons).toEqual(RULES.buttons);
    expect(on.scoringConfig.display).toEqual(DEFAULT_SCORING_CONFIG.display);
    expect(on.matchFormat.pointCap).toBe(5);
    expect(on.stale).toBe(true);
  });

  // Ruling J: a bout read without its own rules takes its Tournament's, last seen.
  it('takes the Tournament’s rules for a bout without its own, and says so though fresh', () => {
    const on = rulesOnPad(undefined, config(true));

    expect(on.scoringConfig).toBe(TOURNAMENT);
    expect(on.matchFormat.pointCap).toBe(7);
    expect(on.stale).toBe(true);
  });

  it('falls to the defaults with neither, and says so', () => {
    expect(rulesOnPad(undefined, null)).toEqual({
      scoringConfig: DEFAULT_SCORING_CONFIG,
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
      stale: true,
    });
    // What a Tournament with no scoring config plays (operator ruling 47), as a literal.
    expect(rulesOnPad(undefined, null).scoringConfig.afterblowMode).toBe('full');
  });

  // No notice that flashes on every open while `/match-config` is asked.
  it('says nothing while the Tournament’s config is still asked', () => {
    expect(rulesOnPad(RULES, undefined)).toMatchObject({ stale: false });
    expect(rulesOnPad(undefined, undefined)).toMatchObject({ stale: false });
  });
});

// Call 42: a series of duels is read from the bout's own copy only, never guessed from the
// Tournament's settings of now, which a bout started before the switch does not follow.
describe('rulesOnPad and a series of duels', () => {
  const phase = { count: 3, fightAll: true };
  const DUELS = { pool: phase, bracket: phase, finals: phase };
  const POOL_BOUT = { bestOf: 3, phaseType: 'pool' as const, matchNumberLabel: 'L1-P1-M1' };

  it('a bout read with no copy plays no duels, though its Tournament holds them', () => {
    const tournament = { ...config(true), matchFormat: { ...FORMAT, teamDuels: DUELS } };

    const on = rulesOnPad(undefined, tournament);

    expect(on.matchFormat).not.toHaveProperty('teamDuels');
    expect(on.stale).toBe(true);
    expect(boutPlanOf(POOL_BOUT, on.matchFormat)).toEqual(bestOfPlan(3));
    // A Pool bout at 2–0 of 3 reads as today: decided.
    const server = {
      ...ROUND_1,
      currentRound: 2,
      awaitingRoundAdvance: true,
      roundsJson: [closedRound(1, 5, 0), closedRound(2, 5, 0)],
    };
    const plan = boutPlanOf(POOL_BOUT, on.matchFormat);
    const series = padSeries(bout({ matchFormat: on.matchFormat, server, plan }));
    expect(series.decided).toEqual({ winnerColor: 'red' });
  });

  it('a bout read whose copy holds duels keeps them', () => {
    const copy = { ...RULES, matchFormat: { ...RULES.matchFormat, teamDuels: DUELS } };

    const on = rulesOnPad(copy, config(true));

    expect(on.matchFormat.teamDuels).toEqual(DUELS);
    expect(boutPlanOf(POOL_BOUT, on.matchFormat)).toMatchObject({ duels: true, rounds: 3 });
  });
});

describe('settledConfig', () => {
  // A bout naming no Tournament asks nothing: waiting on it forever would score on the
  // defaults and never say so.
  it('settles with nothing for a bout naming no Tournament', () => {
    expect(settledConfig(undefined, undefined)).toBeNull();
    expect(settledConfig('tournament-1', undefined)).toBeUndefined();
  });

  // A re-read of the bout whose summary did not land names no Tournament: the side colours
  // must not turn to the defaults mid-bout.
  it('keeps a config already held when the bout loses its Tournament’s id', () => {
    expect(settledConfig(undefined, config(true))).toEqual(config(true));
    expect(settledConfig('tournament-1', null)).toBeNull();
  });
});

describe('forfeitAsksOnPad (ruling 76)', () => {
  const asks = { injury: true, voluntary: false, conduct_violation: false };

  it('goes by the questions read from the server just now', () => {
    expect(forfeitAsksOnPad({ ...config(true), forfeitAsks: asks })).toEqual(asks);
  });

  it('holds no answer off a tablet copy, an older copy lacking them, or no config', () => {
    expect(forfeitAsksOnPad({ ...config(false), forfeitAsks: asks })).toBeNull();
    expect(forfeitAsksOnPad(config(true))).toBeNull();
    expect(forfeitAsksOnPad(null)).toBeNull();
  });

  it('is still asked while the config is read', () => {
    expect(forfeitAsksOnPad(undefined)).toBeUndefined();
  });
});
