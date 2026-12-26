import { describe, expect, it } from 'vitest';
import type { ProgrammeBlock } from '@myclash/types';
import { keepEdits } from './keep-edits';

const bar = (id: string, startTime: string, endTime: string, over = {}) =>
  ({ id, startTime, endTime, label: null, liceCount: 1, ...over }) as ProgrammeBlock;
const POOLS = bar('pools', '09:00', '12:00');
const LUNCH = bar('lunch', '12:00', '13:00');
const SEEN = [POOLS, LUNCH];
const said = (bars: ProgrammeBlock[]) => bars.map((b) => `${b.id} ${b.startTime}-${b.endTime}`);

describe('the planner read again with edits not saved', () => {
  it('takes the first read whole', () => {
    expect(keepEdits([], [], SEEN)).toEqual(SEEN);
  });

  it("takes the server's bars when nothing was edited", () => {
    const fresh = [POOLS, bar('lunch', '12:30', '13:30')];
    expect(keepEdits(SEEN, SEEN, fresh)).toEqual(fresh);
  });

  it('keeps the edits of one bar and the move of another', () => {
    const mine = [{ ...POOLS, endTime: '11:30', liceCount: 4 }, LUNCH];
    const kept = keepEdits(SEEN, mine, [POOLS, bar('lunch', '12:30', '13:30')]);
    expect(said(kept)).toEqual(['pools 09:00-11:30', 'lunch 12:30-13:30']);
    expect(kept[0]!.liceCount).toBe(4);
  });

  it('keeps both when the name was typed here and the time was dragged on the board', () => {
    const mine = [POOLS, { ...LUNCH, label: 'Big lunch' }];
    const [, lunch] = keepEdits(SEEN, mine, [POOLS, bar('lunch', '12:30', '13:30')]);
    expect(lunch).toMatchObject({ label: 'Big lunch', startTime: '12:30' });
  });

  it('keeps both times typed here when the same bar was moved on the board', () => {
    const mine = [{ ...POOLS, endTime: '10:30' }, LUNCH];
    const kept = keepEdits(SEEN, mine, [bar('pools', '14:00', '17:00'), LUNCH]);
    expect(said(kept)).toEqual(['pools 09:00-10:30', 'lunch 12:00-13:00']);
  });

  it('keeps a bar added here, and leaves out one removed here', () => {
    const mine = [POOLS, bar('mine', '13:00', '14:00')];
    expect(said(keepEdits(SEEN, mine, SEEN))).toEqual(['pools 09:00-12:00', 'mine 13:00-14:00']);
  });

  it('takes a bar added on the board, and drops one deleted there', () => {
    const mine = [{ ...POOLS, liceCount: 2 }, LUNCH];
    const kept = keepEdits(SEEN, mine, [POOLS, bar('break', '15:00', '15:15')]);
    expect(said(kept)).toEqual(['pools 09:00-12:00', 'break 15:00-15:15']);
  });
});
