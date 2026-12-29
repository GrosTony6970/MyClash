import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { TournamentCompletionService } from './tournament-completion.service';

/**
 * The last bout ends a Tournament whose Fighters are exactly level (operator, 2026-12-27). Its final
 * ranking waits for the organiser, so the Fighters are not told "results are published" yet: that is
 * held back until nobody is level without an answer.
 */
interface Story {
  status: string;
  /** Who is level, or null. */
  waits: string | null;
  withheld?: boolean;
}
function world({ status, waits, withheld = false }: Story) {
  const row = { id: 't-1', status, results_withheld: withheld, events: { status: 'running' } };
  const db = mockSupabase({ tournaments: { rows: [row] } });
  const notices = { resultsPublished: vi.fn(async () => undefined), finalPlacesWait: vi.fn() };
  const progress = {
    lastPartOver: vi.fn(async () => ({ over: true })),
    boutsLeft: vi.fn(async () => 0),
  };
  const service = new TournamentCompletionService(db as never, notices as never, progress as never);
  service.askPlacesOf(async () => waits);
  const told = () => ({
    fighters: notices.resultsPublished.mock.calls.length,
    organisers: notices.finalPlacesWait.mock.calls,
  });
  const heldBack = () =>
    writesTo(db, 'tournaments')
      .map((write) => (write.row as { results_withheld?: boolean }).results_withheld)
      .filter((value) => value !== undefined);
  return { db, service, notices, told, heldBack };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a Tournament that ends with level Fighters', () => {
  it.each([
    ['the last bout', (s: TournamentCompletionService) => s.settleAfterBout('t-1')],
    ["the organiser's status menu", (s: TournamentCompletionService) => s.announce('t-1')],
  ])('by %s: tells the organisers, and holds the results back', async (_, end) => {
    const over = world({ status: 'running', waits: 'alice-zoe' });
    await end(over.service);
    expect(over.told()).toEqual({ fighters: 0, organisers: [['t-1', 'alice-zoe']] });
    expect(over.heldBack()).toEqual([true]);
  });

  it('tells results held back by an earlier end, and holds them back no more', async () => {
    const over = world({ status: 'completed', waits: null, withheld: true });
    await over.service.announce('t-1');
    expect(over.told()).toEqual({ fighters: 1, organisers: [] });
    expect(over.heldBack()).toEqual([false]);
  });

  it('tells the Fighters at once when nobody is level', async () => {
    const over = world({ status: 'running', waits: null });
    await over.service.settleAfterBout('t-1');
    expect(over.told()).toEqual({ fighters: 1, organisers: [] });
    expect(over.heldBack()).toEqual([]);
  });
});

describe('the places of a completed Tournament move', () => {
  it.each(['answer', 'correction'] as const)(
    'by the last %s: the results held back are told, once',
    async (by) => {
      const over = world({ status: 'completed', waits: null, withheld: true });
      await over.service.placesMoved('t-1', by);
      expect(over.told()).toEqual({ fighters: 1, organisers: [] });
      expect(over.heldBack()).toEqual([false]);
    },
  );

  // An old Event completed in silence (ruling 190), or an answer changed a week later: no news.
  it('with nothing held back: nobody is told', async () => {
    const over = world({ status: 'completed', waits: null });
    await over.service.placesMoved('t-1', 'answer');
    expect(over.told()).toEqual({ fighters: 0, organisers: [] });
  });

  it('by a correction that makes a tie: the organisers are told, and the save does not wait', async () => {
    const over = world({ status: 'completed', waits: 'ben-tom' });
    await expect(over.service.settleAfterBout('t-1')).resolves.toBe(false);
    await settled();
    expect(over.told()).toEqual({ fighters: 0, organisers: [['t-1', 'ben-tom']] });
  });

  it('by an answer with another run left: nobody is told', async () => {
    const over = world({ status: 'completed', waits: 'ben-tom', withheld: true });
    await over.service.placesMoved('t-1', 'answer');
    expect(over.told()).toEqual({ fighters: 0, organisers: [] });
  });

  it('and the send fails: the results stay held back, for the next time', async () => {
    const over = world({ status: 'completed', waits: null, withheld: true });
    over.notices.resultsPublished.mockRejectedValue(new Error('redis down'));
    await expect(over.service.placesMoved('t-1', 'answer')).rejects.toThrow('redis down');
    expect(over.heldBack()).toEqual([false, true]);
  });

  it('in a Tournament that runs again: nobody is told', async () => {
    const over = world({ status: 'running', waits: null, withheld: true });
    await over.service.placesMoved('t-1', 'answer');
    expect(over.told()).toEqual({ fighters: 0, organisers: [] });
  });
});
