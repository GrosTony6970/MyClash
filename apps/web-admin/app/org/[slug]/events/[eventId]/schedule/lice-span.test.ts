import { describe, expect, it } from 'vitest';
import { liceSpanFromDelta, respaceMatchesEvenly } from './lice-span';

describe('liceSpanFromDelta', () => {
  it('relocates a pool block to another single lice', () => {
    expect(
      liceSpanFromDelta({ kind: 'pool', liceIndices: [1], deltaCols: 1, liceCount: 4 }),
    ).toEqual([2]);
  });
  it('clamps a pool relocate at the left edge', () => {
    expect(
      liceSpanFromDelta({ kind: 'pool', liceIndices: [0], deltaCols: -1, liceCount: 4 }),
    ).toEqual([0]);
  });
  it('clamps a pool relocate at the right edge', () => {
    expect(
      liceSpanFromDelta({ kind: 'pool', liceIndices: [0], deltaCols: 99, liceCount: 4 }),
    ).toEqual([3]);
  });
  it('widens a bracket block by one lice', () => {
    expect(
      liceSpanFromDelta({ kind: 'bracket', liceIndices: [1, 2], deltaCols: 1, liceCount: 4 }),
    ).toEqual([1, 2, 3]);
  });
  it('narrows a bracket block by one lice', () => {
    expect(
      liceSpanFromDelta({ kind: 'bracket', liceIndices: [1, 2, 3], deltaCols: -1, liceCount: 4 }),
    ).toEqual([1, 2]);
  });
  it('never narrows a bracket below its start lice', () => {
    expect(
      liceSpanFromDelta({ kind: 'bracket', liceIndices: [1, 2], deltaCols: -5, liceCount: 4 }),
    ).toEqual([1]);
  });
  it('clamps a bracket widen at the last lice', () => {
    expect(
      liceSpanFromDelta({ kind: 'bracket', liceIndices: [2, 3], deltaCols: 5, liceCount: 4 }),
    ).toEqual([2, 3]);
  });
});

// Old-code review E3: a click on the resize handle, with no drag, wrote a new piste list: a bracket
// round on pistes 1 and 3 spread over 1, 2 and 3, a Pool on two pistes moved to the first.
describe('liceSpanFromDelta with no movement', () => {
  it.each([
    ['a bracket round on pistes that are not side by side', 'bracket' as const, [1, 3]],
    ['a Pool whose bouts sit on two pistes', 'pool' as const, [0, 2]],
    ['a one-piste block', 'other' as const, [2]],
  ])('keeps %s as it is', (_story, kind, liceIndices) => {
    expect(liceSpanFromDelta({ kind, liceIndices, deltaCols: 0, liceCount: 4 })).toEqual(
      liceIndices,
    );
  });
});

describe('respaceMatchesEvenly', () => {
  it('puts a single match at the start', () => {
    expect(respaceMatchesEvenly({ startSlot: 10, endSlot: 20, count: 1 })).toEqual([10]);
  });
  it('spreads matches evenly across the span', () => {
    expect(respaceMatchesEvenly({ startSlot: 0, endSlot: 16, count: 4 })).toEqual([0, 4, 8, 12]);
  });
  // Old-code review E16: a span squeezed below one slot per bout stacked them on one slot, two
  // bouts at the same start on one piste. They now run one slot apart, past the span if they must.
  it('never gives two bouts one slot, even when the span is empty or too short', () => {
    expect(respaceMatchesEvenly({ startSlot: 5, endSlot: 5, count: 3 })).toEqual([5, 6, 7]);
    expect(respaceMatchesEvenly({ startSlot: 0, endSlot: 2, count: 4 })).toEqual([0, 1, 2, 3]);
  });
  it('floors non-divisible steps and stays monotonic', () => {
    const slots = respaceMatchesEvenly({ startSlot: 0, endSlot: 10, count: 3 });
    expect(slots).toEqual([0, 3, 6]);
    for (let i = 1; i < slots.length; i++) expect(slots[i]!).toBeGreaterThanOrEqual(slots[i - 1]!);
  });
});
