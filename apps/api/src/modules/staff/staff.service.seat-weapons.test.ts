import { describe, expect, it } from 'vitest';
import { queriedTables, selectsFor } from '../../common/testing/supabase-chain';
import { ANON, displayRow, serviceOn } from './staff.service.display.fixtures';

/**
 * The hall TV's payload carries the Tournament's weapon per number (slice 7c; Calls 68, 71): only
 * when the list holds a label, from the Tournament embed it already reads. Lyon meets Paris in Team
 * Mixed (longsword).
 */

const TEAM_EMBEDS =
  'red_team:teams!matches_red_team_id_fkey(id,name,color,logo_url),' +
  'blue_team:teams!matches_blue_team_id_fkey(id,name,color,logo_url)';

/** A team bout of Team Mixed, whose Tournament holds `seatWeapons` as stored. */
function teamBout(seatWeapons: unknown) {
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
        name: 'Team Mixed',
        weapon: 'Longsword',
        status: 'running',
        scoring_config_json: null,
        seat_weapons: seatWeapons,
      },
    },
  });
}

/** The tables a read asked `from()` for, each with its count. */
function tablesOf(from: Parameters<typeof queriedTables>[0]) {
  const counts: Record<string, number> = {};
  for (const table of queriedTables(from)) counts[table] = (counts[table] ?? 0) + 1;
  return counts;
}

describe('StaffService.getPublicMatchDisplay: the weapon per number', () => {
  it("is the bout's Tournament's list, read by the embed it already makes", async () => {
    const { service, from } = serviceOn([teamBout(['Longsword', 'Rapier', 'Sabre'])]);

    const payload = await service.getPublicMatchDisplay('team-bout', ANON);

    expect(payload).toMatchObject({ seatWeapons: ['Longsword', 'Rapier', 'Sabre'] });
    expect(selectsFor(from, 'matches')).toEqual([
      '*,lices(id,name,events(id,slug,name,status,timezone)),red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name,club_id,clubs(name,logo_url),global_persons(photo_url))),blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name,club_id,clubs(name,logo_url),global_persons(photo_url))),phases(type,config_json,tournaments(id,name,weapon,scoring_config_json,seat_weapons,armoury,presentation_from,events(status))),pools(id,name,sort_order),bracket_slots(round,position),swiss_rounds(round_number),match_rules(ruleset_code,ruleset_version,ruleset_config),' +
        TEAM_EMBEDS,
    ]);
  });

  it('keeps a number with no label as null, and the list in the shape of one reader', async () => {
    const { service } = serviceOn([teamBout([null, ' Rapier ', '', null])]);

    const payload = await service.getPublicMatchDisplay('team-bout', ANON);

    expect(payload).toMatchObject({ seatWeapons: [null, 'Rapier'] });
  });

  it('has no key when the Tournament names no label: [], nulls, junk, or no column', async () => {
    for (const none of [[], [null, null], 'Rapier', 7, [{}], { 1: 'Rapier' }, undefined]) {
      const { service } = serviceOn([teamBout(none)]);
      const payload = await service.getPublicMatchDisplay('team-bout', ANON);
      expect('seatWeapons' in payload).toBe(false);
    }
  });

  it('a list adds no read: the tables of a team bout before 7c, with or without one', async () => {
    // The literal is the read before 7c: a read added to every bout goes red here, not only one
    // added when a list is stored.
    const before7c = { matches: 1, teams: 2, match_lineups: 1, match_orders: 1 };
    const without = serviceOn([teamBout([])]);
    await without.service.getPublicMatchDisplay('team-bout', ANON);
    const withList = serviceOn([teamBout(['Longsword', 'Rapier', 'Sabre'])]);
    await withList.service.getPublicMatchDisplay('team-bout', ANON);

    expect(tablesOf(without.from)).toEqual(before7c);
    expect(tablesOf(withList.from)).toEqual(before7c);
  });
});
