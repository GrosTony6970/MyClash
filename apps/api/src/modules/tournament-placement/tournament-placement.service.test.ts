import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import {
  bout,
  finalSlot,
  makeService,
  POOLS_ONLY,
  REG as registrationId,
  side,
  SWISS_ONLY,
  TWO_ROUNDS,
} from './tournament-placement.fixtures';
import type { TournamentPlacementService } from './tournament-placement.service';

/**
 * The shared placement authority. These moved here from fighters.service.test
 * when the logic was extracted, and gain the correctness case that motivated the
 * extraction: a bracketed tournament's placement follows the BRACKET, never a
 * flat wins-count or pool score — the exact bug league scoring used to have.
 */
describe('TournamentPlacementService', () => {
  const placementFor = async (
    service: TournamentPlacementService,
    regId = registrationId,
  ): Promise<{ place: number; resultKind: string } | null> => {
    const result = await service.getTournamentPlacements('tournament-1');
    return result.byEntrantId.get(regId) ?? null;
  };

  it('awards no placement while the bracket final is undecided', async () => {
    // Leading the pools does NOT make you the champion — the final can still
    // knock you out. Falling back to pool rank here would hand out a gold medal.
    const service = makeService({ slots: [finalSlot(null)], openMatches: 1 });
    const result = await service.getTournamentPlacements('tournament-1');
    expect(result.decided).toBe(false);
    expect(result.byEntrantId.size).toBe(0);
  });

  it('awards no placement when the final has no match row yet', async () => {
    // The sharp edge: the final's slot exists but its match hasn't been created,
    // so NOTHING is open — yet the tournament is undecided. Only the bracket
    // check stands between the pool leader and an unearned gold.
    const service = makeService({ slots: [finalSlot(null)], openMatches: 0 });
    await expect(placementFor(service)).resolves.toBeNull();
  });

  it('awards the placement once the bracket final is decided', async () => {
    const service = makeService({ slots: [finalSlot(registrationId)], openMatches: 0 });
    await expect(placementFor(service)).resolves.toMatchObject({
      place: 1,
      resultKind: 'champion',
    });
  });

  it('Pools, then a bracket not drawn yet: the Pools over place nobody (S4, the fixed bug)', async () => {
    // Before S4 the Pool places were shown as final here, before the bracket was even drawn.
    const service = makeService({ slots: [], openMatches: 0, format: DEFAULT_FORMAT });
    const result = await service.getFinalRanking('tournament-1');
    expect(result).toEqual({ decided: false, source: null, entries: [], livePhaseId: 'r1' });
  });

  it('awards the pool rank for a Pools-only tournament with every match played', async () => {
    const service = makeService({ slots: [], openMatches: 0, format: POOLS_ONLY });
    await expect(placementFor(service)).resolves.toMatchObject({ place: 1, resultKind: 'pool' });
    expect((await service.getFinalRanking('tournament-1')).source).toBe('pools');
  });

  it('awards nothing for a pool-only tournament still in play', async () => {
    const service = makeService({ slots: [], openMatches: 3, format: POOLS_ONLY });
    const result = await service.getTournamentPlacements('tournament-1');
    expect(result.decided).toBe(false);
    expect(result.byEntrantId.size).toBe(0);
  });

  it('follows the bracket, not the pool score, when placing a full field', async () => {
    // 4-fighter bracket. Semis: A beats B, D beats C. Final: D beats A. Bronze:
    // B beats C. So the podium is D(1) / A(2) / B(3) / C(4). Pool scores are the
    // INVERSE (A highest) — proving placement is the bracket, not the pools and
    // not a flat wins-count (A won 1 semi, D won the final; a wins-sort could tie
    // or mis-order them). This is exactly what league scoring got wrong.
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((id) => side(id));
    const slots = [
      bout('sf1', [1, 1], [a!, b!], [5, 3], 'A'),
      bout('sf2', [1, 2], [c!, d!], [2, 5], 'D'),
      bout('final', [2, 1], [a!, d!], [3, 5], 'D'),
      bout('bronze', [2, 2], [b!, c!], [5, 4], 'B'),
    ];
    const standingsRows = {
      rows: [
        { entrantId: 'A', displayName: 'A', rank: 1, club: null, stats: { score: 10 } },
        { entrantId: 'B', displayName: 'B', rank: 2, club: null, stats: { score: 8 } },
        { entrantId: 'C', displayName: 'C', rank: 3, club: null, stats: { score: 6 } },
        { entrantId: 'D', displayName: 'D', rank: 4, club: null, stats: { score: 4 } },
      ],
    };
    const service = makeService({ slots, openMatches: 0, standingsRows });
    const result = await service.getTournamentPlacements('tournament-1');

    expect(result.decided).toBe(true);
    expect(result.byEntrantId.get('D')).toMatchObject({ place: 1, resultKind: 'champion' });
    expect(result.byEntrantId.get('A')).toMatchObject({ place: 2, resultKind: 'runnerUp' });
    expect(result.byEntrantId.get('B')).toMatchObject({ place: 3, resultKind: 'third' });
    expect(result.byEntrantId.get('C')).toMatchObject({ place: 4, resultKind: 'fourth' });
    // Full field ranked, ordered by place.
    expect(result.ordered.map((e) => e.entrantId)).toEqual(['D', 'A', 'B', 'C']);
    expect(result.ordered.every((e) => e.totalRanked === 4)).toBe(true);
  });

  it('places a team bracket by team, the final won on a forfeit with the lower score', async () => {
    // Four teams. Lyon led the final 5-3 and forfeited: Rome is the recorded winner. Paris beat
    // Oslo in the bronze bout. A team side has no Registration: only its side key ranks it.
    const [lyon, paris, rome, oslo] = ['lyon', 'paris', 'rome', 'oslo'].map((id) =>
      side(id, 'team'),
    );
    const slots = [
      bout('sf1', [1, 1], [lyon!, paris!], [5, 2], 'lyon'),
      bout('sf2', [1, 2], [rome!, oslo!], [5, 4], 'rome'),
      bout('final', [2, 1], [lyon!, rome!], [5, 3], 'rome'),
      bout('bronze', [2, 2], [paris!, oslo!], [5, 3], 'paris'),
    ];
    const team = (entrantId: string, rank: number) => ({
      entrantId,
      kind: 'team',
      colour: 'green',
      displayName: entrantId,
      rank,
      club: null,
      stats: { score: 0 },
    });
    const standingsRows = {
      rows: [team('lyon', 1), team('paris', 2), team('rome', 3), team('oslo', 4)],
    };
    const service = makeService({ slots, openMatches: 0, standingsRows });
    const result = await service.getTournamentPlacements('tournament-1');

    expect(result.ordered.map((e) => [e.entrantId, e.resultKind])).toEqual([
      ['rome', 'champion'],
      ['lyon', 'runnerUp'],
      ['paris', 'third'],
      ['oslo', 'fourth'],
    ]);
    expect(result.byEntrantId.get('rome')).toMatchObject({ place: 1, totalRanked: 4 });
  });

  // ── The pool rounds (S2 part 2, Task 4) ──────────────────────────────────────

  it('round 1 of 2 finished and round 2 not made: nobody is crowned (Done when 5)', async () => {
    const service = makeService({ slots: [], openMatches: 0, format: TWO_ROUNDS });
    const ranking = await service.getFinalRanking('tournament-1');
    expect(ranking).toEqual({ decided: false, source: null, entries: [], livePhaseId: 'r1' });
  });

  it('round 2 prepared and not drawn: nobody is crowned either', async () => {
    const service = makeService({
      slots: [],
      openMatches: 0,
      format: TWO_ROUNDS,
      rounds: [
        { round: 1, drawnAt: null },
        { round: 2, drawnAt: null },
      ],
    });
    expect((await service.getFinalRanking('tournament-1')).decided).toBe(false);
  });

  it('no bracket, the last round drawn and over: its ranking is the final places (decision 41)', async () => {
    const service = makeService({
      slots: [],
      openMatches: 0,
      format: TWO_ROUNDS,
      rounds: [
        { round: 1, drawnAt: null },
        { round: 2, drawnAt: '2026-12-15T13:00:00Z' },
      ],
    });
    const ranking = await service.getFinalRanking('tournament-1');
    expect(ranking.source).toBe('pools');
    expect(ranking.entries.map((e) => [e.entrantId, e.place, e.resultKind])).toEqual([
      [registrationId, 1, 'pool'],
      ['reg-2', 2, 'pool'],
    ]);
  });

  it('two below the bracket, level on score: the Pool standings part them (decision 40)', async () => {
    const [a, b] = ['A', 'B'].map((id) => side(id));
    // Zoe and Amy never reached the bracket; level on score, the ruleset's next tie-break put
    // Zoe above Amy: her Pool place says so, the alphabet says the other way.
    const row = (entrantId: string, rank: number, score: number) => ({
      entrantId,
      displayName: entrantId,
      rank,
      club: null,
      stats: { score },
    });
    const service = makeService({
      slots: [bout('final', [1, 1], [a!, b!], [5, 2], 'A')],
      openMatches: 0,
      standingsRows: { rows: [row('A', 1, 9), row('B', 2, 8), row('Zoe', 3, 5), row('Amy', 4, 5)] },
    });
    const ranking = await service.getFinalRanking('tournament-1');
    expect(ranking.entries.map((e) => e.entrantId)).toEqual(['A', 'B', 'Zoe', 'Amy']);
  });

  it('a Swiss phase still running after the Pools: nobody is placed, though the Pools are over', async () => {
    const service = makeService({
      slots: [],
      openMatches: 0,
      format: SWISS_ONLY,
      swiss: { finished: false },
    });
    expect(await service.getFinalRanking('tournament-1')).toEqual({
      decided: false,
      source: null,
      entries: [],
      livePhaseId: 'swiss-1',
    });
  });

  it('a finished Swiss phase places its field, and is the phase to follow', async () => {
    const service = makeService({
      slots: [],
      openMatches: 0,
      format: SWISS_ONLY,
      swiss: { finished: true },
    });
    const ranking = await service.getFinalRanking('tournament-1');
    expect(ranking).toMatchObject({ decided: true, source: 'swiss', livePhaseId: 'swiss-1' });
    expect(ranking.entries.map((e) => [e.entrantId, e.resultKind])).toEqual([
      ['reg-2', 'champion'],
    ]);
  });

  it('Swiss, then a bracket not drawn: the Swiss phase finished places nobody', async () => {
    const service = makeService({
      slots: [],
      openMatches: 0,
      format: { ...SWISS_ONLY, ending: 'single_elim' },
      swiss: { finished: true },
      progress: { over: false, lastPart: { kind: 'bracket' }, livePhaseId: 'swiss-1' },
    });
    expect(await service.getFinalRanking('tournament-1')).toEqual({
      decided: false,
      source: null,
      entries: [],
      livePhaseId: 'swiss-1',
    });
  });

  it('a bracket final decided, its bronze bout unfought: nobody placed until it ends', async () => {
    // The shared check counts the bronze bout as a bout left: not over.
    const service = makeService({
      slots: [finalSlot(registrationId)],
      openMatches: 1,
      progress: { over: false, lastPart: { kind: 'bracket' } },
    });
    expect((await service.getFinalRanking('tournament-1')).decided).toBe(false);
  });

  it('a damaged format places nobody, throws nothing, and never reads the Pool ranking', async () => {
    // The statistics read every Tournament's ranking together: one damaged format must not fail
    // them, and the Pool ranking would throw on it (`formatOfTournament`).
    const service = makeService({
      slots: [],
      openMatches: 0,
      progress: { over: false, lastPart: null, livePhaseId: null },
    });
    expect(await service.getFinalRanking('tournament-1')).toEqual({
      decided: false,
      source: null,
      entries: [],
      livePhaseId: null,
    });
    expect(service.spies.rankingAfter).not.toHaveBeenCalled();
  });

  it('a standings read that fails throws: it is never "no Pools" (a League would lose points)', async () => {
    const service = makeService({
      slots: [],
      openMatches: 0,
      format: POOLS_ONLY,
      rankingFails: true,
    });
    await expect(service.getTournamentPlacements('tournament-1')).rejects.toThrow(
      'the read of matches: timeout',
    );
  });
});
