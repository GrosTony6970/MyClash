import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { filtersFor, queriedTables, type SupabaseRow } from '../../common/testing/supabase-chain';
import { ANON, displayRow, serviceOn } from './staff.service.display.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The TV shows a team bout's declared pair before its Start (slice 5, Calls 6, 18): its payload
 * carries the pair as the bout's summary does (`summaryTeams`). Lyon (red) meets Paris (blue). A
 * fault in the read never costs the score.
 */

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const embed = (id: string, name: string) => ({ id, name, color: null, logo_url: null });

const teamBout = (over: SupabaseRow = {}): SupabaseRow =>
  displayRow('m1', {
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: LYON,
    blue_team_id: PARIS,
    red: null,
    blue: null,
    red_team: embed(LYON, 'Lyon Blades'),
    blue_team: embed(PARIS, 'Paris Edge'),
    red_score: 4,
    blue_score: 2,
    ...over,
  });

/** One place of the pair, as `ORDERS_SELECT` reads it, and the filter's column. */
const place = (id: string, teamId: string, position: number): SupabaseRow => ({
  id,
  match_id: 'm1',
  team_id: teamId,
  place: 1,
  position,
  team_slot_id: null,
  client_uuid: 'pair-1',
  recorded_at: '2026-12-01T10:00:00+00:00',
  voided: false,
  team_slots: null,
});
const ORDERS = [place('o-1', LYON, 3), place('o-2', PARIS, 2)];
const PAIR = {
  clientUuid: 'pair-1',
  recordedAt: '2026-12-01T10:00:00.000Z',
  teams: [
    { teamId: LYON, places: [{ position: 3, teamSlotId: null, name: null, removed: false }] },
    { teamId: PARIS, places: [{ position: 2, teamSlotId: null, name: null, removed: false }] },
  ],
};

let warned: () => string[];

beforeEach(() => {
  vi.restoreAllMocks();
  warned = warningsOf('SummaryTeams');
});

describe('StaffService.getPublicMatchDisplay: the declared pair', () => {
  it('gives a team bout its pair, read by the bout', async () => {
    const { service, from } = serviceOn([teamBout()], undefined, [], undefined, ORDERS);

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect(payload).toMatchObject({ orders: PAIR, redScore: 4 });
    expect(filtersFor(from, 'match_orders', 'in')[0]).toEqual(['match_id', ['m1']]);
    expect(warned()).toEqual([]);
  });

  it('gives a team bout with no pair null', async () => {
    const { service } = serviceOn([teamBout()]);

    await expect(service.getPublicMatchDisplay('m1', ANON)).resolves.toMatchObject({
      orders: null,
    });
  });

  it('gives a bout of Fighters null, and reads no pair', async () => {
    const { service, from } = serviceOn([displayRow('m1')], undefined, [], undefined, ORDERS);

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect(payload).toMatchObject({ orders: null });
    expect(queriedTables(from)).not.toContain('match_orders');
  });

  it('a failed read makes the pair unknown and logs it once; the score and the teams stay', async () => {
    const { service, from } = serviceOn([teamBout()], undefined, [], undefined, ORDERS);
    const failed = failCall(from, { table: 'match_orders', verb: 'select' });

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect(failed()).toBe(true);
    expect(payload).toMatchObject({
      orders: 'unknown',
      redTeam: { size: 3, members: [] },
      redFighterName: 'Lyon Blades',
      redScore: 4,
      blueScore: 2,
    });
    expect(warned()).toEqual([
      'the declared orders of the bouts m1 were not read: connection_failure (08006)',
    ]);
  });

  it('sends no pair of a bout that came without its Tournament', async () => {
    warningsOf('OnPisteRead');
    const phases = { tournaments: { name: 'Longsword Open', status: 'running' } };
    const { service, from } = serviceOn([teamBout({ phases })], undefined, [], [], ORDERS);

    const payload = await service.getPublicMatchDisplay('m1', ANON);

    expect(payload).toMatchObject({ orders: null });
    expect(queriedTables(from)).not.toContain('match_orders');
  });
});
