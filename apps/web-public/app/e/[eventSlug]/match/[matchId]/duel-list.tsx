import type { BoutDuel } from '@myclash/types/public-team';
import type { Translator } from '@myclash/ui';
import { duelSideLabel } from '@myclash/ui/on-piste';

/**
 * The duels of a completed series of duels, above "who scored"'s tables (slice 6 plan, call 35;
 * D8): one line each, in order, "1 Anna 5–2 Xavier", the winner's score bold. The extra duel is
 * named, and a duel lost by "Duel lost" (ruling 1243) says so under its line. Read from "who
 * scored"'s `duels` (`duelListOf`, the one owner of who fought each duel; the TV's strip draws the
 * last three of the same list). In this route's chunk.
 */
export function DuelList({
  duels,
  redName,
  blueName,
  t,
}: {
  duels: readonly BoutDuel[];
  redName: string;
  blueName: string;
  t: Translator;
}) {
  return (
    <div className="mb-6">
      <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">
        {t('scoring.rounds.duelsTally')}
      </h3>
      <ol className="flex flex-col gap-2">
        {duels.map((duel) => (
          <DuelItem key={duel.duel} duel={duel} lost={lostLine(duel, redName, blueName, t)} t={t} />
        ))}
      </ol>
    </div>
  );
}

/** "Lyon lost this duel", "Drawn: lost by both", or nothing for a duel fought to its end. */
function lostLine(duel: BoutDuel, redName: string, blueName: string, t: Translator) {
  if (duel.lost === 'both') return t('publicApp.team.duels.bothLost');
  if (duel.lost === null) return null;
  return t('publicApp.team.duels.lost', { team: duel.lost === 'red' ? redName : blueName });
}

/** One duel: its number (the words of the extra one), red's Fighter, the score, blue's Fighter. */
function DuelItem({ duel, lost, t }: { duel: BoutDuel; lost: string | null; t: Translator }) {
  const weight = (side: 'red' | 'blue') => (duel.winner === side ? 'font-bold' : undefined);
  return (
    <li data-testid="bout-duel" className="text-sm text-foreground">
      <p className="flex items-baseline gap-2">
        <span className="shrink-0 tabular-nums text-muted">
          {duel.extra ? t('scoring.rounds.extraDuel') : duel.duel}
        </span>
        <span className="min-w-0 truncate">{duelSideLabel(duel.red, t)}</span>
        <span className="shrink-0 tabular-nums">
          <span className={weight('red')}>{duel.redScore}</span>–
          <span className={weight('blue')}>{duel.blueScore}</span>
        </span>
        <span className="min-w-0 truncate">{duelSideLabel(duel.blue, t)}</span>
      </p>
      {lost && <p className="text-xs text-muted">{lost}</p>}
    </li>
  );
}
