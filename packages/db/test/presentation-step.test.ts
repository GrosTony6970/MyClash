/**
 * The step of a bout's presentation, and the setting that says which bouts have one (migration 0368,
 * rulings 1822, 1823, 1828, 1829, 1843). Read from the migrations as one text: the values, when each
 * trigger fires, and who may call what. What a real database does with them is
 * `pnpm db:presentation-probe`'s (`scripts/db-presentation-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement, triggerStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

describe('the setting and the step', () => {
  it('a Tournament starts on its final and bronze bout, and knows four settings', () => {
    expect(text).toContain(
      'alter table public.tournaments add column presentation_from text ' +
        "not null default 'finals' constraint tournaments_presentation_from_known " +
        "check (presentation_from in ('off', 'finals', 'semis', 'quarters'));",
    );
  });

  it('a bout has no step until somebody presses, then one of four', () => {
    expect(text).toContain(
      'alter table public.matches add column presentation_step smallint ' +
        'constraint matches_presentation_step_known check (presentation_step between 1 and 4);',
    );
  });
});

describe('a bout that is not waiting holds no step', () => {
  it('its own: before any write of its status, its step or a side', () => {
    expect(triggerStatement(sql, 'matches_step_ends_with_the_wait')).toBe(
      'create trigger matches_step_ends_with_the_wait ' +
        'before insert or update of status, presentation_step, ' +
        'red_registration_id, blue_registration_id, red_team_id, blue_team_id on public.matches ' +
        "for each row when (new.presentation_step is not null and (new.status <> 'scheduled' " +
        'or coalesce(new.red_registration_id, new.red_team_id) is null ' +
        'or coalesce(new.blue_registration_id, new.blue_team_id) is null)) ' +
        'execute function public.matches_step_ends_with_the_wait();',
    );
    expect(functionStatement(sql, 'matches_step_ends_with_the_wait')).toContain(
      'new.presentation_step := null;',
    );
  });

  it('the others of its piste: after its start, and never waiting for a locked row', () => {
    expect(triggerStatement(sql, 'matches_start_ends_piste_steps')).toBe(
      'create trigger matches_start_ends_piste_steps ' +
        'after update of status on public.matches for each row ' +
        "when (old.status = 'scheduled' and new.status in ('running', 'paused') " +
        'and new.lice_id is not null) ' +
        'execute function public.matches_start_ends_piste_steps();',
    );
    const body = functionStatement(sql, 'matches_start_ends_piste_steps');
    expect(body).toContain('lice_id = new.lice_id and id <> new.id');
    expect(body).toContain('for no key update skip locked');
  });
});

describe('set_presentation_step', () => {
  const body = functionStatement(sql, 'set_presentation_step');

  it('names the bout and the step, and says whether the bout took it', () => {
    expect(body).toContain('(p_match uuid, p_step smallint) returns boolean');
  });

  it('locks the piste, then writes under its own conditions, then ends the other steps', () => {
    const steps = [
      'from public.lices where id = v_lice for no key update',
      "where id = p_match and status = 'scheduled' and (p_step is null or (locked_at is null " +
        'and coalesce(red_registration_id, red_team_id) is not null ' +
        'and coalesce(blue_registration_id, blue_team_id) is not null))',
      'if not found then return false; end if;',
      'if p_step is not null and v_lice is not null then',
      'for no key update skip locked',
      'return true;',
    ];
    const at = steps.map((step) => body.indexOf(step));
    for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe('who may call', () => {
  const PRESS = 'public.set_presentation_step(uuid, smallint)';

  it.each([
    ['matches_step_ends_with_the_wait', 'public.matches_step_ends_with_the_wait()'],
    ['matches_start_ends_piste_steps', 'public.matches_start_ends_piste_steps()'],
    ['set_presentation_step', PRESS],
  ])('%s pins its search_path, and no web role executes it', (name, signature) => {
    expect(functionStatement(sql, name)).toContain('set search_path = public, pg_catalog');
    expect(text).toContain(
      `revoke execute on function ${signature} from public, anon, authenticated;`,
    );
  });

  it('the API alone presses', () => {
    expect(text).toContain(`grant execute on function ${PRESS} to service_role;`);
  });
});
