import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { awaitableChain, M1, tournament } from './tournament-query.tools.fixtures';
import { columnWords, queryWords } from './tournament-query.words';

/**
 * Ruling 1142: the panel prints a time on the Event's wall clock, in the screen's format, whatever
 * the zone of the server. 13:00Z is 14:00 in Paris (CET) and 08:00 in New York (EST) that day.
 */
const summariesMock = vi.hoisted(() => vi.fn());
vi.mock('../matches/match-summaries', () => ({ matchSummaries: summariesMock }));

const fromMock = vi.fn();
const service = new TournamentQueryToolsService(
  { service: { from: fromMock } } as never,
  { getPoolStandings: vi.fn() } as never,
);

const instant = '2026-11-07T13:00:00Z';
const bout = {
  match_id: M1,
  match_number_label: 'L1-PD-M01',
  pool_name: 'Pool 4',
  lice_name: 'Lice 1',
  red_name: 'Ada',
  blue_name: 'Grace',
  status: 'scheduled',
  scheduled_at: instant,
};

describe('the panel prints times on the Event clock', () => {
  const serverZone = process.env['TZ'];
  beforeEach(() => {
    process.env['TZ'] = 'UTC';
    fromMock.mockReset();
    summariesMock.mockResolvedValue(new Map());
  });
  afterEach(() => {
    vi.useRealTimers();
    if (serverZone === undefined) delete process.env['TZ'];
    else process.env['TZ'] = serverZone;
  });

  const scheduled = async (zone: string, locale: 'en' | 'fr') => {
    fromMock.mockImplementation(() => awaitableChain({ data: [bout], error: null }));
    const t = queryWords(locale);
    const result = await service.execute({ ...tournament, timeZone: zone }, 'find_matches', {}, t);
    return result.rows?.map((row) => row[columnWords(t).scheduled]);
  };

  it.each(['fr', 'en'] as const)('a Paris Event reads 14:00 in %s on a UTC server', async (l) => {
    expect(await scheduled('Europe/Paris', l)).toEqual(['14:00']);
  });

  it.each(['fr', 'en'] as const)('a New York Event reads 08:00 in %s', async (locale) => {
    expect(await scheduled('America/New_York', locale)).toEqual(['08:00']);
  });

  it('prints the projected finish of a pool on the Event clock too', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
    const done = (id: string, status: string) => ({
      match_id: id,
      phase_type: 'pool',
      pool_name: 'Pool A',
      status,
      red_registration_id: `r-${id}`,
      duration_active_ms: status === 'completed' ? 60 * 60 * 1000 : null,
    });
    // One done bout of an hour, one to go: the pool ends at 13:00Z. A bout of a pool round
    // prepared and not drawn (nobody in it, S2 part 2) is no bout to go.
    const prepared = { ...done('c', 'scheduled'), red_registration_id: null };
    fromMock.mockImplementation(() =>
      awaitableChain({
        data: [done('a', 'completed'), done('b', 'scheduled'), prepared],
        error: null,
      }),
    );
    const t = queryWords('fr');
    const result = await service.execute(
      { ...tournament, timeZone: 'Europe/Paris' },
      'estimate_pool_completion',
      {},
      t,
    );
    expect(result.rows?.map((row) => row[columnWords(t).projectedFinish])).toEqual(['14:00']);
  });
});
