/**
 * A League table keeps the ranker's order of tied Fighters (migration 0309, ruling 1376).
 *
 * `league_rankings.position` is the row's place in its table, written by the recompute through
 * `replace_league_rankings`. 0309 redefines that function: it must keep 0190's posture (SECURITY
 * INVOKER, a pinned search_path, EXECUTE for the service role only) and leave the table's RLS as it
 * is (hard rule 4). Read from the migration text here; what the running database holds is 0309's
 * own DO block's and `pnpm db:rls-probe`'s (the seeded row carries a position).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const own = readFileSync(
  join(__dirname, '..', 'migrations', '0309_league_rankings_position.sql'),
  'utf8',
);
const ownText = flat(own.replace(/--[^\n]*/g, ''));
const SIGNATURE = 'public.replace_league_rankings(uuid, jsonb)';

describe('league_rankings.position (0309)', () => {
  it('adds the column, fills it, then makes it required, positive and one per place', () => {
    const steps = [
      'add column if not exists position integer',
      'partition by league_id, ranking_group_key order by rank, global_person_id',
      'alter column position set not null',
      'add constraint league_rankings_position_positive check (position >= 1)',
      'add constraint league_rankings_position_unique unique (league_id, ranking_group_key, position)',
    ];
    const at = steps.map((step) => ownText.indexOf(step));
    for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('redefines the write with the position and 0190 posture', () => {
    const fn = functionStatement(allSql(), 'replace_league_rankings');
    expect(fn).toContain('set search_path = public, pg_catalog');
    expect(fn).not.toContain('security definer');
    expect(fn).toContain('r.position');
    expect(fn).toContain('position integer');
  });

  it('writes again the three statements that keep the write to the service role', () => {
    expect(ownText).toContain(`revoke all on function ${SIGNATURE} from public;`);
    expect(ownText).toContain(`revoke execute on function ${SIGNATURE} from anon, authenticated;`);
    expect(ownText).toContain(`grant execute on function ${SIGNATURE} to service_role;`);
  });

  it('leaves RLS, the rules and the table grants as they are', () => {
    expect(ownText).not.toMatch(/\b(create|drop|alter)\s+policy\b/);
    expect(ownText).not.toMatch(/row level security/);
    expect(ownText).not.toMatch(/\bgrant\s+[^;]*\bon\s+(table\s+)?(public\.)?league_rankings\b/);
  });
});
