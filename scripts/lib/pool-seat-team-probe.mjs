/**
 * Reserves, "move up" and levels for team Tournaments (migration 0328, slice 6 part 2, rulings 1427,
 * 1430). Run by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The story: Lyon's relay. Round 2 is drawn, team Ann v team Ben in Pool 5, on Piste 1 at 13:30 with
 * a referee; teams Cleo and Dan did not go on (`drawWorld`, `kind: 'team'`). Rolled back, each case:
 *   - Ann is taken out and MyClash forfeits her bout: Cleo takes her seat and a new bout on the same
 *     piste, time and referee; seats and sides hold teams, never a Registration;
 *   - an out team, a seated team, or a Registration as the reserve: `taken`; a team with no seat:
 *     `gone`;
 *   - Ann's bout started, a forfeit of hers recorded by hand, the round over: the refusals;
 *   - round 2 with levels, Pool 5 Upper (Ann v Ben), Pool 6 Lower (Cleo v Dan), team Eve at home:
 *     Ann leaves, Cleo moves up, Eve takes Cleo's seat; Ben named: `not_tiers`; Cleo's bout started:
 *     `up_started`;
 *   - a team round drawn with an Upper and a Lower Pool keeps each Pool's level.
 * Then on committed rows: a pad's Start of Ann's bout not committed yet: Replace waits, then reads
 * `started`. The individual cases are `pool-seat-reserve-probe.mjs` and `pool-move-up-probe.mjs`.
 */
import postgres from 'postgres';

import { rolledBack, said } from './lineup-write-kit.mjs';
import { drawWorld, planOf } from './pool-round-draw-world.mjs';
import { race } from './team-kind-race.mjs';

const BALANCED = { how: 'balanced' };

const draw = async (q, w, writes) => {
  const [{ out }] = await q`SELECT public.write_pool_round(${w.r2}, ${null}, 0, ${w.copy},
                                        ${q.json(writes)}, ${q.json(BALANCED)}) AS out`;
  if (out !== 'done') throw new Error(`the draw answered ${out}`);
};

/** Round 2 drawn: Ann (red) v Ben (blue) in Pool 5; Pool 9 still fighting, so no round ends. */
async function teamWorld(q, event, slug) {
  const w = await drawWorld(q, event, slug, { kind: 'team' });
  await draw(q, w, await planOf(q, w, [w.reg.ann, w.reg.ben]));
  const [{ open }] = await q`INSERT INTO pools (phase_id, name, sort_order)
                             VALUES (${w.r2}, 'Pool 9', 90) RETURNING id AS open`;
  const [{ openBout }] = await q`INSERT INTO matches (phase_id, match_rules_id, pool_id, status)
                                 VALUES (${w.r2}, ${w.copy}, ${open}, 'scheduled')
                                 RETURNING id AS "openBout"`;
  return { ...w, open, openBout };
}

const replace = async (q, w, out, into) =>
  (await q`SELECT public.replace_pool_seat(${w.r2}, ${out}, ${into}, ${w.copy}) AS out`)[0].out;

const refusalOf = async (q, w, out) =>
  (await q`SELECT public.pool_seat_replace_refusal(${w.r2}, ${out}) AS out`)[0].out;

/** Team `who` out, its bout completed by a forfeit MyClash made (or one recorded by hand). */
async function forfeitedFor(q, w, who, winner, { auto = true } = {}) {
  await q`UPDATE teams SET out_status = 'withdrawn', out_since = now() WHERE id = ${who}`;
  await q`UPDATE matches SET status = 'completed', winner_team_id = ${winner} WHERE id = ${w.bout}`;
  await q`INSERT INTO match_forfeits (match_id, tournament_id, forfeiting_team_id, winner_team_id,
                                      reason, score_policy, auto_created)
          VALUES (${w.bout}, ${w.id}, ${who}, ${winner}, 'voluntary', 'fixed_loss', ${auto})`;
}

