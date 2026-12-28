import { describe, expect, it } from 'vitest';
import {
  breakTimesFromSlots,
  findWorkshopOverlaps,
  placeWorkshopBlock,
} from './workshop-placement';

const GRID_END = 144; // 08:00–20:00 in 5-min slots

describe('placeWorkshopBlock', () => {
  it('places the dropped block at the drop slot when nothing collides', () => {
    const r = placeWorkshopBlock({
      occupants: [],
      obstacles: [],
      dropped: { span: 12 },
      dropSlot: 24,
      gridEndSlot: GRID_END,
    });
    expect(r).toEqual({ slot: 24, shifted: [] });
  });

  it('pushes the dropped block past a fixed break (obstacle)', () => {
    const r = placeWorkshopBlock({
      occupants: [],
      obstacles: [{ slot: 12, span: 12 }], // 09:00–10:00 break
      dropped: { span: 12 },
      dropSlot: 12,
      gridEndSlot: GRID_END,
    });
    expect(r.slot).toBe(24); // lands right after the break
    expect(r.shifted).toEqual([]);
  });

  it('shifts an overlapping occupant down below the dropped block', () => {
    const r = placeWorkshopBlock({
      occupants: [{ id: 'a', slot: 12, span: 12 }],
      obstacles: [],
      dropped: { span: 12 },
      dropSlot: 12,
      gridEndSlot: GRID_END,
    });
    expect(r.slot).toBe(12);
    expect(r.shifted).toEqual([{ id: 'a', slot: 24 }]);
  });

  it('cascades a shifted occupant past an intervening break', () => {
    const r = placeWorkshopBlock({
      occupants: [{ id: 'a', slot: 12, span: 12 }],
      obstacles: [{ slot: 24, span: 6 }], // break right below the dropped tail
      dropped: { span: 12 },
      dropSlot: 12,
      gridEndSlot: GRID_END,
    });
    expect(r.slot).toBe(12);
    expect(r.shifted).toEqual([{ id: 'a', slot: 30 }]); // past dropped (24) then break (30)
  });

  it('leaves blocks above the drop point untouched', () => {
    const r = placeWorkshopBlock({
      occupants: [{ id: 'a', slot: 0, span: 6 }],
      obstacles: [],
      dropped: { span: 6 },
      dropSlot: 12,
      gridEndSlot: GRID_END,
    });
    expect(r.slot).toBe(12);
    expect(r.shifted).toEqual([]);
  });

  // The 12:00 session runs over lunch in one room, as the form allows. Another card goes to 16:00.
  it('moves no session that the drop does not touch, also one over a break or over another', () => {
    const r = placeWorkshopBlock({
      occupants: [
        { id: 'over-lunch', slot: 48, span: 12 },
        { id: 'x', slot: 72, span: 12 },
        { id: 'over-x', slot: 78, span: 12 },
      ],
      obstacles: [{ slot: 48, span: 12 }],
      dropped: { span: 12 },
      dropSlot: 96,
      gridEndSlot: GRID_END,
    });
    expect(r).toEqual({ slot: 96, shifted: [] });
  });

  it('pushes what a pushed session lands on, and stops there', () => {
    const r = placeWorkshopBlock({
      occupants: [
        { id: 'a', slot: 12, span: 12 },
        { id: 'b', slot: 24, span: 12 },
        { id: 'far', slot: 60, span: 12 },
      ],
      obstacles: [{ slot: 60, span: 6 }],
      dropped: { span: 12 },
      dropSlot: 12,
      gridEndSlot: GRID_END,
    });
    expect(r.shifted).toEqual([
      { id: 'a', slot: 24 },
      { id: 'b', slot: 36 },
    ]);
  });

  it('leaves a block whose edge was pulled where it starts, also over a break', () => {
    const r = placeWorkshopBlock({
      occupants: [{ id: 'after', slot: 36, span: 12 }],
      obstacles: [{ slot: 24, span: 12 }],
      dropped: { span: 28, resized: true },
      dropSlot: 12,
      gridEndSlot: GRID_END,
    });
    expect(r).toEqual({ slot: 12, shifted: [{ id: 'after', slot: 40 }] });
  });

  it('leaves an occupant that has no room before the end of the grid: it would overlap there too', () => {
    const r = placeWorkshopBlock({
      occupants: [{ id: 'a', slot: 12, span: 12 }],
      obstacles: [],
      dropped: { span: 12 },
      dropSlot: 12,
      gridEndSlot: 30,
    });
    expect(r.slot).toBe(12);
    expect(r.shifted).toEqual([]); // 24 would end at 36, past 30
  });

  // Saturday 10:00 in Room A was cancelled; another Workshop is dropped there (ruling 528).
  it('neither pushes a cancelled card nor lets it push: its room is free', () => {
    const r = placeWorkshopBlock({
      occupants: [
        { id: 'cancelled', slot: 12, span: 12, cancelled: true },
        { id: 'after', slot: 24, span: 12 },
      ],
      obstacles: [],
      dropped: { span: 12 },
      dropSlot: 12,
      gridEndSlot: GRID_END,
    });
    // Dropped where it was asked, nobody moved: a pushed cancelled card would be PATCHed.
    expect(r).toEqual({ slot: 12, shifted: [] });
  });
});

describe('findWorkshopOverlaps', () => {
  const block = (sessionId: string, columnKey: string, startSlot: number, endSlot: number) => ({
    sessionId,
    columnKey,
    startSlot,
    endSlot,
  });

  it('flags two blocks that overlap in the same column', () => {
    const set = findWorkshopOverlaps([block('a', 'c1', 0, 12), block('b', 'c1', 6, 18)]);
    expect(set.has('a')).toBe(true);
    expect(set.has('b')).toBe(true);
  });

  it('ignores blocks that merely touch', () => {
    const set = findWorkshopOverlaps([block('a', 'c1', 0, 12), block('b', 'c1', 12, 24)]);
    expect(set.size).toBe(0);
  });

  it('ignores same-time blocks in different columns', () => {
    const set = findWorkshopOverlaps([block('a', 'c1', 0, 12), block('b', 'c2', 0, 12)]);
    expect(set.size).toBe(0);
  });

  it('flags nothing against a cancelled block: it holds no room (ruling 528)', () => {
    const set = findWorkshopOverlaps([
      { ...block('cancelled', 'c1', 0, 12), cancelled: true },
      block('b', 'c1', 0, 12),
    ]);
    expect(set.size).toBe(0);
  });
});

describe('breakTimesFromSlots', () => {
  it('ends at 23:59 when the break is pulled to midnight', () => {
    expect(breakTimesFromSlots(180, 192, 8)).toEqual({ startTime: '23:00', endTime: '23:59' });
  });

  it('maps slots to HH:MM at the given start hour', () => {
    expect(breakTimesFromSlots(0, 12, 8)).toEqual({ startTime: '08:00', endTime: '09:00' });
    expect(breakTimesFromSlots(6, 18, 8)).toEqual({ startTime: '08:30', endTime: '09:30' });
    expect(breakTimesFromSlots(0, 12, 9)).toEqual({ startTime: '09:00', endTime: '10:00' });
  });
});
