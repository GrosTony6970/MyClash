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
 * The gear table's reads past the cut of 1000 rows (ruling 1138): the Registrations that name a
 * Person's weapons and the append-only gear checks are paged by id, and read in pieces of 200
 * Persons.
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
const nid = (n: number) => `x-${String(n).padStart(4, '0')}`;

function serviceOver(tables: Record<string, unknown>) {
  const supabase = mockSupabase({
    weapon_catalog: {
      rows: [
        { id: 'w-1', slug: 'longsword', name: 'Longsword' },
        { id: 'w-2', slug: 'rapier', name: 'Rapier' },
      ],
    },
    event_gear_checks: { rows: [] },
    team_slots: { rows: [] },
    tournaments: { rows: [] },
    ...tables,
  } as never);
  return { supabase, service: new GearService(supabase as never, staff as never) };
}

const reg = (id: string, weapon: string) => ({
  id,
  person_id: 'p1',
  tournaments: { weapon, event_id: 'event-1' },
});

describe('GearService.listGearRoster — past 1000 rows', () => {
  it('reads every Registration, by id: a weapon on the 1001st shows', async () => {
    const regs = Array.from({ length: 1001 }, (_, i) =>
      reg(nid(i), i === 1000 ? 'Rapier' : 'Longsword'),
    );
    const { supabase, service } = serviceOver({
      persons: { rows: [person('p1')] },
      registrations: { rows: regs, maxRows: 1000 },
    });

    const list = await service.listGearRoster(REQ);

    expect(list.entries[0]?.weapons.map((w) => w.weaponName)).toEqual(['Longsword', 'Rapier']);
    expect(selectsFor(supabase.from, 'registrations')).toEqual(
      Array(3).fill('id,person_id,tournaments!inner(weapon,event_id)'),
    );
    expect(filtersFor(supabase.from, 'registrations', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(supabase.from, 'registrations', 'in')).toEqual(
      Array(3).fill(['person_id', ['p1']]),
    );
    expect(filtersFor(supabase.from, 'registrations', 'gt')).toEqual([
      ['id', nid(999)],
      ['id', nid(1000)],
    ]);
    expect(filtersFor(supabase.from, 'registrations', 'limit')).toEqual(Array(3).fill([1000]));
  });

  it('reads every gear check, by id: the newest check by time wins, on whichever page', async () => {
    // The newest check (a pass) has the LAST id, on page 2; the 1000 before it are older fails.
    const checks = Array.from({ length: 1001 }, (_, i) => ({
      id: nid(i),
      event_id: 'event-1',
      person_id: 'p1',
      weapon_id: 'w-1',
      result: i === 1000 ? 'pass' : 'fail',
      reason: null,
      checked_at: i === 1000 ? '2026-08-21T10:00:00.000Z' : `2026-08-21T09:00:00.${i}Z`,
    }));
    const { supabase, service } = serviceOver({
      persons: { rows: [person('p1')] },
      registrations: { rows: [reg('x-1', 'Longsword')] },
      event_gear_checks: { rows: checks, maxRows: 1000 },
    });

    const list = await service.listGearRoster(REQ);

    expect(list.entries[0]?.weapons[0]?.result).toBe('pass');
    expect(selectsFor(supabase.from, 'event_gear_checks')).toEqual(
      Array(3).fill('id,person_id,weapon_id,result,reason,checked_at'),
    );
    expect(filtersFor(supabase.from, 'event_gear_checks', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(supabase.from, 'event_gear_checks', 'eq')).toEqual(
      Array(3).fill(['event_id', 'event-1']),
    );
    expect(filtersFor(supabase.from, 'event_gear_checks', 'in')).toEqual(
      Array(3).fill(['person_id', ['p1']]),
    );
    expect(filtersFor(supabase.from, 'event_gear_checks', 'gt')).toEqual([
      ['id', nid(999)],
      ['id', nid(1000)],
    ]);
  });

  it('reads a list of 201 Persons in two pieces', async () => {
    const people = Array.from({ length: 201 }, (_, i) => person(`p-${String(i).padStart(3, '0')}`));
    const { supabase, service } = serviceOver({
      persons: { rows: people },
      registrations: { rows: [] },
    });

    await service.listGearRoster(REQ);

    const pieces = (table: string) =>
      filtersFor(supabase.from, table, 'in')
        .filter(([column]) => column === 'person_id')
        .map(([, values]) => (values as string[]).length);
    expect(pieces('registrations')).toEqual([200, 1]);
    expect(pieces('event_gear_checks')).toEqual([200, 1]);
  });

  it('answers a refused page as a 400 in our words, never the database text', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('p1')] },
      registrations: { data: null, error: { message: 'boom', code: '22P02' } },
    });

    await expect(service.listGearRoster(REQ)).rejects.toThrow(
      new BadRequestException({ code: 'database_refused', message: DATABASE_REFUSED_MESSAGE }),
    );
  });
});
