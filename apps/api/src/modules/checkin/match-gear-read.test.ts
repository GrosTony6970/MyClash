import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { Logger, NotFoundException } from '@nestjs/common';
import { GearService } from './gear.service';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';

/**
 * The pad's gear panel names every member of both teams in a team bout (rulings 1113, 1136).
 *
 * Lyon Blades (red) fight Paris Rapiers (blue) in longsword. Lyon names Anna on Slot 1, Bea on
 * Slot 2 and Chloe as its Reserve; Paris names nobody yet. Before this, the panel read each side by
 * its Registration, found none on a team side, and showed "Lyon Blades · Not checked".
 */
const REQ = {} as FastifyRequest;
const staff = {
  requireStaffWithRole: vi.fn(() =>
    Promise.resolve({ id: 'staff-1', event_id: 'event-1', role: 'scoring' }),
  ),
};

const MATCH_SELECT =
  'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, phases!inner(tournament_id, tournaments!inner(weapon, event_id))';
const TEAM_ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';

const phases = (eventId = 'event-1') => ({
  tournament_id: 'tour-1',
  tournaments: { weapon: 'Longsword', event_id: eventId },
});
const teamBout = {
  id: 'm-1',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'lyon',
  blue_team_id: 'paris',
  phases: phases(),
};
const slot = (personId: string, given: string, position: number | null) => ({
  id: `slot-${personId}`,
  position,
  person_id: personId,
  is_captain: position === 1,
  retired_at: null,
  persons: { given_name: given, family_name: 'Durand', global_person_id: null },
});
const team = (id: string, name: string, slots: unknown[]) => ({
  id,
  tournament_id: 'tour-1',
  name,
  slug: id,
  size: 2,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: slots,
});
// The Reserve first and the Slots out of order: the roster reader puts them right.
const LYON = team('lyon', 'Lyon Blades', [
  slot('chloe', 'Chloe', null),
  slot('bea', 'Bea', 2),
  slot('anna', 'Anna', 1),
]);
const PARIS = team('paris', 'Paris Rapiers', []);
const gearCheck = (id: string, personId: string, result: string) => ({
  id,
  event_id: 'event-1',
  person_id: personId,
  weapon_id: 'w-1',
  result,
  reason: null,
  checked_at: '2026-08-08T09:00:00.000Z',
});

function serviceOver(tables: Record<string, unknown>) {
  const supabase = mockSupabase({
    matches: { rows: [teamBout] },
    weapon_catalog: { rows: [{ id: 'w-1', slug: 'longsword', name: 'Longsword' }] },
    event_gear_checks: {
      rows: [gearCheck('g1', 'anna', 'pass'), gearCheck('g2', 'chloe', 'fail')],
    },
    teams: { rows: [LYON, PARIS] },
    ...tables,
  } as never);
  return { supabase, service: new GearService(supabase as never, staff as never) };
}

afterEach(() => vi.restoreAllMocks());

