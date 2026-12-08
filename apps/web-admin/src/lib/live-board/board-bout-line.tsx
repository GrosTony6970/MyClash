import { DuelPill, TeamChip } from '@myclash/ui';
import type { Translator } from '@myclash/next-i18n/client';
import { liveBoardOf } from '@myclash/types/screen-board';
import type { BoardMatch } from './types';

/**
 * A piste's bout in one line: each side's name, with a team's chip before it, and the score
 * between. The live board row, its phone card and the wall are tight surfaces: a name and its
 * chip, no logo (call 6). A Fighter's side has no colour, so it shows no chip and no space.
 *
 * A live surface (slice 6 plan, call 44): a running duel bout shows its open duel's points and,
 * after the names, the duel pill "Duel 2 of 3 · 1–0"; a finished one its duels won.
 *
 * `dark` is the wall's: the projector stage is near-black, and a black team's chip needs the
 * stage's edge to show.
 */
export function BoardBoutLine({
  match,
  t,
  dark = false,
}: {
  match: BoardMatch;
  t: Translator;
  dark?: boolean;
}) {
  const board = liveBoardOf(match);
  return (
    <>
      <TeamChip colour={match.redColour} dark={dark} />
      {`${match.redFighterName ?? '—'} ${board.red}–${board.blue} `}
      <TeamChip colour={match.blueColour} dark={dark} />
      {match.blueFighterName ?? '—'}
      {board.pill && (
        <>
          {' '}
          <DuelPill pill={board.pill} t={t} className="font-semibold tabular-nums" />
        </>
      )}
    </>
  );
}
