import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { makeService } from './archive.fixtures';

/**
 * A Tournament has one bracket (G2.2, ruling 1145). A restore writes the phases an archive holds,
 * so it refuses an archive with two brackets for one Tournament before it writes anything. It does
 * not keep the newest and drop the other: the archive is the operator's data.
 */

const CONFIRMATION = 'RESTORE MYCLASH ARCHIVE';

const LONGSWORD = { id: 'tournament-1', event_id: 'event-1', slug: 'longsword', name: 'Longsword' };
const SABRE = { id: 'tournament-2', event_id: 'event-1', slug: 'sabre', name: 'Sabre' };

const phase = (id: string, tournamentId: string, type: string) => ({
  id,
  tournament_id: tournamentId,
  type,
  sort_order: 1,
  status: 'pending',
  config_json: {},
});

/** An archive of the FAL Event, or of its Longsword Tournament, holding these phases. */
function archiveOf(scope: 'event' | 'tournament', phases: Record<string, unknown>[]) {
  const tournaments = scope === 'event' ? [LONGSWORD, SABRE] : [LONGSWORD];
  const archive = {
    manifest: 'myclash.archive.v1',
    version: 1,
    generatedAt: '2026-11-29T10:00:00.000Z',
    scope,
    include: 'structure',
    source: {
      eventId: 'event-1',
      eventSlug: 'fal',
      eventName: 'FAL',
      eventStatus: 'completed',
      ...(scope === 'tournament'
        ? {
            tournamentId: 'tournament-1',
            tournamentSlug: 'longsword',
            tournamentStatus: 'completed',
          }
        : {}),
    },
    data: {
      events: [
        { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'completed' },
      ],
      tournaments,
      phases,
    },
    reports: { tournaments: [] },
  };
  return Buffer.from(JSON.stringify(archive));
}

/** The Event a Tournament archive is restored into. */
const TARGET = { id: 'event-9', organization_id: 'org-1', slug: 'target', status: 'draft' };

async function restore(scope: 'event' | 'tournament', phases: Record<string, unknown>[]) {
  const { service, inserted } = makeService({ events: [TARGET] });
  const target =
    scope === 'event' ? { targetOrganizationId: 'org-1' } : { targetEventId: TARGET.id };
  const answer = await service
    .restoreArchiveCopy(archiveOf(scope, phases), 'user-1', {
      ...target,
      confirmation: CONFIRMATION,
    })
    .catch((error: unknown) => error);
  return { answer, inserted };
}

const REFUSAL = {
  message:
    'This archive holds two brackets for one Tournament. A Tournament has one bracket, so the archive cannot be restored.',
  code: 'archive_two_brackets',
};

describe('a restore of an archive with two brackets for one Tournament', () => {
  it('an Event archive: refused before anything is written', async () => {
    const { answer, inserted } = await restore('event', [
      phase('pools', 'tournament-1', 'pool'),
      phase('bracket-a', 'tournament-1', 'single_elim'),
      phase('bracket-b', 'tournament-1', 'double_elim'),
    ]);

    expect(answer).toBeInstanceOf(BadRequestException);
    expect((answer as BadRequestException).getResponse()).toEqual(REFUSAL);
    expect(inserted).toEqual({});
  });

  it('a Tournament archive: every phase lands on the one Tournament, so two brackets are refused', async () => {
    // The second bracket names another Tournament; the restore puts it on Longsword's copy too.
    const { answer, inserted } = await restore('tournament', [
      phase('bracket-a', 'tournament-1', 'single_elim'),
      phase('bracket-b', 'tournament-2', 'single_elim'),
    ]);

    expect(answer).toBeInstanceOf(BadRequestException);
    expect((answer as BadRequestException).getResponse()).toEqual(REFUSAL);
    expect(inserted).toEqual({});
  });

  it('one bracket for each of two Tournaments is restored', async () => {
    const { answer, inserted } = await restore('event', [
      phase('pools', 'tournament-1', 'pool'),
      phase('bracket-a', 'tournament-1', 'single_elim'),
      phase('bracket-b', 'tournament-2', 'double_elim'),
    ]);

    expect(answer).toMatchObject({ scope: 'event' });
    expect(inserted.phases?.map((row) => row['type'])).toEqual([
      'pool',
      'single_elim',
      'double_elim',
    ]);
  });
});
