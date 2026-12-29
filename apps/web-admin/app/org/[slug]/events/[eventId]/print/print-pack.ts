/**
 * Composes the selected sheets into one printable document.
 *
 * One document rather than four print dialogs: on event morning the operator
 * hits print once and picks the whole pack out of the tray in order.
 */
import { printDocument } from './print-shell';
import { poolSheetHtml } from './pool-sheet';
import { matchScoresheetHtml } from './match-scoresheet';
import { groupByPiste, joinedPisteSheets, pisteSheetHtml } from './piste-sheet';
import { bracketSheetHtml } from './bracket-sheet';
import type {
  PrintBracketRound,
  PrintLabels,
  PrintMatch,
  PrintPool,
  PrintTournamentMeta,
} from './print-types';

export type PrintSectionKey = 'pools' | 'scoresheets' | 'pistes' | 'bracket';

export interface PrintPackInput {
  meta: PrintTournamentMeta;
  labels: PrintLabels;
  pools: readonly PrintPool[];
  bracketRounds: readonly PrintBracketRound[];
  /** Every bout in the tournament, in the order it will be fought. */
  allMatches: readonly PrintMatch[];
  sections: readonly PrintSectionKey[];
  /** The Event's pistes by name, in its order: the order of their sheets. */
  pisteOrder?: readonly string[];
}

export function printPackHtml(input: PrintPackInput): string {
  const { meta } = input;
  return printDocument(`${meta.tournamentName} — ${meta.eventName}`, printPackSheets(input));
}

/**
 * "All Tournaments" (quick win O22): each Tournament's pack, in the Event's order, in ONE
 * document, so the morning is one print job. Every sheet names its Tournament in its header, but for
 * the piste sheets: one per piste for the whole Event, first out of the tray (ruling 1884).
 */
export function printJoinedPacksHtml(eventName: string, inputs: readonly PrintPackInput[]): string {
  return printDocument(eventName, [
    ...joinedPisteSheets(inputs.filter((input) => input.sections.includes('pistes'))),
    ...inputs.flatMap((input) =>
      printPackSheets({ ...input, sections: input.sections.filter((key) => key !== 'pistes') }),
    ),
  ]);
}

/** One Tournament's sheets, in the order they come out of the tray. */
export function printPackSheets(input: PrintPackInput): string[] {
  const { meta, labels, pools, bracketRounds, allMatches, sections } = input;
  const selected = new Set(sections);
  const sheets: string[] = [];

  if (selected.has('pools')) {
    sheets.push(...pools.map((pool) => poolSheetHtml(pool, meta, labels)));
  }

  if (selected.has('bracket') && bracketRounds.length > 0) {
    sheets.push(bracketSheetHtml(bracketRounds, meta, labels));
  }

  if (selected.has('pistes')) {
    sheets.push(
      ...groupByPiste(allMatches, labels.unassigned, input.pisteOrder).map((piste) =>
        pisteSheetHtml(piste, meta, labels),
      ),
    );
  }

  // Last on purpose: one page per bout makes this the thickest section by far,
  // and an operator who only wants the pool sheets should not have to page past
  // sixty scoresheets to check them.
  if (selected.has('scoresheets')) {
    sheets.push(...allMatches.map((match) => matchScoresheetHtml(match, meta, labels)));
  }

  return sheets;
}
