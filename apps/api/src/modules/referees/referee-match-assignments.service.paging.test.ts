import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { RefereeMatchAssignmentsService } from './referee-match-assignments.service';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietDatabaseLog);

/**
 * The board's referee inputs past the cut of 1,000 rows (ruling 1138): the duties and the
 * Registrations are paged by id, the Registrations in pieces of 200 Tournaments; a refused page
 * fails through `databaseFailed` (a fault in our words, or a 400 `database_refused`), never a
 * short list that reads as a clean board.
 */
const nid = (n: number) => `x-${String(n).padStart(4, '0')}`;
const SETTINGS = {
  enableOwnPoolRule: true,
  enableOwnPoolSpanRule: false,
  enableTwoRolesRule: true,
  workshopConflictWarning: true,
  enforceRefereeNoBackToBack: true,
  refereeRestMinSlots: 2,
  maxBoutsPerDay: 9,
};

function serviceOver(tables: Record<string, unknown>) {
  const db = mockSupabase({
    events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
    tournaments: { rows: [{ id: 't-1', event_id: 'event-1' }] },
    referee_assignments: { rows: [] },
    registrations: { rows: [] },
    teams: { rows: [] },
    ...tables,
  } as never);
  const service = new RefereeMatchAssignmentsService(
    db as never,
    { assertOrgRole: vi.fn() } as never,
    { getSettings: vi.fn().mockResolvedValue(SETTINGS) } as never,
  );
  return { db, service };
}

describe('RefereeMatchAssignmentsService — past 1000 rows', () => {
  it('reads every Registration, by id: the 1001st Person is on the list', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      id: nid(i),
      tournament_id: 't-1',
      persons: { id: `p-${i}`, global_person_id: `gp-${i}`, given_name: 'Ada', family_name: 'X' },
    }));
    const { db, service } = serviceOver({ registrations: { rows, maxRows: 1000 } });

    const payload = await service.getForEvent('event-1', 'user-1');

    expect(payload.registrations).toHaveLength(1001);
    expect(payload.registrations.at(-1)?.registrationId).toBe(nid(1000));
    expect(selectsFor(db.from, 'registrations')).toEqual(
      Array(3).fill('id, persons ( id, global_person_id, given_name, family_name )'),
    );
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual(
      Array(3).fill(['tournament_id', ['t-1']]),
    );
    expect(filtersFor(db.from, 'registrations', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([
      ['id', nid(999)],
      ['id', nid(1000)],
    ]);
    expect(filtersFor(db.from, 'registrations', 'limit')).toEqual(Array(3).fill([1000]));
  });

  it('reads the Registrations of 201 Tournaments in two pieces', async () => {
    const tournaments = Array.from({ length: 201 }, (_, i) => ({
      id: nid(i),
      event_id: 'event-1',
    }));
    const { db, service } = serviceOver({ tournaments: { rows: tournaments } });

    await service.getForEvent('event-1', 'user-1');

    expect(
      filtersFor(db.from, 'registrations', 'in').map((a) => [a[0], (a[1] as string[]).length]),
    ).toEqual([
      ['tournament_id', 200],
      ['tournament_id', 1],
    ]);
  });

  it('reads every duty, by id: the 1001st crew member is on the board', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => ({
      id: nid(i),
      event_id: 'event-1',
      scope_type: 'match',
      match_id: `m-${i}`,
      pool_id: null,
      role: 'head',
      conflicts_jsonb: [],
      global_persons: { id: 'gp-1', given_name: 'Ada', family_name: 'Lovelace' },
    }));
    const { db, service } = serviceOver({ referee_assignments: { rows, maxRows: 1000 } });

    const payload = await service.getForEvent('event-1', 'user-1');

    expect(payload.assignments).toHaveLength(1001);
    expect(payload.assignments.at(-1)?.matchId).toBe('m-1000');
    expect(selectsFor(db.from, 'referee_assignments')).toEqual(
      Array(3).fill(
        'id, scope_type, match_id, pool_id, role, conflicts_jsonb, global_persons ( id, given_name, family_name, display_name )',
      ),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'eq')).toEqual(
      Array(3).fill(['event_id', 'event-1']),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'in')).toEqual(
      Array(3).fill(['scope_type', ['match', 'pool']]),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'gt')).toEqual([
      ['id', nid(999)],
      ['id', nid(1000)],
    ]);
    expect(filtersFor(db.from, 'referee_assignments', 'limit')).toEqual(Array(3).fill([1000]));
  });

  it('fails in our words, not a clean board, when a page of duties is refused', async () => {
    const { service } = serviceOver({
      referee_assignments: { data: null, error: { message: 'boom' } },
    });
    const read = service.getForEvent('event-1', 'user-1');
    await expect(read).rejects.toBeInstanceOf(OwnWordsError);
    await expect(read).rejects.toThrow('a paged read of referee_assignments: no code');
  });

  it('answers 400 in our words when the database refuses a page of Registrations', async () => {
    const { service } = serviceOver({
      registrations: { data: null, error: { message: 'boom', code: '22P02' } },
    });
    const read = service.getForEvent('event-1', 'user-1');
    await expect(read).rejects.toBeInstanceOf(BadRequestException);
    await expect(read).rejects.toThrow(DATABASE_REFUSED_MESSAGE);
  });
});
