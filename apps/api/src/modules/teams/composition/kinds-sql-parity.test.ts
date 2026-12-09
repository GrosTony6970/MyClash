/**
 * The kinds an acceptance may name, in the database and in the code, are one list (Call 36).
 *
 * `team_rule_exceptions_kind_known` (0304) refuses a kind it does not hold, and the API takes any
 * kind of `acceptableKindsFor(true)`. Story: 7b adds `women` to `TEAM_RULE_KINDS` and forgets the
 * SQL check. Every "Accept as it is" of a women finding then fails at runtime with 23514, and no
 * test of the API sees it: the Supabase double runs no check. This reads the migrations in order,
 * comments out, and holds the LAST definition of the check to the code's list.
 *
 * A check is read in both forms: `kind in (…)` as 0304 writes it, and `kind = any (array[…])` as
 * Postgres prints it (`pg_get_constraintdef`, a DO block's proof) and a later migration may copy
 * it. A migration that names the check and holds no list in either form fails the test: read as
 * "no list here", an older list would pass for the last one while the database refuses the kind.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { acceptableKindsFor } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';

const MIGRATIONS = path.resolve(__dirname, '../../../../../../packages/db/migrations');
const NAME = 'team_rule_exceptions_kind_known';
const CHECK = new RegExp(
  `${NAME}'?\\s*(?:,\\s*')?\\s*check\\s*\\(+\\s*kind\\s*` +
    `(?:in\\s*\\(([^)]*)\\)|=\\s*any\\s*\\(\\s*array\\s*\\[([^\\]]*)\\])`,
  'giu',
);

/** The kinds of each definition of the check in one migration's text, in order. */
function kindsListsIn(sql: string, file = 'the migration'): string[][] {
  const text = sql
    .replace(/--[^\n]*/gu, '')
    .replace(/''/gu, "'")
    .replace(/::text/giu, '');
  const lists = [...text.matchAll(CHECK)].map((hit) =>
    [...(hit[1] ?? hit[2]!).matchAll(/'([^']+)'/gu)].map((kind) => kind[1]!),
  );
  if (text.includes(NAME) && lists.length === 0) {
    throw new Error(`${file} names ${NAME}, and no list of kinds was read in it`);
  }
  return lists;
}

/** The kinds of the last `team_rule_exceptions_kind_known` check the migrations write. */
function sqlKinds(): string[] {
  const lists = readdirSync(MIGRATIONS)
    .filter((file) => /^\d{4}_.+\.sql$/u.test(file))
    .sort()
    .flatMap((file) => kindsListsIn(readFileSync(path.join(MIGRATIONS, file), 'utf8'), file));
  const last = lists.at(-1);
  if (last === undefined) throw new Error(`no migration writes ${NAME}`);
  return last;
}

describe('the kinds an acceptance may name (Call 36)', () => {
  it("the database's check holds exactly the widest acceptable kinds", () => {
    expect([...sqlKinds()].sort()).toEqual([...acceptableKindsFor(true)].sort());
  });
});

describe('the check, in each form a migration may write it', () => {
  it("0304's form: check (kind in (…))", () => {
    expect(kindsListsIn(`constraint ${NAME} check (kind in ('size', 'reserves'))`)).toEqual([
      ['size', 'reserves'],
    ]);
  });

  it("Postgres's form: check (kind = any (array[…])), the 7b story's 'women' read", () => {
    const sql = `alter table t add constraint ${NAME}\n  check (kind = any (array['size'::text, 'women'::text]));`;
    expect(kindsListsIn(sql)).toEqual([['size', 'women']]);
  });

  it("a DO block's proof text, quotes doubled", () => {
    const sql = `('public.t', '${NAME}',\n 'CHECK ((kind = ANY (ARRAY[''size''::text, ''women''::text])))')`;
    expect(kindsListsIn(sql)).toEqual([['size', 'women']]);
  });

  it('a migration that names the check and holds no list it can read: a failure', () => {
    expect(() =>
      kindsListsIn(`alter table t add constraint ${NAME} check (kind ~ '^[a-z]+$');`),
    ).toThrow(`the migration names ${NAME}, and no list of kinds was read in it`);
  });
});
