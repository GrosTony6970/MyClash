import { describe, expect, it } from 'vitest';
import { makeService } from './archive.fixtures';

/**
 * An Event has one row of referee rules and one theme (0363). The story: Marc restores the archive of
 * "Open Sabre" into the Lyon Open. The archive carried the rules of its Event, Lyon has its own, and the
 * second row stopped the restore half way.
 */
const rules = (id: string, max: number) => ({
  id,
  event_id: 'event-1',
  tournament_id: null,
  max_bouts_per_day: max,
});
/** What a read of the rules made when it met two rows: every default, and a later date. */
const defaults = (id: string) => ({ ...rules(id, 0), created_at: '2027-01-02T00:00:00Z' });
const world = () =>
  makeService({
    events: [{ id: 'event-1', organization_id: 'org-1', slug: 'lyon', name: 'Lyon Open' }],
    tournaments: [{ id: 't-1', event_id: 'event-1', slug: 'sabre', name: 'Open Sabre' }],
    pool_assignment_settings: [rules('s-old', 2)],
    themes: [{ id: 'th-1', event_id: 'event-1' }],
  });
const CONFIRM = { confirmation: 'RESTORE MYCLASH ARCHIVE' };
const file = (archive: unknown) => Buffer.from(JSON.stringify(archive));

describe('the referee rules of an archive', () => {
  it('stay out of a Tournament put into another Event, which has its own', async () => {
    const { service, inserted } = world();
    const archive = await service.generateTournamentArchive('t-1', 'user-1', {
      include: 'structure',
    });
    await service.restoreArchiveCopy(file(archive), 'user-1', {
      targetEventId: 'event-1',
      ...CONFIRM,
    });
    expect(inserted.tournaments).toHaveLength(1);
    expect(inserted.pool_assignment_settings ?? []).toEqual([]);
  });

  it('are one row in a restored Event, and so is its theme, when the archive holds two', async () => {
    const { service, inserted } = world();
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });
    // As an archive made before 0363 may hold them.
    archive.data.poolAssignmentSettings!.push(defaults('s-z1'), defaults('s-z2'));
    archive.data.themes!.unshift({ id: 'th-0', event_id: 'event-1', hero_image_url: 'hero.jpg' });
    await service.restoreArchiveCopy(file(archive), 'user-1', {
      targetOrganizationId: 'org-1',
      ...CONFIRM,
    });
    // The organiser's own cap of 2, not one of the rows of defaults; the theme with its image.
    expect(inserted.pool_assignment_settings).toMatchObject([{ max_bouts_per_day: 2 }]);
    expect(inserted.themes).toHaveLength(1);
    expect(inserted.themes![0]).toHaveProperty('hero_image_url');
  });
});
