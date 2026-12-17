/**
 * Team draw's write (migration 0326, `draw_teams`): SECURITY INVOKER with a pinned search_path,
 * closed to both web roles and open to the service role, and every team written through the roster
 * write.
 *
 * Read from the migration's text: what the running database holds is 0326's own DO block's (the
 * posture, one signature) and `pnpm db:cascade-probe`'s (`draw-teams-probe.mjs`: the writes, the
 * refusals, all or none, and the race).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches } from './migration-sql';

const SIGNATURE = 'public.draw_teams(uuid, jsonb)';
const own = flat(
  readFileSync(join(__dirname, '..', 'migrations', '0326_draw_teams.sql'), 'utf8').replace(
    /--[^\n]*/g,
    '',
  ),
);

describe('draw_teams', () => {
  it('runs as its caller, with a pinned search_path', () => {
    expect(own).toContain(
      'returns setof uuid language plpgsql volatile security invoker set search_path = public, pg_catalog as $$',
    );
  });

  it('is closed to both web roles and open to the service role', () => {
    expect(own).toContain(`revoke all on function ${SIGNATURE} from public;`);
    expect(own).toContain(`revoke execute on function ${SIGNATURE} from anon, authenticated;`);
    expect(own).toContain(`grant execute on function ${SIGNATURE} to service_role;`);
  });

  it('no later migration opens it to a web role', () => {
    expect(
      matches(
        allSql(),
        String.raw`grant\s+[^;]*?\bdraw_teams\b[^;]*?\bto\s+[^;]*?\b(anon|authenticated|public)\b[^;]*;`,
      ),
    ).toEqual([]);
  });

  it('locks the Tournament before it counts, and seats every member through the roster write', () => {
    expect(own).toContain('where t.id = p_tournament_id for update;');
    expect(own).toContain('perform public.replace_team_members(v_id,');
  });
});
