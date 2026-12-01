/**
 * A plain delete of a Person on a team (slice 1c-2a call 13, ruling 1107). The story: Anna holds
 * seat 2 of Lyon Blades (Team Open), and Lyon has fought. The organiser deletes Anna: refused,
 * naming Lyon and its Tournament, so a French screen can say it with the names in it. Chloé left
 * Lyon after it fought: her row is retired, and the refusal has words of its own (ruling 1195).
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { PersonsService } from './persons.service';

const EVENT = 'event-1';
const ANNA = 'person-anna';
const SLOTS_SELECT =
  'team_id, tournament_id, position, is_captain, retired_at, teams(name, tournaments(name, event_id))';

const LYON_SEAT = {
  person_id: ANNA,
  team_id: 'team-lyon',
  tournament_id: 't-team-open',
  position: 2,
  is_captain: false,
  retired_at: null,
  teams: { name: 'Lyon Blades', tournaments: { name: 'Team Open', event_id: EVENT } },
};
/** Chloé left Lyon after it fought, and is on Paris now. */
const LYON_LEFT = { ...LYON_SEAT, retired_at: '2026-11-01T10:00:00Z' };
const PARIS_SEAT = {
  ...LYON_SEAT,
  team_id: 'team-paris',
  position: 1,
  teams: { name: 'Paris Steel', tournaments: { name: 'Team Open', event_id: EVENT } },
};
const KEY_FAILED: ChainResult = {
  data: null,
  error: {
    code: '23503',
    message:
      'update or delete on table "persons" violates foreign key constraint "team_slots_person_id_fkey" on table "team_slots"',
  },
};
const REFUSAL = {
  reason: 'person_in_team',
  message: 'This Person is on a team. A force delete empties their seat.',
  params: { teams: [{ team: 'Lyon Blades', tournament: 'Team Open' }] },
};
const PARIS_ONLY = {
  ...REFUSAL,
  params: { teams: [{ team: 'Paris Steel', tournament: 'Team Open' }] },
};

function setup(teamSlots: TableSeed, persons: TableSeed = { data: null, error: null }) {
  const supabase = mockSupabase({
    registrations: { data: [], error: null },
    team_slots: teamSlots,
    persons,
  });
  const service = new PersonsService(supabase as never, {} as never, {} as never, {} as never);
  return { supabase, service };
}

const failureOf = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (e: unknown) => e,
  );

describe('a plain delete of a Person on a team', () => {
  it('refuses by name, naming her team and its Tournament, and deletes nothing', async () => {
    const elsewhere = {
      ...LYON_SEAT,
      team_id: 'team-x',
      teams: { name: 'Secret', tournaments: { name: 'Hidden Cup', event_id: 'event-2' } },
    };
    const { supabase, service } = setup({ rows: [LYON_SEAT, elsewhere] });

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect(error).toBeInstanceOf(ConflictException);
    // Another Event's team is never named.
    expect((error as ConflictException).getResponse()).toEqual(REFUSAL);
    expect(selectsFor(supabase.from, 'team_slots')).toEqual([SLOTS_SELECT]);
    expect(filtersFor(supabase.from, 'team_slots', 'eq')).toEqual([['person_id', ANNA]]);
    expect(supabase.writes).toEqual([]);
  });

  it('refuses a member who left in words of their own, and deletes nothing (1195)', async () => {
    const { supabase, service } = setup({ rows: [LYON_LEFT] });

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      reason: 'person_fought_for_team',
      message:
        'This Person was on a team when one of its bouts was played or due. A force delete keeps those bouts and removes her name.',
    });
    expect(supabase.writes).toEqual([]);
  });

  it('names the team a member is on now, never one they left', async () => {
    const { supabase, service } = setup({ rows: [LYON_LEFT, PARIS_SEAT] });

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect((error as ConflictException).getResponse()).toEqual(PARIS_ONLY);
    expect(supabase.writes).toEqual([]);
  });

  it('deletes a Person on no team', async () => {
    const { supabase, service } = setup({ rows: [] });

    await service.deletePerson(ANNA, EVENT);

    expect(writesTo(supabase, 'persons').map((write) => write.op)).toEqual(['delete']);
  });

  // THE RACE: a roster save names her between the check and the delete.
  it('answers person_in_team when the delete fails at commit on the team key', async () => {
    const { service } = setup(
      [
        { data: [], error: null },
        { data: [LYON_SEAT], error: null },
      ],
      KEY_FAILED,
    );

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual(REFUSAL);
  });

  // Paris names her between the check and the delete: what stops the delete is a live row.
  it('answers person_in_team after the race too, naming no team they left', async () => {
    const { service } = setup(
      [
        { data: [], error: null },
        { data: [LYON_LEFT, PARIS_SEAT], error: null },
      ],
      KEY_FAILED,
    );

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect((error as ConflictException).getResponse()).toEqual(PARIS_ONLY);
  });

  // A save put her on Lyon and Lyon fought, then another took her off, before the read after the race.
  it('answers person_fought_for_team after the race when every row read is retired (1195)', async () => {
    const { service } = setup(
      [
        { data: [], error: null },
        { data: [LYON_LEFT], error: null },
      ],
      KEY_FAILED,
    );

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect((error as ConflictException).getResponse()).toMatchObject({
      reason: 'person_fought_for_team',
    });
  });

  it('answers person_in_team, naming no team, when no row is left after the race', async () => {
    const { service } = setup({ rows: [] }, KEY_FAILED);

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect((error as ConflictException).getResponse()).toEqual({
      ...REFUSAL,
      params: { teams: [] },
    });
  });

  it('names no team when the read after the race fails, and still says person_in_team', async () => {
    quietFailedCalls();
    const readFailed: ChainResult = { data: null, error: { message: 'connection reset' } };
    const { service } = setup([{ data: [], error: null }, readFailed], KEY_FAILED);

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect((error as ConflictException).getResponse()).toEqual({
      ...REFUSAL,
      params: { teams: [] },
    });
  });

  it('answers any other refused delete as the 400 database_refused, never its text', async () => {
    quietFailedCalls();
    const other: ChainResult = {
      data: null,
      error: {
        code: '23503',
        message: 'update or delete on table "persons" violates foreign key constraint "x_fkey"',
      },
    };
    const { service } = setup({ rows: [] }, other);

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: 'The database refused this request.',
    });
  });

  it('answers a delete that failed for no reason of the request as a fault in our words', async () => {
    quietFailedCalls();
    const other: ChainResult = {
      data: null,
      error: { code: '42501', message: 'permission denied' },
    };
    const { service } = setup({ rows: [] }, other);

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('the write of persons: insufficient_privilege (42501)');
  });

  it('answers a fault when the team read fails: never a delete on a read it could not make', async () => {
    quietFailedCalls();
    const readFailed: ChainResult = { data: null, error: { message: 'connection reset' } };
    const { supabase, service } = setup(readFailed);

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('the read of team_slots: no code');
    expect(supabase.writes).toEqual([]);
  });
});
