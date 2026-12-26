import { describe, expect, it } from 'vitest';
import { bar, bout, lunch, world } from './programme.started-bouts.fixtures';

/**
 * Generate walks the bars of a day by their start time, and leaves to the organiser what is theirs:
 * how many pistes a bar has, and how long the Swiss phase was given.
 */
describe('Generate and the bars of a day', () => {
  it('keeps at noon a Lunch added on the board, which is last in the list', async () => {
    const sabre = bar({
      id: 'sabre',
      competition_id: 't-2',
      sort_order: 1,
      start_time: '12:30',
      end_time: '13:30',
    });
    const { press } = world(
      [bout('a1'), bout('x1', { phase_id: 'phase-2', pool_id: 'pool-x' })],
      [bar(), sabre, { ...lunch, sort_order: 9 }],
    );
    const { laid, barWrites } = await press();
    expect(barWrites.find((w) => w.id === 'lunch')).toBeUndefined();
    expect(laid['x1']).toMatch(/^13:00 /);
    // The same on the next press.
    expect((await press()).laid).toEqual(laid);
  });

  it('writes no piste count: two Pools drawn today do not hold back four tomorrow', async () => {
    const { press } = world([bout('a1'), bout('b1')], [bar({ lice_count: 3 })]);
    expect((await press()).barWrites).toEqual([
      { id: 'bar-1', row: { start_time: '09:00', end_time: '09:30' } },
    ]);
  });

  it('leaves a Swiss bar as long as it was: the next rounds have no bouts yet', async () => {
    const swiss = bar({ competition_phase: 'swiss', end_time: '12:00' });
    const round1 = ['s1', 's2'].map((id) => bout(id, { phase_id: 'phase-sw', pool_id: null }));
    const { press } = world(round1, [swiss, lunch]);
    const { laid, barWrites } = await press();
    expect(Object.keys(laid)).toEqual(['s1', 's2']);
    expect(barWrites).toEqual([{ id: 'bar-1', row: { start_time: '09:00', end_time: '12:00' } }]);
  });

  it('places nothing on a day the Event does not have, and says so', async () => {
    // The fixture's Event runs two days. This bar is on a third.
    const { press } = world([bout('a1')], [lunch, bar({ day_index: 2 })]);
    const { laid, barWrites, result } = await press();
    expect(laid).toEqual({});
    expect(barWrites).toEqual([]);
    expect(result.warnings).toMatchObject([{ blockId: 'bar-1', code: 'day_not_in_event' }]);
  });
});
