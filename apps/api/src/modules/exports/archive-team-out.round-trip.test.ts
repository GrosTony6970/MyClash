import { describe, expect, it } from 'vitest';
import type { MyClashArchive } from './archive.types';
import { makeService } from './archive.fixtures';

/**
 * A team's out status (0308, slice 8; rulings 1338, 1341), exported and restored. The archive copies
 * `teams` whole (`select('*')`), so the two columns travel: a copy of Lyon, taken out as Withdrawn,
 * is still out, since the same time. An archive made before 0308 has neither key: its teams
 * restore in, both columns null, so `teams_out_since_follows_status` holds. In both scopes, since
 * `teams` is carried in both.
 */
const CONFIRMATION = 'RESTORE MYCLASH ARCHIVE';
const OUT_SINCE = '2026-12-06T13:30:00+00:00';

const ROWS = {
  events: [
    { id: 'event-1', organization_id: 'org-1', slug: 'fal', name: 'FAL', status: 'completed' },
    { id: 'event-2', organization_id: 'org-1', slug: 'other', name: 'Other', status: 'draft' },
  ],
  tournaments: [{ id: 't-1', event_id: 'event-1', slug: 'ls', name: 'LS', entrant_kind: 'team' }],
  teams: [
    {
      id: 'tm-lyon',
      tournament_id: 't-1',
      name: 'Lyon',
      slug: 'lyon',
      size: 3,
      out_status: 'withdrawn',
      out_since: OUT_SINCE,
    },
    {
      id: 'tm-paris',
      tournament_id: 't-1',
      name: 'Paris',
      slug: 'paris',
      size: 3,
      out_status: null,
      out_since: null,
    },
  ],
};

type Service = ReturnType<typeof makeService>['service'];

const SCOPES = [
  {
    scope: 'event',
    generate: (service: Service) =>
      service.generateEventArchive('event-1', 'user-1', { include: 'structure' }),
    target: { targetOrganizationId: 'org-1' },
  },
  {
    scope: 'tournament',
    generate: (service: Service) =>
      service.generateTournamentArchive('t-1', 'user-1', { include: 'structure' }),
    target: { targetEventId: 'event-2' },
  },
] as const;

const restore = (service: Service, archive: MyClashArchive, target: object) =>
  service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
    ...target,
    confirmation: CONFIRMATION,
  });

const teamNamed = (rows: Record<string, unknown>[] | undefined, name: string) =>
  rows?.find((row) => row['name'] === name);

describe.each(SCOPES)(
  "a team's out status in an archive ($scope scope)",
  ({ generate, target }) => {
    it('travels: the copy of an out team is out, since the same time; a team in stays in', async () => {
      const { service, inserted } = makeService(structuredClone(ROWS));
      await restore(service, await generate(service), target);

      const lyon = teamNamed(inserted.teams, 'Lyon');
      expect(lyon?.['id']).not.toBe('tm-lyon');
      expect(lyon).toMatchObject({ out_status: 'withdrawn', out_since: OUT_SINCE });
      expect(teamNamed(inserted.teams, 'Paris')).toMatchObject({
        out_status: null,
        out_since: null,
      });
    });

    it('an archive made before 0308 restores its teams in: neither key is written', async () => {
      const { service, inserted } = makeService(structuredClone(ROWS));
      const archive = await generate(service);
      for (const row of archive.data.teams ?? []) {
        delete row['out_status'];
        delete row['out_since'];
      }
      await restore(service, archive, target);

      // The insert names neither column, so both take their null: the team is in, and the tie of
      // `teams_out_since_follows_status` holds.
      const lyon = teamNamed(inserted.teams, 'Lyon');
      expect(lyon).toBeDefined();
      expect(lyon).not.toHaveProperty('out_status');
      expect(lyon).not.toHaveProperty('out_since');
    });
  },
);
