/**
 * What saving the penalties of a card ruleset writes (migration 0371). Read from the migrations as one text:
 * that the ruleset is held first, then its penalties replaced, and who may call it.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const body = functionStatement(sql, 'replace_penalty_ruleset_entries');

describe('public.replace_penalty_ruleset_entries', () => {
  it('takes the ruleset and the list, answers whether the ruleset is there, with the caller’s rights', () => {
    expect(body).toContain('(p_ruleset_id uuid, p_entries jsonb) returns boolean');
    expect(body).toContain(
      'language plpgsql volatile security invoker set search_path = public, pg_catalog as',
    );
  });

  it('holds the ruleset, then takes its penalties off, then puts the new ones in, for it alone', () => {
    const steps = [
      'begin perform 1 from public.penalty_rulesets where id = p_ruleset_id for no key update;',
      'if not found then return false;',
      'delete from public.penalty_ruleset_entries where ruleset_id = p_ruleset_id;',
      'insert into public.penalty_ruleset_entries',
      'return true;',
    ].map((step) => body.indexOf(step));
    expect(Math.min(...steps)).toBeGreaterThan(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(body).not.toContain("'ruleset_id'");
  });

  it('is closed to the web roles by name, and open to the service role', () => {
    const signature = 'public.replace_penalty_ruleset_entries(uuid, jsonb)';
    expect(text).toContain(`revoke all on function ${signature} from public;`);
    expect(text).toContain(`revoke execute on function ${signature} from anon, authenticated;`);
    expect(text).toContain(`grant execute on function ${signature} to service_role;`);
  });
});
