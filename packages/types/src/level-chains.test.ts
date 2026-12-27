import { describe, expect, it } from 'vitest';
import type { LevelStep } from '@myclash/rules/pad';
import { levelChainFault, levelChainsFault } from './level-chains';

const DRAW: LevelStep = { kind: 'draw' };
const SUDDEN: LevelStep = { kind: 'sudden_death' };
const EXTRA: LevelStep = { kind: 'extra_time', seconds: 60 };

describe('levelChainFault', () => {
  it.each([
    ['a draw at the end of a Pool bout', [EXTRA, DRAW], true, null],
    ['extra time twice, then sudden death', [EXTRA, EXTRA, SUDDEN], false, null],
    ['nothing at all', [], true, 'ends_in_extra_time'],
    ['extra time alone', [EXTRA], true, 'ends_in_extra_time'],
    // The organiser adds a step under "Record a draw": the bout was recorded as a draw.
    ['a step after a draw', [DRAW, SUDDEN], true, 'level_step_never_played'],
    // Sudden death goes on until one side leads. With a draw after it, the End took a level board.
    ['a step after sudden death', [SUDDEN, DRAW], true, 'level_step_never_played'],
    ['extra time after sudden death', [SUDDEN, EXTRA], true, 'level_step_never_played'],
    // The bout ended with no winner, and nobody went on to the next round.
    ['a draw in the bracket', [EXTRA, DRAW], false, 'level_bracket_draw'],
  ] as const)('%s', (_what, steps, mayDraw, fault) => {
    expect(levelChainFault(steps, mayDraw)).toBe(fault);
  });
});

it('judges the Pools and Swiss as one, the bracket and the finals as another', () => {
  expect(levelChainsFault({ pool: [DRAW], swiss: [DRAW], bracket: [SUDDEN] })).toBeNull();
  expect(levelChainsFault({ pool: [DRAW], bracket: [DRAW] })).toBe('level_bracket_draw');
  expect(levelChainsFault({ finals: [DRAW] })).toBe('level_bracket_draw');
  expect(levelChainsFault({ swiss: [DRAW, EXTRA] })).toBe('level_step_never_played');
  expect(levelChainsFault()).toBeNull();
});
