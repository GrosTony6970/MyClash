/**
 * The follow after a Pool writer, for an individual Tournament (slice 9, ruling 1375; Calls 15,
 * 28): each Fighter out of the Tournament is settled again, with no hand change, in the order they
 * went out (ruling 131), with one held hand-off. Anna withdrew at 10:00, Ben at 09:00; Carla is in.
 */
import { Logger } from '@nestjs/common';
import { FFAMHE_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { fighterStatusOver, statusCollaborators } from './fighter-status.fixtures';
import type { SettleResult } from './fighter-status.service';

const T = 't-longsword';
const USER = 'u-marc';
const ANNA = 'reg-anna';
const BEN = 'reg-ben';
const CARLA = 'reg-carla';

const registration = (id: string, status: string, outSince: string | null = null) =>
  ({ id, tournament_id: T, status, out_since: outSince }) as SupabaseRow;

/** The rules in force, as the settle reads them for the built-in penalty ruleset. */
const RULES = { ...FFAMHE_FORFEIT_RULES, firstBlackCard: 'match', secondBlackCard: 'tournament' };

const SETTLED: SettleResult = {
  before: 'withdrawn',
  after: 'withdrawn',
  forfeited: 1,
  broughtBack: 0,
  moved: true,
};

function follow(registrations: SupabaseRow[]) {
  const db = mockSupabase({
    registrations: { rows: registrations },
    tournaments: {
      rows: [{ id: T, event_id: 'e-1', penalty_ruleset_id: null, forfeit_rules: null }],
    },
    events: { rows: [{ id: 'e-1', penalty_ruleset_id: null }] },
    penalty_rulesets: {
      rows: [
        {
          id: 'built-in',
          built_in: true,
          owner_organization_id: null,
          first_black_card_forfeit: 'match',
          second_black_card_forfeit: 'tournament',
          forfeit_rules: FFAMHE_FORFEIT_RULES,
        },
      ],
    },
  });
  const deps = statusCollaborators();
  const service = fighterStatusOver(db, deps);
  // Each settle completes a bout of the Pool, handed to the held hand-off: the follow hands the
  // Pool on once, after the last.
  const settle = vi.spyOn(service, 'settle').mockImplementation(async (input, held) => {
    if (!held!.boutPerUnit.has('p-pool'))
      held!.boutPerUnit.set('p-pool', `m-${input.registrationId}`);
    return SETTLED;
  });
  return { db, deps, service, settle };
}

const OUT = [
  registration(ANNA, 'withdrawn', '2026-12-10T10:00:00.000Z'),
  registration(BEN, 'withdrawn', '2026-12-10T09:00:00.000Z'),
  registration(CARLA, 'checked_in'),
];

describe('followOutFighters', () => {
  it('settles Ben, then Anna, with no hand change, and one held hand-off', async () => {
    const { deps, service, settle } = follow(OUT);

    await service.followOutFighters(T, { userId: USER });

    expect(settle.mock.calls.map(([input]) => input)).toStrictEqual([
      { registrationId: BEN, tournamentId: T, rules: RULES, actor: { userId: USER } },
      { registrationId: ANNA, tournamentId: T, rules: RULES, actor: { userId: USER } },
    ]);
    const [first, second] = settle.mock.calls.map(([, held]) => held);
    expect(first).toBeDefined();
    expect(second).toBe(first);
    // The held hand-off, run once after the last.
    expect(deps.matchCompletion.onMatchCompleted.mock.calls).toEqual([[`m-${BEN}`]]);
  });

  it('reads the out Fighters as `outSinceByEntrantOf` does: paged by id, with their spell', async () => {
    const { db, service } = follow(OUT);

    await service.followOutFighters(T, { userId: USER });

    expect(selectsFor(db.from, 'registrations')).toEqual(['id, out_since', 'id, out_since']);
    expect(filtersFor(db.from, 'registrations', 'eq')).toEqual([
      ['tournament_id', T],
      ['tournament_id', T],
    ]);
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual([
      ['status', ['withdrawn', 'disqualified']],
      ['status', ['withdrawn', 'disqualified']],
    ]);
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([['id', BEN]]);
  });

  it('nobody out: the one read, and no settle, no rpc', async () => {
    const { db, deps, service, settle } = follow([registration(CARLA, 'checked_in')]);

    await service.followOutFighters(T, { userId: USER });

    expect(queriedTables(db.from)).toEqual(['registrations']);
    expect(settle).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(deps.matchCompletion.onMatchCompleted).not.toHaveBeenCalled();
  });

  it('a settle that fails is logged and kept; the other still runs, then it throws naming it', async () => {
    const { deps, service, settle } = follow(OUT);
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    settle.mockRejectedValueOnce(new Error('deadlock detected'));

    await expect(service.followOutFighters(T, { userId: USER })).rejects.toThrow(
      `The out Fighters of Tournament ${T} did not all follow: Registration ${BEN}: deadlock detected`,
    );
    expect(settle.mock.calls.map(([input]) => input.registrationId)).toEqual([BEN, ANNA]);
    // Anna's bout is still handed on, before the throw.
    expect(deps.matchCompletion.onMatchCompleted.mock.calls).toEqual([[`m-${ANNA}`]]);
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      `Registration ${BEN} did not follow a Pool write`,
    ]);
    logged.mockRestore();
  });

  it('and the hand-off fails too: it throws naming both, each logged', async () => {
    const { deps, service, settle } = follow(OUT);
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    settle.mockRejectedValueOnce(new Error('deadlock detected'));
    deps.matchCompletion.onMatchCompleted.mockRejectedValue(new Error('socket hang up'));

    await expect(service.followOutFighters(T, { userId: USER })).rejects.toThrow(
      `The out Fighters of Tournament ${T} did not all follow: Registration ${BEN}: deadlock detected; the hand-off: socket hang up`,
    );
    expect(deps.matchCompletion.onMatchCompleted.mock.calls).toEqual([[`m-${ANNA}`]]);
    expect(logged.mock.calls.map(([line]) => line)).toEqual([
      `Registration ${BEN} did not follow a Pool write`,
      'The Pools were not handed on after a Pool write',
    ]);
    logged.mockRestore();
  });
});
