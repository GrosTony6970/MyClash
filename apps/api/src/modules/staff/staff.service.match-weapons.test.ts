import { describe, expect, it } from 'vitest';
import { queriedTables } from '../../common/testing/supabase-chain';
import { ANON, displayRow, serviceOn } from './staff.service.display.fixtures';

/**
 * The hall TV's payload carries the bout's own weapons (the Armoury, armoury plan Task 3.4;
 * rulings 1405, 1418, 1422), read only for a Tournament with an Armoury; its `tournament` object
 * keeps the keys of before. Lyon meets Paris in Team Multi-weapon.
 */
const STOCK = [{ name: 'Rapier', count: 2 }];
const WEAPONS = [
  { id: 'w1', match_id: 'team-bout', team_id: 'lyon', number: 2, weapon: 'Rapier', voided: false },
];

function teamBout(armoury: unknown, weapon: string | null = 'Longsword') {
  return displayRow('team-bout', {
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: 'lyon',
    blue_team_id: 'paris',
    red: null,
    blue: null,
    red_team: { id: 'lyon', name: 'Lyon', color: 'teal', logo_url: null },
    blue_team: { id: 'paris', name: 'Paris', color: 'amber', logo_url: null },
    phases: {
      tournaments: {
        id: 't-1',
        name: 'Team Multi-weapon',
        weapon,
        status: 'running',
        scoring_config_json: null,
        seat_weapons: [],
        armoury,
      },
    },
  });
}

const serve = (armoury: unknown) =>
  serviceOn([teamBout(armoury)], undefined, [], undefined, [], WEAPONS);

const tablesOf = (from: Parameters<typeof queriedTables>[0]) => {
  const counts: Record<string, number> = {};
  for (const table of queriedTables(from)) counts[table] = (counts[table] ?? 0) + 1;
  return counts;
};

/** The TV payload's `tournament` keys before the Armoury, as a literal. */
const TOURNAMENT_KEYS = ['id', 'name', 'scoring_config_json', 'seat_weapons', 'status', 'weapon'];

describe("StaffService.getPublicMatchDisplay: the bout's own weapons", () => {
  it('an Armoury: each side its list, and the tournament object keeps its keys', async () => {
    const { service } = serve(STOCK);
    const payload = (await service.getPublicMatchDisplay('team-bout', ANON)) as Record<
      string,
      unknown
    >;
    expect(payload['matchWeapons']).toEqual({ red: [null, 'Rapier'], blue: [] });
    expect(Object.keys(payload['tournament'] as object).sort()).toEqual(TOURNAMENT_KEYS);
  });

  it("a Tournament with no weapon: the bout's code starts with its name (ruling 1090)", async () => {
    const codeWith = async (weapon: string | null) => {
      const { service } = serviceOn([teamBout(null, weapon)], undefined, [], undefined, [], []);
      const payload = await service.getPublicMatchDisplay('team-bout', ANON);
      return (payload as { roundCode: string }).roundCode.split('-')[0];
    };
    expect([await codeWith('Longsword'), await codeWith(null)]).toEqual(['LSW', 'TEA']);
  });

  it('no Armoury: no field, no read of the weapons, the reads of before', async () => {
    const { service, from } = serve(null);
    const payload = (await service.getPublicMatchDisplay('team-bout', ANON)) as Record<
      string,
      unknown
    >;
    expect('matchWeapons' in payload).toBe(false);
    expect(Object.keys(payload['tournament'] as object).sort()).toEqual(TOURNAMENT_KEYS);
    expect(tablesOf(from)).toEqual({ matches: 1, teams: 2, match_lineups: 1, match_orders: 1 });
  });
});
