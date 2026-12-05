import { describe, expect, it } from 'vitest';
import type { FormatPhase } from '@myclash/types';
import { canonicalizeScoringBehaviour } from './content-hash';
import { buttonValuesOf, lockedChanges, scoringDiff } from './scoring-diff';

/**
 * The series of duels in the rules lock (slice 6 plan, call 22): one entry per format phase, each
 * the phase's whole object, each locking by its own phase. A Pool key locks on the Tournament's
 * clock; a bracket or finals key only once a bout of that phase has started.
 */

const NO_BUTTONS = buttonValuesOf(null);

// Four duels in the Pools (an even count), three in the bracket, five in the finals.
const DUELS = {
  pool: { count: 4, fightAll: true },
  bracket: { count: 3, fightAll: false },
  finals: { count: 5, fightAll: false },
};

const canonicalWith = (teamDuels?: unknown) =>
  canonicalizeScoringBehaviour({
    kind: 'coded',
    engineCode: 'TF_v1',
    engineVersion: '1.1.0',
    grammar: {
      targets: [{ name: 'head', value: 3 }],
      hasAfterblow: false,
      afterblowValuation: null,
      afterblowFixedValue: null,
    },
    matchFormat: teamDuels === undefined ? { pointCap: 7 } : { pointCap: 7, teamDuels },
    afterblowMode: null,
    winBonus: 3,
    doublePenaltyFormula: null,
  });

const diff = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  scoringDiff(
    { canonical: before, buttons: NO_BUTTONS },
    { canonical: after, buttons: NO_BUTTONS },
  );

const off = canonicalWith();
const on = canonicalWith(DUELS);

describe('scoringDiff — the series of duels (call 22)', () => {
  it('lists three entries, each one whole object, when duels are turned on', () => {
    expect(diff(off, on)).toEqual([
      { path: 'matchFormat.teamDuels.pool', before: undefined, after: DUELS.pool },
      { path: 'matchFormat.teamDuels.bracket', before: undefined, after: DUELS.bracket },
      { path: 'matchFormat.teamDuels.finals', before: undefined, after: DUELS.finals },
    ]);
  });

  it('lists the same three, absent after, when duels are turned off', () => {
    expect(diff(on, off).map((change) => [change.path, change.after])).toEqual([
      ['matchFormat.teamDuels.pool', undefined],
      ['matchFormat.teamDuels.bracket', undefined],
      ['matchFormat.teamDuels.finals', undefined],
    ]);
  });

  it('lists only the bracket path when the bracket count goes from 3 to 4', () => {
    const four = canonicalWith({ ...DUELS, bracket: { count: 4, fightAll: false } });
    expect(diff(on, four)).toEqual([
      {
        path: 'matchFormat.teamDuels.bracket',
        before: { count: 3, fightAll: false },
        after: { count: 4, fightAll: false },
      },
    ]);
  });

  it('gives no unknown entry: every leaf of the duels is a listed path', () => {
    const paths = [...diff(off, on), ...diff(on, off)].map((change) => change.path);
    expect(paths).not.toContain('unknown');
  });
});

describe('lockedChanges — the series of duels (call 22)', () => {
  const clock = (started: FormatPhase[]) => ({
    running: true,
    startedFormatPhases: new Set(started),
  });
  const lockOfEach = (started: FormatPhase[]) =>
    lockedChanges(diff(off, on), clock(started)).map((change) => [change.path, change.locked]);

  it('locks the Pool path and not the bracket or finals ones while only Pool bouts started', () => {
    expect(lockOfEach(['pool'])).toEqual([
      ['matchFormat.teamDuels.pool', true],
      ['matchFormat.teamDuels.bracket', false],
      ['matchFormat.teamDuels.finals', false],
    ]);
  });

  it('locks the bracket path once a bracket bout has started', () => {
    expect(lockOfEach(['pool', 'bracket'])).toEqual([
      ['matchFormat.teamDuels.pool', true],
      ['matchFormat.teamDuels.bracket', true],
      ['matchFormat.teamDuels.finals', false],
    ]);
  });

  it('locks the finals path, and not the bracket one, once a finals bout has started', () => {
    expect(lockOfEach(['finals'])).toEqual([
      ['matchFormat.teamDuels.pool', true],
      ['matchFormat.teamDuels.bracket', false],
      ['matchFormat.teamDuels.finals', true],
    ]);
  });
});