/** Round 2 but Pool 9: its seats (team and Registration of each) and bouts, both kinds of side. */
async function roundOf(q, w) {
  const seats = await q`SELECT p.name AS pool, pm.team_id AS team, pm.registration_id AS reg
                          FROM pool_members pm JOIN pools p ON p.id = pm.pool_id
                         WHERE p.phase_id = ${w.r2} ORDER BY p.name, pm.seed`;
  const bouts = await q`SELECT m.id, p.name AS pool, m.red_team_id AS red, m.blue_team_id AS blue,
                   m.red_registration_id AS red_reg, m.blue_registration_id AS blue_reg, m.status,
                   m.lice_id AS lice, m.scheduled_at AS at,
                   (SELECT count(*)::int FROM referee_assignments ra WHERE ra.match_id = m.id) AS duties
              FROM matches m JOIN pools p ON p.id = m.pool_id
             WHERE m.phase_id = ${w.r2} AND p.name <> 'Pool 9' ORDER BY p.name`;
  const [{ forfeits }] = await q`SELECT count(*)::int AS forfeits FROM match_forfeits f
                                   JOIN matches m ON m.id = f.match_id WHERE m.phase_id = ${w.r2}`;
  return { seats, bouts, forfeits };
}

/** A seat or bout list by team name: `Pool 5:cleo`. */
const named = (w, rows) => {
  const name = new Map(Object.entries(w.reg).map(([k, v]) => [v, k]));
  return rows.map((row) => `${row.pool}:${name.get(row.team) ?? row.team}`).sort();
};
const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);
/** A team's slug takes no underscore (`teams_slug_shape`). */
const slugOf = (answer) => answer.replaceAll('_', '-');

/** The replace. Three checks. */
async function replaced({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await teamWorld(tx, event, 'team-reserve-done');
    await forfeitedFor(tx, w, w.reg.ann, w.reg.ben);
    const refusal = await refusalOf(tx, w, w.reg.ann);
    const answer = await replace(tx, w, w.reg.ann, w.reg.cleo);
    return { refusal, answer, round: await roundOf(tx, w), w };
  });
  const v = result.value;
  check(
    'team Ann out, her bout forfeited by MyClash: no refusal, and team Cleo takes her seat',
    v?.refusal === null &&
      v.answer === 'done' &&
      same(named(v.w, v.round.seats), ['Pool 5:ben', 'Pool 5:cleo']) &&
      v.round.seats.every((seat) => seat.reg === null),
    said(result),
  );
  const [bout] = v?.round.bouts ?? [];
  check(
    "Cleo's bout is new, names two teams and no Registration, on Ann's piste, time and referee",
    v?.round.bouts.length === 1 &&
      bout.id !== v.w.bout &&
      bout.red === v.w.reg.cleo &&
      bout.blue === v.w.reg.ben &&
      bout.red_reg === null &&
      bout.blue_reg === null &&
      bout.lice === v.w.lice &&
      bout.at !== null &&
      bout.duties === 1 &&
      bout.status === 'scheduled',
    said(result),
  );
  check(
    "no forfeit of Ann's is left on the round: it went with her bout",
    v?.round.forfeits === 0,
    said(result),
  );
}

/** A Registration of another (individual) Tournament of the Event. */
async function strayRegistration(q, event, slug) {
  const [{ id }] = await q`INSERT INTO tournaments (event_id, slug, name, status)
                           VALUES (${event}, ${slug}, ${slug}, 'draft') RETURNING id`;
  const [{ person }] = await q`INSERT INTO persons (event_id, given_name, family_name)
                               VALUES (${event}, 'stray', ${slug}) RETURNING id AS person`;
  const [{ reg }] = await q`INSERT INTO registrations (tournament_id, person_id)
                            VALUES (${id}, ${person}) RETURNING id AS reg`;
  return reg;
}

/** Each wrong reserve or leaver, and the round unchanged. Four checks. */
async function wrongSeats({ watch, check, event }) {
  const cases = [
    [
      'an out team (Cleo) as the reserve',
      'taken',
      async (tx, w) => {
        await tx`UPDATE teams SET out_status = 'withdrawn', out_since = now() WHERE id = ${w.reg.cleo}`;
        return [w.reg.ann, w.reg.cleo];
      },
    ],
    ['a seated team (Ben) as the reserve', 'taken', async (tx, w) => [w.reg.ann, w.reg.ben]],
    [
      'a Registration as the reserve of a team Tournament',
      'taken',
      async (tx, w) => [w.reg.ann, await strayRegistration(tx, event, 'team-reserve-stray')],
    ],
    [
      'a team with no seat in the round (Dan) leaving',
      'gone',
      async (tx, w) => [w.reg.dan, w.reg.cleo],
    ],
  ];
  for (const [what, wanted, who] of cases) {
    const result = await rolledBack(watch, async (tx) => {
      const w = await teamWorld(tx, event, `team-reserve-${wanted}`);
      const [out, into] = await who(tx, w);
      const before = await roundOf(tx, w);
      const answer = await replace(tx, w, out, into);
      return { answer, unchanged: same(await roundOf(tx, w), before) };
    });
    const v = result.value;
    check(
      `${what}: ${wanted}, and nothing written`,
      v?.answer === wanted && v.unchanged,
      said(result),
    );
  }
}

