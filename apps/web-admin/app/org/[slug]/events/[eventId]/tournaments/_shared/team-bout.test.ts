import { describe, expect, it } from 'vitest';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import type { SwapScoring } from '@/components/TeamSwapControl';
import type { WizardMatchFormat } from './match-format-form';
import { duelsOf, teamBoutOf, teamBoutRefusal, withTeamBout } from './team-bout';

/**
 * The team bout cards' one owner (wizard plan, decision 8): which card a format is, and what a
 * switch writes. Marie's team Tournament fights best-of 3 in the bracket and swaps "together,
 * every 30 seconds"; Lyon's default team size is 4.
 */
const TOGETHER: TeamSwapRule = { who: 'together', count: 'seconds', every: 30 };
const OWN: TeamSwapRule = { who: 'own', count: 'points', every: 5 };
const RELAY: Pick<WizardMatchFormat, 'teamSwap' | 'teamDuels' | 'bestOf'> = {
  teamSwap: TOGETHER,
  teamDuels: null,
  bestOf: { pool: 1, bracket: 3, finals: 3 },
};
const POINTS: SwapScoring = { scoringUnit: 'points', scoringDirection: 'normal', bestOf: {} };

describe('teamBoutOf', () => {
  it('reads duels first, then a survivor rule, else relay', () => {
    expect(teamBoutOf({ teamSwap: null, teamDuels: null })).toBe('relay');
    expect(teamBoutOf({ teamSwap: TOGETHER, teamDuels: null })).toBe('relay');
    expect(teamBoutOf({ teamSwap: OWN, teamDuels: null })).toBe('survivor');
    expect(teamBoutOf({ teamSwap: OWN, teamDuels: duelsOf(3) })).toBe('duels');
  });
});

describe('withTeamBout', () => {
  it('to Survivor: the own rule, no duels, one round in every phase', () => {
    const next = withTeamBout(RELAY, 'survivor', 4, POINTS);
    expect(next.teamSwap?.who).toBe('own');
    expect(next.teamDuels).toBeNull();
    expect(next.bestOf).toEqual({ pool: 1, bracket: 1, finals: 1 });
  });

  it('to Series of duels: the default series of the team size, no swap rule, one round', () => {
    const next = withTeamBout(RELAY, 'duels', 4, POINTS);
    expect(next.teamSwap).toBeNull();
    expect(next.teamDuels).toEqual(duelsOf(4));
    expect(next.teamDuels?.pool).toEqual({ count: 4, fightAll: true });
    expect(next.bestOf).toEqual({ pool: 1, bracket: 1, finals: 1 });
  });

  it('back to Relay from Survivor: the own rule goes, the rounds stay as they are', () => {
    const survivor = { teamSwap: OWN, teamDuels: null, bestOf: { pool: 1, bracket: 1, finals: 1 } };
    expect(withTeamBout(survivor, 'relay', 4, POINTS)).toEqual({ ...survivor, teamSwap: null });
  });

  it('back to Relay from duels: the series goes; another swap rule is kept', () => {
    const duels = { ...RELAY, teamDuels: duelsOf(4) };
    expect(withTeamBout(duels, 'relay', 4, POINTS)).toEqual({ ...RELAY, teamDuels: null });
  });

  it('the card already picked changes nothing', () => {
    expect(withTeamBout(RELAY, 'relay', 4, POINTS)).toBe(RELAY);
  });
});

describe('teamBoutRefusal', () => {
  it('closes Survivor on a bout scored in venues or counting down, with the scoring’s reason', () => {
    const venues = { ...POINTS, scoringUnit: 'venues' as const };
    const down = { ...POINTS, scoringDirection: 'reverse_zero_loses' as const };
    expect(teamBoutRefusal(RELAY, 'survivor', venues)?.code).toBe('survivor_with_venues');
    expect(teamBoutRefusal(RELAY, 'survivor', down)?.code).toBe('survivor_counting_down');
    expect(teamBoutRefusal(RELAY, 'survivor', POINTS)).toBeNull();
  });

  // Set by Import or the API: the card wrote one round in the three phases the screen shows, so it
  // looked open, and the pick then held the Save over a phase no screen offers.
  it('closes Survivor beside a Swiss best-of above 1, which the switch cannot change', () => {
    const swiss = { ...POINTS, bestOf: { pool: 1, bracket: 3, finals: 3, swiss: 3 } };
    expect(teamBoutRefusal(RELAY, 'survivor', swiss)?.code).toBe('survivor_with_best_of');
    expect(teamBoutRefusal(RELAY, 'duels', swiss)).toBeNull();
  });

  it('never closes Relay or duels, whose switch drops every rule the scoring could refuse', () => {
    const venues = { ...POINTS, scoringUnit: 'venues' as const };
    const survivor = { teamSwap: OWN, teamDuels: null, bestOf: { pool: 1, bracket: 1, finals: 1 } };
    expect(teamBoutRefusal(survivor, 'relay', venues)).toBeNull();
    expect(teamBoutRefusal(survivor, 'duels', venues)).toBeNull();
  });
});
