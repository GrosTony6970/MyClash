#!/usr/bin/env node
/**
 * e2e-hema-59.mjs — spec 59's HEMA Ratings snapshot, on a LOCAL stack only (slice 7a, Call 42).
 *
 * A roster save with no HEMA Ratings snapshot takes no rating, so `59-team-rules.spec.ts` needs
 * the stack in a known state: no snapshot at all for its step 0, and an invented one for steps
 * 1-8. Three phases, each ONE transaction, each safe to run twice:
 *
 *   pnpm e2e:hema-59 none      every snapshot set aside in the schema `e2e_hema_59_aside` (which
 *                              PostgREST does not serve), none left in `public`: step 0
 *   pnpm e2e:hema-59 seed      the invented snapshot written as the latest one: steps 1-8
 *   pnpm e2e:hema-59 restore   the invented snapshot deleted, the set-aside rows put back, the
 *                              aside schema dropped: the stack as it was found
 *
 * The invented snapshot holds three fighters at longsword, ids 9905901-9905903 (far past any real
 * HEMA Ratings id), with names of no real person. Their "last competed" is 30 days before the
 * seed, never a fixed date: a rating older than two years counts as unrated
 * (`packages/types/src/weapon-rating.ts`), and a fixed date would turn the story red one day.
 * Its `synced_at` is 2099-01-01, so it stays the latest snapshot whatever the nightly sync adds.
 *
 * A dead run: `none` leaves the stack with no snapshot (the real rows sit in the aside schema);
 * `seed` leaves the 2099 snapshot in front of every real one. `restore` recovers both. A phase
 * that dies half-way leaves nothing: its transaction rolls back.
 *
 * It REFUSES any database that is not on this machine (`E2E_DATABASE_URL`'s host must be
 * `localhost`, `127.0.0.1` or `::1`): production's snapshot is the real one, written nightly.
 * The URL comes from `.env.e2e` or the environment, e.g. the isolated stack's
 * `postgres://supabase_admin:…@127.0.0.1:15432/myclash`. A tunnel to another server can listen on
 * 127.0.0.1 too, so it also REFUSES unless `E2E_HEMA_SEED_DATABASE` names the database, and the
 * name matches `current_database()` read on the connection before any write (`runPhase`).
 */
import { config as loadEnv } from 'dotenv';
import postgres from 'postgres';

/** The invented snapshot's row id; the `none` phase never sets it aside. */
export const SNAPSHOT_ID = '00000000-0000-4000-8000-000000005901';
/** Later than any nightly sync: the invented snapshot stays the latest. */
export const SEEDED_AT = '2099-01-01T00:00:00Z';
export const PHASES = ['none', 'seed', 'restore'];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const DAY_MS = 24 * 60 * 60 * 1000;

/** Spec 59's three invented fighters (`RATED` in `tests/e2e/_team-rules.ts`). */
const FIGHTERS = [
  { id: 9905901, name: 'Fiftynine Anna', club: 'Lyon AMHE', rank: 9001, rating: 1250 },
  { id: 9905902, name: 'Fiftynine Chloe', club: 'Lyon AMHE', rank: 9002, rating: 1050 },
  { id: 9905903, name: 'Fiftynine David', club: 'Paris Escrime', rank: 9003, rating: 900 },
];

/**
 * The connection of a database on this machine, from `url`; throws for any other. The options are
 * passed one by one, so no `?host=` of the URL and no `PGHOST` can move the connection elsewhere.
 */
export function localDatabase(url) {
  if (!url) throw new Error('E2E_DATABASE_URL is required (see .env.e2e.example)');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('E2E_DATABASE_URL is not a URL');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`E2E_DATABASE_URL must be a postgres:// URL, not ${parsed.protocol}`);
  }
  if (!LOCAL_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `refused: ${parsed.hostname} is not a database on this machine (localhost, 127.0.0.1 or ::1 only)`,
    );
  }
  if (parsed.searchParams.has('host') || parsed.searchParams.has('hostaddr')) {
    throw new Error('refused: E2E_DATABASE_URL may not name another host in its query');
  }
  return {
    host: parsed.hostname.replace(/^\[|\]$/g, ''),
    port: Number(parsed.port || 5432),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
  };
}