describe('GearService.matchGear: a team bout', () => {
  it('names each member of Lyon with her row and her check, Slot then Reserve, and Paris as no names yet', async () => {
    const { service } = serviceOver({});

    const gear = await service.matchGear(REQ, 'm-1');

    expect(gear.weaponName).toBe('Longsword');
    expect(gear.red).toEqual({
      kind: 'team',
      members: [
        {
          teamSlotId: 'slot-anna',
          name: 'Anna Durand',
          position: 1,
          reserve: false,
          result: 'pass',
          reason: null,
          checkedAt: '2026-08-08T09:00:00.000Z',
        },
        {
          teamSlotId: 'slot-bea',
          name: 'Bea Durand',
          position: 2,
          reserve: false,
          result: null,
          reason: null,
          checkedAt: null,
        },
        {
          teamSlotId: 'slot-chloe',
          name: 'Chloe Durand',
          position: null,
          reserve: true,
          result: 'fail',
          reason: null,
          checkedAt: '2026-08-08T09:00:00.000Z',
        },
      ],
    });
    expect(gear.blue).toEqual({ kind: 'team', members: [] });
  });

  it('reads the bout, each team on its own and the checks of every member, with the reads pinned', async () => {
    const { supabase, service } = serviceOver({});

    await service.matchGear(REQ, 'm-1');

    expect(selectsFor(supabase.from, 'matches')).toEqual([MATCH_SELECT]);
    expect(filtersFor(supabase.from, 'matches', 'eq')).toEqual([['id', 'm-1']]);
    // Each team is its own read, of two pages: the read goes on until a page comes back empty.
    expect(selectsFor(supabase.from, 'teams')).toEqual(Array(4).fill(TEAM_ROSTER_SELECT));
    expect(filtersFor(supabase.from, 'teams', 'in')).toEqual([
      ['id', ['lyon']],
      ['id', ['lyon']],
      ['id', ['paris']],
      ['id', ['paris']],
    ]);
    expect(selectsFor(supabase.from, 'event_gear_checks')[0]).toBe(
      'id,person_id,weapon_id,result,reason,checked_at',
    );
    expect(filtersFor(supabase.from, 'event_gear_checks', 'eq')[0]).toEqual([
      'event_id',
      'event-1',
    ]);
    expect(filtersFor(supabase.from, 'event_gear_checks', 'in')[0]).toEqual([
      'person_id',
      ['anna', 'bea', 'chloe'],
    ]);
    // A team side has no Registration to read.
    expect(supabase.from.mock.calls.map(([table]) => table)).not.toContain('registrations');
  });

  it('empties only the side whose roster read failed, and says so in the log', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = serviceOver({
      // Lyon (red) is read first and refused; Paris answers its two pages.
      teams: [
        { data: null, error: { message: 'boom' } },
        { data: [PARIS], error: null },
        { data: [], error: null },
      ],
    });

    const gear = await service.matchGear(REQ, 'm-1');

    expect(gear.red).toEqual({ kind: 'team', members: null });
    expect(gear.blue).toEqual({ kind: 'team', members: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/team lyon on bout m-1.*boom/);
    // What the pad does with it: the side shows nothing, not "no names yet".
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/so the pad shows nothing for that side$/);
  });

  it('reads a team the roster read does not return as unknown, never as no names yet', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = serviceOver({ teams: { rows: [PARIS] } });

    const gear = await service.matchGear(REQ, 'm-1');

    expect(gear.red).toEqual({ kind: 'team', members: null });
    expect(gear.blue).toEqual({ kind: 'team', members: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/team lyon on bout m-1 did not come back/);
  });

  it('finds the team by id: a read that answers another team does not name it', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = serviceOver({
      // Canned, so the filter is not applied: Lyon's read answers Paris.
      teams: [
        { data: [PARIS], error: null },
        { data: [], error: null },
        { data: [PARIS], error: null },
        { data: [], error: null },
      ],
    });

    const gear = await service.matchGear(REQ, 'm-1');

    expect(gear.red).toEqual({ kind: 'team', members: null });
    expect(gear.blue).toEqual({ kind: 'team', members: [] });
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/team lyon on bout m-1 did not come back/);
  });

  it("reads a team of another Tournament as unknown: the database ties a bout's team to no Tournament", async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = serviceOver({
      teams: { rows: [{ ...LYON, tournament_id: 'tour-other' }, PARIS] },
    });

    const gear = await service.matchGear(REQ, 'm-1');

    expect(gear.red).toEqual({ kind: 'team', members: null });
    expect(gear.blue).toEqual({ kind: 'team', members: [] });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(
      /team lyon on bout m-1 is of another Tournament/,
    );
  });

  it('answers a bout of another Event as not found', async () => {
    const { service } = serviceOver({
      matches: { rows: [{ ...teamBout, phases: phases('event-2') }] },
    });

    await expect(service.matchGear(REQ, 'm-1')).rejects.toThrow(NotFoundException);
  });
});

describe('GearService.matchGear: a Fighters bout, as before', () => {
  it('reads each Fighter by her Registration', async () => {
    const { supabase, service } = serviceOver({
      matches: {
        rows: [
          {
            ...teamBout,
            red_registration_id: 'r-anna',
            blue_registration_id: 'r-zoe',
            red_team_id: null,
            blue_team_id: null,
          },
        ],
      },
      registrations: {
        rows: [
          { id: 'r-anna', person_id: 'anna' },
          { id: 'r-zoe', person_id: 'zoe' },
        ],
      },
    });

    const gear = await service.matchGear(REQ, 'm-1');

    expect(gear.red).toEqual({
      kind: 'individual',
      result: 'pass',
      reason: null,
      checkedAt: '2026-08-08T09:00:00.000Z',
    });
    expect(gear.blue).toEqual({ kind: 'individual', result: null, reason: null, checkedAt: null });
    expect(selectsFor(supabase.from, 'registrations')).toEqual(['id,person_id']);
    expect(supabase.from.mock.calls.map(([table]) => table)).not.toContain('teams');
  });
});
