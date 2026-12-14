import { describe, expect, it, vi } from 'vitest';
import { IN_LIST_MAX } from '../../common/postgrest-in-list';
import { dropRestoredNameArrivals } from './archive-name-arrivals';
import { makeService } from './archive.fixtures';

/**
 * Marie restores last year's Sabre into this year's Event, beside a Longsword that is being fought.
 * Each restored bout writes a note that its Fighters' names came (0311). Read by the worker, they
 * would move the Event's referees for bouts that only came back from a file. So the restore takes
 * out the notes of its own rows, by id: a note of the Longsword must stay.
 */

function deleteRecorder(error: { message: string } | null = null) {
  const deletes: Array<{ table: string; column: string; values: readonly unknown[] }> = [];
  const from = vi.fn((table: string) => ({
    delete: () => ({
      in: (column: string, values: readonly unknown[]) => {
        deletes.push({ table, column, values });
        return Promise.resolve({ error });
      },
    }),
  }));
  return { db: { from }, deletes };
}

describe('dropRestoredNameArrivals', () => {
  it('takes out the notes of the restored bouts, by bout id', async () => {
    const { db, deletes } = deleteRecorder();
    await dropRestoredNameArrivals(db, 'matches', [{ id: 'm1' }, { id: 'm2' }]);
    expect(deletes).toEqual([
      { table: 'bout_name_arrivals', column: 'match_id', values: ['m1', 'm2'] },
    ]);
  });

  it('takes out the notes of the restored team seats, by team id, each team once', async () => {
    const { db, deletes } = deleteRecorder();
    await dropRestoredNameArrivals(db, 'team_slots', [
      { id: 's1', team_id: 'lyon' },
      { id: 's2', team_id: 'lyon' },
      { id: 's3', team_id: 'paris' },
    ]);
    expect(deletes).toEqual([
      { table: 'bout_name_arrivals', column: 'team_id', values: ['lyon', 'paris'] },
    ]);
  });

  it('asks for a long list in pieces', async () => {
    const { db, deletes } = deleteRecorder();
    const bouts = Array.from({ length: IN_LIST_MAX + 1 }, (_, i) => ({ id: `m${i}` }));
    await dropRestoredNameArrivals(db, 'matches', bouts);
    expect(deletes.map((d) => d.values.length)).toEqual([IN_LIST_MAX, 1]);
  });

  it('does nothing for a table that writes no note', async () => {
    const { db, deletes } = deleteRecorder();
    await dropRestoredNameArrivals(db, 'registrations', [{ id: 'r1' }]);
    expect(deletes).toEqual([]);
  });

  it('fails the restore when the notes cannot be taken out', async () => {
    const { db } = deleteRecorder({ message: 'statement timeout' });
    await expect(dropRestoredNameArrivals(db, 'matches', [{ id: 'm1' }])).rejects.toThrow();
  });
});

describe('a restored archive', () => {
  it('leaves no note of its own bouts and seats, before its referees come in', async () => {
    const rows = {
      events: [
        { id: 'e1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'completed' },
      ],
      tournaments: [{ id: 't1', event_id: 'e1', slug: 'ls', name: 'LS', entrant_kind: 'team' }],
      phases: [{ id: 'ph1', tournament_id: 't1', type: 'pool', config_json: {} }],
      teams: [{ id: 'lyon', tournament_id: 't1', name: 'Lyon', slug: 'lyon', size: 3 }],
      team_slots: [{ id: 's1', team_id: 'lyon', tournament_id: 't1', position: 1 }],
      match_rules: [{ id: 'mr1', tournament_id: 't1', ruleset_code: 'TF_v1' }],
      matches: [{ id: 'm1', phase_id: 'ph1', match_rules_id: 'mr1', status: 'scheduled' }],
      referee_assignments: [
        { id: 'ra1', event_id: 'e1', person_id: 'gp1', scope_type: 'match', match_id: 'm1' },
      ],
    };
    const { service, inserted, steps } = makeService(rows);
    const archive = await service.generateEventArchive('e1', 'user-1', { include: 'scoring' });
    steps.length = 0;
    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const id = (table: string) => inserted[table]?.[0]?.['id'];
    const about = ['team_slots', 'matches', 'bout_name_arrivals', 'referee_assignments'];
    expect(steps.filter((step) => about.includes(step.table))).toEqual([
      { table: 'team_slots', verb: 'insert' },
      { table: 'bout_name_arrivals', verb: 'delete', column: 'team_id', values: [id('teams')] },
      { table: 'matches', verb: 'insert' },
      { table: 'bout_name_arrivals', verb: 'delete', column: 'match_id', values: [id('matches')] },
      { table: 'referee_assignments', verb: 'insert' },
    ]);
  });
});
