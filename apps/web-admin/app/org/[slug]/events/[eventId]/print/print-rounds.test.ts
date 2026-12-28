import { describe, expect, it } from 'vitest';
import type { ApiPoolWithMatches } from './build-print-data';
import { packInput, type PackContext } from './pack-input';
import type { TournamentPack } from './usePrintPackData';

/**
 * The print pack of a Tournament of two pool rounds (S2 part 2, Task 18). Pool 1 is round 1's;
 * Pool 2 is round 2's, prepared: its bout has no names yet. The pack prints one round or both, each
 * Pool of a later round named with it, and a side not named yet says "to be decided".
 */
const bout = (red: string, blue: string) => ({
  id: `m-${red}`,
  round_number: 1,
  red_name: red,
  blue_name: blue,
  red_club_abbrev: null,
  blue_club_abbrev: null,
  red_registration_id: red ? `r-${red}` : null,
  blue_registration_id: blue ? `r-${blue}` : null,
  red_team_id: null,
  blue_team_id: null,
  lice_id: null,
  scheduled_at: null,
  roundCode: `LSW-${red || 'X'}`,
  referees: [],
});
const POOLS: ApiPoolWithMatches[] = [
  { poolId: 'p1', poolName: 'Pool 1', round: 1, matches: [bout('Ann', 'Ben')] },
  { poolId: 'p2', poolName: 'Pool 2', round: 2, matches: [bout('', '')] },
];
const PACK = {
  detail: { name: 'Longsword' },
  pools: POOLS,
  bracket: null,
  swiss: { entrants: [], rounds: [] },
} as TournamentPack;

const context = (round: number | null): PackContext => ({
  eventName: 'Winter Games',
  timeZone: 'Europe/Paris',
  bcp47: 'en-GB',
  generatedAt: '',
  lices: new Map(),
  roundName: () => '',
  labels: {
    unknownReferee: 'Unknown referee',
    toBeDecided: 'To be decided',
  } as PackContext['labels'],
  sections: ['pools'],
  round,
  poolTitle: (name, r) => (r > 1 ? `${name} · Round ${r}` : name),
});

describe('the print pack of two pool rounds', () => {
  it('every round: round 2 named with its round, its sides "to be decided"', () => {
    const { pools } = packInput(PACK, context(null));
    expect(pools.map((pool) => pool.poolName)).toEqual(['Pool 1', 'Pool 2 · Round 2']);
    expect(pools[1]!.matches[0]).toMatchObject({
      redName: 'To be decided',
      blueName: 'To be decided',
    });
  });

  it('round 2 only', () => {
    expect(packInput(PACK, context(2)).pools.map((pool) => pool.poolName)).toEqual([
      'Pool 2 · Round 2',
    ]);
  });

  // S2 part 3, Task 14: Pool 2 is round 2's Lower Pool.
  it("hands the title its Pool's level", () => {
    const tiered = { ...PACK, pools: [POOLS[0]!, { ...POOLS[1]!, tier: 'lower' as const }] };
    const titled = {
      ...context(null),
      poolTitle: (name: string, r: number, tier?: string | null) =>
        [name, `Round ${r}`, tier ?? 'none'].join(' · '),
    };
    expect(packInput(tiered, titled).pools.map((pool) => pool.poolName)).toEqual([
      'Pool 1 · Round 1 · none',
      'Pool 2 · Round 2 · lower',
    ]);
  });
});
