import { describe, expect, it } from 'vitest';
import { makeService } from './archive.fixtures';

/**
 * An Event saved while a rehearsal of its final was on the big screen, then restored (0357): the
 * copy keeps which bouts can be presented, and opens on no presentation.
 */
const ROWS = {
  events: [
    { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'published' },
  ],
  tournaments: [
    { id: 't-1', event_id: 'event-1', slug: 'ls', name: 'LS', presentation_from: 'semis' },
  ],
  phases: [{ id: 'ph-1', tournament_id: 't-1', type: 'single_elim' }],
  match_rules: [{ id: 'mr-1', tournament_id: 't-1', ruleset_code: 'TF_v1', digest: 'd' }],
  matches: [
    {
      id: 'm-1',
      phase_id: 'ph-1',
      status: 'scheduled',
      match_rules_id: 'mr-1',
      presentation_step: 2,
    },
  ],
};

describe('the presentation in an archive', () => {
  it('carries the setting of the Tournament, and no step of a bout', async () => {
    const { service, inserted } = makeService(structuredClone(ROWS));
    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.tournaments).toEqual([
      expect.objectContaining({ slug: 'ls', presentation_from: 'semis' }),
    ]);
    expect(inserted.matches).toEqual([
      expect.objectContaining({ status: 'scheduled', presentation_step: null }),
    ]);
  });
});
