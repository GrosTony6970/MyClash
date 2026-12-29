import { describe, expect, it } from 'vitest';
import type { LevelStep } from '@myclash/rules/pad';
import { doublesMayDraw, levelChainFault, levelChainsFault } from './level-chains';

const DRAW: LevelStep = { kind: 'draw' };
const SUDDEN: LevelStep = { kind: 'sudden_death' };
const EXTRA: LevelStep = { kind: 'extra_time', seconds: 60 };

describe('levelChainFault', () => {
  it.each([
    ['a draw at the end of a Pool bout', [EXTRA, DRAW], null, null],
    ['extra time twice, then sudden death', [EXTRA, EXTRA, SUDDEN], 'level_bracket_draw', null],
    ['nothing at all', [], null, 'ends_in_extra_time'],
    ['extra time alone', [EXTRA], null, 'ends_in_extra_time'],
    // The organiser adds a step under "Record a draw": the bout was recorded as a draw.
    ['a step after a draw', [DRAW, SUDDEN], null, 'level_step_never_played'],
    // Sudden death goes on until one side leads. With a draw after it, the End took a level board.
    ['a step after sudden death', [SUDDEN, DRAW], null, 'level_step_never_played'],
    ['extra time after sudden death', [SUDDEN, EXTRA], null, 'level_step_never_played'],
    // The bout ended with no winner, and nobody went on to the next round.
    ['a draw in the bracket', [EXTRA, DRAW], 'level_bracket_draw', 'level_bracket_draw'],
    // The ruleset has no draws at all.
    ['a draw in a Pool with none', [EXTRA, DRAW], 'level_pool_draw', 'level_pool_draw'],
  ] as const)('%s', (_what, steps, noDraw, fault) => {
    expect(levelChainFault(steps, noDraw)).toBe(fault);
  });
});

it('judges the Pools and Swiss as one, the bracket and the finals as another', () => {
  expect(levelChainsFault({ pool: [DRAW], swiss: [DRAW], bracket: [SUDDEN] })).toBeNull();
  expect(levelChainsFault({ pool: [DRAW], bracket: [DRAW] })).toBe('level_bracket_draw');
  expect(levelChainsFault({ finals: [DRAW] })).toBe('level_bracket_draw');
  expect(levelChainsFault({ swiss: [DRAW, EXTRA] })).toBe('level_step_never_played');
  expect(levelChainsFault()).toBeNull();
});

it('refuses a draw in the Pools and the Swiss rounds of a ruleset that has none', () => {
  expect(levelChainsFault({ pool: [DRAW] }, false)).toBe('level_pool_draw');
  expect(levelChainsFault({ swiss: [EXTRA, DRAW] }, false)).toBe('level_pool_draw');
  expect(levelChainsFault({ pool: [EXTRA, SUDDEN] }, false)).toBeNull();
  expect(levelChainsFault({ bracket: [DRAW] }, false)).toBe('level_bracket_draw');
});

it('says which results of the doubles limit can record a draw', () => {
  expect(doublesMayDraw('double_loss_zero_scores')).toBe(false);
  expect(doublesMayDraw('draw_zero_scores')).toBe(true);
  expect(doublesMayDraw('result_stands')).toBe(true);
});
