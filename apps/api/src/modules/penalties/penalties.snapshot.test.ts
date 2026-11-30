import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { mockSupabase, writesTo, type ChainResult } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { PenaltiesService } from './penalties.service';

/**
 * The publish of a penalty ruleset snapshots its definition. A snapshot already at that version
 * (the pin-time freeze took it) is skipped: told by the database's code 23505, never its text,
 * which is in the server's language (the plan's call 7). Any other failure is a failed write in
 * our words (ruling 1147), and the version is not bumped.
 */

const ADMIN = 'a0000000-0000-4000-8000-000000000001';
const RULESET = {
  id: 'pr-1',
  built_in: false,
  owner_organization_id: 'org-1',
  version: '1.0.0',
  name: 'Club cards',
  accumulation_scope: 'match',
  penalty_ruleset_entries: [
    { id: 'e1', group_number: 1, ref_number: 'R7a', short_name: 'Coup', sanctions: ['red'] },
  ],
};

/** The publish, the snapshot table answering its insert with `insert`. */
function publishWith(
  insert: ChainResult,
  slot: ChainResult = { data: null, count: 0, error: null },
) {
  const db = mockSupabase(
    {
      penalty_rulesets: { rows: [RULESET] },
      platform_roles: { rows: [{ user_id: ADMIN, role: 'platform_admin' }] },
      // No snapshot at 1.0.0 yet, then the insert's answer.
      penalty_ruleset_versions: [slot, insert],
    },
    // No bout holds a copy of these rules.
    { card_ruleset_held_by_a_bout: () => ({ data: false, error: null }) },
  );
  const service = new PenaltiesService(
    db as never,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    fighterStatusDouble(),
  );
  return { db, publish: () => service.publishRuleset('pr-1', ADMIN) };
}

const versionsWritten = (db: ReturnType<typeof publishWith>['db']) =>
  writesTo(db, 'penalty_rulesets').map((write) => (write.row as { version?: string }).version);

describe('the publish’s snapshot of a penalty ruleset', () => {
  it('a snapshot already at that version is skipped by its code, whatever its language', async () => {
    const { db, publish } = publishWith({
      data: null,
      error: {
        code: '23505',
        message: 'llave duplicada viola restricción de unicidad «penalty_ruleset_versions_key»',
      },
    });

    await publish();

    expect(versionsWritten(db)).toEqual(['1.0.1']);
  });

  // Ruling 1162: read as "slot free", a blip kept a version whose snapshot is an older definition.
  it('a blip on "is the slot free" is a fault: nothing is snapshotted or bumped', async () => {
    quietDatabaseLog();
    const { db, publish } = publishWith(
      { data: null, error: null },
      { data: null, count: null, error: { code: '', message: 'TypeError: fetch failed' } },
    );

    await expect(publish()).rejects.toEqual(
      new OwnWordsError('the read of penalty_ruleset_versions: no code'),
    );
    expect(db.writes).toEqual([]);
  });

  it('a snapshot that fails otherwise is a fault in our words, and nothing is bumped', async () => {
    quietDatabaseLog();
    const { db, publish } = publishWith({
      data: null,
      error: { code: '', message: 'TypeError: fetch failed' },
    });

    await expect(publish()).rejects.toEqual(
      new OwnWordsError('the write of penalty_ruleset_versions: no code'),
    );
    expect(versionsWritten(db)).toEqual([]);
  });
});
