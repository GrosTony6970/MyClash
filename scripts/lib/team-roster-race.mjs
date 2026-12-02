/**
 * The roster write's call (migrations 0291 and 0298, `replace_team_members`) and its opposite-order
 * race, for `team-roster-probe.mjs`.
 *
 * The race: two teams name the same two Persons in opposite order at once. A probe-only trigger
 * holds the first save after its first row, so the second save starts while the first holds one
 * row and not the other. Inserted in the payload's order, the saves would each hold a row the
 * other wants: a deadlock (40P01). Inserted in `person_id` order, they meet on the first key: one
 * 23505, no 40P01. Without the trigger the first save would end before the second starts, and the
 * case could not go red when the order is removed.
 *
 * The trigger exists only on the disposable replay the cascade probe runs on
 * (`CASCADE_PROBE_DISPOSABLE=1`), and only during the race: it is dropped in a `finally`, also when
 * the race fails.
 */
import { setTimeout as delay } from 'node:timers/promises';

import { blockedBy, pidOf, settle } from './team-kind-race.mjs';

// The advisory lock the probe trigger waits on.
const PAUSE_KEY = 290_290;
const WAIT_MS = 500;

export const seat = (person, position, captain = false) => ({
  person_id: person,
  position,
  is_captain: captain,
});

// `q.json`: a string sent for a jsonb parameter is encoded again, and arrives as a jsonb string.
export const replace = (q, team, size, members) =>
  q`SELECT replace_team_members(${team}::uuid, ${size}::int, ${q.json(members)})`;

/** A team's live rows, as `[position, person_id, is_captain]`, Slots by number then Reserves. */
export async function rosterOf(q, team) {
  const rows = await q`SELECT position, person_id, is_captain FROM team_slots
                        WHERE team_id = ${team} AND retired_at IS NULL
                        ORDER BY position NULLS LAST, person_id`;
  return rows.map((row) => [row.position, row.person_id, row.is_captain]);
}

/**
 * The probe trigger: in a transaction that set `roster_probe.pause`, the second row inserted into
 * `team_slots` waits on the advisory lock the probe's own connection holds.
 */
async function addPauseTrigger(watch) {
  // A function body takes no bind parameter: the key is a constant of this file.
  await watch.unsafe(`CREATE OR REPLACE FUNCTION public.roster_probe_pause() RETURNS trigger
              LANGUAGE plpgsql AS $$
              BEGIN
                IF current_setting('roster_probe.pause', true) = 'on' THEN
                  IF current_setting('roster_probe.seen', true) = 'one' THEN
                    PERFORM pg_advisory_xact_lock(${PAUSE_KEY});
                  END IF;
                  PERFORM set_config('roster_probe.seen', 'one', true);
                END IF;
                RETURN NEW;
              END $$`);
  await watch`GRANT EXECUTE ON FUNCTION public.roster_probe_pause() TO service_role`;
  await watch`CREATE TRIGGER roster_probe_pause BEFORE INSERT ON public.team_slots
              FOR EACH ROW EXECUTE FUNCTION public.roster_probe_pause()`;
}

async function dropPauseTrigger(watch) {
  await watch`DROP TRIGGER IF EXISTS roster_probe_pause ON public.team_slots`;
  await watch`DROP FUNCTION IF EXISTS public.roster_probe_pause()`;
}

/**
 * The first team names `low` then `high`, the second `high` then `low`. The first is held after its
 * first row until the second is seen waiting on it; then both run to their end.
 */
async function heldRace({ watch, connA, connB }, [first, second], [low, high]) {
  const [aPid, bPid, watchPid] = [await pidOf(connA), await pidOf(connB), await pidOf(watch)];
  await watch`SELECT pg_advisory_lock(${PAUSE_KEY})`;
  let a;
  let b;
  let held = false;
  let waited = false;
  try {
    a = settle(
      connA.begin(async (tx) => {
        await tx`SET LOCAL ROLE service_role`;
        await tx`SELECT set_config('roster_probe.pause', 'on', true)`;
        return replace(tx, first, 3, [seat(low, 1), seat(high, 2)]);
      }),
    );
    held = await blockedBy(watch, aPid, watchPid);
    b = settle(
      connB.begin(async (sp) => {
        await sp`SET LOCAL ROLE service_role`;
        return replace(sp, second, 3, [seat(high, 1), seat(low, 2)]);
      }),
    );
    waited = held && (await blockedBy(watch, bPid, aPid));
    await delay(WAIT_MS);
  } finally {
    await watch`SELECT pg_advisory_unlock(${PAUSE_KEY})`;
  }
  return { held, waited, outcomes: [await a, await b] };
}

/** The race of two teams (`[first, second]`) on two Persons (`[low, high]`, in id order): 3 checks. */
export async function oppositeOrderRace(conns, check, teams, persons) {
  let result;
  try {
    await addPauseTrigger(conns.watch);
    result = await heldRace(conns, teams, persons);
  } finally {
    await dropPauseTrigger(conns.watch);
  }
  const { held, waited, outcomes } = result;
  check(
    'opposite orders at once: the first save is held after one row, the second waits on it',
    held && waited,
    `held ${held}, waited ${waited}`,
  );
  const saved = outcomes.filter((o) => o.code === undefined).length;
  check(
    'opposite orders at once: one save, one 23505 on team_slots_one_team_per_person, no 40P01',
    saved === 1 &&
      outcomes.some(
        (o) => o.code === '23505' && o.constraint === 'team_slots_one_team_per_person',
      ) &&
      !outcomes.some((o) => o.code === '40P01'),
    JSON.stringify(outcomes),
  );
  const after = [await rosterOf(conns.watch, teams[0]), await rosterOf(conns.watch, teams[1])];
  const expected = [
    [
      [1, persons[0], false],
      [2, persons[1], false],
    ],
    [],
  ];
  check(
    'opposite orders at once: the first team holds both, the second nobody',
    JSON.stringify(after) === JSON.stringify(expected),
    JSON.stringify(after),
  );
}
