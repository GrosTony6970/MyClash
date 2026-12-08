/**
 * The duel strip under the clock (slice 6 plan, calls 23 and 33; ruling 1304): the last three
 * finished duels of a series, one line each, oldest first: "1 Anna 5–2 Xavier". The duels before
 * them are in the pill's tally: ten duels and an extra one would not fit a 1080p screen. Read from
 * the payload's closed rounds and line-up rows by the owners "who scored" lists with
 * (`closedDuelsOf`, `duelListOf`): nothing is kept between two reads.
 */
import * as React from 'react';
import { closedDuelsOf, duelListOf, type DuelTeam } from '@myclash/types/duels';
import type { BoutDuel, DuelSide } from '@myclash/types/public-team';
import { onPisteLabel } from '../on-piste';
import { tvPlanOf } from '../tv-plan';
import type { DisplayMatch } from '../types/match-events';
import type { Translator } from '../types/translator';
import { teamIdOf, teamOf, type TvBout, type TvColor } from './bout';
import { QUIET, smallTintOf } from './ink';
import { lineupRowsOf } from './survivor';

/** The lines the strip shows (call 33). */
const SHOWN = 3;

/**
 * The last three closed duels of a series of duels; none on any other bout, and none from an API
 * that sends no closed rounds.
 */
export function stripDuelsOf(bout: TvBout): BoutDuel[] {
  const plan = tvPlanOf(bout);
  if (!plan.duels) return [];
  const side = (color: TvColor): DuelTeam => {
    const team = teamOf(bout, color);
    const id = teamIdOf(bout, color);
    return team && id ? { id, size: team.size } : null;
  };
  const teams = { red: side('red'), blue: side('blue') };
  return duelListOf(closedDuelsOf(bout.roundsJson), lineupRowsOf(bout), teams, plan).slice(-SHOWN);
}

/** A side's Fighter in a duel: the name, "Fighter 2" on a seat with no name; "—" with no number. */
function fighterOf(side: DuelSide | null, t: Translator): string {
  if (side === null || side.position === null) return '—';
  return onPisteLabel({ ...side, position: side.position, teamSlotId: null }, t);
}

/** Each closed duel on its line, the columns in the board's order (`order`). */
export function DuelStrip({
  duels,
  match,
  order,
  t,
}: {
  duels: BoutDuel[];
  match: DisplayMatch;
  order: readonly [TvColor, TvColor];
  t: Translator;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-1">
      {duels.map((duel) => (
        <DuelLine key={duel.duel} duel={duel} match={match} order={order} t={t} />
      ))}
    </div>
  );
}

/**
 * "1 Anna 5–2 Xavier": the duel's number (the words of the extra one), each name cut on its own in
 * its side's small tint, the score whole; "lost" beside the side that lost it by "Duel lost".
 */
function DuelLine({
  duel,
  match,
  order,
  t,
}: {
  duel: BoutDuel;
  match: DisplayMatch;
  order: readonly [TvColor, TvColor];
  t: Translator;
}) {
  const [left, right] = order;
  const score = { red: duel.redScore, blue: duel.blueScore };
  const lost = (color: TvColor) =>
    (duel.lost === color || duel.lost === 'both') && (
      <span className={`shrink-0 ${QUIET}`}>{t('tv.duelLost')}</span>
    );
  const name = (color: TvColor) => (
    <span className="min-w-0 truncate" style={{ color: smallTintOf(match, color) }}>
      {fighterOf(duel[color], t)}
    </span>
  );
  return (
    <p
      data-testid="tv-duel"
      className="text-stage-club flex w-full min-w-0 items-baseline justify-center gap-2 font-bold"
    >
      <span className={`shrink-0 tabular-nums ${QUIET}`}>
        {duel.extra ? t('scoring.rounds.extraDuel') : duel.duel}
      </span>
      {name(left)}
      {lost(left)}
      <span className="shrink-0 tabular-nums text-stage-foreground">
        {score[left]}–{score[right]}
      </span>
      {lost(right)}
      {name(right)}
    </p>
  );
}
