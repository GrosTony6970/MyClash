import { describe, expect, it, vi } from 'vitest';
import type { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import {
  bout,
  makeService,
  POOLS_ONLY,
  side,
  SWISS_THEN_BRACKET,
} from './tournament-placement.fixtures';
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
    await expect(service.waitsForOrganiser('tournament-1')).resolves.toMatch(/^[0-9a-f]{16}$/);
  });

  /**
   * Swiss, then a bracket, no Pools (rulings 1873, 1874). Alice and Bob lose their semi-finals; the
   * alphabet put Alice 3rd, though Bob was 2nd of the Swiss phase and Alice 5th. Dan missed the bracket.
   */
  const semiFinals = [
    bout('s1', [1, 1], [side('ben'), side('alice')], [5, 1], 'ben'),
    bout('s2', [1, 2], [side('tom'), side('bob')], [5, 1], 'tom'),
    bout('f', [2, 1], [side('ben'), side('tom')], [5, 3], 'ben'),
  ];
  const swissRow = (entrantId: string, rank: number, levelRank?: number) => ({
    entrantId,
    displayName: entrantId,
    rank,
    club: null,
    ...(levelRank ? { levelRank } : {}),
  });
  const afterSwiss = (rows: ReturnType<typeof swissRow>[], picks: object[] = []) =>
    makeService({
      slots: semiFinals,
      openMatches: 0,
      rounds: [],
      standingsRows: { rows: [] },
      format: SWISS_THEN_BRACKET,
      swiss: { finished: true, rows },
      picks: picks as never,
    });

  it('the Swiss standings part the losers of a round, and place those who missed the bracket', async () => {
    const service = afterSwiss([
      swissRow('ben', 1),
      swissRow('bob', 2),
      swissRow('dan', 3),
      swissRow('tom', 4),
      swissRow('alice', 5),
      swissRow('eve', 6),
    ]);
    const { decided, source, entries } = await service.getFinalRanking('tournament-1');
    expect({ decided, source }).toEqual({ decided: true, source: 'bracket' });
    expect(entries.map((e) => [e.place, e.entrantId, e.resultKind])).toEqual([
      [1, 'ben', 'champion'],
      [2, 'tom', 'runnerUp'],
      [3, 'bob', 'round'],
      [4, 'alice', 'round'],
      [5, 'dan', 'swiss'],
      [6, 'eve', 'swiss'],
    ]);
    // The League gives its points by these places.
    const { byEntrantId } = await service.getTournamentPlacements('tournament-1');
    expect(byEntrantId.get('dan')).toMatchObject({ place: 5, totalRanked: 6 });
  });

  // Not ruled for Pools, then Swiss, then a bracket: the Pool standings place them, as before.
  it('with Pools before the Swiss phase, the Pool standings place them as before', async () => {
    const service = makeService({
      slots: semiFinals,
      openMatches: 0,
      standingsRows: {
        rows: [row('ben', 1), row('alice', 2), row('bob', 3), row('tom', 4), row('dan', 5)],
      },
      format: { ...SWISS_THEN_BRACKET, start: 'pools-swiss' },
      swiss: { finished: true, rows: [swissRow('bob', 1), swissRow('alice', 2)] },
    });
    const { entries } = await service.getFinalRanking('tournament-1');
    expect(entries.map((e) => [e.place, e.entrantId, e.resultKind]).slice(2)).toEqual([
      [3, 'alice', 'round'],
      [4, 'bob', 'round'],
      [5, 'dan', 'pool'],
    ]);
  });

  it('a bracket alone asks for no Swiss standings, and orders a round by name', async () => {
    const service = makeService({
      slots: semiFinals,
      openMatches: 0,
      rounds: [],
      standingsRows: { rows: [] },
      format: { ...SWISS_THEN_BRACKET, start: 'none' },
    });
    const { decided, entries } = await service.getFinalRanking('tournament-1');
    expect(decided).toBe(true);
    expect(entries.map((e) => e.entrantId)).toEqual(['ben', 'tom', 'alice', 'bob']);
  });

  it('level in the Swiss standings too: the organiser is asked, or shares the place', async () => {
    const rows = [
      swissRow('ben', 1),
      swissRow('alice', 2, 2),
      swissRow('bob', 3, 2),
      swissRow('tom', 4),
    ];
    const open = afterSwiss(rows);
    await expect(open.getFinalRanking('tournament-1')).resolves.toMatchObject({
      decided: false,
      waitsForOrganiser: true,
    });
    const runs = await open.levelRunsOf('tournament-1');
    expect(runs.map((r) => [r.place, r.sides.map((s) => s.entrantId).sort()])).toEqual([
      [3, ['alice', 'bob']],
    ]);

    const shared = await afterSwiss(rows, [pick(['alice', 'bob'])]).getFinalRanking('tournament-1');
    expect(shared.entries.map((e) => `${e.place} ${e.entrantId}`)).toEqual([
      '1 ben',
      '2 tom',
      '3 alice',
      '3 bob',
    ]);
  });

  it('asks nothing while a bout is left', async () => {
    const service = makeService({ ...POOLS, openMatches: 1 });
    await expect(service.waitsForOrganiser('tournament-1')).resolves.toBeNull();
    await expect(service.levelRunsOf('tournament-1')).resolves.toEqual([]);
  });

  it('hands its question to the service that ends a Tournament, when the module starts', async () => {
    const asked: Array<(id: string) => Promise<string | null>> = [];
    const completion = { askPlacesOf: vi.fn((ask) => void asked.push(ask)) };
    const service = new TournamentPlacementService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      undefined,
      completion as unknown as TournamentCompletionService,
    );
    vi.spyOn(service, 'waitsForOrganiser').mockResolvedValue('abc');

    service.onModuleInit();

    await expect(asked[0]!('tournament-1')).resolves.toBe('abc');
  });
});
