import { describe, expect, it } from 'vitest';
import { makeService } from './archive.fixtures';

/**
 * An Event saved while a rehearsal of its final was on the big screen, then restored (0359): the
 * copy keeps which bouts can be presented, the organiser's short texts, and opens on no presentation.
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

  it("carries the organiser's texts for the big screen, and what is hidden (0360, ruling 1825)", async () => {
    const texts = [
      { presentation_text: 'Champion 2025.', presentation_text_hidden: false },
      { presentation_text: null, presentation_text_hidden: true },
    ];
    const persons = texts.map((text, i) => ({ id: `p-${i}`, event_id: 'event-1', ...text }));
    const { service, inserted } = makeService({ ...structuredClone(ROWS), persons });
    const archive = await service.generateEventArchive('event-1', 'user-1', { include: 'scoring' });
    // In the file itself: a restored Event shows what it showed.
    expect(archive.data.persons).toEqual(texts.map((text) => expect.objectContaining(text)));

    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    expect(inserted.persons).toEqual(texts.map((text) => expect.objectContaining(text)));
  });
});
