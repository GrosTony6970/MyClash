import { describe, expect, it } from 'vitest';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { formatOfPhases } from './archive-format';
import { makeService } from './archive.fixtures';

/**
 * An archive made before the format cards (S3, Task 5). Story: the Lyon Open archived its Open
 * Sabre in November: Pools, then a double elimination, and no format (or one of S2 with no start
 * or ending). Restored, its format would read "Pools, then single elimination", and 0322 would
 * refuse its double elimination. The restore widens the format only as far as the phases it brings
 * need, and never narrows it: an archive taken mid-pools keeps its bracket to come.
 */
const S2_ONE_ROUND = { poolRounds: 1, cuts: [], ranking: 'last-round' };

describe('formatOfPhases', () => {
  it('widens a format to the double elimination it has, with no format or one missing the key', () => {
    const wanted = { ...DEFAULT_FORMAT, ending: 'double_elim' };
    expect(formatOfPhases(null, ['pool', 'double_elim'])).toEqual(wanted);
    expect(formatOfPhases(undefined, ['pool', 'double_elim'])).toEqual(wanted);
    expect(formatOfPhases(S2_ONE_ROUND, ['pool', 'double_elim'])).toEqual(wanted);
  });

  it('adds Swiss to the start, beside Pools or alone', () => {
    expect(formatOfPhases(null, ['pool', 'swiss'])).toMatchObject({ start: 'pools-swiss' });
    expect(formatOfPhases(null, ['swiss', 'single_elim'])).toMatchObject({
      start: 'pools-swiss',
      ending: 'single_elim',
    });
  });

  it('keeps the stored value when every phase fits it: an archive taken mid-pools, or of S3', () => {
    expect(formatOfPhases(null, ['pool'])).toBeNull();
    expect(
      formatOfPhases({ ...S2_ONE_ROUND, poolRounds: 2, cuts: [{ goOn: 8, by: 'overall' }] }, [
        'pool',
      ]),
    ).toBeNull();
    expect(formatOfPhases(withCard(DEFAULT_FORMAT, 'swiss-single'), ['swiss'])).toBeNull();
  });
});

describe('the restore of an archive made before the format cards', () => {
  const EVENT = { id: 'event-1', organization_id: 'org-1', slug: 'lyon', name: 'Lyon Open' };

  async function restored(tournament: Record<string, unknown>, phases: Record<string, unknown>[]) {
    const { service, inserted } = makeService({
      events: [EVENT],
      tournaments: [tournament],
      phases,
    });
    const archive = await service.generateEventArchive('event-1', 'user-1', {
      include: 'structure',
    });
    await service.restoreArchiveCopy(Buffer.from(JSON.stringify(archive)), 'user-1', {
      targetOrganizationId: 'org-1',
      confirmation: 'RESTORE MYCLASH ARCHIVE',
    });
    return inserted;
  }

  it('writes the widened format of a Tournament whose double elimination it brings', async () => {
    const inserted = await restored(
      { id: 't-1', event_id: 'event-1', slug: 'sabre', name: 'Open Sabre' },
      [
        { id: 'ph-1', tournament_id: 't-1', type: 'pool' },
        { id: 'ph-2', tournament_id: 't-1', type: 'double_elim' },
      ],
    );

    expect(inserted.tournaments?.[0]).toMatchObject({
      format_json: { ...DEFAULT_FORMAT, ending: 'double_elim' },
    });
  });
});
