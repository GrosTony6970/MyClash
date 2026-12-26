import { describe, expect, it } from 'vitest';
import { advanceTick, settleTick, startTick, type TickInput } from './tick';

const at = (value: number | null, more: Partial<TickInput> = {}): TickInput => ({
  identity: 'bout-1',
  value,
  armed: true,
  ...more,
});

describe('advanceTick', () => {
  it('starts still', () => {
    expect(startTick(at(3))).toEqual({ ...at(3), beat: 0, direction: null, from: null });
  });

  it('gives no direction while it is not armed', () => {
    const still = advanceTick(startTick(at(3, { armed: false })), at(4, { armed: false }));

    expect(still).toMatchObject({ value: 4, direction: null, from: null, beat: 0 });
  });

  it('draws the first landed read still: armed turns true with another number', () => {
    const landed = advanceTick(startTick(at(3, { armed: false })), at(4));

    expect(landed).toMatchObject({ value: 4, armed: true, direction: null, from: null, beat: 0 });
  });

  it('gives no direction on the paint where armed turns false', () => {
    const memory = advanceTick(startTick(at(3)), at(4, { armed: false }));

    expect(memory).toMatchObject({ value: 4, direction: null, beat: 0 });
  });

  it('ticks up when the number rises, and says what it was', () => {
    expect(advanceTick(startTick(at(3)), at(4))).toEqual({
      ...at(4),
      beat: 1,
      direction: 'up',
      from: 3,
    });
  });

  it('ticks down when the number falls (an undo)', () => {
    expect(advanceTick(startTick(at(4)), at(3))).toMatchObject({
      beat: 1,
      direction: 'down',
      from: 4,
    });
  });

  it('ticks once to the last value when a page catches up', () => {
    expect(advanceTick(startTick(at(3)), at(7))).toMatchObject({ value: 7, beat: 1, from: 3 });
  });

  it('counts a second change that comes before the first one settled', () => {
    const second = advanceTick(advanceTick(startTick(at(3)), at(4)), at(5));

    expect(second).toMatchObject({ beat: 2, direction: 'up', from: 4 });
  });

  it('gives no direction when another thing is counted (call N)', () => {
    const next = advanceTick(startTick(at(5)), at(0, { identity: 'bout-2' }));

    expect(next).toMatchObject({ identity: 'bout-2', value: 0, direction: null, beat: 0 });
  });

  it('gives no direction when a number falls to 0: it restarts (ruling 1819)', () => {
    const restarted = advanceTick(startTick(at(5)), at(0));

    expect(restarted).toEqual({ ...at(0), beat: 0, direction: null, from: null });
    expect(advanceTick(restarted, at(1))).toMatchObject({ beat: 1, direction: 'up', from: 0 });
  });

  it('gives no direction when a new duel comes first and its 0 comes after', () => {
    const newDuel = advanceTick(startTick(at(5)), at(5, { identity: 'bout-1:2' }));

    expect(advanceTick(newDuel, at(0, { identity: 'bout-1:2' }))).toMatchObject({
      value: 0,
      direction: null,
      beat: 0,
    });
  });

  it('takes 0 and -0 for the same number', () => {
    const zero = startTick(at(0));

    expect(advanceTick(zero, at(-0))).toBe(zero);
  });

  it('gives no direction when a number is missing before or after', () => {
    expect(advanceTick(startTick(at(null)), at(1))).toMatchObject({ direction: null, beat: 0 });
    expect(advanceTick(startTick(at(1)), at(null))).toMatchObject({ direction: null, beat: 0 });
  });

  it('returns the same object when nothing changed, also while it ticks', () => {
    const still = startTick(at(3));
    const ticking = advanceTick(still, at(4));

    expect(advanceTick(still, at(3))).toBe(still);
    expect(advanceTick(ticking, at(4))).toBe(ticking);
    // NaN is not equal to itself: another object at each render would loop.
    const broken = startTick(at(NaN));
    expect(advanceTick(broken, at(NaN))).toBe(broken);
  });
});

describe('settleTick', () => {
  const ticking = advanceTick(startTick(at(3)), at(4));

  it('clears the direction and the number it came from', () => {
    expect(settleTick(ticking, ticking.beat)).toEqual({
      ...at(4),
      beat: 1,
      direction: null,
      from: null,
    });
  });

  it('leaves a newer tick alone: the timer of an older beat fired late', () => {
    const second = advanceTick(ticking, at(5));

    expect(settleTick(second, ticking.beat)).toBe(second);
  });

  it('returns the same object when it is settled already', () => {
    const settled = settleTick(ticking, ticking.beat);

    expect(settleTick(settled, settled.beat)).toBe(settled);
  });
});