/** Each refusal, read and written alike, nothing written. Three checks. */
async function refusals({ watch, check, event }) {
  const cases = [
    [
      "a bout of team Ann's with a started_at",
      'started',
      (tx, w) => tx`UPDATE matches SET started_at = now() WHERE id = ${w.bout}`,
    ],
    [
      "a forfeit of team Ann's recorded by hand",
      'forfeit_recorded',
      (tx, w) => forfeitedFor(tx, w, w.reg.ann, w.reg.ben, { auto: false }),
    ],
    [
      "every bout of the round ended, Ann's by a forfeit MyClash made",
      'round_over',
      async (tx, w) => {
        await forfeitedFor(tx, w, w.reg.ann, w.reg.ben);
        await tx`UPDATE matches SET status = 'completed' WHERE id = ${w.openBout}`;
      },
    ],
  ];
  for (const [what, wanted, state] of cases) {
    const result = await rolledBack(watch, async (tx) => {
      const w = await teamWorld(tx, event, `team-reserve-${slugOf(wanted)}`);
      await state(tx, w);
      const before = await roundOf(tx, w);
      const refusal = await refusalOf(tx, w, w.reg.ann);
      const answer = await replace(tx, w, w.reg.ann, w.reg.cleo);
      return { refusal, answer, unchanged: same(await roundOf(tx, w), before) };
    });
    const v = result.value;
    check(
      `${what}: ${wanted}, read and written alike, and nothing written`,
      v?.refusal === wanted && v.answer === wanted && v.unchanged,
      said(result),
    );
  }
}

/** Round 2 with levels: Pool 5 Upper (Ann v Ben), Pool 6 Lower (Cleo v Dan); team Eve at home. */
async function moveUpWorld(q, event, slug) {
  const w = await drawWorld(q, event, slug, { kind: 'team', round2Pools: 2 });
  await draw(q, w, await planOf(q, w, [w.reg.ann, w.reg.ben]));
  await q`UPDATE pools SET tier = 'upper' WHERE phase_id = ${w.r2} AND name = 'Pool 5'`;
  const [{ pool6 }] =
    await q`UPDATE pools SET tier = 'lower' WHERE phase_id = ${w.r2} AND name = 'Pool 6'
                              RETURNING id AS pool6`;
  await q`INSERT INTO pool_members (pool_id, team_id, seed)
          VALUES (${pool6}, ${w.reg.cleo}, 1), (${pool6}, ${w.reg.dan}, 2)`;
  const [{ lowerBout }] = await q`UPDATE matches SET red_team_id = ${w.reg.cleo},
                                                     blue_team_id = ${w.reg.dan}
                                   WHERE pool_id = ${pool6} RETURNING id AS "lowerBout"`;
  const [{ eve }] = await q`INSERT INTO teams (tournament_id, name, slug, size)
                            VALUES (${w.id}, 'eve', ${`${slug}-eve`}, 3) RETURNING id AS eve`;
  return { ...w, reg: { ...w.reg, eve }, pool6, lowerBout };
}

const moveUp = async (q, w, out, up, into) =>
  (await q`SELECT public.move_up_pool_seat(${w.r2}, ${out}, ${up}, ${into}, ${w.copy}) AS out`)[0]
    .out;

const BEFORE = ['Pool 5:ann', 'Pool 5:ben', 'Pool 6:cleo', 'Pool 6:dan'];

