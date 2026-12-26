/**
 * The reads Pools and brackets draw from (call 7 of slice 1c-2b). PostgREST can answer 1000 rows at
 * most and says nothing: the 1001st team, and the 1001st Registration, must still be drawn. A
 * refused page fails through `databaseFailed`: a fault in our words (a scrubbed 500), or a 400
 * `database_refused` when the database names a refusal; never the database's text.
 */
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  countActiveRegistrations,
  readPoolRegistrations,
  readRatedRegistrations,
  readTeamsForDraw,
  readTournamentRosters,
} from './entrant-reads';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

const T = 't-1';
const id = (i: number) => `r-${String(i).padStart(4, '0')}`;
const MANY = 1001;

describe('readTeamsForDraw', () => {
  it('reads every team still in past the cut of 1000, by id, this Tournament only', async () => {
    const teams = Array.from({ length: MANY }, (_, i) => ({
      id: id(i),
      seed: null,
      created_at: '2026-11-01T10:00:00.000Z',
      tournament_id: T,
    }));
    const other = { id: 'r-0000a', seed: 1, created_at: '', tournament_id: 't-other' };
    const db = mockSupabase({ teams: { rows: [other, ...teams], maxRows: 1000 } });

    const read = await readTeamsForDraw(db.service as never, T);

    expect(read).toHaveLength(MANY);
    expect(read.map((team) => team.id)).not.toContain('r-0000a');
    // Two pages of rows, then the empty one.
    expect(selectsFor(db.from, 'teams')).toEqual(Array(3).fill('id, seed, created_at'));
    expect(filtersFor(db.from, 'teams', 'eq')).toEqual(Array(3).fill(['tournament_id', T]));
    // The teams that are in (ruling 1338): an out team enters no new draw.
    expect(filtersFor(db.from, 'teams', 'is')).toEqual(Array(3).fill(['out_status', null]));
    expect(filtersFor(db.from, 'teams', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(db.from, 'teams', 'gt')).toEqual([
      ['id', id(999)],
      ['id', id(1000)],
    ]);
    expect(filtersFor(db.from, 'teams', 'limit')).toEqual(Array(3).fill([1000]));
  });
});

describe('readPoolRegistrations', () => {
  it('reads every active Registration past the cut of 1000, by id', async () => {
    const regs = Array.from({ length: MANY }, (_, i) => ({
      id: id(i),
      tournament_id: T,
      status: i === 0 ? 'withdrawn' : 'registered',
    }));
    const db = mockSupabase({ registrations: { rows: regs, maxRows: 1000 } });

    expect(await readPoolRegistrations(db.service as never, T)).toHaveLength(MANY - 1);
    expect(selectsFor(db.from, 'registrations')[0]).toBe(
      'id, seed, bib_number, persons(club_id, hema_ratings_id, global_persons(hema_ratings_id))',
    );
    expect(filtersFor(db.from, 'registrations', 'in')[0]).toEqual([
      'status',
      ['registered', 'checked_in'],
    ]);
    expect(filtersFor(db.from, 'registrations', 'eq')[0]).toEqual(['tournament_id', T]);
    expect(filtersFor(db.from, 'registrations', 'order')[0]).toEqual(['id', { ascending: true }]);
    expect(filtersFor(db.from, 'registrations', 'limit')[0]).toEqual([1000]);
  });
});

describe('countActiveRegistrations', () => {
  it('counts every active Registration past the cut of 1000, by id, ids only', async () => {
    const regs = Array.from({ length: MANY + 2 }, (_, i) => ({
      id: id(i),
      tournament_id: T,
      status: i === 0 ? 'withdrawn' : i === 1 ? 'waitlist' : 'registered',
    }));
    const db = mockSupabase({ registrations: { rows: regs, maxRows: 1000 } });

    expect(await countActiveRegistrations(db.service as never, T)).toBe(MANY);
    expect(selectsFor(db.from, 'registrations')).toEqual(Array(3).fill('id'));
    expect(filtersFor(db.from, 'registrations', 'eq')).toEqual(Array(3).fill(['tournament_id', T]));
    // No `done`: it is no Registration status (migration 0078's CHECK).
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual(
      Array(3).fill(['status', ['registered', 'checked_in']]),
    );
    expect(filtersFor(db.from, 'registrations', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([
      ['id', id(1001)],
      ['id', id(1002)],
    ]);
    expect(filtersFor(db.from, 'registrations', 'limit')).toEqual(Array(3).fill([1000]));
  });
});

describe('readRatedRegistrations', () => {
  it('reads every Registration past the cut of 1000, whatever its status, with its id', async () => {
    const regs = Array.from({ length: MANY }, (_, i) => ({
      id: id(i),
      tournament_id: T,
      status: i === 0 ? 'withdrawn' : 'registered',
    }));
    const db = mockSupabase({ registrations: { rows: regs, maxRows: 1000 } });

    expect(await readRatedRegistrations(db.service as never, T)).toHaveLength(MANY);
    expect(selectsFor(db.from, 'registrations')).toEqual(
      Array(3).fill('id, persons(hema_ratings_id, global_persons(hema_ratings_id))'),
    );
    expect(filtersFor(db.from, 'registrations', 'eq')[0]).toEqual(['tournament_id', T]);
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual([]);
    expect(filtersFor(db.from, 'registrations', 'order')[0]).toEqual(['id', { ascending: true }]);
  });
});

describe('a refused page', () => {
  const refused = (code?: string) =>
    mockSupabase({
      teams: { data: null, error: { message: 'boom', code } as never },
      registrations: { data: null, error: { message: 'boom', code } as never },
    });
  const READS = [
    ['readTeamsForDraw', readTeamsForDraw],
    ['readTournamentRosters', readTournamentRosters],
    ['readPoolRegistrations', readPoolRegistrations],
    ['countActiveRegistrations', countActiveRegistrations],
    ['readRatedRegistrations', readRatedRegistrations],
  ] as const;

  it.each(READS)('%s answers a fault in our words, never the database text', async (_n, read) => {
    const error = await read(refused().service as never, T).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(OwnWordsError);
    expect((error as OwnWordsError).message).toBe('a paged read of the entrants: no code');
  });

  it.each(READS)('%s answers a refusal by its code, as a 400 in our words', async (_n, read) => {
    const error = await read(refused('22P02').service as never, T).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: DATABASE_REFUSED_MESSAGE,
    });
  });
});
