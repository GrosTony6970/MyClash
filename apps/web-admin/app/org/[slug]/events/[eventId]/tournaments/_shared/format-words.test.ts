import { describe, expect, it } from 'vitest';
import type { PoolRoundState, TournamentFormat } from '@myclash/types/tournament-format';
import { closedParts, goOnOf, sameFormat, withCut, withRounds } from './format-words';

const TWO: TournamentFormat = {
  poolRounds: 2,
  cuts: [{ goOn: 24, by: 'by-pool-place', tiers: null }],
  ranking: 'stage-first',
};

const state = (
  round: 1 | 2 | 3,
  kind: PoolRoundState['state'],
  started = false,
): PoolRoundState => ({
  round,
  state: kind,
  fighters: 0,
  pools: 0,
  boutsLeftBefore: null,
  ties: [],
  agrees: null,
  repeatedBouts: null,
  boutsWithoutTime: [],
  started,
  poolLines: [],
  tiers: null,
});

describe('the format form', () => {
  it('a third round keeps the cut after round 1 and opens the next to everyone', () => {
    expect(withRounds(TWO, 3)).toEqual({
      poolRounds: 3,
      cuts: [
        { goOn: 24, by: 'by-pool-place', tiers: null },
        { goOn: null, by: 'overall', tiers: null },
      ],
      ranking: 'stage-first',
    });
    expect(withRounds(TWO, 1)).toEqual({ poolRounds: 1, cuts: [], ranking: 'stage-first' });
  });

  it('changes one cut, by its round', () => {
    expect(withCut(withRounds(TWO, 3), 2, { goOn: 8 }).cuts).toEqual([
      { goOn: 24, by: 'by-pool-place', tiers: null },
      { goOn: 8, by: 'overall', tiers: null },
    ]);
  });

  it('reads a typed number: empty is everyone, a word is nothing', () => {
    expect(goOnOf(' 24 ')).toBe(24);
    expect(goOnOf('')).toBeNull();
    expect(goOnOf('2e')).toBeUndefined();
  });

  it('tells two formats apart', () => {
    expect(sameFormat(TWO, { ...TWO, ranking: 'stage-first' })).toBe(true);
    expect(sameFormat(TWO, { ...TWO, ranking: 'score-first' })).toBe(false);
  });
});

describe('the parts a Tournament no longer lets change', () => {
  it('one round: everything open', () => {
    expect(closedParts([state(1, 'drawn')])).toEqual({
      fewestRounds: 1,
      cutClosed: [false, false],
      cardClosed: false,
    });
  });

  it('round 2 prepared: no fewer than 2 rounds, its cut still open', () => {
    expect(closedParts([state(1, 'drawn'), state(2, 'prepared')])).toEqual({
      fewestRounds: 2,
      cutClosed: [false, false],
      cardClosed: false,
    });
  });

  it('round 2 drawn and started, round 3 drawn: every cut and the card closed', () => {
    expect(closedParts([state(1, 'drawn'), state(2, 'drawn', true), state(3, 'drawn')])).toEqual({
      fewestRounds: 3,
      cutClosed: [true, true],
      cardClosed: true,
    });
  });

  it('a bout of round 1 started settles nothing: only round 2 says what its bouts are worth', () => {
    expect(closedParts([state(1, 'drawn', true), state(2, 'missing')]).cardClosed).toBe(false);
  });
});
