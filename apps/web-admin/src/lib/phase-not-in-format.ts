import type { ApiFailure } from '@myclash/api-client';
import type { PhaseType } from '@myclash/types/tournament-format';
import { conflictReason } from './named-refusal';

const PHASES: readonly PhaseType[] = ['pool', 'swiss', 'single_elim', 'double_elim'];

/** Whether a refusal's `phase` names a phase type the screens know. */
export const isPhaseType = (value: unknown): value is PhaseType =>
  PHASES.includes(value as PhaseType);

/**
 * The phase a `phase_not_in_format` refusal names (S3; spec "Refusal"), or null for any other
 * answer. It arrives in two shapes: a phase door's `{ reason, phase }` (`format-gate.ts`), and the
 * database's race refusal `{ reason }` (0322, `entrant-kind-refusal.ts`), which names no phase: the
 * page then names its own (`own`), the phase it asked for. The assistant's Apply has none (null): the
 * API's own sentence then stays.
 */
export function phaseNotInFormat(failure: ApiFailure, own: PhaseType | null): PhaseType | null {
  if (conflictReason(failure) !== 'phase_not_in_format') return null;
  const phase = failure.kind === 'http' ? failure.details?.['phase'] : undefined;
  return isPhaseType(phase) ? phase : own;
}

/** Its sentence, per phase. Literal keys: the i18n sweep reads literals only. */
export const NOT_IN_FORMAT_KEYS: Record<PhaseType, string> = {
  pool: 'organizer.tournaments.formatCards.notInFormat.pool',
  swiss: 'organizer.tournaments.formatCards.notInFormat.swiss',
  single_elim: 'organizer.tournaments.formatCards.notInFormat.single',
  double_elim: 'organizer.tournaments.formatCards.notInFormat.double',
};
