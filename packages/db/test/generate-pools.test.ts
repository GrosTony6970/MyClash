/**
 * Generate Pools in one transaction (migrations 0348 and 0352, `generate_pools`, rulings 1083 and 1088). Read from the
 * migration's text: the locks are taken in the one order that never deadlocks, every answer comes before
 * the first change, and no web role runs it. What the running database does is `pnpm db:cascade-probe`'s
 * (`generate-pools-probe.mjs` and its races).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement, matches } from './migration-sql';

const own = flat(
  readFileSync(
    join(__dirname, '..', 'migrations', '0352_generate_pools_answer_lost.sql'),
    'utf8',
  ).replace(/--[^\n]*/g, ''),
);
const NAME = 'public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb, uuid, uuid)';
const body = functionStatement(allSql(), 'generate_pools');

/** Where each text stands in the function; each must be there. */
const placesOf = (texts: string[]) =>
  texts.map((text) => {
    expect(body, text).toContain(text);
    return body.indexOf(text);
  });

describe('generate_pools of 0352', () => {
  it('takes its locks in one order: the round lock, Tournament, phase, bouts by id, teams by id', () => {
    const locks = placesOf([
      "pg_advisory_xact_lock(hashtextextended('pool_rounds:' || p_tournament::text, 0))",
      'from public.tournaments t where t.id = p_tournament for share;',
      "and type = 'pool' and round = 1 for update;",
      'from public.matches where phase_id = p_replaces order by id for update;',
      'order by id for key share;',
    ]);
    expect(locks).toEqual([...locks].sort((a, b) => a - b));
  });

  // The same call sent again (ruling 1088): the phase it replaced is gone by then, so `stale` would come first.
  it('looks for its own phase under the locks of the Tournament, before every other answer', () => {
    const steps = placesOf([
      'from public.tournaments t where t.id = p_tournament for share;',
      'if exists (select 1 from public.phases where id = p_phase and tournament_id = p_tournament) then',
      "'answer', 'done', 'pools', made",
      "'answer', 'stale'",
    ]);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('is the one function of its name: the old signature is dropped', () => {
    expect(own).toContain(
      'drop function if exists public.generate_pools(uuid, uuid, integer, uuid, uuid, jsonb, jsonb);',
    );
  });

  it('answers every refusal before its first change', () => {
    const steps = placesOf([
      "'answer', 'stale'",
      "'answer', 'later_round_drawn'",
      "'answer', 'count_changed', 'fought', fought",
      'delete from public.phases where id = p_replaces;',
      'insert into public.phases',
      'perform public.renumber_prepared_rounds(p_tournament);',
    ]);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(body.match(/(?:insert into|update|delete from) public\.\w+/g)).toEqual([
      'delete from public.phases',
      'insert into public.audit_log',
      'insert into public.phases',
      'insert into public.pools',
      'insert into public.pool_members',
      'insert into public.matches',
    ]);
  });

  it('is closed to both web roles and open to the service role', () => {
    expect(own).toContain('language plpgsql volatile security invoker set search_path = public,');
    expect(own).toContain(`revoke all on function ${NAME} from public;`);
    expect(own).toContain(`revoke execute on function ${NAME} from anon, authenticated;`);
    expect(own).toContain(`grant execute on function ${NAME} to service_role;`);
    expect(
      matches(
        allSql(),
        String.raw`grant\s+[^;]*?\bgenerate_pools\b[^;]*?\bto\s+[^;]*?\b(?:anon|authenticated|public)\b[^;]*;`,
      ),
    ).toEqual([]);
  });
});
