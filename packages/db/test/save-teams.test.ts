/**
 * Several teams saved in one call (migration 0346, `save_teams`). Read from the migration's text: no roster
 * rule is written a second time, the steps are in the one order that writes a swap, and no web role runs
 * it. What the running database does is `pnpm db:cascade-probe`'s (`save-teams-probe.mjs`): what is taken,
 * what is refused, and the races.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches } from './migration-sql';

const own = flat(
  readFileSync(join(__dirname, '..', 'migrations', '0346_save_teams.sql'), 'utf8').replace(
    /--[^\n]*/g,
    '',
  ),
);
const NAME = 'public.save_teams(uuid, jsonb)';

describe('save_teams of 0346', () => {
  it('writes no Slot and no rating of its own: both passes call the roster write', () => {
    const writes = own.match(/(?:insert into|update|delete from) public\.\w+/g);
    expect(writes).toEqual([
      'update public.teams',
      'update public.teams',
      'insert into public.teams',
      'insert into public.team_rule_exceptions',
    ]);
    expect(own.split('perform public.replace_team_members(')).toHaveLength(3);
  });

  it('locks the Tournament, then the teams in id order, compares, and only then writes', () => {
    const at = (text: string) => {
      expect(own, text).toContain(text);
      return own.indexOf(text);
    };
    const steps = [
      at('from public.tournaments t where t.id = p_tournament_id for update;'),
      at('order by tm.id for update;'),
      at('team_not_found:'),
      at('team_changed:'),
      at('teams_full:'),
      at('set name = tm.id::text'),
      at('insert into public.teams'),
    ];
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('is closed to both web roles and open to the service role', () => {
    expect(own).toContain(`revoke all on function ${NAME} from public;`);
    expect(own).toContain(`revoke execute on function ${NAME} from anon, authenticated;`);
    expect(own).toContain(`grant execute on function ${NAME} to service_role;`);
    expect(
      matches(
        allSql(),
        String.raw`grant\s+[^;]*?\bsave_teams\b[^;]*?\bto\s+[^;]*?\b(?:anon|authenticated|public)\b[^;]*;`,
      ),
    ).toEqual([]);
  });
});
