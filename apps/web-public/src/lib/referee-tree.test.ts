import { describe, expect, it } from 'vitest';
import {
  buildRefereeTree,
  isPoolTier,
  poolRoundOfTier,
  protestsFaced,
  scopeHistory,
  type RefereeHistoryEntry,
} from './referee-tree';

let seq = 0;
function bout(patch: Partial<RefereeHistoryEntry>): RefereeHistoryEntry {
  seq += 1;
  return {
    matchId: `m-${seq}`,
    role: null,
    eventId: 'ev-old',
    eventName: 'Open 2025',
    tournamentId: 't-old',
    tournamentName: 'Longsword',
    weapon: 'Longsword',
    scheduledAt: '2025-05-10T09:00:00Z',
    durationMs: 60_000,
    skillId: null,
    skillName: null,
    skillColor: null,
    phaseType: 'pool',
    poolNumber: 1,
    bracketRound: null,
    roundToken: null,
    cards: { yellow: 0, red: 0, black: 0 },
    protests: 0,
    sideColors: null,
    coReferees: [],
    redFighterName: null,
    blueFighterName: null,
    redScore: null,
    blueScore: null,
    winner: null,
    ...patch,
  };
}

const names = (tree: ReturnType<typeof buildRefereeTree>) => tree.map((event) => event.name);

describe('buildRefereeTree order', () => {
  it("puts yesterday's Event above a bigger Event of last year", () => {
    const history = [
      bout({}),
      bout({}),
      bout({}),
      bout({ eventId: 'ev-new', eventName: 'Cup 2026', scheduledAt: '2026-10-13T15:00:00Z' }),
    ];
    expect(names(buildRefereeTree(history, '?'))).toEqual(['Cup 2026', 'Open 2025']);
  });

  it('orders an Event by its LATEST bout, not its first', () => {
    const history = [
      bout({ eventId: 'ev-a', eventName: 'A', scheduledAt: '2026-01-01T09:00:00Z' }),
      bout({ eventId: 'ev-a', eventName: 'A', scheduledAt: '2026-09-01T09:00:00Z' }),
      bout({ eventId: 'ev-b', eventName: 'B', scheduledAt: '2026-06-01T09:00:00Z' }),
    ];
    expect(names(buildRefereeTree(history, '?'))).toEqual(['A', 'B']);
  });

  it('puts an Event with no planned time last, whichever comes first in the history', () => {
    const noTime = [
      bout({ eventId: 'ev-x', eventName: 'No time', scheduledAt: null }),
      bout({ eventId: 'ev-x', eventName: 'No time', scheduledAt: null }),
    ];
    const timed = [bout({})];
    for (const history of [
      [...noTime, ...timed],
      [...timed, ...noTime],
    ]) {
      expect(names(buildRefereeTree(history, '?'))).toEqual(['Open 2025', 'No time']);
    }
  });

  it('keeps the bigger Event first when two share the same latest time', () => {
    const at = '2026-10-13T15:00:00Z';
    const history = [
      bout({ eventId: 'ev-s', eventName: 'Small', scheduledAt: at }),
      bout({ eventId: 'ev-b', eventName: 'Big', scheduledAt: at }),
      bout({ eventId: 'ev-b', eventName: 'Big', scheduledAt: '2026-10-13T10:00:00Z' }),
    ];
    expect(names(buildRefereeTree(history, '?'))).toEqual(['Big', 'Small']);
  });

  it('orders the Tournaments inside an Event the same way', () => {
    const history = [
      bout({ tournamentId: 't-1', tournamentName: 'Morning', scheduledAt: '2026-10-13T09:00:00Z' }),
      bout({ tournamentId: 't-1', tournamentName: 'Morning', scheduledAt: '2026-10-13T10:00:00Z' }),
      bout({ tournamentId: 't-2', tournamentName: 'Evening', scheduledAt: '2026-10-13T18:00:00Z' }),
    ];
    const [event] = buildRefereeTree(history, '?');
    expect([...event!.tournaments.values()].map((t) => t.name)).toEqual(['Evening', 'Morning']);
  });
});

// The referee's own stat panel totals the protests she faced in the scope she picked: all her
// Events, or one. A Match she held two roles on is in her history twice, and counts once.
describe('protests faced, per Event scope', () => {
  const history = [
    bout({ matchId: 'm-old-1', protests: 2 }),
    bout({ matchId: 'm-old-2', protests: 1 }),
    bout({ matchId: 'm-new', eventId: 'ev-new', eventName: 'Cup 2026', protests: 4 }),
    bout({ matchId: 'm-new', eventId: 'ev-new', eventName: 'Cup 2026', protests: 4 }),
  ];

  it('sums every Event in the global scope', () => {
    expect(protestsFaced(scopeHistory(history, 'global'))).toBe(7);
  });

  it('sums one Event when the panel is scoped to it', () => {
    expect(protestsFaced(scopeHistory(history, 'ev-old'))).toBe(3);
    expect(protestsFaced(scopeHistory(history, 'ev-new'))).toBe(4);
  });
});

// A Tournament of two or three pool rounds (S2 part 2): its Pool bouts are grouped by round.
describe('pool round tiers', () => {
  const tiersOf = (history: RefereeHistoryEntry[]) =>
    [...buildRefereeTree(history, '?')[0]!.tournaments.values()][0]!.tiers;

  it('one tier per pool round, in round order, before the bracket', () => {
    const tiers = tiersOf([
      bout({ phaseType: 'single_elim', poolNumber: null, bracketRound: 1, roundToken: 'QF' }),
      bout({ poolRound: 2 }),
      bout({ poolRound: 1 }),
      bout({ poolRound: 3 }),
      bout({ poolRound: 2 }),
    ]);
    const ordered = [...tiers.values()].sort((a, b) => a.order - b.order);
    expect(ordered.map((tier) => [tier.key, tier.matchIds.size])).toEqual([
      ['pool-1', 1],
      ['pool-2', 2],
      ['pool-3', 1],
      ['QF', 1],
    ]);
  });

  it('the final of the winners bracket and the grand final are two tiers', () => {
    const at = (bracketRound: number, roundToken: string) =>
      bout({ phaseType: 'double_elim', poolNumber: null, bracketRound, roundToken });
    expect([...tiersOf([at(3, 'WBF'), at(8, 'GF')]).keys()]).toEqual(['WBF', 'GF']);
  });

  it('a Tournament of one pool round keeps its one Pool tier', () => {
    expect([...tiersOf([bout({ poolRound: 1 }), bout({ poolRound: null })]).keys()]).toEqual([
      'pool',
    ]);
  });

  it('every round tier counts as a Pool bout', () => {
    expect(['pool', 'pool-1', 'pool-3'].every(isPoolTier)).toBe(true);
    expect(['QF', 'playin', 'F', 'other'].some(isPoolTier)).toBe(false);
  });

  it('the round of a tier key, for its label', () => {
    expect(poolRoundOfTier('pool-2')).toBe(2);
    expect(poolRoundOfTier('pool')).toBeNull();
    expect(poolRoundOfTier('QF')).toBeNull();
  });
});
