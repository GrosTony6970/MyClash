'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { TournamentFormat } from '@myclash/types/tournament-format';
import { formatName } from '@/lib/format-card-words';
import { HEIGHT, pieceOf, type PieceName } from './pieces';

/**
 * The drawing of a Tournament's format (S3, decision 16): one fixed piece per stage, joined by
 * arrows, made from the format itself, so it cannot disagree with the format it shows (the Custom
 * card draws its current mix too). Not `BracketView`, which draws real bouts. It names itself in
 * the organiser's language (`formatName`). A diagram that explains a choice is information, not
 * ornament (DESIGN.md). Lives in web-admin, never the `@myclash/ui` root barrel (wizard plan).
 */
export function FormatDiagram({ format }: { format: TournamentFormat }) {
  const { t } = useI18n();
  const stages = stagesOf(format);
  const names = stages.flatMap((stage, i) => (i === 0 ? [stage] : ['arrow' as const, stage]));
  const at = names.reduce<number[]>(
    (xs, _, i) => [...xs, i === 0 ? 0 : xs[i - 1]! + pieceOf(names[i - 1]!).width + 4],
    [],
  );
  const last = names.length - 1;
  const width = last < 0 ? 0 : at[last]! + pieceOf(names[last]!).width;
  return (
    <svg
      role="img"
      aria-label={formatName(format, t)}
      viewBox={`-2 0 ${width + 4} ${HEIGHT}`}
      height={HEIGHT}
      className="text-foreground-secondary"
    >
      {names.map((name, i) => (
        <g key={i} data-piece={name} transform={`translate(${at[i]} 0)`}>
          {pieceOf(name).draw()}
        </g>
      ))}
    </svg>
  );
}

/** The stages, in order: each pool round (a round after a cut with levels: two levels), Swiss, the bracket. */
function stagesOf(format: TournamentFormat): PieceName[] {
  const rounds: PieceName[] = Array.from({ length: format.poolRounds }, (_, i) =>
    i > 0 && format.cuts[i - 1]?.tiers ? 'levels' : 'pools',
  );
  const start: Record<TournamentFormat['start'], PieceName[]> = {
    pools: rounds,
    swiss: ['swiss'],
    'pools-swiss': ['pools', 'swiss'],
    none: [],
  };
  const ending: PieceName[] =
    format.ending === 'none' ? [] : [format.ending === 'double_elim' ? 'double' : 'single'];
  return [...start[format.start], ...ending];
}
