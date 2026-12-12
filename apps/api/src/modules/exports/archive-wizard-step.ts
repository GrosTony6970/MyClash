/**
 * archive-wizard-step.ts — the wizard step an archive made before migration 0310 carries.
 *
 * The creation wizard had four steps and has three since 0310, whose CHECK takes 1 to 3
 * (`tournaments.wizard_step`). An older archive may carry a 4, the old last step; restored whole, its
 * Tournament would stop the restore at the CHECK. So a step past the last one is the last one, as
 * 0310 mapped the live rows. A Tournament the wizard did not make carries null, and keeps it.
 */
import type { ArchiveTables } from './archive.types';

/** The wizard's last step, as the CHECK of 0310 holds it. */
const LAST_STEP = 3;

/** `data`'s Tournaments with each recorded step within the wizard's three. */
export function withKnownWizardStep(
  data: Pick<ArchiveTables, 'tournaments'>,
): Pick<ArchiveTables, 'tournaments'> {
  return {
    tournaments: data.tournaments.map((row) =>
      Number(row['wizard_step']) > LAST_STEP ? { ...row, wizard_step: LAST_STEP } : row,
    ),
  };
}
