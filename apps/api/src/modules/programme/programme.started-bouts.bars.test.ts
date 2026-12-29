import { describe, expect, it } from 'vitest';
import { NEXT_DAY, at, bar, bout, fought, lunch, world } from './programme.started-bouts.fixtures';

describe('The bars around the bouts that have started', () => {
  it('ends a bar with its last bout, laid or fought', async () => {
    const { press } = world(
      [fought('a1', 'l1', '09:00'), fought('b1', 'l1', '09:50'), bout('a2')],
      [bar({ end_time: '11:00' })],
    );
    expect((await press()).barWrites).toEqual([
      { id: 'bar-1', row: { start_time: '09:00', end_time: '10:00' } },
    ]);
  });

  it.each([
    ['with none left to lay', [], {}],
    ['with another Pool left to lay', [bout('a2')], { a2: '09:10 l1' }],
  ])('does not push the day after one bout fought late, %s', async (_, left, expected) => {
    // Pools to 10:00, one bout put at 17:00 by hand. Lunch stays at 12:00.
    const { press } = world(
      [fought('a1', 'l1', '09:00'), fought('b1', 'l2', '17:00'), ...left],
      [bar(), lunch],
    );
    const { barWrites, laid } = await press();
    expect(laid).toEqual(expected);
    expect(barWrites.filter((w) => w.id === 'lunch')).toEqual([]);
    expect(barWrites.every((w) => w.row['end_time'] === '09:30')).toBe(true);
    expect((await press()).laid).toEqual(expected);
  });

  it('stretches a bar whose own Pool goes on late, moves the next one, and says so', async () => {
    // Pools to 10:00. Pool A started its last bout at 12:00, with two more to fight.
    const { press, bars } = world(
      [fought('a1', 'l1', '09:00'), fought('a2', 'l1', '12:00'), bout('a3'), bout('a4')],
      [bar(), lunch],
    );
    const { laid, result } = await press();
    expect(laid).toEqual({ a3: '12:10 l1', a4: '12:20 l1' });
    expect(result.warnings).toMatchObject([{ blockId: 'bar-1', overflowMinutes: 150 }]);
    const drawn = bars.map((row) => [row['start_time'], row['end_time']]);
    expect(drawn).toEqual([
      ['09:00', '12:30'],
      ['12:30', '13:30'],
    ]);
    // A second Generate lays the same bouts and draws the same bars.
    expect((await press()).laid).toEqual(laid);
    expect(bars.map((row) => [row['start_time'], row['end_time']])).toEqual(drawn);
  });

  describe('the bracket, after the last bout of the Pools', () => {
    // No name in the bracket yet: its Fighters come from the Pools.
    const semi = (id: string, slotId: string) =>
      bout(id, {
        phase_id: 'phase-br',
        pool_id: null,
        bracket_slot_id: slotId,
        bracket_slots: { round: 1 },
      });
    const semis = [semi('sf1', 's1'), semi('sf2', 's2')];
    const bracket = bar({
      id: 'bar-br',
      competition_phase: 'bracket',
      sort_order: 1,
      start_time: '10:00',
      end_time: '11:00',
    });
    const startsOf = (laid: Record<string, string>) =>
      [laid['sf1'], laid['sf2']].map((place) => place!.replace(/ l\d$/, ''));

    it.each([
      ['when all of them have started', [], ['10:10', '10:20']],
      // To 10:20, and the Pools' bar ends on the half hour.
      ['when one is left to lay', [bout('a2')], ['10:30', '10:40']],
    ])('%s', async (_, left, expected) => {
      const running = fought('a1', 'l3', '10:00', { status: 'running' });
      const { press } = world([running, ...left, ...semis], [bar(), bracket]);
      expect(startsOf((await press()).laid)).toEqual(expected);
    });

    it('on the day they go on to, and its own bar stays on its day', async () => {
      const onSunday = fought('a1', 'l3', '10:00', { scheduled_at: at('10:00', NEXT_DAY) });
      const { press } = world([onSunday, bout('a2'), ...semis], [bar(), bracket]);
      const { laid, barWrites, result } = await press();
      expect(startsOf(laid)).toEqual([`${NEXT_DAY} 10:20`, `${NEXT_DAY} 10:30`]);
      expect(barWrites).toEqual([]);
      expect(result.warnings).toEqual([]);
    });
  });

  it('gives no place to a bout that would end after the day, and says how many (1878)', async () => {
    // The day ends at 19:00. Before, the last bouts went on past midnight.
    const { press } = world(
      [bout('a1'), bout('a2', { lice_id: 'l1', scheduled_at: at('19:00') }), bout('a3')],
      [bar({ start_time: '18:50', end_time: '19:00' })],
    );
    const { laid, barWrites, result } = await press();
    expect(laid).toEqual({ a1: '18:50 l1', a2: 'no place', a3: 'no place' });
    expect(barWrites).toMatchObject([{ id: 'bar-1', row: { end_time: '19:00' } }]);
    // "Too short" is not said beside it: its number would leave the two bouts out.
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings).toMatchObject([{ blockId: 'bar-1', code: 'past_day_end', bouts: 2 }]);
    expect(result.matchesScheduled).toBe(1);
    expect((await press()).laid).toEqual(laid);
  });

  it('starts a bar stored before the opening hour with the day', async () => {
    const { press } = world([bout('a1')], [bar({ start_time: '07:30', end_time: '09:00' })]);
    expect((await press()).laid).toEqual({ a1: '08:00 l1' });
  });

  it('says nothing of the end of the day when the last bout ends before it', async () => {
    // Ten bouts from 17:10 end at 18:50. The bar is written to the half hour, 19:10, as 19:00.
    const ten = Array.from({ length: 10 }, (_, i) => bout(`a${i}`));
    const { press } = world(ten, [bar({ start_time: '17:10', end_time: '18:50', lice_count: 1 })]);
    const { barWrites, result } = await press();
    expect(barWrites).toMatchObject([{ id: 'bar-1', row: { end_time: '19:00' } }]);
    expect(result.warnings).toEqual([]);
  });

  it('gives no place to the bracket that the Pools push past the end of the day', async () => {
    const pools = Array.from({ length: 15 }, (_, i) => bout(`a${i}`));
    const { press } = world(
      [...pools, bout('sf', { phase_id: 'phase-br', pool_id: null, bracket_slot_id: 's1' })],
      [
        bar({ start_time: '17:00', end_time: '18:00', lice_count: 1 }),
        bar({
          id: 'bar-2',
          sort_order: 1,
          competition_phase: 'bracket',
          start_time: '18:00',
          end_time: '18:30',
        }),
      ],
    );
    expect((await press()).result.warnings).toMatchObject([
      { blockId: 'bar-1', code: 'past_day_end', bouts: 3 },
      { blockId: 'bar-2', code: 'past_day_end', bouts: 1 },
    ]);
  });

  it('lays no bracket before the bouts of its Pools that have no place', async () => {
    // Four bouts to 17:40, then the rest: the others have no place, and the bar ends at 18:00.
    const pools = [...Array(9)].map((_, i) => bout(`a${i}`));
    const { press } = world(
      [...pools, bout('sf', { phase_id: 'phase-br', pool_id: null, bracket_slot_id: 's1' })],
      [
        bar({ start_time: '17:00', end_time: '18:00', lice_count: 1 }),
        bar({ id: 'bar-2', sort_order: 1, competition_phase: 'bracket', start_time: '18:00' }),
      ],
      // A long rest in the middle of the Pool pushes its second half out.
      100,
    );
    const { laid } = await press();
    expect(laid['a8']).toBe('no place');
    expect(laid['sf']).toBe('no place');
  });

  it('does not call a bar that ends at midnight too short by a minute', async () => {
    const { press } = world([bout('a1')], [bar({ start_time: '23:50', end_time: '23:59' })], 0, {
      dayEndTime: '23:59',
    });
    expect((await press()).result.warnings).toEqual([]);
  });

  it('leaves a break where it is when the bars above would push it past the end of the day', async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => bout(`a${i}`));
    const { press } = world(twelve, [
      bar({ start_time: '16:45', end_time: '17:00', lice_count: 1 }),
      { ...lunch, start_time: '17:30', end_time: '18:30' },
      bar({
        id: 'talk',
        sort_order: 2,
        block_type: 'admin',
        competition_id: null,
        start_time: '18:30',
        end_time: '18:45',
      }),
    ]);
    // The Pools end at 18:45: an hour's break ends at 19:45, a quarter of an hour's talk at 19:00.
    const { barWrites, result } = await press();
    expect(barWrites.map(({ id }) => id)).toEqual(['bar-1', 'talk']);
    expect(barWrites[1]).toMatchObject({ row: { start_time: '18:45', end_time: '19:00' } });
    expect(result.warnings).toMatchObject([
      { blockId: 'bar-1', code: 'too_short' },
      { blockId: 'lunch', code: 'pushed_past_day_end', overflowMinutes: 45 },
    ]);
  });

  it("does not stretch a bar to another day's bouts", async () => {
    // Pool A went on by hand on Sunday morning. Saturday's bar and Lunch stay on Saturday.
    const { press } = world(
      [
        fought('a1', 'l1', '09:00'),
        fought('a2', 'l1', '10:00', { scheduled_at: at('10:00', NEXT_DAY), status: 'running' }),
        bout('a3'),
      ],
      [bar(), lunch],
    );

    const { result, laid, barWrites } = await press();

    expect(laid).toEqual({ a3: `${NEXT_DAY} 10:10 l1` });
    expect(barWrites).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("lays a later day's bar around the bouts that went on to that day", async () => {
    // Another Tournament's Pool has Sunday's bar.
    const x = { phase_id: 'phase-2', pool_id: 'pool-x' };
    const { press } = world(
      [
        fought('a1', 'l1', '09:00'),
        fought('a2', 'l1', '10:00', { scheduled_at: at('10:00', NEXT_DAY) }),
        bout('a3'),
        bout('a4'),
        bout('x1', x),
        bout('x2', x),
      ],
      [bar(), bar({ id: 'bar-x', competition_id: 't-2', day_index: 1, start_time: '10:00' })],
    );
    const expected = {
      a3: `${NEXT_DAY} 10:10 l1`,
      a4: `${NEXT_DAY} 10:20 l1`,
      x1: `${NEXT_DAY} 10:30 l1`,
      x2: `${NEXT_DAY} 10:40 l1`,
    };
    expect((await press()).laid).toEqual(expected);
    expect((await press()).laid).toEqual(expected);
  });

  it('lays them in the later bar when it is of the same part, and sizes that bar on them', async () => {
    const { press } = world(
      [
        fought('a1', 'l1', '10:00', { scheduled_at: at('10:00', NEXT_DAY) }),
        bout('a2'),
        bout('a3'),
      ],
      [bar(), bar({ id: 'bar-2', day_index: 1, start_time: '10:00', end_time: '10:10' })],
    );
    expect((await press()).barWrites).toEqual([
      { id: 'bar-2', row: { start_time: '10:00', end_time: '10:30' } },
    ]);
  });

  it('keeps a Pool not begun on its day, when another one went on to the next', async () => {
    const { press } = world([
      fought('a1', 'l1', '10:00', { scheduled_at: at('10:00', NEXT_DAY) }),
      bout('a2'),
      bout('b1'),
    ]);
    const expected = { a2: `${NEXT_DAY} 10:10 l1`, b1: '09:00 l2' };
    expect((await press()).laid).toEqual(expected);
    expect((await press()).laid).toEqual(expected);
  });

  it('lays a final after its semi-finals, though they are in another bar and ran late', async () => {
    const semi = (id: string, slotId: string, lice: string, time: string, status: string) =>
      fought(id, lice, time, {
        phase_id: 'phase-br',
        pool_id: null,
        bracket_slot_id: slotId,
        bracket_slots: { round: 1 },
        status,
      });
    const { press } = world(
      [
        semi('sf1', 's1', 'l1', '10:20', 'completed'),
        semi('sf2', 's2', 'l2', '10:30', 'running'),
        bout('final', {
          phase_id: 'phase-br',
          pool_id: null,
          bracket_slot_id: 's3',
          bracket_slots: { round: 2 },
        }),
      ],
      // The bracket's bar was moved to Sunday: only the bouts that feed the final hold it back.
      [
        bar({ id: 'bar-br', competition_phase: 'bracket', day_index: 1, sort_order: 0 }),
        bar({ id: 'bar-f', competition_phase: 'finals', lice_count: 1, start_time: '10:00' }),
      ],
    );
    expect((await press()).laid).toEqual({ final: '10:40 l1' });
  });
});
