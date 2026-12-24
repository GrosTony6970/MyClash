import { asEventKind, countsTowardStats } from '@myclash/types';
import type {
  HeadToHeadCount,
  HeadToHeadLine,
  HeadToHeadResult,
  HeadToHeadShown,
} from '@myclash/types/head-to-head';
import { GIVEN_UP_REASONS } from '../matches/forfeit-end-reason';
import { deriveMatchOutcome } from './recent-matches';

/** A completed bout between the two, as the service reads it from `matches`. */
export interface BoutBetween {
  /** The side of A in this bout. */
  sideOfA: 'red' | 'blue';
  bout: {
    id: string;
    red_registration_id: string | null;
    blue_registration_id: string | null;
    winner_registration_id: string | null;
    red_score: number;
    blue_score: number;
    end_reason: string | null;
    started_at: string | null;
    scheduled_at: string | null;
    created_at: string;
  };
  tournament: {
    name: string;
    weapon: string | null;
    events: { name: string; slug: string; start_date: string; event_kind: string };
  };
}

/**
 * Head-to-head, the one rule: each bout between A and B as a line, newest first, and what counts.
 *
 * - Fought (ruling 1740): every bout but a forfeit given before the start. The score cannot say it,
 *   a forfeit writes one by a rule; only the clock's Start writes `started_at`. A result typed from
 *   paper has no start and no forfeit: it was fought. Two bouts are read wrong, and
 *   nothing on their row can say it: one scored on a pad with no network and given as a forfeit at
 *   the desk before the pad's Start arrives (that Start is refused, `late-press.ts`); and a forfeit
 *   whose bout is then completed again by `PATCH matches/:id/status`, which no screen calls and
 *   which clears the reason.
 * - Counted (ruling 1741): fought, in an Event that feeds the statistics, so never a CLUB one.
 * - The result is `deriveMatchOutcome`'s, asked for each side: one side's loss is not the other's
 *   win, both lose at the doubles limit.
 */
export function headToHeadOf(
  bouts: readonly BoutBetween[],
): Pick<HeadToHeadShown, 'count' | 'lines'> {
  const lines = [...bouts].sort(newestFirst).map(lineOf);
  const counted = lines.filter((line) => line.fought && !line.club);
  const won = (result: HeadToHeadResult) => counted.filter((line) => line.result === result).length;
  const count: HeadToHeadCount = {
    meetings: counted.length,
    winsA: won('a'),
    winsB: won('b'),
    draws: won('draw'),
    doubleLosses: won('double_loss'),
  };
  return { count, lines };
}

function lineOf({ sideOfA, bout, tournament }: BoutBetween): HeadToHeadLine {
  const event = tournament.events;
  const fought = bout.started_at !== null || !GIVEN_UP_REASONS.includes(bout.end_reason ?? '');
  const [scoreA, scoreB] =
    sideOfA === 'red' ? [bout.red_score, bout.blue_score] : [bout.blue_score, bout.red_score];
  return {
    matchId: bout.id,
    eventSlug: event.slug,
    eventName: event.name,
    eventDate: event.start_date,
    tournamentName: tournament.name,
    weapon: tournament.weapon,
    fought,
    club: !countsTowardStats(asEventKind(event.event_kind)),
    scoreA: fought ? scoreA : null,
    scoreB: fought ? scoreB : null,
    result: resultOf(sideOfA, bout),
  };
}

function resultOf(sideOfA: 'red' | 'blue', bout: BoutBetween['bout']): HeadToHeadResult {
  const sides = {
    winnerSideId: bout.winner_registration_id,
    redSideId: bout.red_registration_id,
    blueSideId: bout.blue_registration_id,
    endReason: bout.end_reason,
  };
  const a = deriveMatchOutcome(sides, sideOfA);
  const b = deriveMatchOutcome(sides, sideOfA === 'red' ? 'blue' : 'red');
  if (a === 'win') return 'a';
  if (b === 'win') return 'b';
  return a === 'loss' ? 'double_loss' : 'draw';
}

/** By the Event's day, then by the moment of the bout: its start, else its plan, else its making. */
function newestFirst(one: BoutBetween, other: BoutBetween): number {
  const day = (between: BoutBetween) => between.tournament.events.start_date;
  return day(other).localeCompare(day(one)) || momentOf(other.bout) - momentOf(one.bout);
}

const momentOf = (bout: BoutBetween['bout']): number =>
  Date.parse(bout.started_at ?? bout.scheduled_at ?? bout.created_at);
