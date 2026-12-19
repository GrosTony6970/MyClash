/**
 * A Tournament's delete (`deleteTournament`, the Tournaments page's Delete and Claude's delete
 * draft, slice S5c; ruling 1059.6). The admin bar is asked first, so a caller who is not an admin
 * never learns a Tournament's status or that it has results. The delete itself writes only from a
 * planning status: a Tournament that started after the rule was asked is not deleted, and is
 * refused by the same rule.
 */
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { EventsService } from './events.service';

const assertOrgRole = vi.fn();

/** The Lyon Open's Sabre Open, in `status`, and a bout of its Pool in `bout`. */
function world(status: string, bout = 'scheduled', deletedNow: SupabaseRow[] | null = null) {
  const sabre = { id: 't1', event_id: 'e1', status };
  const db = mockSupabase({
    tournaments: deletedNow
      ? [
          { data: sabre, error: null },
          { data: deletedNow, error: null },
        ]
      : { rows: [sabre] },
    events: { rows: [{ id: 'e1', organization_id: 'org-1', status: 'published' }] },
    phases: { rows: [{ id: 'p1', tournament_id: 't1' }] },
    matches: { rows: [{ id: 'm1', phase_id: 'p1', status: bout }] },
  });
  const svc = new EventsService(
    { service: db.service } as never,
    { assertOrgRole } as never,
    {} as never,
    createRulesetRegistry(),
  );
  return { db, svc };
}

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('the delete of a Tournament', () => {
  it.each([
    ['running', 'scheduled'],
    ['draft', 'completed'],
  ])(
    'answers a caller below admin the admin bar’s 403 on a %s Tournament, never its rule',
    async (status, bout) => {
      const bar = new ForbiddenException('Requires admin role or higher');
      assertOrgRole.mockRejectedValue(bar);
      const { db, svc } = world(status, bout);

      await expect(svc.deleteTournament('t1', 'u2')).rejects.toBe(bar);
      // Nothing of its bouts is read, and nothing is written.
      expect(queriedTables(db.from)).not.toContain('matches');
      expect(writesTo(db, 'tournaments')).toEqual([]);
    },
  );

  it('deletes a planning Tournament only while it is still in a planning status', async () => {
    const { db, svc } = world('published');

    await expect(svc.deleteTournament('t1', 'u1')).resolves.toEqual({ id: 't1' });

    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'u1', 'admin');
    expect(writesTo(db, 'tournaments').map((write) => write.op)).toEqual(['delete']);
    expect(filtersFor(db.from, 'tournaments', 'in')).toEqual([['status', ['draft', 'published']]]);
  });

  it('refuses with the rule’s 403 when the status moved before the delete: nothing deleted', async () => {
    // Read as published; started before the delete, which then matches no row.
    const { svc } = world('published', 'scheduled', []);

    await expect(svc.deleteTournament('t1', 'u1')).rejects.toMatchObject({
      status: 403,
      response: { code: 'tournament_started' },
    });
  });

  it('refuses by the rule a status outside the planning list, before any write', async () => {
    // A status the database might gain: the rule and the delete read the one list.
    const { db, svc } = world('cancelled');

    await expect(svc.deleteTournament('t1', 'u1')).rejects.toMatchObject({
      status: 403,
      response: { code: 'tournament_started' },
    });
    expect(queriedTables(db.from)).not.toContain('matches');
    expect(writesTo(db, 'tournaments')).toEqual([]);
  });
});
