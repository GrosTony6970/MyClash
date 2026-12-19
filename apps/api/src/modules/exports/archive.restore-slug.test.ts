import type * as Crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { makeService } from './archive.fixtures';

/**
 * A restored copy's web address: the source's with `-restored-` and the copy's first eight id
 * characters, within the 100 an Event takes, free across MyClash (ruling 1052). An Event of ANY
 * club holding it moves the copy on to the suggestion rule's next one.
 */
vi.mock('node:crypto', async (original) => {
  const real = await original<typeof Crypto>();
  let n = 0;
  return {
    ...real,
    randomUUID: vi.fn(() => `1a2b3c4d-0000-4000-8000-${String(++n).padStart(12, '0')}`),
  };
});

async function restoreSlug(sourceSlug: string, otherEvents: Array<Record<string, unknown>> = []) {
  const { service, inserted } = makeService({ events: otherEvents });
  const archive = {
    manifest: 'myclash.archive.v1',
    version: 1,
    generatedAt: new Date().toISOString(),
    scope: 'event',
    include: 'structure',
    source: { eventId: 'event-1', eventSlug: sourceSlug, eventName: 'FAL', eventStatus: 'draft' },
    data: {
      events: [
        { id: 'event-1', organization_id: 'org-1', slug: sourceSlug, name: 'FAL', status: 'draft' },
      ],
    },
    reports: { tournaments: [] },
  };
  await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
    targetOrganizationId: 'org-1',
    confirmation: 'RESTORE MYCLASH ARCHIVE',
  });
  return inserted.events?.[0]?.['slug'] as string;
}

describe('ArchiveService — the restored Event address', () => {
  it('is the source address with -restored- and the copy’s id start', async () => {
    expect(await restoreSlug('fal')).toBe('fal-restored-1a2b3c4d');
  });

  it('stays within 100 characters for a source address of 100', async () => {
    const slug = await restoreSlug('a'.repeat(100));
    expect(slug).toHaveLength(100);
    expect(slug.endsWith('a-restored-1a2b3c4d')).toBe(true);
  });

  it('moves on when an Event of another club holds it', async () => {
    const elsewhere = {
      id: 'paris-1',
      organization_id: 'org-paris',
      slug: 'fal-restored-1a2b3c4d',
      name: 'FAL',
      status: 'draft',
    };
    expect(await restoreSlug('fal', [elsewhere])).toBe('fal-restored-1a2b3c4d-2');
  });
});
