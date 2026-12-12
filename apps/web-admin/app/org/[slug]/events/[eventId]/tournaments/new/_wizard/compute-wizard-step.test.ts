import { describe, expect, it } from 'vitest';
import { computeWizardStep } from './compute-wizard-step';

describe('computeWizardStep', () => {
  it('resumes on the step after the one recorded', () => {
    expect(computeWizardStep(1)).toBe(2);
    expect(computeWizardStep(2)).toBe(3);
    expect(computeWizardStep(3)).toBe(4);
  });

  it('offers nothing once the last step is recorded', () => {
    expect(computeWizardStep(4)).toBe(null);
  });

  it('offers nothing for a draft the wizard did not start (no step recorded)', () => {
    // An assistant, MCP or script draft: the old guess read its seeded JSON blobs as progress.
    expect(computeWizardStep(null)).toBe(null);
    expect(computeWizardStep(undefined)).toBe(null);
  });
});
