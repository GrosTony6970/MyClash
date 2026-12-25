import { describe, expect, it } from 'vitest';
import { filtersFor, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { EVENT, NEXT_DAY, at, bar, bout, fought, world } from './programme.started-bouts.fixtures';

/** A bout that has started keeps its place (ADR-020): Generate and Reset. */

describe('Generate leaves a bout that has started where it is', () => {
  it('moves no finished bout, and the bar stays where the organiser put it', async () => {
    const { press } = world([fought('a1', 'l2', '08:00'), fought('b1', 'l1', '08:10')]);

    const { result, laid, barWrites } = await press();

    expect(laid).toEqual({});
    expect(result.matchesScheduled).toBe(0);
    expect(result.blockDiagnostics).toMatchObject([
      { blockId: 'bar-1', fetchedMatches: 2, scheduledMatches: 0, startedMatches: 2 },
    ]);
    expect(barWrites).toEqual([]);
  });

  it.each(['running', 'paused', 'completed', 'voided'])(
    'does not move a %s bout',
    async (status) => {
      const { press } = world([fought('a1', 'l1', '09:00', { status }), bout('a2')]);
      expect(Object.keys((await press()).laid)).toEqual(['a2']);
    },
  );

  it('lays again a bout that waits, whatever place it had', async () => {
    const { press } = world([
      bout('a1', { lice_id: 'l2', scheduled_at: at('11:00') }),
      bout('a2', { lice_id: 'l1', scheduled_at: at('09:00') }),
    ]);
    expect((await press()).laid).toEqual({ a1: '09:00 l1', a2: '09:10 l1' });
  });

  it('counts a bout fought with no time or no piste, and lays nothing around it', async () => {
    const { press } = world([
      fought('a1', 'l1', '09:00', { scheduled_at: null }),
      fought('a2', 'l1', '09:00', { lice_id: null }),
      bout('a3'),
    ]);

    const { result, laid } = await press();

    expect(laid).toEqual({ a3: '09:00 l1' });
    expect(result.blockDiagnostics).toMatchObject([
      { fetchedMatches: 3, scheduledMatches: 1, startedMatches: 2 },
    ]);
  });

  it("lays nothing over another Tournament's bout that has started on the piste", async () => {
    const { press } = world([
      bout('a1'),
      bout('a2'),
      // 09:05 to 09:25: twenty minutes typed by hand. No whole bout fits before it.
      fought('x1', 'l1', '09:05', {
        phase_id: 'phase-2',
        pool_id: 'pool-x',
        status: 'running',
        planned_duration_override_minutes: 20,
      }),
    ]);
    expect((await press()).laid).toEqual({ a1: '09:25 l1', a2: '09:35 l1' });
  });

  it("reads each bout's state, then the bouts that hold a piste, for each bar", async () => {
    const { press, supabase } = world([bout('a1')]);

    await press();

    const [bouts, started] = selectsFor(supabase.from, 'matches');
    expect(bouts!.split(', ')).toContain('status');
    expect(started).toBe(
      'id, phase_id, lice_id, scheduled_at, planned_duration_override_minutes, status',
    );
    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual([
      ['pinned.is.true,status.in.(running,paused,completed)'],
    ]);
  });
});

describe('A Pool that has begun goes on where it is', () => {
  it('on its piste, after its fought bouts, and a second Generate changes nothing', async () => {
    // Pool A was moved to piste 2 by hand; by its order it would be laid on piste 1.
    const { press, bars } = world([
      fought('a1', 'l2', '09:00'),
      fought('a2', 'l2', '09:10'),
      bout('a3'),
      bout('a4'),
    ]);
    const expected = { a3: '09:20 l2', a4: '09:30 l2' };

    expect((await press()).laid).toEqual(expected);
    // The bar keeps its two pistes, though the bouts left use one.
    expect(bars[0]!['lice_count']).toBe(2);
    expect((await press()).laid).toEqual(expected);
  });

  it("on a piste that is not one of the bar's", async () => {
    const { press } = world([fought('a1', 'l3', '09:00'), bout('a2')]);
    expect((await press()).laid).toEqual({ a2: '09:10 l3' });
  });

  it('after its last fought bout, when they are on two pistes', async () => {
    const { press } = world([
      fought('a1', 'l1', '09:00'),
      fought('a2', 'l2', '09:30'),
      fought('a3', 'l2', '09:40', { status: 'running' }),
      bout('a4'),
      bout('a5'),
    ]);
    expect((await press()).laid).toEqual({ a4: '09:50 l2', a5: '10:00 l2' });
  });

  it('and a bout that was skipped goes after those fought, not in the gap it left', async () => {
    const { press } = world([bout('a1'), fought('a2', 'l1', '09:10'), bout('a3')]);
    expect((await press()).laid).toEqual({ a1: '09:20 l1', a3: '09:30 l1' });
  });

  it('and the Pool whose piste it holds takes the piste with the fewest bouts', async () => {
    const { press } = world([fought('a1', 'l2', '09:00'), bout('a2'), bout('b1')]);
    const expected = { a2: '09:10 l2', b1: '09:00 l1' };
    expect((await press()).laid).toEqual(expected);
    expect((await press()).laid).toEqual(expected);
  });

  it('and with three Pools, not the piste of another Pool that has begun', async () => {
    // A was moved to piste 2 and B to piste 3, which is C's: piste 1 is free.
    const { press } = world(
      [
        fought('a1', 'l2', '09:00'),
        bout('a2'),
        fought('b1', 'l3', '09:00'),
        bout('b2'),
        bout('c1'),
      ],
      [bar({ lice_count: 3 })],
    );
    const expected = { a2: '09:10 l2', b2: '09:10 l3', c1: '09:00 l1' };
    expect((await press()).laid).toEqual(expected);
    expect((await press()).laid).toEqual(expected);
  });

  it.each([
    ['later that day', '14:00', {}, '14:10 l1'],
    ['the next day', '10:00', { scheduled_at: at('10:00', NEXT_DAY) }, `${NEXT_DAY} 10:10 l1`],
  ])('and when it goes on %s, the others do not wait for it', async (_, time, over, a2) => {
    const { press } = world([
      fought('a1', 'l1', time, over),
      ...['a2', 'b1', 'c1'].map((id) => bout(id)),
    ]);
    const expected = { a2, b1: '09:00 l2', c1: '09:00 l1' };
    expect((await press()).laid).toEqual(expected);
    expect((await press()).laid).toEqual(expected);
  });

  it('and before the Pools not begun that share its piste', async () => {
    const { press } = world(
      [bout('a1'), fought('b1', 'l1', '09:00'), bout('b2')],
      [bar({ lice_count: 1 })],
    );
    expect((await press()).laid).toEqual({ b2: '09:10 l1', a1: '09:20 l1' });
  });

  it('and no other Pool is laid in its rest', async () => {
    // A rests from 09:20 to 09:35, long enough for a bout of C.
    const { press } = world(
      [
        fought('a1', 'l1', '09:00'),
        fought('a2', 'l1', '09:10'),
        ...['a3', 'a4', 'b1', 'c1'].map((id) => bout(id)),
      ],
      [bar()],
      15,
    );
    expect((await press()).laid).toMatchObject({ a3: '09:35 l1', a4: '09:45 l1', c1: '09:55 l1' });
  });

  it('and with more Pools than pistes, the bouts are shared between the pistes', async () => {
    // B and D would be on piste 2, which A holds. C is on piste 1.
    const { press } = world([
      fought('a1', 'l2', '09:00'),
      ...['a2', 'b1', 'b2', 'c1', 'c2', 'd1', 'd2'].map((id) => bout(id)),
    ]);
    const { laid } = await press();
    const pisteOf = (id: string) => laid[id]!.split(' ')[1];
    expect(['a2', 'b1', 'c1', 'd1'].map(pisteOf)).toEqual(['l2', 'l2', 'l1', 'l1']);
    expect((await press()).laid).toEqual(laid);
  });

  it('and a Pool all fought moves no other Pool', async () => {
    const { press } = world([fought('a1', 'l2', '09:00'), bout('b1')]);
    expect((await press()).laid).toEqual({ b1: '09:10 l2' });
  });

  it('nor holds back the piste it was not fought on', async () => {
    const { press } = world([fought('a1', 'l2', '14:00'), fought('b1', 'l2', '09:00'), bout('c1')]);
    expect((await press()).laid).toEqual({ c1: '09:00 l1' });
  });

  it('with its rest in the middle, counted with its fought bouts', async () => {
    const { press } = world(
      [fought('a1', 'l1', '09:00'), fought('a2', 'l1', '09:10'), bout('a3'), bout('a4')],
      [bar()],
      15,
    );
    expect((await press()).laid).toEqual({ a3: '09:35 l1', a4: '09:45 l1' });
  });

  it('and a voided bout takes no rest away from its Pool', async () => {
    const { press } = world(
      [bout('a1'), bout('a2', { status: 'voided' }), bout('a3'), bout('a4')],
      [bar()],
      15,
    );
    const { laid, result } = await press();
    expect(laid).toEqual({ a1: '09:00 l1', a3: '09:25 l1', a4: '09:35 l1' });
    // It is no bout to lay, and none that has started.
    expect(result.blockDiagnostics).toMatchObject([{ fetchedMatches: 3, startedMatches: 0 }]);
  });
});

describe('Reset leaves a bout that has started where it is', () => {
  it('clears the bouts that wait, and a voided bout, in one write', async () => {
    const { service, supabase } = world([
      fought('a1', 'l1', '09:00'),
      fought('a2', 'l1', '09:10', { status: 'running' }),
      bout('a3', { lice_id: 'l1', scheduled_at: at('09:20') }),
      fought('a4', 'l1', '09:30', { status: 'voided' }),
    ]);

    const result = await service.resetAll(EVENT, 'user-1');

    expect(result.matchesCleared).toBe(2);
    const [clear] = writesTo(supabase, 'matches');
    expect(clear!.row).toEqual({ scheduled_at: null, lice_id: null });
    expect(clear!.filters).toContainEqual({
      method: 'in',
      args: ['status', ['scheduled', 'voided']],
    });
  });
});
