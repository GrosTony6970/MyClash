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
 * The desk's next bout for a member of a team (slice 1c-2b, call 13): a Slot holder and a Reserve
 * are due on the team's Matches (ruling 1106), and the earliest bout across both kinds of side
 * wins, by instant.
 */
const REQ = {} as FastifyRequest;
const staff = {
  requireStaffWithRole: vi.fn(() =>
    Promise.resolve({ id: 'staff-1', event_id: 'event-1', role: 'checkin' }),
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
const bout = (id: string, scheduledAt: string, side: Record<string, string | null>) => ({
  id,
  status: 'scheduled',
  scheduled_at: scheduledAt,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  lices: { name: 'L1' },
  pools: { name: 'Pool A' },
  phases: { tournaments: { name: 'Team Longsword' } },
  ...side,
});

function serviceOver(tables: Record<string, unknown>) {
  const supabase = mockSupabase({
    events: { rows: [{ id: 'event-1', timezone: 'Europe/Paris' }] },
    workshop_enrollments: { rows: [] },
    event_arrivals: { rows: [] },
    registrations: { rows: [] },
    ...tables,
  } as never);
  const service = new CheckinService(supabase as never, staff as never, {} as never);
  return { supabase, service };
}

const nextOf = (list: Awaited<ReturnType<CheckinService['listRoster']>>, personId: string) =>
  list.entries.find((entry) => entry.personId === personId)?.next;

describe('CheckinService.listRoster: a member of a team', () => {
  it('is due on her team bout, and the desk gets the team name, for a Slot holder and a Reserve', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna'), person('chloe'), person('zoe')] },
      team_slots: { rows: [seat('s1', 'anna', 1), seat('s2', 'chloe', null)] },
      matches: { rows: [bout('m1', '2026-08-21T09:00:00Z', { red_team_id: 'team-1' })] },
    });

    const list = await service.listRoster(REQ);

    const expected = {
      scheduledAt: '2026-08-21T09:00:00Z',
      liceName: 'L1',
      poolName: 'Pool A',
      tournamentName: 'Team Longsword',
      teamName: 'Lyon Blades',
    };
    expect(nextOf(list, 'anna')).toEqual(expected);
    expect(nextOf(list, 'chloe')).toEqual(expected);
    expect(nextOf(list, 'zoe')).toBeNull();
  });

  it('takes her team bout when it is earlier than her own, by instant and not by text', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna')] },
      registrations: { rows: [{ id: 'r1', person_id: 'anna' }] },
      team_slots: { rows: [seat('s1', 'anna', 1)] },
      matches: {
        rows: [
          // 10:30 in Paris is 08:30Z: earlier than 09:00Z although "10:30" sorts after "09:00".
          bout('m-team', '2026-08-21T10:30:00+02:00', { blue_team_id: 'team-1' }),
          bout('m-own', '2026-08-21T09:00:00Z', { red_registration_id: 'r1' }),
        ],
      },
    });

    const list = await service.listRoster(REQ);

    expect(nextOf(list, 'anna')?.teamName).toBe('Lyon Blades');
    expect(nextOf(list, 'anna')?.scheduledAt).toBe('2026-08-21T10:30:00+02:00');
  });

  it('keeps her own bout, with no team name, when it is the earlier one', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna')] },
      registrations: { rows: [{ id: 'r1', person_id: 'anna' }] },
      team_slots: { rows: [seat('s1', 'anna', 1)] },
      matches: {
        rows: [
          bout('m-team', '2026-08-21T12:00:00Z', { red_team_id: 'team-1' }),
          bout('m-own', '2026-08-21T09:00:00Z', { red_registration_id: 'r1' }),
        ],
      },
    });

    const list = await service.listRoster(REQ);

    expect(nextOf(list, 'anna')?.teamName).toBeNull();
    expect(nextOf(list, 'anna')?.scheduledAt).toBe('2026-08-21T09:00:00Z');
  });

  it('asks the database for the seats and the team bouts, and builds no clause for an empty list', async () => {
    const { supabase, service } = serviceOver({
      persons: { rows: [person('anna')] },
      team_slots: { rows: [seat('s1', 'anna', 1)] },
      matches: { rows: [] },
    });

    await service.listRoster(REQ);

    // No Registration: the one bout read names the team and no `in.()` for Registrations.
    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual([
      ['red_team_id.in.(team-1),blue_team_id.in.(team-1)'],
    ]);
    expect(selectsFor(supabase.from, 'matches')).toEqual([
      'id,scheduled_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,lices(name),pools(name),phases(tournaments(name))',
    ]);
    expect(selectsFor(supabase.from, 'team_slots')).toEqual(
      Array(2).fill('id, person_id, team_id, tournament_id, position, teams(name, out_status)'),
    );
    expect(filtersFor(supabase.from, 'team_slots', 'in')).toEqual(
      Array(2).fill(['person_id', ['anna']]),
    );
    expect(filtersFor(supabase.from, 'team_slots', 'is')).toEqual(
      Array(2).fill(['retired_at', null]),
    );
  });

  it('reads no bout at all for a roster with no Registration and no seat', async () => {
    const { supabase, service } = serviceOver({
      persons: { rows: [person('zoe')] },
      team_slots: { rows: [] },
      matches: { rows: [] },
    });

    await service.listRoster(REQ);

    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual([]);
  });

  it('answers a refused seat page as a 400 in our words, never the database text', async () => {
    const { service } = serviceOver({
      persons: { rows: [person('anna')] },
      team_slots: { data: null, error: { message: 'boom', code: '22P02' } },
      matches: { rows: [] },
    });

    await expect(service.listRoster(REQ)).rejects.toThrow(
      new BadRequestException({ code: 'database_refused', message: DATABASE_REFUSED_MESSAGE }),
    );
  });
});
