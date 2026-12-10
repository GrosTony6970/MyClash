import { describe, expect, it } from 'vitest';
import { withKnownGender } from './archive-gender';
import { makeService } from './archive.fixtures';

/**
 * An archive made before 0305 carries the gender as the organiser typed it (Call 50). Story: Marc
 * archived the Lyon Open in 2026, where Zoé's entry says "F". Restored whole, that row stops the
 * restore at 0305's CHECK; now it restores as `woman`.
 */
describe('withKnownGender', () => {
  it('reads each stored gender as one of the three values, or not said', () => {
    const persons = [
      { id: 'p-zoe', gender_category: 'F' },
      { id: 'p-yann', gender_category: 'Open' },
      { id: 'p-xavier', gender_category: 'man' },
      { id: 'p-none', gender_category: null },
      { id: 'p-older' },
    ];
    expect(withKnownGender({ persons }).persons).toEqual([
      { id: 'p-zoe', gender_category: 'woman' },
      { id: 'p-yann', gender_category: null },
      { id: 'p-xavier', gender_category: 'man' },
      { id: 'p-none', gender_category: null },
      { id: 'p-older' },
    ]);
  });
});

describe('the restore of an archive made before 0305', () => {
  it('inserts the entry that said "F" as woman', async () => {
    const { service, inserted } = makeService({
      events: [{ id: 'event-1', organization_id: 'org-1', slug: 'lyon', name: 'Lyon Open' }],
      persons: [
        {
          id: 'p-zoe',
          event_id: 'event-1',
          given_name: 'Zoé',
          family_name: 'E',
          gender_category: 'F',
        },
      ],
    });
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });
    expect(archive.data.persons).toEqual([expect.objectContaining({ gender_category: 'F' })]);

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.persons).toEqual([
      expect.objectContaining({ given_name: 'Zoé', gender_category: 'woman' }),
    ]);
  });
});
