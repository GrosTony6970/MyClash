import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { EVENT, LICE, alerts, at, makeService, poolMatch, seed } from './match-placement.fixtures';
import type { MatchPlacement } from './match-placement.service';

/**
 * A bout that has started keeps its piste and its time, whoever moves it and however (ruling 1851). Every door that places bouts comes here, so the refusal is here.
 */
describe('placing a bout that has started', () => {
  beforeEach(() => alerts.refresh.mockClear());

  const PLACE = { lice_id: LICE, scheduled_at: at('09:00') };
  const place = (over: Partial<MatchPlacement> = {}): MatchPlacement => ({
    matchId: 'm-1',
    liceId: LICE,
    scheduledAt: at('09:00'),
    ...over,
  });
  const world = (status: string) =>
    makeService(
      seed({ matches: { rows: [poolMatch('m-1', { ...PLACE, status }), poolMatch('m-2')] } }),
    );

  it.each([
    ['another time', place({ scheduledAt: at('10:00') })],
    ['no piste', place({ liceId: null })],
    ['off the board', place({ liceId: null, scheduledAt: null })],
    ['a typed length', place({ plannedDurationOverrideMinutes: 9 })],
  ])('refuses %s, by a code, and writes no row of the batch', async (_, moved) => {
    const { service, supabase } = world('running');
    const batch = [{ matchId: 'm-2', liceId: null, scheduledAt: null }, moved];

    const refused = await service.placeMatches(EVENT, batch).catch((err: unknown) => err);

    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toMatchObject({
      code: 'bout_started',
      count: 1,
    });
    expect(writesTo(supabase, 'matches')).toEqual([]);
    expect(alerts.refresh).not.toHaveBeenCalled();
    expect(selectsFor(supabase.from, 'matches')[0]).toBe(
      'id, phase_id, planned_duration_override_minutes, status, lice_id, scheduled_at',
    );
  });

  it.each(['running', 'paused', 'completed'])(
    'refuses a %s bout, with checkOnly too',
    async (s) => {
      const { service } = world(s);
      const moved = [place({ scheduledAt: at('10:00') })];
      await expect(service.placeMatches(EVENT, moved, { checkOnly: true })).rejects.toThrow(
        ConflictException,
      );
    },
  );

  it.each(['scheduled', 'voided'])('moves a %s bout', async (status) => {
    const { service, supabase } = world(status);
    await service.placeMatches(EVENT, [place({ scheduledAt: at('10:00') })]);
    expect(writesTo(supabase, 'matches')).toHaveLength(1);
  });

  it.each([
    ['no place', {}],
    ['a piste and no time', { lice_id: LICE }],
  ])('places one that was fought with %s: it has none to keep', async (_, over) => {
    const forfeited = poolMatch('m-1', { status: 'completed', ...over });
    const { service, supabase } = makeService(seed({ matches: { rows: [forfeited] } }));
    await service.placeMatches(EVENT, [place()]);
    expect(writesTo(supabase, 'matches')).toHaveLength(1);
  });

  it('takes a batch that names it where it is, and does not write it', async () => {
    // The same instant as the database writes it.
    const { service, supabase } = world('completed');
    const same = place({ scheduledAt: '2026-05-21T09:00:00+00:00' });
    const other = { matchId: 'm-2', liceId: LICE, scheduledAt: at('09:30') };

    await service.placeMatches(EVENT, [same, other]);

    expect(writesTo(supabase, 'matches')).toHaveLength(1);
    expect(alerts.refresh).toHaveBeenCalledExactlyOnceWith(['m-2']);
  });

  it('asks the status again as it writes, and says so when a bout started in between', async () => {
    // The read sees it waiting; the write finds no row it may touch.
    const { service, supabase } = makeService(
      seed({
        matches: [
          { data: [poolMatch('m-1', PLACE)], error: null },
          { data: [], error: null },
        ],
      }),
    );

    const off = [place({ liceId: null, scheduledAt: null })];
    await expect(service.placeMatches(EVENT, off)).rejects.toMatchObject({
      response: { code: 'bout_started', count: 1, applied: 0, total: 1 },
    });

    expect(writesTo(supabase, 'matches')[0]!.filters).toContainEqual({
      method: 'eq',
      args: ['status', 'scheduled'],
    });
    expect(alerts.refresh).not.toHaveBeenCalled();
  });
});
