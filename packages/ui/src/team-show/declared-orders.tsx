'use client';

/**
 * The declared pair under the clock (slice 5; Call 18, rulings 1252, 1304): while the bout is
 * `scheduled` and the server holds both Orders (before its Start, and again after a reset until the
 * new Start, ruling 1306), a quiet "Declared orders", then one line per team in the columns'
 * order, "Lyon: Ben · Cara · Anna". Once the bout runs, the corners' "next" carries the Order. A
 * pair that lands after the Start shows there only.
 *
 * Named apart from the local `Order` of `lines.tsx` (the columns' order): here an Order is a
 * team's declared sequence (docs/HIERARCHY.md, Order).
 */
import * as React from 'react';
import { orderOf, type DeclaredPlace } from '@myclash/types/lineups';
import { onPisteLabel } from '../on-piste';
import type { DisplayMatch } from '../types/match-events';
import type { TeamShowBoard } from '../types/team-show-slot';
import { teamIdOf, type TvColor } from './bout';
import { QUIET, smallTintOf } from './ink';

type SideOrders = Record<TvColor, DeclaredPlace[]>;

/**
 * Each side's places, while the bout is `scheduled` (before its Start, and again after a reset,
 * ruling 1306). Each team is found by its id: the pair lists its teams by team id, never by
 * colour. Null without a pair, a pair not read, an API of before slice 5, or a pair that does not
 * hold both sides' teams (a re-fill since).
 */
export function declaredOrdersOn(match: DisplayMatch): SideOrders | null {
  if (match.status !== 'scheduled') return null;
  const placesOf = (color: TvColor) => {
    const teamId = teamIdOf(match, color);
    const order = teamId === null ? null : orderOf(match.orders, teamId);
    // `orderOf` answers the pair's own team, whose places carry the names.
    return order ? (order.places as DeclaredPlace[]) : null;
  };
  const red = placesOf('red');
  const blue = placesOf('blue');
  return red && blue ? { red, blue } : null;
}

/** A piece of a line that is never broken: cut with "…" only when longer than the line itself. */
const WHOLE = 'inline-block truncate align-top';

/**
 * The pair, in the columns' order: blue first on a mirrored screen. Each team's line keeps every
 * name whole and wraps at the separators onto as many lines as it needs (the controller's call
 * after the T12 shots: cut on one line, ordinary full names showed 3 of 5). A single name longer
 * than the line is still cut, with "…"; so is a team's name, which leaves room for its colon. The
 * running board's lines keep ruling 1304's one-line cut.
 *
 * Measured (fixups of T11, `t12-shots/wrap-*`): a 1080p board holds each team's six lines (its
 * name, then five of the longest names), with the Match history below. A screen under 1000 px
 * high does not: at 720p the history box left the screen. There each team keeps four lines, the
 * last one cut with "…".
 *
 * `orders` is `declaredOrdersOn(match)`, decided once by the caller (`CentreLines`).
 */
export function DeclaredOrdersLines({
  board,
  orders,
}: {
  board: TeamShowBoard;
  orders: SideOrders;
}) {
  const { match, mirror, names, t } = board;
  const columns: TvColor[] = mirror ? ['blue', 'red'] : ['red', 'blue'];
  return (
    <>
      <p
        data-testid="tv-orders-heading"
        className={`text-stage-label pt-2 font-bold uppercase tracking-widest ${QUIET}`}
      >
        {t('tv.orders')}
      </p>
      {columns.map((color) => (
        <p
          key={color}
          data-testid="tv-order"
          className="text-stage-club line-clamp-4 w-full min-w-0 text-center text-stage-foreground [@media(min-height:1000px)]:line-clamp-none"
        >
          <span
            className={`${WHOLE} max-w-[90%] font-bold`}
            style={{ color: smallTintOf(match, color) }}
          >
            {names[color]}
          </span>
          <span className="pe-[0.3em]">{t('tv.afterSide')}</span>
          {orders[color].map((place, at) => (
            // A line breaks only at the space after a separator: "Ben ·" stays in one piece.
            <React.Fragment key={place.position}>
              {at > 0 && ' '}
              <span data-testid="tv-order-name" className={`${WHOLE} max-w-full`}>
                {onPisteLabel(place, t)}
                {at < orders[color].length - 1 && ' ·'}
              </span>
            </React.Fragment>
          ))}
        </p>
      ))}
    </>
  );
}
