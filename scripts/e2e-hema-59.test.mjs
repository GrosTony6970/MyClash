import assert from 'node:assert/strict';
import test from 'node:test';

import {
  localDatabase,
  PHASES,
  runPhase,
  SEEDED_AT,
  SNAPSHOT_ID,
  snapshotFighters,
} from './e2e-hema-59.mjs';

/**
 * Spec 59's HEMA Ratings seeder, with no database: the local-only guard, the relative "last
 * competed", and each phase in one transaction (a fake `sql` records every statement).
 */

test('a database on this machine is taken, with its parts passed one by one', () => {
  assert.deepEqual(localDatabase('postgres://supabase_admin:p%40ss@127.0.0.1:15432/myclash'), {
    host: '127.0.0.1',
    port: 15432,
    database: 'myclash',
    username: 'supabase_admin',
    password: 'p@ss',
  });
  assert.equal(localDatabase('postgresql://u:p@localhost/myclash').port, 5432);
  assert.equal(localDatabase('postgres://u:p@[::1]:5432/myclash').host, '::1');
});

test('any other database is refused before a connection is made', () => {
  for (const url of [
    'postgres://u:p@db.myclash.fr:5432/myclash',
    'postgres://u:p@10.0.0.5:5432/myclash',
    'postgres://u:p@myclash-tt-db:5432/myclash',
    'postgres://u:p@127.0.0.1.example.org:5432/myclash',
  ]) {
    assert.throws(() => localDatabase(url), /refused: .* is not a database on this machine/, url);
  }
  // postgres.js would read a host from the query string: refused too.
  assert.throws(
    () => localDatabase('postgres://u:p@127.0.0.1:5432/myclash?host=db.myclash.fr'),
    /may not name another host/,
  );
  assert.throws(() => localDatabase(''), /E2E_DATABASE_URL is required/);
  assert.throws(() => localDatabase(undefined), /E2E_DATABASE_URL is required/);
  assert.throws(() => localDatabase('mysql://u:p@127.0.0.1/myclash'), /postgres:\/\/ URL/);
});

test('"last competed" is 30 days before the seed, whatever the year', () => {
  for (const [now, day] of [
    ['2026-12-09T10:00:00Z', '2026-11-09'],
    ['2031-05-10T00:30:00Z', '2031-04-10'],
  ]) {
    const fighters = snapshotFighters(new Date(now));
    assert.deepEqual(
      fighters.map((f) => [f.id, f.ratings[0].weightedRating, f.ratings[0].lastCompeted]),
      [
        [9905901, 1250, day],
        [9905902, 1050, day],
        [9905903, 900, day],
      ],
    );
  }
});

/**
 * A fake `sql`: records each `begin` and each statement (its text, squeezed) with its values. A
 * transaction that throws records `ROLLBACK` and rejects, as postgres.js does.
 */
function fakeSql({ asideHeld = true, database = 'myclash' } = {}) {
  const log = [];
  const tx = (strings, ...values) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    log.push({ text, values });
    if (text === 'select current_database() as name') return Promise.resolve([{ name: database }]);
    if (text.includes('to_regclass')) return Promise.resolve([{ held: asideHeld }]);
    if (text.startsWith('select count(*)')) {
      return Promise.resolve([{ snapshots: 1, latest: SEEDED_AT, invented: true }]);
    }
    return Promise.resolve([]);
  };
  tx.json = (value) => ({ json: value });
  const sql = {
    begin: async (run) => {
      log.push('BEGIN');
      try {
        const answer = await run(tx);
        log.push('COMMIT');
        return answer;
      } catch (error) {
        log.push('ROLLBACK');
        throw error;
      }
    },
  };
  return { sql, log };
}
const texts = (log) => log.map((entry) => (typeof entry === 'string' ? entry : entry.text));

