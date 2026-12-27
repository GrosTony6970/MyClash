/**
 * Who a career asks for the places of a Tournament. The profile asks the ranking itself, every time: a
 * corrected result shows at the next look. The big screen alone hands in a reader of its own, which keeps
 * the decided ones for ten minutes (`PresentationNumbersService`).
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { FightersService } from './fighters.service';

const ANNA = 'gp-anna';
const REG = 'reg-anna';

const placed = (place: number) => ({
  decided: true,
  ordered: [],
  byEntrantId: new Map([[REG, { place, resultKind: 'bracket', totalRanked: 8 }]]),
});

function careers() {
  const events = {
    id: 'ev-1',
    name: 'Open de Lyon',
    slug: 'open-de-lyon',
    status: 'completed',
    start_date: '2026-05-01',
    end_date: '2026-05-02',
    event_kind: 'standard',
  };
  const db = mockSupabase({
    global_persons: { rows: [{ id: ANNA, slug: 'anna', claimed_by_user_id: 'u-anna' }] },
    registrations: {
      rows: [
        {
          id: REG,
          tournament_id: 't-1',
          status: 'registered',
          'persons.global_person_id': ANNA,
          tournaments: { id: 't-1', name: 'Longsword', slug: 'l', status: 'completed', events },
        },
      ],
    },
    matches: {
      rows: [
        {
          id: 'm-1',
          status: 'completed',
          red_registration_id: REG,
          blue_registration_id: 'reg-chloe',
          winner_registration_id: REG,
          phases: { tournament_id: 't-1' },
        },
      ],
    },
    exchanges: { rows: [] },
    league_rankings: { rows: [] },
  });
  const getTournamentPlacements = vi.fn(async (_id: string): Promise<object> => placed(1));
  const placement = { getTournamentPlacements };
  const service = new FightersService(db as never, {} as never, undefined, placement as never);
  return { service, getTournamentPlacements };
}
const placesIn = (career: { tournamentPlacements: Array<{ place: number | null }> }) =>
  career.tournamentPlacements.map(({ place }) => place);

describe('the places of a career', () => {
  it('the profile asks the ranking itself, and again at each look', async () => {
    const { service, getTournamentPlacements } = careers();
    expect(placesIn(await service.getCareerBySlug('anna'))).toEqual([1]);
    getTournamentPlacements.mockResolvedValue(placed(2));
    expect(placesIn(await service.getCareerBySlug('anna'))).toEqual([2]);
    expect(getTournamentPlacements.mock.calls).toEqual([['t-1'], ['t-1']]);
  });

  it('a ranking that fails leaves the profile’s place empty, and the rest there', async () => {
    const { service, getTournamentPlacements } = careers();
    getTournamentPlacements.mockRejectedValue(new Error('lost'));
    const career = await service.getCareerForFighter(ANNA);
    expect(placesIn(career)).toEqual([null]);
    expect(career.stats.overall.wins).toBe(1);
  });

  it('a caller with a reader of its own is answered by it alone', async () => {
    const { service, getTournamentPlacements } = careers();
    const placesOf = vi.fn(async (_id: string) => placed(3) as never);
    expect(placesIn(await service.getCareerForFighter(ANNA, {}, { placesOf }))).toEqual([3]);
    expect(placesOf.mock.calls).toEqual([['t-1']]);
    expect(getTournamentPlacements).not.toHaveBeenCalled();
  });
});
