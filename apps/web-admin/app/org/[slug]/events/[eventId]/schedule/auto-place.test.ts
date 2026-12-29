import { describe, expect, it } from 'vitest';
import { batchStart, chooseAutoPlacement, distributeGroups, slotsOfBouts } from './auto-place';

it('counts a Pool by the time its bouts take, not by their number', () => {
  const bouts = [
    { id: 'a', durationMinutes: 15 },
    { id: 'b', durationMinutes: 10 },
    { id: 'c', durationMinutes: 60 },
  ];
  expect(slotsOfBouts(['a', 'b'], bouts)).toBe(5);
  expect(slotsOfBouts([], bouts)).toBe(0);
});

describe('chooseAutoPlacement', () => {
  it('returns null when there are no lices', () => {
    expect(chooseAutoPlacement([], 12)).toBeNull();
  });
  it('places on the first lice at the day start when all are empty', () => {
    expect(
      chooseAutoPlacement(
        [
          { liceId: 'l1', lastEndSlot: 12 },
          { liceId: 'l2', lastEndSlot: 12 },
        ],
        12,
      ),
    ).toEqual({ liceId: 'l1', startSlot: 12 });
  });
  it('picks the least-loaded lice', () => {
    expect(
      chooseAutoPlacement(
        [
          { liceId: 'l1', lastEndSlot: 40 },
          { liceId: 'l2', lastEndSlot: 20 },
        ],
        12,
      ),
    ).toEqual({ liceId: 'l2', startSlot: 20 });
  });
  it('floors the start at the day start for an under-loaded lice', () => {
    expect(chooseAutoPlacement([{ liceId: 'l1', lastEndSlot: 4 }], 12)).toEqual({
      liceId: 'l1',
      startSlot: 12,
    });
  });
});

describe('distributeGroups', () => {
  it('spreads two groups across two empty lices, one each', () => {
    const out = distributeGroups({
      groups: [
        { key: 'A', spanSlots: 6 },
        { key: 'B', spanSlots: 6 },
      ],
      loads: [
        { liceId: 'l1', lastEndSlot: 12 },
        { liceId: 'l2', lastEndSlot: 12 },
      ],
      dayStartSlot: 12,
    });
    expect(out).toEqual([
      { key: 'A', liceId: 'l1', startSlot: 12 },
      { key: 'B', liceId: 'l2', startSlot: 12 },
    ]);
  });
  it('stacks groups on a single lice', () => {
    const out = distributeGroups({
      groups: [
        { key: 'A', spanSlots: 6 },
        { key: 'B', spanSlots: 4 },
      ],
      loads: [{ liceId: 'l1', lastEndSlot: 12 }],
      dayStartSlot: 12,
    });
    expect(out).toEqual([
      { key: 'A', liceId: 'l1', startSlot: 12 },
      { key: 'B', liceId: 'l1', startSlot: 18 },
    ]);
  });
  it('respects pre-existing loads', () => {
    const out = distributeGroups({
      groups: [{ key: 'A', spanSlots: 6 }],
      loads: [
        { liceId: 'l1', lastEndSlot: 100 },
        { liceId: 'l2', lastEndSlot: 12 },
      ],
      dayStartSlot: 12,
    });
    expect(out).toEqual([{ key: 'A', liceId: 'l2', startSlot: 12 }]);
  });
  it('preserves group order in the output', () => {
    const out = distributeGroups({
      groups: [
        { key: 'first', spanSlots: 2 },
        { key: 'second', spanSlots: 2 },
      ],
      loads: [{ liceId: 'l1', lastEndSlot: 12 }],
      dayStartSlot: 12,
    });
    expect(out.map((p) => p.key)).toEqual(['first', 'second']);
  });
});

describe('batchStart', () => {
  const bar = (startTime: string, endTime: string) => ({ startTime, endTime });

  it('is the hour the day opens', () => {
    expect(['07:00', '18:00'].map((start) => batchStart({ start }, []))).toEqual([
      '07:00',
      '18:00',
    ]);
  });

  it('is after the bars that follow each other from there, and not after a later one', () => {
    const morning = [bar('08:45', '09:00'), bar('08:00', '08:45'), bar('12:00', '13:00')];
    expect(batchStart({ start: '08:00' }, morning)).toBe('09:00');
    expect(batchStart({ start: '08:00' }, [bar('09:00', '10:00')])).toBe('08:00');
  });
});
