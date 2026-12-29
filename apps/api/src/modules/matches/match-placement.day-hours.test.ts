import type { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { EVENT, LICE, at, makeService, poolMatch, seed, sheet } from './match-placement.fixtures';

/**
 * No bout is placed outside the hours of its day (rulings 1877, 1878). The Event opens from 08:00 to
 * 19:00 and a Pool bout lasts ten minutes, so the last one starts at 18:50.
 */
const HOURS = {
  dayStartTime: '08:00',
  dayEndTime: '19:00',
  dayHours: [{ dayIndex: 1, start: '10:00', end: '16:00' }],
  poolMatchDurationMinutes: 10,
};
const world = (over: Record<string, unknown> = {}) =>
  makeService(
    seed({ event_programme_configs: sheet(HOURS), matches: { rows: [poolMatch('m-1', over)] } }),
  );
const refusalOf = (change: Promise<unknown>) =>
  change.then(
    () => null,
    (err: ConflictException) => err.getResponse() as Record<string, unknown>,
  );

beforeEach(quietFailedCalls);

describe('placing a bout outside the hours of its day', () => {
  it.each([
    ['the last one that ends in time', at('18:50'), null],
    [
      'one that would end after',
      at('18:51'),
      { from: '18:51', to: '19:01', hold: { end: '20:00' } },
    ],
    ['one before the opening', at('07:50'), { from: '07:50', hold: { start: '07:00' } }],
    ['one on a day with its own hours', '2026-05-22T09:00:00.000Z', { dayIndex: 1 }],
    ['one inside those hours', '2026-05-22T10:00:00.000Z', null],
  ])('%s', async (_, scheduledAt, facts) => {
    const { service, supabase } = world();
    const refusal = await refusalOf(
      service.placeMatches(EVENT, [{ matchId: 'm-1', liceId: LICE, scheduledAt }]),
    );
    if (facts === null) expect(refusal).toBeNull();
    else expect(refusal).toMatchObject({ code: 'outside_day_hours', ...facts });
    expect(supabase.writes).toHaveLength(facts === null ? 1 : 0);
  });

  it('is refused with no piste too: a time is a place', async () => {
    const { service } = world();
    const placement = { matchId: 'm-1', liceId: null, scheduledAt: at('20:00') };
    const refusal = await refusalOf(service.placeMatches(EVENT, [placement]));
    expect(refusal).toMatchObject({
      code: 'outside_day_hours',
      thing: { kind: 'bout', matchId: 'm-1' },
    });
  });

  it('is judged with the length typed with it', async () => {
    const { service } = world();
    const placement = {
      matchId: 'm-1',
      liceId: LICE,
      scheduledAt: at('18:50'),
      plannedDurationOverrideMinutes: 15,
    };
    expect(await refusalOf(service.placeMatches(EVENT, [placement]))).toMatchObject({
      to: '19:05',
    });
  });

  it('lets a bout already outside change its piste, and leave', async () => {
    // Its day was longer when it was placed: taking its place away, or its piste, adds nothing outside.
    const { service } = world({ lice_id: null, scheduled_at: at('20:00') });
    const keepTime = [{ matchId: 'm-1', liceId: LICE, scheduledAt: at('20:00') }];
    expect(await refusalOf(service.placeMatches(EVENT, keepTime))).toBeNull();
    const leave = [{ matchId: 'm-1', liceId: null, scheduledAt: null }];
    expect(await refusalOf(service.placeMatches(EVENT, leave))).toBeNull();
  });
});
