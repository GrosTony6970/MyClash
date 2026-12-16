import {
  phaseTypesOf,
  tournamentFormatOf,
  type FormatStart,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import type { ArchiveTables } from './archive.types';
import { withKnownWizardStep } from './archive-wizard-step';

/**
 * An archive made before the format cards (S3, Task 5): its Tournament stores no format, or one of
 * S2 with no start or ending, which reads "Pools, then single elimination"; a phase it brings
 * outside that (a Swiss phase, a double elimination) would be refused at the restore by 0322.
 *
 * The format is widened only as far as the phases need: a double elimination makes the ending
 * double, a Swiss phase adds Swiss to the start, a Pool phase adds Pools. It is never narrowed: an
 * archive taken mid-pools (a Pool phase only) keeps "Pools, then single elimination", so its bracket
 * can still be made. Null when every phase fits the stored value: the restore writes it as it was.
 */
export function formatOfPhases(
  stored: unknown,
  phaseTypes: readonly string[],
): TournamentFormat | null {
  const base = tournamentFormatOf(stored);
  const runs: readonly string[] = phaseTypesOf(base);
  if (phaseTypes.every((type) => runs.includes(type))) return null;
  const has = (type: string) => phaseTypes.includes(type) || runs.includes(type);
  const start: FormatStart =
    has('pool') && has('swiss')
      ? 'pools-swiss'
      : has('pool')
        ? 'pools'
        : has('swiss')
          ? 'swiss'
          : 'none';
  const ending = phaseTypes.includes('double_elim')
    ? 'double_elim'
    : phaseTypes.includes('single_elim') && base.ending === 'none'
      ? 'single_elim'
      : base.ending;
  return { ...base, start, ending };
}

/**
 * The archive's Tournaments as the restore writes them: a wizard step it knows
 * (`withKnownWizardStep`), then the format its phases need (S3), or 0322 refuses them.
 */
export function withKnownTournaments(
  data: Pick<ArchiveTables, 'tournaments' | 'phases'>,
): Pick<ArchiveTables, 'tournaments'> {
  return withFormatOfPhases({ phases: data.phases, ...withKnownWizardStep(data) });
}

/** The archive's Tournaments, each with the format its phases need, where it differs. */
export function withFormatOfPhases(
  data: Pick<ArchiveTables, 'tournaments' | 'phases'>,
): Pick<ArchiveTables, 'tournaments'> {
  return {
    tournaments: data.tournaments.map((row) => {
      const types = data.phases
        .filter((phase) => phase['tournament_id'] === row['id'])
        .map((phase) => String(phase['type']));
      const widened = formatOfPhases(row['format_json'], types);
      return widened ? { ...row, format_json: widened } : row;
    }),
  };
}
