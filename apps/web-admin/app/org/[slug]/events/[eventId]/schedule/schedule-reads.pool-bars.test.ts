import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadBootstrap, loadScheduleAndProgramme, poolBarsOnly } from './schedule-reads';

/**
 * The Pool-phase bars the board keeps beside the bars it draws (ruling 1131): the grid draws no
 * competition bar, but a Pool ends no earlier than the bar it overlaps, on the person check and
 * the live referee check. Split from schedule-reads.test.ts at the file cap.
 */

const API = 'https://api.test';
const EVENT = 'evt-1';

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, text: async () => JSON.stringify(body) } as Response;
}

function stubFetch(responses: Response[]): void {
  const queue = [...responses];
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(queue.shift()!)),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const bar = (id: string, over: Record<string, unknown>) => ({
  id,
  dayIndex: 1,
  blockType: 'competition',
  label: id,
  startTime: '09:00',
  endTime: '12:00',
  competitionId: 't-ls',
  competitionPhase: 'pool',
  ...over,
});

const PROGRAMME = [
  bar('pools', {}),
  bar('bracket', { competitionPhase: 'bracket' }),
  bar('lunch', { blockType: 'break', competitionId: null, competitionPhase: null }),
  bar('no-tournament', { competitionId: null }),
];
const POOL_BAR = {
  competitionId: 't-ls',
  competitionRound: 1,
  dayIndex: 1,
  startTime: '09:00',
  endTime: '12:00',
};

describe('poolBarsOnly', () => {
  it("keeps a competition's Pool-phase bars, with their Tournament, and nothing else", () => {
    expect(poolBarsOnly(PROGRAMME as never)).toEqual([POOL_BAR]);
  });
});

describe('the reads keep the Pool bars beside the bars they draw', () => {
  it('on the bootstrap', async () => {
    const event = { start_date: '2026-06-13', end_date: null, timezone: 'America/New_York' };
    stubFetch([jsonResponse([]), jsonResponse([]), jsonResponse(event), jsonResponse(PROGRAMME)]);
    const result = await loadBootstrap(API, EVENT, new AbortController().signal);
    expect(result.ok && result.data.poolBars).toEqual([POOL_BAR]);
    expect(result.ok && result.data.programmeBlocks.map((b) => b.id)).toEqual(['lunch']);
  });

  it('on the re-read', async () => {
    stubFetch([jsonResponse([]), jsonResponse(PROGRAMME)]);
    const result = await loadScheduleAndProgramme(API, EVENT);
    expect(result.ok && result.poolBars).toEqual([POOL_BAR]);
    expect(result.ok && result.programmeBlocks.map((b) => b.id)).toEqual(['lunch']);
  });
});
