import { BadRequestException, Logger, NotFoundException } from '@nestjs/common';
import { ALREADY_VOIDED_CODE } from '@myclash/types/already-voided';
import { ENTRY_ID_TAKEN_CODE } from '@myclash/types/entry-id-taken';
import {
  EXCHANGE_NOT_FOUND_CODE,
  PENALTY_NOT_FOUND_CODE,
  PROTEST_NOT_FOUND_CODE,
} from '@myclash/types/entry-not-found';
import { MATCH_NOT_FOUND_CODE } from '@myclash/types/match-not-found';
import { NOT_A_SIDE_CODE } from '@myclash/types/not-a-side';

/**
 * Refusals a scoring pad meets at more than one door, each with the code the pad says in its
 * language. The sentence is the one every other screen reads, and it names no id: the id goes to
 * the log.
 */

const logger = new Logger('PadRefusals');

function gone(noun: string, id: string, code: string) {
  logger.log(`${noun} ${id} not found`);
  return { message: `${noun} not found`, code };
}

/** A Match that is not there, or that the reader may not see: one answer for both. */
export const matchNotFound = (matchId: string) =>
  new NotFoundException(gone('Match', matchId, MATCH_NOT_FOUND_CODE));

/** The same, a 400: of the check every queued entry passes (`FrozenResultsGuard`). */
export const matchGone = (matchId: string) =>
  new BadRequestException(gone('Match', matchId, MATCH_NOT_FOUND_CODE));

const ENTRY_NOT_FOUND = {
  Exchange: EXCHANGE_NOT_FOUND_CODE,
  Penalty: PENALTY_NOT_FOUND_CODE,
  Protest: PROTEST_NOT_FOUND_CODE,
} as const;

/** An entry of a Match's sheet. */
export type SheetEntry = keyof typeof ENTRY_NOT_FOUND;

/** An entry a correction names, which is not there. */
export const entryNotFound = (entry: SheetEntry, id: string) =>
  new NotFoundException(gone(entry, id, ENTRY_NOT_FOUND[entry]));

/** An entry voided already. */
export const alreadyVoided = (entry: SheetEntry) =>
  new BadRequestException({ message: `${entry} is already voided`, code: ALREADY_VOIDED_CODE });

/** An entry or a press sent under an id the server holds for another one. */
export const entryIdTaken = (entry: 'hit' | 'card' | 'protest' | 'press') =>
  new BadRequestException({
    message: `This id is the id of another ${entry}`,
    code: ENTRY_ID_TAKEN_CODE,
  });

/** A forfeit, a card or a protest that names no side of its Match, in its door's words. */
export const notASide = (message: string) =>
  new BadRequestException({ message, code: NOT_A_SIDE_CODE });
