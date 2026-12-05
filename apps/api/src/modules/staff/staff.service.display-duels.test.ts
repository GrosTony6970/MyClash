import { describe, expect, it } from 'vitest';
import { duelListOf, type ClosedRoundLike } from '@myclash/types/duels';
import type { BoutTeamAnswer, OnPisteRow } from '@myclash/types/lineups';
import {
  DUEL_LIST,
  DUEL_ROUNDS,
  DUEL_RULES,
  LYON,
  PARIS,
  RUNNING_IN_DUEL_4,
  duelPicks,
} from '../matches/duel-list.fixtures';
import { ANON, displayRow, serviceOn } from './staff.service.display.fixtures';

/**
 * The TV payload carries what the TV lists a series of duels from (slice 6 plan, call 23): the
 * bout's closed duels (`roundsJson`, as `rounds_json` holds them) and its line-up rows, each with
 * its duel. The TV runs `duelListOf` over them (B8) and must list what "who scored" lists: one
 * fixture through both (`duel-list.fixtures.ts`).
 */

const team = (id: string, name: string) => ({ id, name, color: null, logo_url: null });

const duelBout = (over: Record<string, unknown> = {}) =>
  displayRow('m1', {
    red_registration_id: null,
    blue_registration_id: null,
    red_team_id: LYON,
    blue_team_id: PARIS,
    red: null,
    blue: null,
    red_team: team(LYON, 'Lyon Blades'),
    blue_team: team(PARIS, 'Paris Edge'),
    match_rules: DUEL_RULES,
    ...RUNNING_IN_DUEL_4,
    ...over,
  });

async function payloadOf(bout: Record<string, unknown>) {
  const { service } = serviceOn([bout], undefined, duelPicks('m1'));
  return service.getPublicMatchDisplay('m1', ANON);
}

const seatsOf = (team: BoutTeamAnswer | undefined, id: string) =>
  team && team !== 'unknown' ? { id, size: team.size } : null;

describe('StaffService.getPublicMatchDisplay: a series of duels', () => {
  it('carries the closed duels as `rounds_json` holds them', async () => {
    expect((await payloadOf(duelBout())).roundsJson).toEqual(DUEL_ROUNDS);
  });

  it('a bout with no closed round carries none', async () => {
    expect((await payloadOf(duelBout({ rounds_json: null }))).roundsJson).toBeNull();
  });

  it('lists from them, and its line-up rows, the duels "who scored" lists', async () => {
    const payload = await payloadOf(duelBout());
    const plan = { rounds: 4, fightAll: true, extra: false, duels: true };

    const list = duelListOf(
      payload.roundsJson as ClosedRoundLike[],
      payload.lineups as OnPisteRow[],
      { red: seatsOf(payload.redTeam, LYON), blue: seatsOf(payload.blueTeam, PARIS) },
      plan,
    );

    expect(list).toEqual(DUEL_LIST);
  });
});
