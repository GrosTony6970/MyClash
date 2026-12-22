/**
 * What saving a Fighter's medals, clubs and weapons writes (migration 0343). Read from the migrations
 * as one text: that each function takes the old list off and puts the new one in for the one person it
 * is asked for, and who may call it. What a real database does with them is `pnpm db:merge-probe`'s
 * (`scripts/lib/merge-probe-fighter-lists.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

const FUNCTIONS = [
  {
    name: 'replace_fighter_manual_medals',
    list: 'p_medals',
    table: 'fighter_manual_medals',
    columns: 'global_person_id, competition, year, rank, weapon, sort_order',
    order: 'm.place - 1',
  },
  {
    name: 'replace_fighter_clubs',
    list: 'p_clubs',
    table: 'fighter_clubs',
    columns: 'global_person_id, club_id, role, sort_order',
    // Main, secondary and previous clubs are counted apart, so the caller sends each place.
    order: "(c.club ->> 'sort_order')::integer",
  },
  {
    name: 'replace_fighter_weapons',
    list: 'p_weapons',
    table: 'fighter_weapons',
    columns: 'global_person_id, weapon_id, favorite, level, style, sort_order',
    order: 'w.place - 1',
  },
];

for (const { name, list, table, columns, order } of FUNCTIONS)
  describe(`public.${name}`, () => {
    const body = functionStatement(sql, name);

    it('takes the person and the list, and runs with the caller’s rights', () => {
      expect(body).toContain(`(p_global_person_id uuid, ${list} jsonb) returns void`);
      expect(body).toContain('language sql volatile set search_path = public, pg_catalog as');
      expect(body).not.toContain('security definer');
    });

    it('holds the person first, so a second save waits and then sees what the first wrote', () => {
      const held = body.indexOf(
        'as $$ select 1 from public.global_persons where id = p_global_person_id for no key update;',
      );
      expect(held, 'the lock is not the first statement').toBeGreaterThan(-1);
      expect(body.indexOf(`delete from public.${table}`)).toBeGreaterThan(held);
    });

    it('takes the old list off, then puts the new one in, both for the person it is asked for', () => {
      const off = body.indexOf(
        `delete from public.${table} where global_person_id = p_global_person_id;`,
      );
      const on = body.indexOf(
        `insert into public.${table} (${columns}) select p_global_person_id,`,
      );
      expect(off, 'no delete for the person').toBeGreaterThan(-1);
      expect(on, 'no insert for the person').toBeGreaterThan(off);
      expect(body).not.toContain("'global_person_id'");
    });

    it('keeps the order of the list', () => {
      expect(body.slice(body.indexOf('insert into'))).toContain(`${order} from`);
    });

    it('only the service role may call it, the public roles revoked by name', () => {
      const signature = `public.${name}(uuid, jsonb)`;
      expect(text).toContain(`revoke all on function ${signature} from public;`);
      expect(text).toContain(`revoke execute on function ${signature} from anon, authenticated;`);
      expect(text).toContain(`grant execute on function ${signature} to service_role;`);
    });
  });
