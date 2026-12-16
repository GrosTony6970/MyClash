import { ConflictException } from '@nestjs/common';
import { formatOrDamaged, type TournamentFormat } from '@myclash/types/tournament-format';

export const FORMAT_DAMAGED_CODE = 'format_damaged';

/**
 * The stored format of one Tournament, or a named refusal (ruling 84): 409 `format_damaged`, never a
 * 5xx. A damaged stored format is a fact about the data, which the organiser repairs on the
 * Format tab; the pages that read it say so (`PhaseNotInFormat`'s damaged variant). A reader of many
 * Tournaments reads `formatOrDamaged` instead and leaves the damaged one out.
 */
export function formatOrRefused(stored: unknown, tournamentId: string): TournamentFormat {
  const format = formatOrDamaged(stored);
  if (format === 'damaged') {
    throw new ConflictException({
      code: FORMAT_DAMAGED_CODE,
      tournamentId,
      message: "This tournament's format cannot be read. Repair it on its Format tab.",
    });
  }
  return format;
}

/** The refusal above, recognised: a reader that may go on without the format catches only it. */
export function isFormatDamaged(error: unknown): boolean {
  if (!(error instanceof ConflictException)) return false;
  const body = error.getResponse();
  return typeof body === 'object' && body !== null && 'code' in body
    ? (body as { code: unknown }).code === FORMAT_DAMAGED_CODE
    : false;
}
