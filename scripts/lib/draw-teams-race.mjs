/**
 * The race of Team draw (migration 0326, "THE RACES"), for `draw-teams-probe.mjs`: two draws of one
 * Tournament at once, on two connections, on rows the probe's seed COMMITS. The Tournament holds one
 * team and is capped at two. The overlap is made certain as `team-kind-race.mjs`'s `race` makes it:
 * A holds its transaction open until B is seen waiting on it.
 *
 * A draws one team and holds the Tournament row. B draws another (other people, another name): it
 * waits on that row, then counts A's team and is refused `team_draw_full`. The Tournament ends with
 * two teams. The committed team stays, and goes with the seed's Event by the club delete.
 */
import { race } from './team-kind-race.mjs';

/** 2 checks. `ctx`: the Tournament, the probe's `draw` and `drawn`, and six Persons. */
export async function drawTeamsRace(conns, check, { tournament, draw, drawn, people }) {
  const [anna, ben, cleo, dan, eve, fay] = people;
  const { b, waited } = await race(
    conns,
    (tx) => draw(tx, tournament, [drawn('Race A', 1, [anna, ben, cleo])]),
    (sp) => draw(sp, tournament, [drawn('Race B', 1, [dan, eve, fay])]),
  );
  check('a second draw of one Tournament waits on the first', waited, 'not blocked');
  const [{ n }] = await conns.watch`
    SELECT count(*)::int AS n FROM teams WHERE tournament_id = ${tournament}`;
  check(
    'two draws at once under a cap of one more team: one commits, the other is refused team_draw_full',
    b.code === '23514' && b.refused?.startsWith('team_draw_full:') === true && n === 2,
    `${JSON.stringify(b)}; ${n} teams`,
  );
}
