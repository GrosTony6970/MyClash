import Link from 'next/link';
import { OPENING } from '@/components/OpensInto';
import { DuelPill, ScoreNumeral, nameOrUnknown, type Translator } from '@myclash/ui';
import {
  liveBoardOf,
  scoreIdentityOf,
  type ListBoard,
  type LiveBoard,
} from '@myclash/types/screen-board';

/**
 * One live match card — the red–blue scoreboard tile shared by the event home
 * "Live now" list and the live board's view of one piste. Presentational and
 * hook-free (`ScoreNumeral` is a client part of its own), so it renders in both a
 * server and a client component. The whole card links to the per-match live view.
 */
export interface LiveMatchCardMatch extends ListBoard {
  id: string;
  roundCode: string;
  redFighterName: string | null;
  blueFighterName: string | null;
  /** The bout's status: a running duel bout shows its duel's points and the pill (call 44). */
  status: string;
  redScore: number;
  blueScore: number;
  liceName: string | null;
  tournamentName?: string | null;
}

interface LiveMatchCardProps {
  match: LiveMatchCardMatch;
  href: string;
  /** The surface's first read has landed: a score that changes ticks. */
  armed: boolean;
  /**
   * Words a side with no name: both sides of a bout being fought are filled, so a
   * missing name is a person with no name — "Unknown fighter", never a `?`.
   */
  t: Translator;
  /**
   * Rendered as a badge when the bout is halted. A paused bout still holds
   * its piste, so it stays on the board — but the spectator has to be able
   * to tell a live exchange from a stopped clock. Passed in already
   * translated: this card is hook-free so it renders on the server too.
   */
  pausedLabel?: string | null;
}

/** The two numbers, green on the side ahead. */
function CardScore({
  match,
  board,
  armed,
}: Pick<LiveMatchCardProps, 'match' | 'armed'> & { board: LiveBoard }) {
  const identity = scoreIdentityOf(match.id, board);
  const ink = (side: 'red' | 'blue') => (board.leader === side ? 'text-success' : undefined);
  return (
    <p className="text-2xl font-black tabular-nums text-foreground">
      <ScoreNumeral value={board.red} identity={identity} armed={armed} className={ink('red')} />
      <span className="mx-1.5 text-muted">–</span>
      <ScoreNumeral value={board.blue} identity={identity} armed={armed} className={ink('blue')} />
    </p>
  );
}

export function LiveMatchCard({ match, href, armed, pausedLabel, t }: LiveMatchCardProps) {
  const meta = [match.tournamentName, match.roundCode, match.liceName]
    .filter((v): v is string => Boolean(v))
    .join(' · ');
  // A live surface (call 44): a running duel bout shows its duel's points and the duel pill; the
  // green follows the side ahead on duels, never on points. Any other bout: as before.
  const board = liveBoardOf(match);
  return (
    <Link
      href={href}
      transitionTypes={OPENING}
      className="block rounded-xl border border-success/40 bg-surface p-4 shadow-sm transition-colors hover:border-success focus:outline-none focus:ring-2 focus:ring-accent/40"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs text-muted">{meta}</p>
        {pausedLabel && (
          <span className="shrink-0 rounded-full bg-border px-2 py-0.5 text-xs font-bold text-foreground-secondary">
            {pausedLabel}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between">
        <p className="font-bold text-foreground">
          {nameOrUnknown(match.redFighterName, 'fighter', t)}
        </p>
        <CardScore match={match} board={board} armed={armed} />
        <p className="font-bold text-foreground">
          {nameOrUnknown(match.blueFighterName, 'fighter', t)}
        </p>
      </div>
      {board.pill && (
        <p className="mt-1 text-center text-xs font-bold text-info">
          <DuelPill pill={board.pill} t={t} />
        </p>
      )}
    </Link>
  );
}
