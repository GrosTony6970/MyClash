/**
 * A plain delete of a Person on a team (slice 1c-2a call 13, ruling 1107). The story: Anna holds
 * seat 2 of Lyon Blades (Team Open), and Lyon has fought. The organiser deletes Anna: refused,
 * naming Lyon and its Tournament, so a French screen can say it with the names in it.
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
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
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

  it('refuses a Person whose only row is an old one too: the key holds every row', async () => {
    const { service } = setup({ rows: [{ ...LYON_SEAT, retired_at: '2026-11-01T10:00:00Z' }] });

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect((error as ConflictException).getResponse()).toEqual(REFUSAL);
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

  it('names no team when the read after the race fails, and still says person_in_team', async () => {
    quietDatabaseLog();
    const readFailed: ChainResult = { data: null, error: { message: 'connection reset' } };
    const { service } = setup([{ data: [], error: null }, readFailed], KEY_FAILED);

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect((error as ConflictException).getResponse()).toEqual({
      ...REFUSAL,
      params: { teams: [] },
    });
  });

  it('answers any other refused delete as the 400 database_refused, never its text', async () => {
    quietDatabaseLog();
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
    quietDatabaseLog();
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
    quietDatabaseLog();
    const readFailed: ChainResult = { data: null, error: { message: 'connection reset' } };
    const { supabase, service } = setup(readFailed);

    const error = await failureOf(service.deletePerson(ANNA, EVENT));

    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as Error).message).toBe('the read of team_slots: no code');
    expect(supabase.writes).toEqual([]);
  });
});
