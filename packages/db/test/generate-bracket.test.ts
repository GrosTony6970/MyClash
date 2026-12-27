/**
 * Generate Bracket in one transaction (migrations 0351 and 0358, `generate_bracket`, ruling 1087). Read from the
 * migration's text: the locks are taken in the one order that its header proves, the Tournament's row in the
 * mode that a pad's card does not wait for, every answer comes before the first change, the slots and the
 * bouts are written in the order sent, and no web role runs it. What the running database does is
 * `pnpm db:cascade-probe`'s (`generate-bracket-probe.mjs` and its races).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement, matches } from './migration-sql';

const own = flat(
  readFileSync(
    join(__dirname, '..', 'migrations', '0358_bracket_medal_labels.sql'),
    'utf8',
  ).replace(/--[^\n]*/g, ''),
);
const NAME = 'public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb, uuid, uuid)';
const body = functionStatement(allSql(), 'generate_bracket');

/** Each text is in the function, in this order. */
function inOrder(texts: string[]) {
  const places = texts.map((text) => {
    expect(body, text).toContain(text);
    return body.indexOf(text);
  });
  expect(places).toEqual([...places].sort((a, b) => a - b));
}

describe('generate_bracket of 0358', () => {
  it('writes each bout with the label the API sends, and refuses a slot without one', () => {
    inOrder(["-> 'label') is distinct from 'string'", "s.slot ->> 'label', 'scheduled', 0, 0"]);
  });

  it('takes its locks in one order: the Tournament, the phase it replaces, its bouts by id', () => {
    inOrder([
      // Never FOR UPDATE: a card names the Tournament, and a pad would wait (hard rule 3).
      'from public.tournaments t where t.id = p_tournament for no key update;',
      "and type in ('single_elim', 'double_elim') for update;",
      'from public.matches where phase_id = p_replaces order by id for update;',
    ]);
    expect(body.match(/\bfor (?:no key update|update|share|key share)\b/g)).toHaveLength(3);
  });

  // The same call sent again (ruling 1088): the phase it replaced is gone by then, so `stale` would come first.
  it('looks for its own phase under the first lock, before every other answer', () => {
    inOrder([
      't.id = p_tournament for no key update;',
      'if exists (select 1 from public.phases where id = p_phase and tournament_id = p_tournament) then',
      "return jsonb_build_object('answer', 'done');",
      "'answer', 'stale'",
    ]);
  });

  it('answers every refusal before its first change', () => {
    inOrder([
      "using errcode = 'p0004'",
      "'answer', 'stale'",
      "'answer', 'exists'",
      "'answer', 'count_changed', 'fought', fought",
      'delete from public.phases where id = p_replaces;',
      'insert into public.phases',
    ]);
    expect(body.match(/(?:insert into|update|delete from) public\.\w+/g)).toEqual([
      'delete from public.phases',
      'insert into public.audit_log',
      'insert into public.phases',
      'insert into public.bracket_slots',
      'insert into public.matches',
      'update public.phases',
    ]);
  });

  it('writes the slots and the bouts in the order sent: the read of a bracket orders by round alone', () => {
    expect(body.match(/with ordinality as s\(slot, at\)/g)).toHaveLength(2);
    expect(body.match(/order by s\.at;/g)).toHaveLength(2);
  });

  it('is closed to both web roles and open to the service role', () => {
    expect(own).toContain('language plpgsql volatile security invoker set search_path = public,');
    expect(own).toContain(`revoke all on function ${NAME} from public;`);
    expect(own).toContain(`revoke execute on function ${NAME} from anon, authenticated;`);
    expect(own).toContain(`grant execute on function ${NAME} to service_role;`);
    expect(
      matches(
        allSql(),
        String.raw`grant\s+[^;]*?\bgenerate_bracket\b[^;]*?\bto\s+[^;]*?\b(?:anon|authenticated|public)\b[^;]*;`,
      ),
    ).toEqual([]);
  });
});
