import { ConflictException } from '@nestjs/common';
import {
  phaseTypesOf,
  type PhaseType,
  type TournamentFormat,
} from '@myclash/types/tournament-format';

/**
 * The format's refusal at a phase door (S3, Task 4; spec "Refusal"): a phase whose type the
 * Tournament's format does not run is refused 409 before anything is written or deleted, with the
 * `reason` key every named 409 of this kind uses (`entrantKindRefusal` answers the database's own
 * refusal, 0322, the same way: a race reaches the screen in the same words). Pure: each door
 * already reads its Tournament, and that read brings `format_json`. The kind's refusal comes first
 * in each door, so a team asking for Swiss or a double elimination still hears it.
 */
export function phaseNotInFormat(
  format: TournamentFormat,
  type: PhaseType,
): ConflictException | null {
  if (phaseTypesOf(format).includes(type)) return null;
  return new ConflictException({
    reason: 'phase_not_in_format',
    phase: type,
    message: `This Tournament's format has no ${MISSING[type]} to the format first.`,
  });
}

/** The phase a format lacks, in words: MCP and the draft page show the sentence as it is. */
const MISSING: Record<PhaseType, string> = {
  pool: 'Pools: add them',
  swiss: 'Swiss phase: add it',
  single_elim: 'single elimination bracket: add it',
  double_elim: 'double elimination bracket: add it',
};