test('none: everything but the invented row set aside, then public emptied, in one transaction', async () => {
  const { sql, log } = fakeSql();
  await runPhase(sql, 'none', 'myclash');
  const said = texts(log);
  assert.equal(said.filter((t) => t === 'BEGIN').length, 1);
  assert.equal(said[0], 'BEGIN');
  assert.equal(said.at(-1), 'COMMIT');
  assert.deepEqual(said.slice(1, 6), [
    'select current_database() as name',
    'create schema if not exists e2e_hema_59_aside',
    'create table if not exists e2e_hema_59_aside.hema_ratings_snapshots (like public.hema_ratings_snapshots including all)',
    'insert into e2e_hema_59_aside.hema_ratings_snapshots select * from public.hema_ratings_snapshots where id <> ? on conflict do nothing',
    'delete from public.hema_ratings_snapshots',
  ]);
  assert.deepEqual(log[4].values, [SNAPSHOT_ID]);
});

test('seed: the invented row replaced, dated 2099, its fighters 30 days back, in one transaction', async () => {
  const { sql, log } = fakeSql();
  const held = await runPhase(sql, 'seed', 'myclash', new Date('2026-12-09T10:00:00Z'));
  const said = texts(log);
  assert.equal(said.filter((t) => t === 'BEGIN').length, 1);
  assert.deepEqual(said.slice(2, 4), [
    'delete from public.hema_ratings_snapshots where id = ?',
    'insert into public.hema_ratings_snapshots (id, synced_at, fighter_count, fighters) values (?, ?, ?, ?)',
  ]);
  const [id, syncedAt, count, fighters] = log[3].values;
  assert.deepEqual([id, syncedAt, count], [SNAPSHOT_ID, SEEDED_AT, 3]);
  assert.deepEqual(fighters, { json: snapshotFighters(new Date('2026-12-09T10:00:00Z')) });
  assert.deepEqual(held, { snapshots: 1, latest: SEEDED_AT, invented: true });
});

test('restore: the invented row deleted, the set-aside rows back, the schema dropped', async () => {
  const { sql, log } = fakeSql({ asideHeld: true });
  await runPhase(sql, 'restore', 'myclash');
  assert.deepEqual(texts(log).slice(2, 6), [
    'delete from public.hema_ratings_snapshots where id = ?',
    "select to_regclass('e2e_hema_59_aside.hema_ratings_snapshots') is not null as held",
    'insert into public.hema_ratings_snapshots select * from e2e_hema_59_aside.hema_ratings_snapshots on conflict do nothing',
    'drop schema if exists e2e_hema_59_aside cascade',
  ]);
});

test('restore with nothing set aside (run twice): no copy back, the drop still safe', async () => {
  const { sql, log } = fakeSql({ asideHeld: false });
  await runPhase(sql, 'restore', 'myclash');
  const said = texts(log);
  assert.equal(
    said.some((t) => t.startsWith('insert into public')),
    false,
  );
  assert.ok(said.includes('drop schema if exists e2e_hema_59_aside cascade'));
});

test('an unknown phase is refused before any transaction', async () => {
  const { sql, log } = fakeSql();
  await assert.rejects(
    runPhase(sql, 'wipe', 'myclash'),
    /phase must be one of none, seed, restore/,
  );
  assert.deepEqual(log, []);
  assert.deepEqual(PHASES, ['none', 'seed', 'restore']);
});

test('no E2E_HEMA_SEED_DATABASE: refused before any statement, whatever the host', async () => {
  for (const database of [undefined, '']) {
    const { sql, log } = fakeSql();
    await assert.rejects(runPhase(sql, 'none', database), /E2E_HEMA_SEED_DATABASE is not set/);
    assert.deepEqual(log, []);
  }
});

test('a tunnel on 127.0.0.1 to a database of another name: refused, nothing written', async () => {
  for (const phase of PHASES) {
    const { sql, log } = fakeSql({ database: 'production' });
    await assert.rejects(
      runPhase(sql, phase, 'myclash'),
      /reached the database production, not myclash/,
    );
    assert.deepEqual(texts(log), ['BEGIN', 'select current_database() as name', 'ROLLBACK']);
  }
});
