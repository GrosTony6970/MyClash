import Link from 'next/link';
import type {
  BoutRoundBoard,
  PublicTeamScorerRow,
  ScorerRound,
  TopScorer,
} from '@myclash/types/public-team';
import type { Translator } from '@myclash/ui';
import { onPisteLabel } from '@myclash/ui/on-piste';

/**
 * "Who scored" for one team: what each person scored and took, the points the cards gave, and the
 * top scorer (slice 4 plan, A6; rulings 1247, 1249). The team page draws its totals over the
 * team's bouts; the bout page draws one table per team, with its rounds (A8, ruling 1299).
 *
 * It takes the translator as a prop and imports nothing server-only, so a server render and a
 * client part draw the same markup (the team page passes `createTranslator(…)`, a client part
 * `useI18n().t`).
 */

/**
 * One row: a person, a number with no named member, or the hits with no Fighter recorded. The
 * wire's row is its one owner; `byRound`, what the row scored in each round, is the bout page's.
 */
export type WhoScoredRow = PublicTeamScorerRow & { byRound?: readonly ScorerRound[] };

/** The rounds of one bout, as the bout page draws them (ruling 1299). */
export interface WhoScoredRounds {
  /** Each round's board, in order. More than one: a column each, then the total. */
  boards: readonly BoutRoundBoard[];
  /** What the cards added to this team's board, per round. */
  cards: readonly { round: number; points: number }[];
  /** The rounds this team won, then the other team's. */
  won: { own: number; other: number };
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

/** A round's cell: spaced from the next column, so the total keeps the totals table's classes. */
const ROUND_CELL = 'py-2 pr-4 text-right tabular-nums';

/**
 * A row's name links to the person's fighter page only where that page answers (call 19). With
 * `columns` (the bout's round numbers), what it scored in each round, then its total.
 */
function ScorerRow({
  row,
  columns,
  t,
}: {
  row: WhoScoredRow;
  columns: readonly number[] | null;
  t: Translator;
}) {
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
      {columns?.map((round) => (
        <td key={round} className={`${ROUND_CELL} text-foreground`}>
          {row.byRound?.find((entry) => entry.round === round)?.scored ?? 0}
        </td>
      ))}
      <td className="py-2 text-right tabular-nums text-foreground">{row.scored}</td>
      <td className="py-2 pl-4 text-right tabular-nums text-foreground-secondary">{row.taken}</td>
    </tr>
  );
}

/** Fighter, then Scored and Taken; on a bout of more than one round R1, R2, R3, Total, Taken. */
function HeadRow({ columns, t }: { columns: readonly number[] | null; t: Translator }) {
  return (
    <tr className="border-b border-border text-xs text-muted">
      <th scope="col" className="py-2 text-left font-semibold">
        {t('publicApp.team.whoScored.fighter')}
      </th>
      {columns?.map((round) => (
        <th key={round} scope="col" className="py-2 pr-4 text-right font-semibold">
          {/* "R1" on screen; "Round 1" for a screen reader, which reads "R1" as "R 1". */}
          <span aria-hidden="true">{t('publicApp.team.whoScored.round', { n: round })}</span>
          <span className="sr-only">{t('publicApp.team.whoScored.roundName', { n: round })}</span>
        </th>
      ))}
      <th scope="col" className="py-2 text-right font-semibold">
        {columns ? t('publicApp.team.whoScored.total') : t('publicApp.team.whoScored.scored')}
      </th>
      <th scope="col" className="py-2 pl-4 text-right font-semibold">
        {t('publicApp.team.whoScored.taken')}
      </th>
    </tr>
  );
}

/**
 * What the cards added in each round, under the rows (ruling 1249): each round's column and its
 * cards add up to that round's board. Drawn when a card gave a point in any round, even when the
 * rounds' cards add up to 0 (+1 in R1, -1 in R2).
 */
function CardsRow({
  columns,
  rounds,
  total,
  t,
}: {
  columns: readonly number[];
  rounds: WhoScoredRounds;
  total: number;
  t: Translator;
}) {
  return (
    <tfoot>
      <tr className="text-muted">
        <th scope="row" className="py-2 text-left font-medium">
          {t('publicApp.team.whoScored.cards')}
        </th>
        {columns.map((round) => (
          <td key={round} className={ROUND_CELL}>
            {rounds.cards.find((entry) => entry.round === round)?.points ?? 0}
          </td>
        ))}
        <td className="py-2 text-right tabular-nums">{total}</td>
        <td />
      </tr>
    </tfoot>
  );
}

/** One muted line per round the doubles limit wiped: its hits are still in the rows above. */
function ZeroedLines({ boards, t }: { boards: readonly BoutRoundBoard[]; t: Translator }) {
  return boards
    .filter((board) => board.zeroed)
    .map((board) => (
      <p key={board.round} className="mt-2 text-sm text-muted">
        {boards.length > 1
          ? t('publicApp.team.whoScored.roundZeroed', { n: board.round })
          : t('publicApp.team.whoScored.zeroed')}
      </p>
    ));
}

/**
 * The table's name; under it "Rounds won 2–1", the team's own first, when `won` is given. A
 * `hidden` caption is for a screen reader only.
 */
function Caption({
  caption,
  hidden,
  won,
  t,
}: {
  caption: string;
  hidden: boolean;
  won: WhoScoredRounds['won'] | null;
  t: Translator;
}) {
  if (hidden) return <caption className="sr-only">{caption}</caption>;
  return (
    <caption className="mb-2 text-left text-xs font-semibold uppercase tracking-wider text-muted">
      {caption}
      {won && (
        <span className="mt-1 block text-sm font-semibold normal-case tracking-normal text-foreground">
          {t('publicApp.team.whoScored.roundsWon', won)}
        </span>
      )}
    </caption>
  );
}

interface WhoScoredTableProps {
  caption: string;
  /** The caption for a screen reader only: the team page's section heading already says it. */
  captionHidden?: boolean;
  rows: readonly WhoScoredRow[];
  /** The cards' points over every round. */
  fromCards: number;
  top: TopScorer | null;
  /** The bout page's rounds; none on the team page, which shows totals. */
  rounds?: WhoScoredRounds;
  t: Translator;
}

export function WhoScoredTable({
  caption,
  captionHidden = false,
  rows,
  fromCards,
  top,
  rounds,
  t,
}: WhoScoredTableProps) {
  // A bout of one round shows its one column of points and no "Rounds won" line (ruling 1299).
  const columns = rounds && rounds.boards.length > 1 ? rounds.boards.map((b) => b.round) : null;
  return (
    <div>
      <table className="w-full text-sm">
        <Caption
          caption={caption}
          hidden={captionHidden}
          won={columns && rounds ? rounds.won : null}
          t={t}
        />
        <thead>
          <HeadRow columns={columns} t={t} />
        </thead>
        <tbody>
          {rows.map((row, index) => (
            // The rows carry no id (call 18); the list is drawn once and never reordered.
            <ScorerRow key={index} row={row} columns={columns} t={t} />
          ))}
        </tbody>
        {columns && rounds && rounds.cards.some((entry) => entry.points !== 0) && (
          <CardsRow columns={columns} rounds={rounds} total={fromCards} t={t} />
        )}
      </table>
      {!columns && fromCards !== 0 && (
        <p className="mt-2 text-sm text-muted">
          {t('publicApp.team.whoScored.fromCards', { n: fromCards })}
        </p>
      )}
      {rounds && <ZeroedLines boards={rounds.boards} t={t} />}
      {top && <p className="mt-2 text-sm font-semibold text-foreground">{topLine(top, t)}</p>}
    </div>
  );
}
