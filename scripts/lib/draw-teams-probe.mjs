/**
 * Team draw (migration 0326, `draw_teams`): every drawn team written with its members, or none. Run
 * by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay. Every call as the service
 * role (the API's client); each case rolled back, but the race (`draw-teams-race.mjs`).
 *
 * The rows, committed under the seed's Event (the club delete takes them): a team Tournament with one
 * team, Lyon, whose Slot 1 holds Hugo; seven other Persons of the Event; an individual Tournament;
 * and a team Tournament for the race, capped at one team more than it holds.
 *
 * What it checks:
 *   - two teams of three: the teams rows as sent, their ids answered in order, the live Slot rows
 *     (`retired_at` null) of each, and the frozen ratings sent;
 *   - Hugo in the SECOND team: `team_member_elsewhere`, and no team of the draw left at all;
 *   - a Pool that holds a team, and a bracket slot that holds one: `team_draw_drawn`;
 *   - a draw over the cap: `team_draw_full`, an out team freeing its place; an individual
 *     Tournament: `team_draw_not_team`;
 *   - the race; no web role executes the function, the service role does.
 */
import postgres from 'postgres';

import { asService, attempt, isRefusal, rolledBack } from './armoury-calls-kit.mjs';
import { drawTeamsRace } from './draw-teams-race.mjs';

const id = (n) => `ca5c0000-0000-4000-8000-0000000054${n}`;
const TOURNAMENT = id('f1');
const SOLO = id('f2');
const RACE_TOURNAMENT = id('f3');
const LYON = id('11');
const HUGO = id('20');
// The Persons a draw deals, in `person_id` order.
const PEOPLE = ['21', '22', '23', '24', '25', '26', '27'].map(id);
const [ANNA, BEN, CLEO, DAN, EVE, FAY, GIL] = PEOPLE;

/** One team of `p_teams`: the members hold Slots 1, 2, 3 in the order given. */
const drawn = (name, seed, people, ratings = []) => ({
  name,
  slug: name.toLowerCase().replace(/ /g, '-'),
  seed,
  size: 3,
  members: people.map((person_id, at) => ({ person_id, position: at + 1 })),
  ratings,
});

/** `draw_teams` as the API calls it: the new ids, in the order answered. */
const draw = async (q, tournament, teams) =>
  (await q`SELECT draw_teams(${tournament}::uuid, ${q.json(teams)}::jsonb) AS id`).map(
    (row) => row.id,
  );

async function seed(watch, event) {
  for (const [tid, slug, kind, cap] of [
    [TOURNAMENT, 'draw-probe', 'team', null],
    [SOLO, 'draw-probe-solo', 'individual', null],
    [RACE_TOURNAMENT, 'draw-probe-race', 'team', 2],
  ])
    await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind,
                                         max_participants)
                VALUES (${tid}, ${event}, ${slug}, ${slug}, 'draft', ${kind}, ${cap})`;
  for (const [pid, name] of [HUGO, ...PEOPLE].map((pid, at) => [pid, `Draw${at}`]))
    await watch`INSERT INTO persons (id, event_id, given_name, family_name, email)
                VALUES (${pid}, ${event}, ${name}, 'Probe', ${`${name.toLowerCase()}@draw.invalid`})`;
  await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
              VALUES (${LYON}, ${TOURNAMENT}, 'Lyon', 'draw-lyon', 3)`;
  await watch`INSERT INTO teams (tournament_id, name, slug, size)
              VALUES (${RACE_TOURNAMENT}, 'Race held', 'race-held', 3)`;
  await watch.begin(async (tx) => {
    await asService(tx);
    await tx`SELECT replace_team_members(${LYON}::uuid, 3,
               ${tx.json([{ person_id: HUGO, position: 1 }])}::jsonb)`;
  });
}

const teamsOf = async (q, tournament) =>
  (
    await q`SELECT name, slug, seed, size FROM teams WHERE tournament_id = ${tournament}
             ORDER BY name`
  ).map((t) => `${t.name}/${t.slug}/${t.seed}/${t.size}`);

