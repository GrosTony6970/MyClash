/**
 * The notes of the names that enter a bout or a team (migration 0311). Read from the migrations as
 * one text: what 0311 wrote is still written. What the running database does with it (one note for a
 * new side or a new member, none for a colour swap) is `pnpm db:cascade-probe`'s
 * (`scripts/lib/name-arrivals-probe.mjs`), and what a web role may read or write is
 * `pnpm db:rls-probe`'s.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement, matches, triggerStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

describe('bout_name_arrivals', () => {
  it('turns RLS on and has no rule: a closed table, on purpose', () => {
    expect(text).toContain('alter table public.bout_name_arrivals enable row level security');
    expect(
      matches(sql, String.raw`create\s+policy[^;]*?\son\s+(?:public\.)?bout_name_arrivals\b[^;]*;`),
    ).toEqual([]);
  });

  it('takes every write from the web roles by name, and gives none back', () => {
    expect(text).toContain(
      'revoke insert, update, delete on table public.bout_name_arrivals from anon, authenticated, public',
    );
    expect(
      matches(
        sql,
        String.raw`grant\s+[^;]*?\son\s+(?:table\s+)?(?:public\.)?bout_name_arrivals\b[^;]*;`,
      ),
    ).toEqual([]);
  });

  it('notes a side of a bout that waits to be fought, and nothing else', () => {
    expect(triggerStatement(sql, 'note_bout_names')).toBe(
      'create trigger note_bout_names after insert or update of red_registration_id, ' +
        'blue_registration_id, red_team_id, blue_team_id on public.matches for each row ' +
        "when (new.status = 'scheduled') execute function public.note_bout_names();",
    );
  });

  it('notes a member who joins a team, not a seat she left', () => {
    expect(triggerStatement(sql, 'note_team_member')).toBe(
      'create trigger note_team_member after insert on public.team_slots for each row ' +
        'when (new.person_id is not null and new.retired_at is null) ' +
        'execute function public.note_team_member();',
    );
  });

  it.each(['note_bout_names', 'note_team_member'])('%s is closed to the web roles', (name) => {
    const statement = functionStatement(sql, name);
    expect(statement).toContain('security invoker set search_path = public, pg_catalog');
    expect(text).toContain(`revoke all on function public.${name}() from public`);
    expect(text).toContain(`revoke execute on function public.${name}() from anon, authenticated`);
    expect(text).toContain(`grant execute on function public.${name}() to service_role`);
  });
});
