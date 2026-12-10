import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { BadRequestException } from '@nestjs/common';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { GearService } from './gear.service';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

/**
 * The gear table asks a member of a team for the team Tournament's weapon (slice 1c-2b, call 14):
 * a Slot holder and a Reserve alike (ruling 1106). A team Tournament has no Registration, so the
 * weapon comes through the live seat.
 */
const REQ = {} as FastifyRequest;
const staff = {
  requireStaffWithRole: vi.fn(() =>
    Promise.resolve({ id: 'staff-1', event_id: 'event-1', role: 'gear' }),
  ),
};

const person = (id: string) => ({
  id,
  event_id: 'event-1',
  given_name: 'Marie',
  family_name: id,
  club_id: null,
  global_person_id: null,
  clubs: null,
  global_persons: null,
});
const seat = (id: string, personId: string, position: number | null) => ({
  id,
  person_id: personId,
  team_id: 'team-1',
  tournament_id: 'tour-team',
  position,
  retired_at: null,
  teams: { name: 'Lyon Blades' },
});

function serviceOver(tables: Record<string, unknown>) {
  const supabase = mockSupabase({
    weapon_catalog: {
      rows: [
        { id: 'w-1', slug: 'longsword', name: 'Longsword' },
        { id: 'w-2', slug: 'rapier', name: 'Rapier' },
      ],
    },
    event_gear_checks: { rows: [] },
    registrations: { rows: [] },
    ...tables,
  } as never);
  return { supabase, service: new GearService(supabase as never, staff as never) };
}

const weaponsOf = (list: Awaited<ReturnType<GearService['listGearRoster']>>, id: string) =>
  list.entries.find((entry) => entry.person.personId === id)?.weapons.map((w) => w.weaponName);

describe('GearService.listGearRoster: a member of a team', () => {
  it('asks a Slot holder and a Reserve for the team Tournament weapon, and no one else', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna'), person('chloe'), person('zoe')] },
      team_slots: { rows: [seat('s1', 'anna', 1), seat('s2', 'chloe', null)] },
      tournaments: { rows: [{ id: 'tour-team', event_id: 'event-1', weapon: 'Longsword' }] },
    });

    const list = await service.listGearRoster(REQ);

    expect(weaponsOf(list, 'anna')).toEqual(['Longsword']);
    expect(weaponsOf(list, 'chloe')).toEqual(['Longsword']);
    expect(weaponsOf(list, 'zoe')).toEqual([]);
  });

  it('adds the team weapon to her own, once each', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna')] },
      registrations: {
        rows: [
          {
            id: 'r1',
            person_id: 'anna',
            tournaments: { weapon: 'Rapier', event_id: 'event-1' },
          },
          {
            id: 'r2',
            person_id: 'anna',
            tournaments: { weapon: 'Longsword', event_id: 'event-1' },
          },
        ],
      },
      team_slots: { rows: [seat('s1', 'anna', 1)] },
      // The team's weapon is also her Registration r2's: she is asked for it once.
      tournaments: { rows: [{ id: 'tour-team', event_id: 'event-1', weapon: 'Longsword' }] },
    });

    const list = await service.listGearRoster(REQ);

    expect(weaponsOf(list, 'anna')).toEqual(['Longsword', 'Rapier']);
  });

  it('reads her live seats and the weapons of their Tournaments, with the filters pinned', async () => {
    const { supabase, service } = serviceOver({
      persons: { rows: [person('anna')] },
      team_slots: { rows: [seat('s1', 'anna', 1)] },
      tournaments: { rows: [{ id: 'tour-team', event_id: 'event-1', weapon: 'Longsword' }] },
    });

    await service.listGearRoster(REQ);

    // Two pages: the read goes on until a page comes back empty.
    expect(selectsFor(supabase.from, 'team_slots')).toEqual(
      Array(2).fill('id, person_id, team_id, tournament_id, position, teams(name, out_status)'),
    );
    expect(filtersFor(supabase.from, 'team_slots', 'in')).toEqual(
      Array(2).fill(['person_id', ['anna']]),
    );
    expect(filtersFor(supabase.from, 'team_slots', 'is')).toEqual(
      Array(2).fill(['retired_at', null]),
    );
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['id,weapon']);
    expect(filtersFor(supabase.from, 'tournaments', 'eq')).toEqual([['event_id', 'event-1']]);
    expect(filtersFor(supabase.from, 'tournaments', 'in')).toEqual([['id', ['tour-team']]]);
  });

  it('leaves out a team Tournament of another Event', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna')] },
      team_slots: { rows: [seat('s1', 'anna', 1)] },
      tournaments: { rows: [{ id: 'tour-team', event_id: 'event-2', weapon: 'Longsword' }] },
    });

    const list = await service.listGearRoster(REQ);

    expect(weaponsOf(list, 'anna')).toEqual([]);
  });

  it('answers a refused seat page as a 400 in our words, never the database text', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna')] },
      team_slots: { data: null, error: { message: 'boom', code: '22P02' } },
      tournaments: { rows: [] },
    });

    await expect(service.listGearRoster(REQ)).rejects.toThrow(
      new BadRequestException({ code: 'database_refused', message: DATABASE_REFUSED_MESSAGE }),
    );
  });
});
