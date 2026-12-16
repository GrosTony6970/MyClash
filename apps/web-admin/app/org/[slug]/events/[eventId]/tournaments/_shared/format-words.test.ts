import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FORMAT,
  withRounds,
  type PoolRoundState,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import {
  bracketToDelete,
  closedParts,
  closedWhy,
  goOnOf,
  sameFormat,
  withCut,
  type PhasesNow,
} from './format-words';

const TWO: TournamentFormat = {
  ...DEFAULT_FORMAT,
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

// S3, Task 8: what a phase of the Tournament closes (decision 19, ruling 66).
describe('a format a phase rules out', () => {
  const SWISS: TournamentFormat = { ...DEFAULT_FORMAT, start: 'swiss' };
  const POOLS_ONLY: TournamentFormat = { ...DEFAULT_FORMAT, ending: 'none' };
  const DOUBLE: TournamentFormat = { ...DEFAULT_FORMAT, ending: 'double_elim' };
  const phases = (types: PhasesNow['types'], started?: boolean): PhasesNow => ({
    types,
    bracket: started === undefined ? null : { id: 'b-1', type: 'single_elim', started },
  });

  it('none: every format is open', () => {
    expect(closedWhy(SWISS, phases([]), 1)).toBeNull();
    expect(closedWhy(POOLS_ONLY, phases([]), 1)).toBeNull();
  });

  it('Pools close a format without Pools; Swiss one without Swiss', () => {
    expect(closedWhy(SWISS, phases(['pool']), 1)).toBe('has_pools');
    expect(closedWhy(DEFAULT_FORMAT, phases(['swiss']), 1)).toBe('has_swiss');
    expect(closedWhy({ ...SWISS, start: 'pools-swiss' }, phases(['pool', 'swiss']), 1)).toBeNull();
  });

  it('a bracket closes another ending once started, and before that stays open', () => {
    expect(closedWhy(DOUBLE, phases(['pool', 'single_elim'], true), 1)).toBe('bracket_started');
    expect(closedWhy(POOLS_ONLY, phases(['pool', 'single_elim'], true), 1)).toBe('bracket_started');
    expect(closedWhy(DOUBLE, phases(['pool', 'single_elim'], false), 1)).toBeNull();
    expect(closedWhy(DEFAULT_FORMAT, phases(['pool', 'single_elim'], true), 1)).toBeNull();
  });

  it('fewer pool rounds than the Tournament has', () => {
    expect(closedWhy(DEFAULT_FORMAT, phases(['pool']), 2)).toBe('below_rounds');
    expect(closedWhy(TWO, phases(['pool']), 2)).toBeNull();
  });

  it('the bracket a save deletes: one not started that the format drops', () => {
    expect(bracketToDelete(DOUBLE, phases(['single_elim'], false))?.id).toBe('b-1');
    expect(bracketToDelete(DOUBLE, phases(['single_elim'], true))).toBeNull();
    expect(bracketToDelete(DEFAULT_FORMAT, phases(['single_elim'], false))).toBeNull();
    expect(bracketToDelete(DOUBLE, phases([]))).toBeNull();
  });
});
