/**
 * The rule reports nothing on a clean tree, so `pnpm lint` cannot tell a working rule from one that is
 * switched off. The first test proves it fires, the second that the API has it on.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { ESLint, RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';

import rule from './no-dropped-db-error.mjs';

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaVersion: 'latest', sourceType: 'module' },
  },
});
const errors = [{ messageId: 'dropped' }];

test('it flags a database call whose error nobody reads', () => {
  ruleTester.run('no-dropped-db-error', rule, {
    valid: [
      "const { data, error } = await db.from('matches').select('id').eq('id', id);",
      "const { error } = await db.from('matches').update({ a: 1 }).eq('id', id);",
      "const { data, ...rest } = await db.from('matches').select('id');",
      // Kept whole: the error is asked for, or whoever it is handed to can ask.
      "const res = await db.from('matches').select('id'); if (res.error) throw res.error; use(res.data);",
      "const res = await db.from('matches').select('id'); return rowsOf(res);",
      "const res = await db.from('matches').select('id'); const { data, error } = res;",
      "const [{ data, error }] = await Promise.all([db.from('matches').select('id')]);",
      // Named alike, and no database.
      'const { data } = await client.from(rows).toArray();',
      "const { data } = await fetchJson('/x');",
      "await storage.from('avatars').remove([path]);",
      // The one way out, with its reason.
      "// db-error-exempt: the row is gone either way\nawait db.from('tokens').delete().eq('id', id);",
    ],
    invalid: [
      { code: "const { data } = await db.from('matches').select('id').maybeSingle();", errors },
      {
        code: "const { data: rows } = await this.supabase.service.from('a').select('id');",
        errors,
      },
      {
        code: "const { count } = await db.from('a').select('id', { count: 'exact', head: true });",
        errors,
      },
      { code: "const { data } = await db.rpc('find_club_by_name', { q }).limit(1);", errors },
      { code: "await db.from('a').update({ b: 1 }).eq('id', id);", errors },
      { code: "await db.from('a').insert({ b: 1 });", errors },
      {
        code: "const [{ data }, { data: b, error }] = await Promise.all([db.from('a').select('id'), db.from('b').select('id')]);",
        errors,
      },
      { code: "const res = await db.from('a').select('id'); use(res.data ?? []);", errors },
      { code: "const res = await db.from('a').select('id'); const { data } = res;", errors },
      {
        code: "const [a, b] = await Promise.all([db.from('a').select('id'), db.from('b').select('id')]); if (b.error) throw b.error; use(a.data, b.data);",
        errors,
      },
      // An exemption with no reason is none.
      { code: "// db-error-exempt:\nawait db.from('a').delete().eq('id', id);", errors },
    ],
  });
});

test('it is switched on for the API, and not for its tests', async () => {
  const api = path.resolve(import.meta.dirname, '../apps/api');
  const eslint = new ESLint({ cwd: api });
  const levelOf = async (file) =>
    (await eslint.calculateConfigForFile(path.join(api, file))).rules[
      'myclash/no-dropped-db-error'
    ];
  assert.deepEqual(await levelOf('src/modules/events/events.service.ts'), [2]);
  assert.equal(await levelOf('src/modules/events/events.service.test.ts'), undefined);
});
