import { describe, expect, it } from 'vitest';
import { withKnownWizardStep } from './archive-wizard-step';
import { makeService } from './archive.fixtures';

/**
 * An archive made before 0310 may carry the old wizard's fourth step. Story: Marc finished the
 * four-step wizard of "Open Sabre", then archived the Lyon Open. Restored whole, that row stops the
 * restore at 0310's CHECK; now it restores at the last of the three steps.
 */
describe('withKnownWizardStep', () => {
  it('brings a step past the last one to the last, and leaves every other row', () => {
    const tournaments = [
      { id: 't-finished', wizard_step: 4 },
      { id: 't-last', wizard_step: 3 },
      { id: 't-draft', wizard_step: 1 },
      { id: 't-script', wizard_step: null },
      { id: 't-older' },
    ];
    expect(withKnownWizardStep({ tournaments }).tournaments).toEqual([
      { id: 't-finished', wizard_step: 3 },
      { id: 't-last', wizard_step: 3 },
      { id: 't-draft', wizard_step: 1 },
      { id: 't-script', wizard_step: null },
      { id: 't-older' },
    ]);
  });
});

describe('the restore of an archive made before 0310', () => {
  it('inserts the Tournament that recorded step 4 at step 3', async () => {
    const { service, inserted } = makeService({
      events: [{ id: 'event-1', organization_id: 'org-1', slug: 'lyon', name: 'Lyon Open' }],
      tournaments: [
        { id: 't-1', event_id: 'event-1', slug: 'sabre', name: 'Open Sabre', wizard_step: 4 },
      ],
    });
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });
    expect(archive.data.tournaments).toEqual([expect.objectContaining({ wizard_step: 4 })]);

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.tournaments).toEqual([
      expect.objectContaining({ name: 'Open Sabre', wizard_step: 3 }),
    ]);
  });
});
