import { describe, expect, it } from 'vitest';
import { hitGrid } from './HitButtons';

describe('the rows of the hit buttons', () => {
  it('two clean hits and two afterblows: a caption and one row each, at 56px or more', () => {
    const grid = hitGrid([1, 1]);
    expect(grid.gridTemplateRows).toBe(
      'auto repeat(1, minmax(56px, var(--pad-hit-max))) auto repeat(1, minmax(56px, var(--pad-hit-max)))',
    );
    // 2 captions of 20, 2 rows of 56, 3 gaps of 6.
    expect(grid.minHeight).toBe(170);
  });

  it('a ruleset with no afterblow has one group', () => {
    expect(hitGrid([2, 0])).toEqual({
      gridTemplateRows: 'auto repeat(2, minmax(56px, var(--pad-hit-max)))',
      minHeight: 20 + 2 * 56 + 2 * 6,
    });
  });

  it('a ruleset with no button at all takes no room', () => {
    expect(hitGrid([0, 0])).toEqual({ gridTemplateRows: '', minHeight: 0 });
  });
});
