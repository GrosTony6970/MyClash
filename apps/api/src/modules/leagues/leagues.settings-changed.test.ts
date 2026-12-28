/**
 * A change of a League's scoring settings marks its table "Out of date" (migration 0367).
 *
 * The story: the League counted 16 points for a win. Marie gives 20 and saves. No Tournament
 * changed, so the badge said "Up to date" over a table of the old points. Each link holds what it was
 * scored by, and the badge compares it with the settings as they are read NOW: whichever door changed
 * them, the League's own page or the platform's list of scoring systems.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor } from '../../common/testing/supabase-chain';
import { BEGAN, KEY, config, link, world } from './leagues.computed-at.fixtures';
import { settingsKeyOf } from './leagues.service';

const COUNTED = [link('t1', 'Longsword', BEGAN), link('t2', 'Rapier', BEGAN)];
const TWENTY = { ...config, customPointsByRank: { 1: 20, 2: 13 } };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(BEGAN) });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the badge after a change of the scoring settings', () => {
  it.each([
    ['the points', TWENTY],
    ['the tie-breakers', { ...config, tieBreakers: ['medal_count'] }],
    ['the tables', { ...config, rankingDimensions: 'weapon_category' }],
  ])('%s: out of date, naming no Tournament', async (_, now) => {
    const { service, settings } = world(COUNTED);
    settings.now = now;
    expect(await service.getFreshness('L1', 'marie')).toEqual({
      ...{ state: 'stale', computedAt: BEGAN, staleTournamentNames: [], settingsChanged: true },
    });
  });

  it('a save that changes nothing, or a change taken back, leaves it up to date', async () => {
    const { service, settings } = world(COUNTED);
    settings.now = { ...config, tieBreakers: [...config.tieBreakers] };
    expect(await service.getFreshness('L1', 'marie')).toMatchObject({ state: 'fresh' });
  });

  it('a recompute clears it: the links hold the settings it scored by', async () => {
    const { service, settings, dates } = world(COUNTED);
    settings.now = TWENTY;
    await service.recomputeLeagueRankings('L1', 'marie');
    const [row] = dates().at(-1) as [Record<string, unknown>];
    expect(row).toEqual({ computed_at: BEGAN, settings_key: settingsKeyOf(TWENTY as never) });
    expect(row['settings_key']).not.toBe(KEY);
  });

  it('a link with a date and no settings (before 0367) is to recompute: nobody knows by what', async () => {
    const { service } = world([COUNTED[0]!, { ...COUNTED[1]!, settings_key: null }]);
    expect(await service.getFreshness('L1', 'marie')).toMatchObject({
      ...{ state: 'stale', staleTournamentNames: ['Rapier'], settingsChanged: false },
    });
  });
});

describe('a table ranked again by other settings than its points', () => {
  // Marie changes the tie-breakers, renames a group (the table is ranked again, by the new ones), and
  // changes them back. The links hold the settings of today: without a mark, "Up to date" would stand
  // over a table ranked by the others.
  const results = {
    league_tournament_results: {
      rows: [{ league_id: 'L1', tournament_id: 't1', event_id: 'e1', global_person_id: 'gp-1' }],
    },
  };

  it('marks the links it did not score, so no settings match them until a recompute', async () => {
    const { db, service, settings, dates } = world(COUNTED, results);
    settings.now = { ...config, tieBreakers: ['medal_count'] };
    await service.rerankAfterDelete(['L1'], 'the Event e9');
    const key = settingsKeyOf(settings.now as never);
    expect(dates()).toEqual([
      [
        { settings_key: '' },
        [
          ['eq', 'league_id', 'L1'],
          ['neq', 'settings_key', key],
        ],
      ],
    ]);
    expect(filtersFor(db.from, 'league_tournament_links', 'neq')).toEqual([['settings_key', key]]);

    const after = world([COUNTED[0]!, { ...COUNTED[1]!, settings_key: '' }]);
    expect(await after.service.getFreshness('L1', 'marie')).toMatchObject({
      ...{ state: 'stale', settingsChanged: true },
    });
  });

  it('touches no link of the same settings', async () => {
    const { db, service } = world(COUNTED, results);
    await service.rerankAfterDelete(['L1'], 'the Event e9');
    expect(filtersFor(db.from, 'league_tournament_links', 'neq')).toEqual([['settings_key', KEY]]);
  });
});
