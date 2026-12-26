import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { BadRequestException } from '@nestjs/common';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { CheckinService } from './checkin.service';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

/**
 * The desk's reads past the cut of 1000 rows (ruling 1138): PostgREST can answer 1000 rows at most
 * and says nothing, so the Registrations and the bouts are paged by id, and a long list of Persons
 * is read in pieces of 200.
 */
const REQ = {} as FastifyRequest;
const staff = {
  requireStaffWithRole: vi.fn(() =>
    Promise.resolve({ id: 'staff-1', event_id: 'event-1', role: 'checkin' }),
  ),
};
const pass = { resolve: vi.fn() };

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
const rid = (n: number) => `r-${String(n).padStart(4, '0')}`;
const BOUT_SELECT =
  'id,scheduled_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,lices(name),pools(name),phases(tournaments(name))';
const SHAPE = {
  lices: { name: 'L1' },
  pools: { name: 'P' },
  phases: { tournaments: { name: 'T' } },
};

function serviceOver(tables: Record<string, unknown>) {
  const supabase = mockSupabase({
    events: { rows: [{ id: 'event-1', timezone: 'Europe/Paris' }] },
    workshop_enrollments: { rows: [] },
    event_arrivals: { rows: [] },
    team_slots: { rows: [] },
    ...tables,
  } as never);
  const service = new CheckinService(supabase as never, staff as never, pass as never);
  return { supabase, service };
}

describe('CheckinService.listRoster — the next bout past 1000 rows', () => {
  it('picks the earliest bout by instant when the later id holds the earlier bout', async () => {
    // 1001 bouts for one Person: the 1001st id, on page 2, is the earliest in time.
    const bouts = Array.from({ length: 1001 }, (_, i) => ({
      id: `m-${String(i).padStart(4, '0')}`,
      status: 'scheduled',
      scheduled_at: i === 1000 ? '2026-08-21T07:00:00Z' : '2026-08-21T12:00:00Z',
      red_registration_id: 'r-0001',
      blue_registration_id: null,
      ...SHAPE,
    }));
    const { supabase, service } = serviceOver({
      persons: { rows: [person('p1')] },
      registrations: { rows: [{ id: 'r-0001', person_id: 'p1' }] },
      matches: { rows: bouts, maxRows: 1000 },
    });

    const page = await service.listRoster(REQ);

    expect(page.entries[0]?.next?.scheduledAt).toBe('2026-08-21T07:00:00Z');
    expect(selectsFor(supabase.from, 'matches')).toEqual(Array(3).fill(BOUT_SELECT));
    expect(filtersFor(supabase.from, 'matches', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    const side = 'red_registration_id.in.(r-0001),blue_registration_id.in.(r-0001)';
    expect(filtersFor(supabase.from, 'matches', 'eq')).toEqual(
      Array(3).fill(['status', 'scheduled']),
    );
    expect(filtersFor(supabase.from, 'matches', 'not')).toEqual(
      Array(3).fill(['scheduled_at', 'is', null]),
    );
    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual(Array(3).fill([side]));
    expect(filtersFor(supabase.from, 'matches', 'gt')).toEqual([
      ['id', 'm-0999'],
      ['id', 'm-1000'],
    ]);
    expect(filtersFor(supabase.from, 'matches', 'limit')).toEqual(Array(3).fill([1000]));
  });

  it('reads every Registration past the cut of 1000, by id', async () => {
    // Person p1 holds 1001 Registrations; the bout is of the 1001st.
    const regs = Array.from({ length: 1001 }, (_, i) => ({ id: rid(i), person_id: 'p1' }));
    const { supabase, service } = serviceOver({
      persons: { rows: [person('p1')] },
      registrations: { rows: regs, maxRows: 1000 },
      matches: {
        rows: [
          {
            id: 'm-1',
            status: 'scheduled',
            scheduled_at: '2026-08-21T09:00:00Z',
            red_registration_id: rid(1000),
            blue_registration_id: null,
            ...SHAPE,
          },
        ],
      },
    });

    const page = await service.listRoster(REQ);

    expect(page.entries[0]?.next?.scheduledAt).toBe('2026-08-21T09:00:00Z');
    expect(selectsFor(supabase.from, 'registrations')).toEqual(Array(3).fill('id,person_id'));
    expect(filtersFor(supabase.from, 'registrations', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(supabase.from, 'registrations', 'in')).toEqual(
      Array(3).fill(['person_id', ['p1']]),
    );
    expect(filtersFor(supabase.from, 'registrations', 'gt')).toEqual([
      ['id', rid(999)],
      ['id', rid(1000)],
    ]);
  });

  it('reads a list of 201 Persons in two pieces, arrivals included', async () => {
    const people = Array.from({ length: 201 }, (_, i) => person(`p-${String(i).padStart(3, '0')}`));
    const { supabase, service } = serviceOver({
      persons: { rows: people },
      registrations: { rows: [] },
    });

    await service.listRoster(REQ);

    const pieces = (table: string) =>
      filtersFor(supabase.from, table, 'in').map(([, values]) => (values as string[]).length);
    expect(pieces('event_arrivals')).toEqual([200, 1]);
    expect(pieces('registrations')).toEqual([200, 1]);
  });

  it('answers a refused page as a 400 in our words, never the database text', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('p1')] },
      registrations: { data: null, error: { message: 'boom', code: '22P02' } },
    });

    await expect(service.listRoster(REQ)).rejects.toThrow(
      new BadRequestException({ code: 'database_refused', message: DATABASE_REFUSED_MESSAGE }),
    );
  });
});
