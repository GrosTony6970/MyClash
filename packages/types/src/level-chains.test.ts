import { describe, expect, it } from 'vitest';
import type { LevelStep } from '@myclash/rules/pad';
import { levelChainFault, levelChainsFault } from './level-chains';

const DRAW: LevelStep = { kind: 'draw' };
const SUDDEN: LevelStep = { kind: 'sudden_death' };
const EXTRA: LevelStep = { kind: 'extra_time', seconds: 60 };
const DUELS = {
  pool: { count: 3, fightAll: true },
  bracket: { count: 3, fightAll: false },
  finals: { count: 3, fightAll: false },
};

describe('levelChainFault', () => {
  it.each([
    ['a draw at the end of a Pool bout', [EXTRA, DRAW], true, null],
    ['sudden death, everywhere', [EXTRA, SUDDEN], false, null],
    ['nothing at all', [], true, 'ends_in_extra_time'],
    ['extra time last', [SUDDEN, EXTRA], true, 'ends_in_extra_time'],
    // The organiser adds "Sudden death" under "Record a draw": the bout was recorded as a draw.
    ['a step after a draw', [DRAW, SUDDEN], true, 'level_step_after_draw'],
    // The bout ended with no winner, and nobody went on to the next round.
    ['a draw in the bracket', [EXTRA, DRAW], false, 'level_bracket_draw'],
  ] as const)('%s', (_what, steps, mayDraw, fault) => {
    expect(levelChainFault(steps, mayDraw)).toBe(fault);
  });
});

describe('levelChainsFault', () => {
  it('judges the Pools and Swiss as one, the bracket and the finals as another', () => {
    expect(levelChainsFault({ levelAtTime: { pool: [DRAW], swiss: [DRAW] } })).toBeNull();
    expect(levelChainsFault({ levelAtTime: { pool: [DRAW], bracket: [DRAW] } })).toBe(
      'level_bracket_draw',
    );
    expect(levelChainsFault({ levelAtTime: { finals: [DRAW] } })).toBe('level_bracket_draw');
    expect(levelChainsFault({})).toBeNull();
  });

  it('lets a duel of a bracket bout be drawn: an extra duel decides the bout', () => {
    expect(levelChainsFault({ levelAtTime: { bracket: [DRAW] }, teamDuels: DUELS })).toBeNull();
  });
});
