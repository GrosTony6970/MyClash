import { describe, expect, it } from 'vitest';
import { NEXT_DAY, at, bar, bout, fought, lunch, world } from './programme.started-bouts.fixtures';

/**
 * The organiser drags the bronze match to piste 1 at 16:00, so the whole hall can watch, and Generate
 * leaves it there until they free it (ADR-020, ruling 1852).
 */
const pinned = (id: string, lice: string, time: string) =>
  bout(id, { lice_id: lice, scheduled_at: at(time), pinned: true });

describe('Generate leaves a bout placed by hand', () => {
  it('and lays its Pool where it would, not after it', async () => {
    const { press } = world([bout('a1'), pinned('a2', 'l2', '16:00'), bout('a3'), bout('a4')]);
    const expected = { a1: '09:00 l1', a3: '09:10 l1', a4: '09:20 l1' };

    const { laid, result } = await press();

    expect(laid).toEqual(expected);
    expect(result.blockDiagnostics).toMatchObject([
      { fetchedMatches: 4, scheduledMatches: 3, startedMatches: 0, pinnedMatches: 1 },
    ]);
    expect((await press()).laid).toEqual(expected);
  });

  it('and lays nothing over it, nor its fighter in two bouts at once', async () => {
    const { press } = world([
      // On the piste of Pool A, from 09:10. Its red fighter is in b1 too.
      pinned('a1', 'l1', '09:10'),
      bout('a2'),
      bout('a3'),
      pinned('b1', 'l3', '09:00'),
      bout('b2', { red_registration_id: 'b1-red' }),
    ]);
    expect((await press()).laid).toEqual({ a2: '09:00 l1', a3: '09:20 l1', b2: '09:10 l2' });
  });

  it('and lays the rest of its Pool around it: one crew referees them all', async () => {
    const { press } = world([bout('a1'), pinned('a2', 'l3', '09:10'), bout('a3'), bout('a4')]);
    expect((await press()).laid).toEqual({ a1: '09:00 l1', a3: '09:20 l1', a4: '09:30 l1' });
  });

  it('and moves neither Lunch nor the end of the bar for it', async () => {
    const { press, bars } = world([bout('a1'), pinned('a2', 'l1', '16:00')], [bar(), lunch]);
    const { barWrites, result } = await press();
    expect(barWrites).toEqual([{ id: 'bar-1', row: { start_time: '09:00', end_time: '09:30' } }]);
    expect(result.warnings).toEqual([]);
    expect(bars[1]!['start_time']).toBe('12:00');
  });

  it('and keeps the rest in the middle of the bouts it lays', async () => {
    const { press } = world(
      [bout('a1'), pinned('a2', 'l3', '16:00'), bout('a3'), bout('a4'), bout('a5')],
      [bar()],
      15,
    );
    expect((await press()).laid).toEqual({
      a1: '09:00 l1',
      a3: '09:10 l1',
      a4: '09:35 l1',
      a5: '09:45 l1',
    });
  });

  it('and goes on after the fought bouts of its Pool, not after it', async () => {
    const { press } = world([fought('a1', 'l1', '09:00'), pinned('a2', 'l3', '16:00'), bout('a3')]);
    expect((await press()).laid).toEqual({ a3: '09:10 l1' });
  });

  it('but not a voided one: nobody fights it, and it holds no piste', async () => {
    const voided = bout('a1', { ...pinned('a1', 'l1', '09:00'), status: 'voided' });
    const { press } = world([voided, bout('a2')]);
    expect((await press()).laid).toEqual({ a2: '09:00 l1' });
  });

  it('and keeps the day when the bar before it runs over a bar that is all placed by hand', async () => {
    // Pool A runs to 10:20. The second bar, from 10:00, is another Tournament's, all pinned.
    const long = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'].map((id) => bout(id));
    const theirs = { phase_id: 'phase-2', pool_id: 'pool-x' };
    const { press } = world(
      [...long, bout('x1', { ...pinned('x1', 'l3', '10:00'), ...theirs })],
      [
        bar(),
        bar({
          id: 'bar-x',
          competition_id: 't-2',
          sort_order: 1,
          start_time: '10:00',
          end_time: '12:00',
        }),
        { ...lunch, sort_order: 2 },
      ],
    );
    expect((await press()).barWrites.map((w) => w.id)).toEqual(['bar-1']);
  });

  describe('in a bracket', () => {
    const inBracket = (id: string, slotId: string, round: number, over = {}) =>
      bout(id, {
        phase_id: 'phase-br',
        pool_id: null,
        bracket_slot_id: slotId,
        bracket_slots: { round },
        ...over,
      });
    const bracket = bar({ competition_phase: 'bracket' });

    it('keeps the final after it, on its day, and the first day as it is', async () => {
      const semi = { ...pinned('sf1', 'l1', '10:00'), scheduled_at: at('10:00', NEXT_DAY) };
      const { press } = world(
        [
          inBracket('sf1', 's1', 1, {
            pinned: true,
            lice_id: 'l1',
            scheduled_at: semi.scheduled_at,
          }),
          inBracket('sf2', 's2', 1),
          inBracket('final', 's3', 2),
        ],
        [bracket, lunch],
      );
      const { laid, barWrites, result } = await press();
      expect(laid['final']!.startsWith(`${NEXT_DAY} 10:10`)).toBe(true);
      expect(laid['sf2']!.startsWith('09:00')).toBe(true);
      expect(barWrites).toEqual([{ id: 'bar-1', row: { start_time: '09:00', end_time: '09:30' } }]);
      expect(result.warnings).toEqual([]);
    });
  });

  it('and has nothing to do when every bout is placed by hand', async () => {
    const { press } = world([pinned('a1', 'l1', '09:00'), pinned('b1', 'l2', '09:00')]);
    const { laid, barWrites, result } = await press();
    expect(laid).toEqual({});
    expect(barWrites).toEqual([]);
    expect(result.blockDiagnostics).toMatchObject([{ fetchedMatches: 2, pinnedMatches: 2 }]);
  });
});
