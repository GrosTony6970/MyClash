import { describe, expect, it } from 'vitest';
import { isNothing, joined, planChange, type PlanRow } from './plan-change';

const bout = (id: string, scheduled_at: string | null, lice_id: string | null = 'l1'): PlanRow => ({
  id,
  lice_id,
  scheduled_at,
  planned_duration_override_minutes: null,
  pinned: false,
});
const at = (scheduled_at: string | null, lice_id: string | null = 'l1') => {
  const { id: _id, ...columns } = bout('x', scheduled_at, lice_id);
  return columns;
};
const lunch: PlanRow = {
  id: 'lunch',
  label: 'Lunch',
  start_time: '12:00:00',
  color_hex: '#336699',
};
const { id: _id, ...lunchColumns } = lunch;

describe('planChange', () => {
  // Alice drops C at 10:00: A and B make room. All three are the change, D is not.
  it('holds every row that moved, the ones that made room too, and no other', () => {
    const before = [bout('a', '10:00'), bout('b', '10:10'), bout('c', '15:00'), bout('d', '16:00')];
    const after = [bout('d', '16:00'), bout('c', '10:00'), bout('a', '10:10'), bout('b', '10:20')];
    expect(planChange({ bars: [], bouts: before }, { bars: [], bouts: after })).toEqual({
      bars: [],
      bouts: [
        { id: 'a', from: at('10:00'), to: at('10:10') },
        { id: 'b', from: at('10:10'), to: at('10:20') },
        { id: 'c', from: at('15:00'), to: at('10:00') },
      ],
    });
  });

  it('holds a bar that went, and one that came, whole', () => {
    const with_ = { bars: [lunch], bouts: [] };
    const without = { bars: [], bouts: [] };
    expect(planChange(with_, without).bars).toEqual([
      { id: 'lunch', from: lunchColumns, to: null },
    ]);
    expect(planChange(without, with_).bars).toEqual([
      { id: 'lunch', from: null, to: lunchColumns },
    ]);
  });

  it('leaves out a bout drawn or discarded at the same moment', () => {
    const before = { bars: [], bouts: [bout('gone', '10:00')] };
    const after = { bars: [], bouts: [bout('new', '10:00')] };
    expect(isNothing(planChange(before, after))).toBe(true);
  });
});

describe('joined', () => {
  const one = (from: string, to: string) => ({
    bars: [],
    bouts: [{ id: 'a', from: at(from), to: at(to) }],
  });

  it('goes from where the first began to where the second ended', () => {
    expect(joined(one('10:00', '11:00'), one('11:00', '12:00'))).toEqual(one('10:00', '12:00'));
  });

  it('keeps the rows that only one of the two has', () => {
    const bar = { bars: [{ id: 'lunch', from: lunchColumns, to: null }], bouts: [] };
    expect(joined(bar, one('10:00', '11:00'))).toEqual({
      bars: bar.bars,
      bouts: one('10:00', '11:00').bouts,
    });
  });

  it('holds nothing when the second takes the first back', () => {
    expect(isNothing(joined(one('10:00', '11:00'), one('11:00', '10:00')))).toBe(true);
  });
});