/** The move-up. Two checks. */
async function movedUp({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await moveUpWorld(tx, event, 'team-move-up-done');
    const answer = await moveUp(tx, w, w.reg.ann, w.reg.cleo, w.reg.eve);
    return { answer, round: await roundOf(tx, w), w };
  });
  const v = result.value;
  check(
    "team Ann leaves Upper: team Cleo moves up into her seat, team Eve takes Cleo's Lower seat",
    v?.answer === 'done' &&
      same(named(v.w, v.round.seats), ['Pool 5:ben', 'Pool 5:cleo', 'Pool 6:dan', 'Pool 6:eve']) &&
      v.round.seats.every((seat) => seat.reg === null),
    said(result),
  );
  const [upper, lower] = v?.round.bouts ?? [];
  check(
    'each moved team gets a new bout naming two teams: Cleo v Ben, Eve v Dan',
    upper?.red === v.w.reg.cleo &&
      upper.blue === v.w.reg.ben &&
      upper.id !== v.w.bout &&
      lower?.red === v.w.reg.eve &&
      lower.blue === v.w.reg.dan &&
      lower.id !== v.w.lowerBout &&
      [upper, lower].every((bout) => bout.red_reg === null && bout.blue_reg === null),
    said(result),
  );
}

/** The move-up's two refusals, each writing nothing. Two checks. */
async function moveUpRefused({ watch, check, event }) {
  const cases = [
    ['team Ben, Upper, named to move up', 'not_tiers', async () => {}, (w) => w.reg.ben],
    [
      "team Cleo's Lower bout started",
      'up_started',
      (tx, w) =>
        tx`UPDATE matches SET status = 'running', started_at = now() WHERE id = ${w.lowerBout}`,
      (w) => w.reg.cleo,
    ],
  ];
  for (const [what, wanted, before, up] of cases) {
    const refused = await rolledBack(watch, async (tx) => {
      const w = await moveUpWorld(tx, event, `team-move-up-${slugOf(wanted)}`);
      await before(tx, w);
      const answer = await moveUp(tx, w, w.reg.ann, up(w), w.reg.eve);
      return { answer, seats: named(w, (await roundOf(tx, w)).seats) };
    });
    const r = refused.value;
    check(
      `${what}: ${wanted}, and nothing written`,
      r?.answer === wanted && same(r.seats, BEFORE),
      said(refused),
    );
  }
}

/** A team round drawn into an Upper and a Lower Pool keeps each Pool's level. One check. */
async function levels({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'team-levels', { kind: 'team', round2Pools: 2 });
    const writes = await planOf(tx, w, [w.reg.ann, w.reg.ben]);
    writes.pools[0].tier = 'upper';
    writes.pools[1].tier = 'lower';
    writes.pools[1].members = [w.reg.cleo, w.reg.dan];
    writes.pools[1].bouts[0] = { ...writes.pools[1].bouts[0], red: w.reg.cleo, blue: w.reg.dan };
    await draw(tx, w, writes);
    const seats = await tx`SELECT p.name AS pool, p.tier, pm.team_id AS team,
                                  pm.registration_id AS reg
                             FROM pool_members pm JOIN pools p ON p.id = pm.pool_id
                            WHERE p.phase_id = ${w.r2} ORDER BY p.name, pm.seed`;
    return { seats, w };
  });
  const v = result.value;
  check(
    'a team round with levels seats teams in an Upper and a Lower Pool, each Pool keeps its level',
    same(
      v?.seats.map((seat) => `${seat.pool}:${seat.tier}`),
      ['Pool 5:upper', 'Pool 5:upper', 'Pool 6:lower', 'Pool 6:lower'],
    ) &&
      same(named(v.w, v.seats), ['Pool 5:ann', 'Pool 5:ben', 'Pool 6:cleo', 'Pool 6:dan']) &&
      v.seats.every((seat) => seat.reg === null),
    said(result),
  );
}

/** Committed: a pad's Start of Ann's bout not committed yet. Two checks. */
async function racedStart({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    const w = await teamWorld(watch, event, 'team-reserve-race-start');
    const { b, waited } = await race(
      conns,
      (tx) => tx`UPDATE matches SET status = 'running', started_at = now() WHERE id = ${w.bout}`,
      (sp) => replace(sp, w, w.reg.ann, w.reg.cleo),
    );
    check(
      "a pad's Start of team Ann's bout not committed yet: Replace waits on it",
      waited,
      'not blocked',
    );
    check(
      "a pad's Start of team Ann's bout not committed yet: then reads started",
      b?.value === 'started',
      JSON.stringify(b),
    );
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function poolSeatTeamCases(conns) {
  await replaced(conns);
  await wrongSeats(conns);
  await refusals(conns);
  await movedUp(conns);
  await moveUpRefused(conns);
  await levels(conns);
  await racedStart(conns);
}
