import { BadRequestException } from '@nestjs/common';
import type { ArchiveScope, ArchiveTables } from './archive.types';

/** The code of the 400 an archive holding two brackets for one Tournament gets (G2.2, ruling 1145). */
export const ARCHIVE_TWO_BRACKETS_CODE = 'archive_two_brackets';

const ELIMINATION_TYPES: ReadonlySet<unknown> = new Set(['single_elim', 'double_elim']);

/** Where every phase of a Tournament archive lands. */
const THE_RESTORED_TOURNAMENT = Symbol('the Tournament a Tournament archive restores');

/**
 * A Tournament has one bracket. Generate Bracket refuses a second (`generate_bracket`, 0351), and every
 * one-row read of the bracket phase fails on two. A restore writes `phases` as the archive holds
 * them, so it is the one writer that could make two: an archive taken from a database that held
 * two, or an edited one. Refused before anything is written. Not trimmed to the newest: an archive
 * is the operator's data, and a phase dropped in silence loses a bracket and its bouts.
 *
 * Which Tournament a phase lands on is the restore's own rule (`remapRow`): a Tournament archive
 * puts every phase on the one Tournament it restores, whatever Tournament the phase names; an Event
 * archive keeps each phase on its own Tournament.
 */
export function assertOneBracketPerTournament(
  scope: ArchiveScope,
  phases: ArchiveTables['phases'],
): void {
  const brackets = new Map<unknown, number>();
  for (const phase of phases) {
    if (!ELIMINATION_TYPES.has(phase['type'])) continue;
    const tournament = scope === 'tournament' ? THE_RESTORED_TOURNAMENT : phase['tournament_id'];
    const count = (brackets.get(tournament) ?? 0) + 1;
    if (count > 1) {
      throw new BadRequestException({
        message:
          'This archive holds two brackets for one Tournament. A Tournament has one bracket, so the archive cannot be restored.',
        code: ARCHIVE_TWO_BRACKETS_CODE,
      });
    }
    brackets.set(tournament, count);
  }
}
