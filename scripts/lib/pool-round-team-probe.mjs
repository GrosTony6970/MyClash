/**
 * Pool rounds for team Tournaments (migration 0327, slice 6 part 1, rulings 1427, 1430, 1432). Run
 * by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay, each case rolled back.
 *
 * The story: Lyon's relay of four teams plays two or three pool rounds. Round 1's one bout (Ann's
 * team v Ben's) is over; round 2 is prepared, Pool 5, one bout on Piste 1 at 13:30 with a referee
 * (`drawWorld`, `kind: 'team'`).
 *   - a team Tournament of two or three rounds is saved; a Swiss start and double elimination are
 *     still refused (`tournaments_team_format`);
 *   - the first draw seats teams and names the bout in place: a Pool seat holds a team and no
 *     Registration, the bout names two teams and no Registration, its piste, time and referee stay;
 *   - a fought team bout drawn again with its count is replaced, never renamed: a new id on the old
 *     piste, time and referee, the new team in it.
 * The individual draw is `pool-round-draw-names-probe.mjs`, unchanged.
 */
import { rolledBack } from './lineup-write-kit.mjs';
import { drawWorld, planOf } from './pool-round-draw-world.mjs';

const DRAW = { how: 'balanced' };
const TWO = { poolRounds: 2, cuts: [{ goOn: 4, by: 'overall' }], ranking: 'last-round' };

const draw = async (q, w, writes, seen = null, discard = 0) =>
  (
    await q`SELECT public.write_pool_round(${w.r2}, ${seen}, ${discard}, ${w.copy},
                                           ${q.json(writes)}, ${q.json(DRAW)}) AS out`
  )[0].out;

/** Round 2's bouts: id, both kinds of each side, piste, time, and the duties on each. */
const bouts = (q, w) =>
  q`SELECT m.id, m.red_team_id AS red, m.blue_team_id AS blue,
           m.red_registration_id AS red_reg, m.blue_registration_id AS blue_reg,
           m.lice_id AS lice, m.scheduled_at AS at,
           (SELECT count(*)::int FROM referee_assignments ra WHERE ra.match_id = m.id) AS duties
      FROM matches m WHERE m.phase_id = ${w.r2} ORDER BY m.match_number_label`;

/** Round 2's seats: the team and the Registration of each. */
const seats = (q, w) =>
  q`SELECT pm.team_id AS team, pm.registration_id AS reg
      FROM pool_members pm JOIN pools p ON p.id = pm.pool_id
     WHERE p.phase_id = ${w.r2} ORDER BY pm.seed`;

async function formats({ watch, check, event }) {
  const save = (slug, format) =>
    rolledBack(watch, async (tx) => {
      await tx`INSERT INTO tournaments (event_id, slug, name, status, entrant_kind, format_json)
               VALUES (${event}, ${slug}, ${slug}, 'draft', 'team', ${tx.json(format)})`;
      return 'saved';
    });
  const two = await save('team-rounds-two', TWO);
  check(
    'a team Tournament of two pool rounds is saved',
    two.value === 'saved',
    two.error?.message ?? '',
  );
  const refusedBy = (result) => result.error?.constraint_name ?? result.error?.message ?? 'saved';
  const swiss = await save('team-rounds-swiss', {
    start: 'swiss',
    poolRounds: 1,
    cuts: [],
    ranking: 'last-round',
    ending: 'single_elim',
  });
  check(
    'a team Tournament with a Swiss start is still refused',
    refusedBy(swiss) === 'tournaments_team_format',
    refusedBy(swiss),
  );
  const double = await save('team-rounds-double', {
    start: 'pools',
    poolRounds: 1,
    cuts: [],
    ranking: 'last-round',
    ending: 'double_elim',
  });
  check(
    'a team Tournament with double elimination is still refused',
    refusedBy(double) === 'tournaments_team_format',
    refusedBy(double),
  );
}

async function firstDraw({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'team-draw-first', { kind: 'team' });
    const answer = await draw(tx, w, await planOf(tx, w, [w.reg.ann, w.reg.ben]));
    return { answer, bouts: await bouts(tx, w), seats: await seats(tx, w), w };
  });
  const v = result.value;
  check(
    'a team round 2 seats teams, never a Registration',
    v?.answer === 'done' &&
      v.seats.length === 2 &&
      v.seats[0].team === v.w.reg.ann &&
      v.seats[1].team === v.w.reg.ben &&
      v.seats.every((seat) => seat.reg === null),
    JSON.stringify(v?.seats ?? result.error?.message),
  );
  const [bout] = v?.bouts ?? [];
  check(
    'its prepared bout names two teams in place, no Registration: piste, time and referee stay',
    bout !== undefined &&
      bout.id === v.w.bout &&
      bout.red === v.w.reg.ann &&
      bout.blue === v.w.reg.ben &&
      bout.red_reg === null &&
      bout.blue_reg === null &&
      bout.lice === v.w.lice &&
      bout.duties === 1,
    JSON.stringify(v?.bouts ?? result.error?.message),
  );
}

async function drawnAgain({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'team-draw-again', { kind: 'team' });
    await draw(tx, w, await planOf(tx, w, [w.reg.ann, w.reg.ben]));
    await tx`UPDATE matches SET status = 'running' WHERE id = ${w.bout}`;
    const [{ seen }] = await tx`SELECT drawn_at::text AS seen FROM phases WHERE id = ${w.r2}`;
    const answer = await draw(tx, w, await planOf(tx, w, [w.reg.ann, w.reg.cleo]), seen, 1);
    return { answer, bouts: await bouts(tx, w), w };
  });
  const v = result.value;
  const [fresh] = v?.bouts ?? [];
  check(
    'a fought team bout drawn again is replaced, never renamed: a new id, the old piste and referee',
    v?.answer === 'done' &&
      v.bouts.length === 1 &&
      fresh.id !== v.w.bout &&
      fresh.lice === v.w.lice &&
      fresh.duties === 1 &&
      fresh.blue === v.w.reg.cleo &&
      fresh.blue_reg === null,
    JSON.stringify(v?.bouts ?? result.error?.message),
  );
}

export async function poolRoundTeamCases(conns) {
  await formats(conns);
  await firstDraw(conns);
  await drawnAgain(conns);
}
