import Link from 'next/link';
import type { TopScorer } from '@myclash/types/public-team';
import type { Translator } from '@myclash/ui';
import { onPisteLabel } from '@myclash/ui/on-piste';

/**
 * "Who scored" for one team: what each person scored and took, the points the cards gave, and the
 * top scorer (slice 4 plan, A6; rulings 1247, 1249). The team page draws its totals over the
 * team's bouts; the bout page draws one table per team.
 *
 * It takes the translator as a prop and imports nothing server-only, so a server render and a
 * client part draw the same markup (the team page passes `createTranslator(…)`, a client part
 * `useI18n().t`).
 */

/** One row: a person, a number with no named member, or the hits with no Fighter recorded. */
export interface WhoScoredRow {
  name: string | null;
  position: number | null;
  removed: boolean;
  fighterSlug: string | null;
  scored: number;
  taken: number;
}

/**
 * The row's words: the name; "Fighter 3" or "Seat 2 (removed)" through `onPisteLabel`, the one
 * owner of those words; "No Fighter recorded" for a hit with no stamp. Never an id.
 */
function rowLabel(row: WhoScoredRow, t: Translator): string {
  if (row.position === null) return t('publicApp.team.whoScored.noFighter');
  return onPisteLabel(
    { name: row.name, position: row.position, removed: row.removed, teamSlotId: null },
    t,
  );
}

/** "Top scorer: Anna", "Top scorer: Anna, Ben", or "3 tied for top scorer". */
function topLine(top: TopScorer, t: Translator): string {
  if ('tied' in top) return t('publicApp.team.whoScored.topTied', { n: top.tied });
  return t('publicApp.team.whoScored.topScorer', { names: top.names.join(', ') });
}

/** A row's name links to the person's fighter page only where that page answers (call 19). */
function ScorerRow({ row, t }: { row: WhoScoredRow; t: Translator }) {
  return (
    <tr className="border-b border-border">
      <th scope="row" className="py-2 text-left font-medium text-foreground">
        {row.fighterSlug ? (
          <Link href={`/fighters/${row.fighterSlug}`} className="hover:underline">
            {rowLabel(row, t)}
          </Link>
        ) : (
          rowLabel(row, t)
        )}
      </th>
      <td className="py-2 text-right tabular-nums text-foreground">{row.scored}</td>
      <td className="py-2 pl-4 text-right tabular-nums text-foreground-secondary">{row.taken}</td>
    </tr>
  );
}

export function WhoScoredTable({
  caption,
  rows,
  fromCards,
  top,
  t,
}: {
  caption: string;
  rows: readonly WhoScoredRow[];
  fromCards: number;
  top: TopScorer | null;
  t: Translator;
}) {
  return (
    <div>
      <table className="w-full text-sm">
        <caption className="mb-2 text-left text-xs font-semibold uppercase tracking-wider text-muted">
          {caption}
        </caption>
        <thead>
          <tr className="border-b border-border text-xs text-muted">
            <th scope="col" className="py-2 text-left font-semibold">
              {t('publicApp.team.whoScored.fighter')}
            </th>
            <th scope="col" className="py-2 text-right font-semibold">
              {t('publicApp.team.whoScored.scored')}
            </th>
            <th scope="col" className="py-2 pl-4 text-right font-semibold">
              {t('publicApp.team.whoScored.taken')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            // The rows carry no id (call 18); the list is drawn once and never reordered.
            <ScorerRow key={index} row={row} t={t} />
          ))}
        </tbody>
      </table>
      {fromCards !== 0 && (
        <p className="mt-2 text-sm text-muted">
          {t('publicApp.team.whoScored.fromCards', { n: fromCards })}
        </p>
      )}
      {top && <p className="mt-2 text-sm font-semibold text-foreground">{topLine(top, t)}</p>}
    </div>
  );
}