/** The snapshot's `fighters`, each last competed 30 days before `now` (YYYY-MM-DD). */
export function snapshotFighters(now) {
  const lastCompeted = new Date(now.getTime() - 30 * DAY_MS).toISOString().slice(0, 10);
  return FIGHTERS.map(({ id, name, club, rank, rating }) => ({
    id,
    name,
    club,
    nationality: 'FR',
    ratings: [
      { weapon: 'Longsword', category: 'Mixed & Men', rank, weightedRating: rating, lastCompeted },
    ],
  }));
}

/** Every snapshot set aside, none left: step 0's state. */
async function setAside(tx) {
  await tx`create schema if not exists e2e_hema_59_aside`;
  await tx`create table if not exists e2e_hema_59_aside.hema_ratings_snapshots
    (like public.hema_ratings_snapshots including all)`;
  await tx`insert into e2e_hema_59_aside.hema_ratings_snapshots
    select * from public.hema_ratings_snapshots where id <> ${SNAPSHOT_ID}
    on conflict do nothing`;
  await tx`delete from public.hema_ratings_snapshots`;
}

/** The invented snapshot, written again as the latest one: steps 1-8's state. */
async function seed(tx, now) {
  const fighters = snapshotFighters(now);
  await tx`delete from public.hema_ratings_snapshots where id = ${SNAPSHOT_ID}`;
  await tx`insert into public.hema_ratings_snapshots (id, synced_at, fighter_count, fighters)
    values (${SNAPSHOT_ID}, ${SEEDED_AT}, ${fighters.length}, ${tx.json(fighters)})`;
}

/** The invented snapshot gone, the set-aside rows back, the aside schema dropped. */
async function restore(tx) {
  await tx`delete from public.hema_ratings_snapshots where id = ${SNAPSHOT_ID}`;
  const [aside] = await tx`
    select to_regclass('e2e_hema_59_aside.hema_ratings_snapshots') is not null as held`;
  if (aside?.held) {
    await tx`insert into public.hema_ratings_snapshots
      select * from e2e_hema_59_aside.hema_ratings_snapshots
      on conflict do nothing`;
  }
  await tx`drop schema if exists e2e_hema_59_aside cascade`;
}

/**
 * Runs `phase` in ONE transaction of `sql` and answers what the stack holds after it: how many
 * snapshots `public` has, the latest `synced_at`, and whether the invented one is there.
 *
 * `database` is the deliberate opt-in (`E2E_HEMA_SEED_DATABASE`): with none, nothing is sent; the
 * transaction's first statement reads `current_database()`, and a database of another name writes
 * nothing. The host check alone trusts any 127.0.0.1 address, a tunnel to another server included.
 */
export async function runPhase(sql, phase, database, now = new Date()) {
  if (!PHASES.includes(phase)) throw new Error(`phase must be one of ${PHASES.join(', ')}`);
  if (!database) {
    throw new Error(
      "refused: E2E_HEMA_SEED_DATABASE is not set: name the test stack's database to opt in",
    );
  }
  return sql.begin(async (tx) => {
    const [reached] = await tx`select current_database() as name`;
    if (reached?.name !== database) {
      throw new Error(
        `refused: the connection reached the database ${reached?.name}, not ${database} (E2E_HEMA_SEED_DATABASE)`,
      );
    }
    if (phase === 'none') await setAside(tx);
    if (phase === 'seed') await seed(tx, now);
    if (phase === 'restore') await restore(tx);
    const [held] = await tx`
      select count(*)::int as snapshots, max(synced_at) as latest,
        bool_or(id = ${SNAPSHOT_ID}) as invented
      from public.hema_ratings_snapshots`;
    return held;
  });
}

async function main() {
  loadEnv({ path: '.env.e2e', quiet: true });
  const phase = process.argv[2];
  if (!PHASES.includes(phase)) {
    throw new Error(`usage: pnpm e2e:hema-59 <${PHASES.join('|')}>`);
  }
  const sql = postgres({
    ...localDatabase(process.env.E2E_DATABASE_URL),
    max: 1,
    connect_timeout: 10,
    onnotice: () => {},
  });
  try {
    const held = await runPhase(sql, phase, process.env.E2E_HEMA_SEED_DATABASE);
    const latest = held?.latest ? new Date(held.latest).toISOString() : 'none';
    console.log(
      `${phase}: ${held?.snapshots ?? 0} snapshot(s) in public, latest ${latest}, invented ${held?.invented === true}`,
    );
  } finally {
    await sql.end();
  }
}

// Importable for the test; only runs a phase when run directly.
if (process.argv[1] && process.argv[1].endsWith('e2e-hema-59.mjs')) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
