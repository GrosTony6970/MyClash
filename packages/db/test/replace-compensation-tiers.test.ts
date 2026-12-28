/**
 * What saving the tiers of a pay plan writes (migration 0366). Read from the migrations as one text: that the
 * plan is held first, then its tiers replaced, and who may call it. What a real database does with two
 * saves that cross is a probe's.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const body = functionStatement(sql, 'replace_compensation_tiers');

describe('public.replace_compensation_tiers', () => {
  it('takes the plan and the list, answers whether the plan is there, with the caller’s rights', () => {
    expect(body).toContain('(p_plan_id uuid, p_tiers jsonb) returns boolean');
    expect(body).toContain(
      'language plpgsql volatile security invoker set search_path = public, pg_catalog as',
    );
  });

  it('holds the plan, then takes its tiers off, then puts the new ones in, for that plan alone', () => {
    const steps = [
      'begin perform 1 from public.referee_compensation_plans where id = p_plan_id for no key update;',
      'if not found then return false;',
      'delete from public.referee_compensation_tiers where plan_id = p_plan_id;',
      'insert into public.referee_compensation_tiers (plan_id, min_tokens, max_tokens, amount) select p_plan_id,',
      'return true;',
    ].map((step) => body.indexOf(step));
    expect(Math.min(...steps)).toBeGreaterThan(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(body).not.toContain("'plan_id'");
  });

  it('is closed to the web roles by name, and open to the service role', () => {
    const signature = 'public.replace_compensation_tiers(uuid, jsonb)';
    expect(text).toContain(`revoke all on function ${signature} from public;`);
    expect(text).toContain(`revoke execute on function ${signature} from anon, authenticated;`);
    expect(text).toContain(`grant execute on function ${signature} to service_role;`);
  });
});
