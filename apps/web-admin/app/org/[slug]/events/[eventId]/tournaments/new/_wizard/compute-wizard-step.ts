/** The wizard's last step: a draft that recorded it has nothing left to resume. */
export const WIZARD_LAST_STEP = 3;

export type ResumeStep = 2 | 3;

/**
 * The step "Resume setup" opens for a draft, from the step its wizard recorded (`wizard_step`,
 * migrations 0144 and 0310: the highest step saved). Null when there is nothing to resume: the last step
 * was saved, or no step was recorded at all.
 *
 * Only the recorded step counts. An older guess read the JSON blobs the server writes itself
 * (the ruleset config at create, the buttons on every scoring save), so it called a draft
 * "finished" whose steps were never opened. A draft with no recorded step was not started by
 * the wizard (decision 23): it shows no "Resume setup".
 */
export function computeWizardStep(recorded: number | null | undefined): ResumeStep | null {
  if (typeof recorded !== 'number' || recorded < 1 || recorded >= WIZARD_LAST_STEP) return null;
  return (recorded + 1) as ResumeStep;
}