/** The live Slots of `team`, in `person_id` order, as `person:position`. */
const slotsOf = async (q, team) =>
  (
    await q`SELECT person_id, position FROM team_slots
             WHERE team_id = ${team} AND retired_at IS NULL ORDER BY person_id`
  ).map((s) => `${s.person_id}:${s.position}`);

const ratingsOf = async (q, team) =>
  (
    await q`SELECT person_id, weapon, rating FROM team_member_ratings
             WHERE team_id = ${team} ORDER BY person_id`
  ).map((r) => `${r.person_id}:${r.weapon}:${r.rating ?? 'none'}`);

async function twoTeams(watch, check) {
  const { error, value } = await rolledBack(watch, async (tx) => {
    await asService(tx);
    const ids = await draw(tx, TOURNAMENT, [
      drawn(
        'Team 1',
        1,
        [ANNA, DAN, EVE],
        [
          { person_id: ANNA, weapon: 'Longsword', rating: 1640 },
          { person_id: DAN, weapon: 'Longsword', rating: null },
        ],
      ),
      drawn('Team 2', 2, [BEN, CLEO, FAY]),
    ]);
    const [one, two] = await Promise.all(
      ids.map(async (team) => (await tx`SELECT name FROM teams WHERE id = ${team}`)[0]?.name),
    );
    return {
      named: [one, two],
      teams: await teamsOf(tx, TOURNAMENT),
      slots: [await slotsOf(tx, ids[0]), await slotsOf(tx, ids[1])],
      ratings: [await ratingsOf(tx, ids[0]), await ratingsOf(tx, ids[1])],
    };
  });
  check(
    'a draw of two teams answers their ids in order and writes them as sent',
    error === undefined &&
      value.named.join() === 'Team 1,Team 2' &&
      value.teams.join() === 'Lyon/draw-lyon/null/3,Team 1/team-1/1/3,Team 2/team-2/2/3',
    error?.message ?? JSON.stringify(value),
  );
  check(
    'each drawn team holds its members on live Slots, numbered in the order sent',
    error === undefined &&
      value.slots[0].join() === `${ANNA}:1,${DAN}:2,${EVE}:3` &&
      value.slots[1].join() === `${BEN}:1,${CLEO}:2,${FAY}:3`,
    error?.message ?? JSON.stringify(value?.slots),
  );
  check(
    'the ratings sent are frozen on their team; a team sent none has none',
    error === undefined &&
      value.ratings[0].join() === `${ANNA}:Longsword:1640,${DAN}:Longsword:none` &&
      value.ratings[1].length === 0,
    error?.message ?? JSON.stringify(value?.ratings),
  );
}

/** One draw that must be refused: its refusal, and the teams of `tournament` after it. */
async function refusedDraw(watch, tournament, teams, before = async () => {}) {
  const { error, value } = await rolledBack(watch, async (tx) => {
    await before(tx);
    await asService(tx);
    const refused = await attempt(tx, (sp) => draw(sp, tournament, teams));
    return { refused, teams: await teamsOf(tx, tournament) };
  });
  return error ? { refused: { message: error.message }, teams: [] } : value;
}

async function noneOrAll(watch, check) {
  const { refused, teams } = await refusedDraw(watch, TOURNAMENT, [
    drawn('Team 1', 1, [ANNA, DAN, EVE]),
    drawn('Team 2', 2, [BEN, HUGO, FAY]),
  ]);
  check(
    'a Person already on a team in the second team: team_member_elsewhere, and no drawn team is left',
    isRefusal(refused, '23514', 'team_member_elsewhere:') &&
      teams.join() === 'Lyon/draw-lyon/null/3',
    `${JSON.stringify(refused)}; ${teams.join()}`,
  );
}

