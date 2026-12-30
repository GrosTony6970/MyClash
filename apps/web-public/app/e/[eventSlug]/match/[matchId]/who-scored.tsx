'use client';

import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import type { BoutScorers } from '@myclash/types/public-team';
import { getPublicApiUrl } from '@/lib/api-url';
import { WhoScoredTable } from '../../_components/WhoScoredTable';
import { DuelList } from './duel-list';
import type { MatchRow } from './match-row';
import {
  endedOnTheForfeitsBoard,
  readTeamScorers,
  scorersBoard,
  type LiveSheet,
} from './who-scored-read';

/**
 * "Who scored", under the line of a team bout and its buttons (ruling 1983): one table per team (rulings 1250, 1299; slice 4
 * plan, A8). Drawn only on a completed bout between two teams. A bout ended by forfeit after hits
 * adds one muted line when its board is the forfeit's, not the hits' (ruling 1302). A series of
 * duels lists its duels above the tables (`DuelList`, slice 6 call 35).
 *
 * The server page hands down its read of a bout completed when the page was drawn. Then the part
 * reads `team-scorers` once each time the board of a completed bout changes (`scorersBoard`): when
 * the bout turns completed, and after a void on a completed bout, in its last round or in an
 * earlier closed one (its snapshot moves; review pass 2, MINOR 9; review A8, I1), or in a round
 * the doubles limit wiped (the live sheet's counts move). Any other change of the bout reads
 * nothing. A bout reopened into play shows no table until it is completed again, and then it is
 * read again.
 *
 * The race: two reads in flight (a void lands while the completion's read is out) — only the
 * answer for the board the page shows now is kept, so the server's latest answer wins. A bout
 * completed again on the very board it was reopened from shows that board's last answer until
 * the new read lands. A failed read shows no table (logged by `readTeamScorers`).
 */
export function WhoScored({
  matchId,
  match,
  live,
  initial,
  redName,
  blueName,
}: {
  matchId: string;
  match: MatchRow;
  /** What the sheet holds now (`liveSheet`): part of the board's key. */
  live: LiveSheet;
  /** The server page's read; null when the bout was not completed then, or the read failed. */
  initial: BoutScorers | null;
  redName: string;
  blueName: string;
}) {
  const { t } = useI18n();
  const answer = useScorersOf(matchId, scorersBoard(match, live), initial);
  const tables = answer ? sideTables(answer, redName, blueName) : [];
  // A series of duels lists its duels, also when no team has names (and so no table).
  const duels = answer?.duels ?? [];
  if (!answer || (tables.length === 0 && duels.length === 0)) return null;

  return (
    <section className="mb-4 rounded-xl border border-border bg-surface p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-muted uppercase">
        {t('publicApp.team.whoScored.title')}
      </h2>
      {duels.length > 0 && <DuelList duels={duels} redName={redName} blueName={blueName} t={t} />}
      <div className="flex flex-col gap-6">
        {tables.map(({ side, name, team, rounds }) => (
          <WhoScoredTable
            key={side}
            caption={name}
            rows={team.rows}
            fromCards={sumOf(team.fromCards)}
            fromCorrections={sumOf(team.fromCorrections)}
            top={team.top}
            rounds={rounds}
            t={t}
          />
        ))}
      </div>
      {endedOnTheForfeitsBoard(match.endReason, answer) && (
        <p className="mt-4 text-sm text-muted">{t('publicApp.team.whoScored.forfeitBoard')}</p>
      )}
    </section>
  );
}

const sumOf = (entries: readonly { points: number }[]) =>
  entries.reduce((sum, entry) => sum + entry.points, 0);

/**
 * The answer for `board`, read once per board (`scorersBoard`); null while there is no board, while
 * its read is out, or when it failed. The server asked for the board the page was drawn with.
 */
function useScorersOf(
  matchId: string,
  board: string | null,
  initial: BoutScorers | null,
): BoutScorers | null {
  // The board last asked for; reset while there is none, so a bout completed again is read again.
  const asked = useRef(board);
  const [shown, setShown] = useState({ board, answer: initial });

  useEffect(() => {
    if (board === null) {
      asked.current = null;
      return;
    }
    if (asked.current === board) return;
    asked.current = board;
    void readTeamScorers(getPublicApiUrl(), matchId).then((answer) => {
      if (asked.current === board) setShown({ board, answer });
    });
  }, [board, matchId]);

  return board !== null && shown.board === board ? shown.answer : null;
}

/**
 * The tables to draw, red's first, each with the rounds its team won first. A team with no names
 * has none (ruling 723); nor has a bout with no hit at all, as one won by forfeit (call 15).
 */
function sideTables(answer: BoutScorers, redName: string, blueName: string) {
  const { red, blue } = answer.roundsWon;
  return [
    { side: 'red', name: redName, team: answer.red, won: { own: red, other: blue } },
    { side: 'blue', name: blueName, team: answer.blue, won: { own: blue, other: red } },
  ].flatMap(({ side, name, team, won }) => {
    if (!team?.rows.length) return [];
    const { fromCards: cards, fromCorrections: corrections } = team;
    return [{ side, name, team, rounds: { boards: answer.rounds, cards, corrections, won } }];
  });
}
