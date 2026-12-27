import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { TournamentCompletionService } from './tournament-completion.service';

/**
 * The last bout ends a Tournament whose Fighters are exactly level (operator, 2026-12-27). Its final
 * ranking waits for the organiser, so the Fighters are not told "results are published" yet.
 */
function ended(status: string, waits: boolean, left = 0) {
  const db = mockSupabase({
    tournaments: { rows: [{ id: 't-1', status, events: { status: 'running' } }] },
  });
  const notices = { resultsPublished: vi.fn(async () => undefined), finalPlacesWait: vi.fn() };
  const progress = {
    lastPartOver: vi.fn(async () => ({ over: true })),
    boutsLeft: vi.fn(async () => left),
  };
  const service = new TournamentCompletionService(db as never, notices as never, progress as never);
  const ask = vi.fn(async () => waits);
  service.askPlacesOf(ask);
  return { db, service, notices, ask };
}
const told = ({ notices }: ReturnType<typeof ended>) => ({
  fighters: notices.resultsPublished.mock.calls,
  organisers: notices.finalPlacesWait.mock.calls,
});

describe('a Tournament over with level Fighters', () => {
  it('completes, and tells the organisers instead of the Fighters', async () => {
    const over = ended('running', true);

    await expect(over.service.settleAfterBout('t-1')).resolves.toBe(true);

    expect(writesTo(over.db, 'tournaments')).toHaveLength(1);
    expect(told(over)).toEqual({ fighters: [], organisers: [['t-1']] });
    expect(over.ask).toHaveBeenCalledWith('t-1');
  });

  it('tells the Fighters when nobody is level', async () => {
    const over = ended('running', false);
    await over.service.settleAfterBout('t-1');
    expect(told(over)).toEqual({ fighters: [['t-1']], organisers: [] });
  });

  it('tells the organisers when a correction makes two of them level', async () => {
    const over = ended('completed', true);
    await expect(over.service.settleAfterBout('t-1')).resolves.toBe(false);
    expect(told(over)).toEqual({ fighters: [], organisers: [['t-1']] });
  });

  it.each([
    ['the last answer: the Fighters are told', 'completed', false, [['t-1']]],
    ['an answer with another run left: nobody is', 'completed', true, []],
    ['an answer on a Tournament that runs again: nobody is', 'running', false, []],
  ])('%s', async (_, status, waits, fighters) => {
    const over = ended(status, waits);
    await over.service.announceOnceAnswered('t-1');
    expect(told(over)).toEqual({ fighters, organisers: [] });
  });
});
