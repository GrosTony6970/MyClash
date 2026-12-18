import { describe, expect, it } from 'vitest';
import { makeService } from './archive.fixtures';

/**
 * The pool rounds in an archive (0313). Story: the Lyon Open archived its Open Sabre before 0313,
 * with one Pool phase and no format; the Winter Games archived a Tournament of two rounds. Restored,
 * the first inserts its phase with no round, so the database gives it round 1, and no format; the
 * second keeps both rounds and its format.
 */
const EVENT = { id: 'event-1', organization_id: 'org-1', slug: 'lyon', name: 'Lyon Open' };
const TWO = { poolRounds: 2, cuts: [{ goOn: 8, by: 'overall' }], ranking: 'stage-first' };

async function restored(tournament: Record<string, unknown>, phases: Record<string, unknown>[]) {
  const { service, inserted } = makeService({ events: [EVENT], tournaments: [tournament], phases });
  const archive = await service.generateEventArchive('event-1', 'user-1', {
    include: 'structure',
  });
  await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
    targetOrganizationId: 'org-1',
    confirmation: 'RESTORE MYCLASH ARCHIVE',
  });
  return inserted;
}

describe('the restore of pool rounds', () => {
  it('inserts the phase of an archive made before 0313 with no round, and its Tournament with no format', async () => {
    const inserted = await restored(
      { id: 't-1', event_id: 'event-1', slug: 'sabre', name: 'Open Sabre' },
      [{ id: 'ph-1', tournament_id: 't-1', type: 'pool' }],
    );

    expect(inserted.phases).toEqual([expect.objectContaining({ type: 'pool' })]);
    expect(inserted.phases?.[0]).not.toHaveProperty('round');
    expect(inserted.tournaments?.[0]).not.toHaveProperty('format_json');
  });

  it('keeps both rounds of a Tournament of two rounds, and its format', async () => {
    const inserted = await restored(
      { id: 't-1', event_id: 'event-1', slug: 'sabre', name: 'Open Sabre', format_json: TWO },
      [
        { id: 'ph-1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null },
        {
          id: 'ph-2',
          tournament_id: 't-1',
          type: 'pool',
          round: 2,
          drawn_at: '2026-12-15T13:00:00Z',
        },
      ],
    );

    expect(inserted.tournaments).toEqual([expect.objectContaining({ format_json: TWO })]);
    expect(inserted.phases?.map((phase) => [phase['round'], phase['drawn_at']])).toEqual([
      [1, null],
      [2, '2026-12-15T13:00:00Z'],
    ]);
  });

  it("a team Tournament's drawn round 2 names the copy's teams in its stored draw (ruling 1427)", async () => {
    const { service, inserted } = makeService({
      events: [EVENT],
      tournaments: [
        { id: 't-1', event_id: 'event-1', slug: 'relay', name: 'Relay', entrant_kind: 'team' },
      ],
      teams: [
        { id: 'team-a', tournament_id: 't-1', name: 'Lyon', slug: 'lyon', size: 3 },
        { id: 'team-b', tournament_id: 't-1', name: 'Nice', slug: 'nice', size: 3 },
      ],
      phases: [
        { id: 'ph-1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null },
        {
          id: 'ph-2',
          tournament_id: 't-1',
          type: 'pool',
          round: 2,
          drawn_at: '2026-12-15T13:00:00Z',
          config_json: {
            draw: {
              field: ['team-a', 'team-b'],
              tiePicks: [['team-b']],
              tiers: { upper: ['team-a'], lower: ['team-b'] },
            },
          },
        },
      ],
    });
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });
    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });

    const copies = new Map((inserted.teams ?? []).map((team) => [team['name'], team['id']]));
    const lyon = copies.get('Lyon');
    const nice = copies.get('Nice');
    expect(lyon).toBeDefined();
    expect(lyon).not.toBe('team-a');
    const draw = (inserted.phases?.[1]?.['config_json'] as { draw: Record<string, unknown> }).draw;
    expect(draw).toEqual({
      field: [lyon, nice],
      tiePicks: [[nice]],
      tiers: { upper: [lyon], lower: [nice] },
    });
  });
});
