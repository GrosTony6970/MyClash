import { describe, expect, it, vi } from 'vitest';
import type { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import { bout, makeService, POOLS_ONLY, side } from './tournament-placement.fixtures';
import { TournamentPlacementService } from './tournament-placement.service';

/**
 * Alice and Zoe are exactly level for 1st when a Tournament of Pools alone ends (operator,
 * 2026-12-27): there is no final ranking until the organiser answers, and the League counts nothing.
 */
const row = (entrantId: string, rank: number, levelWithAbove = false) => ({
  entrantId,
  displayName: entrantId,
  rank,
  levelWithAbove,
  club: null,
  kind: 'individual',
  colour: null,
  stats: { score: 1 },
});
const standingsRows = { rows: [row('alice', 1), row('zoe', 2, true), row('ben', 3)] };
const POOLS = { slots: [], openMatches: 0, format: POOLS_ONLY, standingsRows };
const pick = (...groups: string[][]) => ({
  tournament_id: 'tournament-1',
  kind: 'places',
  groups: groups.map((registrationIds) => ({ registrationIds })),
  picked_at: '2026-12-27T18:00:00Z',
});

describe('a Tournament whose Fighters are exactly level', () => {
  it('is not decided, for any reader, and says whom it waits for', async () => {
    const service = makeService(POOLS);

    await expect(service.getFinalRanking('tournament-1')).resolves.toEqual({
      decided: false,
      source: null,
      entries: [],
      livePhaseId: 'r1',
      waitsForOrganiser: true,
    });
    await expect(service.getTournamentPlacements('tournament-1')).resolves.toMatchObject({
      decided: false,
      ordered: [],
    });
    const runs = await service.levelRunsOf('tournament-1');
    expect(runs.map((r) => [r.place, r.state, r.sides.map((s) => s.entrantId)])).toEqual([
      [1, 'open', ['alice', 'zoe']],
    ]);
  });

  it.each([
    ['in order', pick(['zoe'], ['alice']), ['1 zoe', '2 alice', '3 ben'], 'ordered'],
    ['on one place', pick(['alice', 'zoe']), ['1 alice', '1 zoe', '3 ben'], 'shared'],
  ])('is decided once they are put %s', async (_, answer, places, state) => {
    const service = makeService({ ...POOLS, picks: [answer] });

    const ranking = await service.getFinalRanking('tournament-1');

    expect(ranking.decided).toBe(true);
    expect(ranking).not.toHaveProperty('waitsForOrganiser');
    expect(ranking.entries.map((e) => `${e.place} ${e.entrantId}`)).toEqual(places);
    // The organiser can still change the answer.
    const runs = await service.levelRunsOf('tournament-1');
    expect(runs.map((r) => r.state)).toEqual([state]);
  });

  it('waits under a bracket too, for those it did not reach', async () => {
    const slots = [bout('f', [1, 1], [side('ben'), side('tom')], [5, 3], 'ben')];
    const service = makeService({ slots, openMatches: 0, standingsRows });
    await expect(service.waitsForOrganiser('tournament-1')).resolves.toBe(true);
  });

  it('asks nothing while a bout is left', async () => {
    const service = makeService({ ...POOLS, openMatches: 1 });
    await expect(service.waitsForOrganiser('tournament-1')).resolves.toBe(false);
    await expect(service.levelRunsOf('tournament-1')).resolves.toEqual([]);
  });

  it('hands its question to the service that ends a Tournament, when the module starts', async () => {
    const asked: Array<(id: string) => Promise<boolean>> = [];
    const completion = { askPlacesOf: vi.fn((ask) => void asked.push(ask)) };
    const service = new TournamentPlacementService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      completion as unknown as TournamentCompletionService,
    );
    vi.spyOn(service, 'getFinalRanking').mockResolvedValue({
      decided: false,
      source: null,
      entries: [],
      livePhaseId: null,
      waitsForOrganiser: true,
    });

    service.onModuleInit();

    await expect(asked[0]!('tournament-1')).resolves.toBe(true);
  });
});