async function drawnRefusals(watch, check) {
  const phase = async (tx, type) =>
    (
      await tx`INSERT INTO phases (tournament_id, type) VALUES (${TOURNAMENT}, ${type}) RETURNING id`
    )[0].id;
  const pooled = await refusedDraw(
    watch,
    TOURNAMENT,
    [drawn('Team 1', 1, [ANNA, BEN, CLEO])],
    async (tx) => {
      const [{ pool }] = await tx`INSERT INTO pools (phase_id, name, sort_order)
                                VALUES (${await phase(tx, 'pool')}, 'Pool 1', 0) RETURNING id AS pool`;
      await tx`INSERT INTO pool_members (pool_id, team_id, seed) VALUES (${pool}, ${LYON}, 1)`;
    },
  );
  check(
    'a Pool that holds a team: team_draw_drawn',
    isRefusal(pooled.refused, '23514', 'team_draw_drawn:'),
    JSON.stringify(pooled.refused),
  );
  const slotted = await refusedDraw(
    watch,
    TOURNAMENT,
    [drawn('Team 1', 1, [ANNA, BEN, CLEO])],
    async (tx) => {
      await tx`INSERT INTO bracket_slots (phase_id, round, position, team_b_id)
             VALUES (${await phase(tx, 'single_elim')}, 1, 1, ${LYON})`;
    },
  );
  check(
    'a bracket slot that holds a team: team_draw_drawn',
    isRefusal(slotted.refused, '23514', 'team_draw_drawn:'),
    JSON.stringify(slotted.refused),
  );
}

async function capAndKind(watch, check) {
  const capOf = (cap) => (tx) =>
    tx`UPDATE tournaments SET max_participants = ${cap} WHERE id = ${TOURNAMENT}`;
  const two = [drawn('Team 1', 1, [ANNA, DAN, EVE]), drawn('Team 2', 2, [BEN, CLEO, FAY])];
  const full = await refusedDraw(watch, TOURNAMENT, two, capOf(2));
  check(
    'two drawn teams beside Lyon under a cap of 2: team_draw_full with the count',
    isRefusal(full.refused, '23514', 'team_draw_full:') && full.teams.length === 1,
    JSON.stringify(full),
  );
  const freed = await refusedDraw(watch, TOURNAMENT, two, async (tx) => {
    await capOf(2)(tx);
    await tx`UPDATE teams SET out_status = 'withdrawn', out_since = now() WHERE id = ${LYON}`;
  });
  check(
    'Lyon out frees its place: two drawn teams fit under a cap of 2',
    freed.refused.rows?.length === 2 && freed.teams.length === 3,
    JSON.stringify(freed),
  );
  const solo = await refusedDraw(watch, SOLO, [drawn('Team 1', 1, [ANNA, BEN, CLEO])]);
  check(
    'an individual Tournament: team_draw_not_team, no team written',
    isRefusal(solo.refused, '23514', 'team_draw_not_team:') && solo.teams.length === 0,
    JSON.stringify(solo),
  );
}

async function whoRunsIt(watch, check) {
  const [row] = await watch`
    SELECT has_function_privilege('anon', 'public.draw_teams(uuid, jsonb)', 'EXECUTE') AS anon,
           has_function_privilege('authenticated', 'public.draw_teams(uuid, jsonb)', 'EXECUTE') AS auth,
           has_function_privilege('service_role', 'public.draw_teams(uuid, jsonb)', 'EXECUTE') AS service`;
  check(
    'no web role executes draw_teams; the service role does',
    !row.anon && !row.auth && row.service,
    JSON.stringify(row),
  );
}

/** Every case and the race; 12 checks. */
export async function drawTeamsCases({ databaseUrl, watch, check, event }) {
  await seed(watch, event);
  await twoTeams(watch, check);
  await noneOrAll(watch, check);
  await drawnRefusals(watch, check);
  await capAndKind(watch, check);
  await whoRunsIt(watch, check);
  const options = { max: 1, onnotice: () => {} };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await drawTeamsRace(conns, check, { tournament: RACE_TOURNAMENT, draw, drawn, people: PEOPLE });
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
