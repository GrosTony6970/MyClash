/**
 * A change of kind with a series of duels stored (closing review 3, I2). A switch writes only the
 * kind columns, never the format, so a team Tournament that stores duels and is switched to
 * individual would play every bout as a series of duels. The save judges the format it leaves
 * against the new kind, and refuses `duels_on_individual`, the same refusal and words as a format
 * save: the organiser removes the duels first.
 */
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { assertOrgRole, harness, ON_TF_1_0_0, OWN, type Row } from './rules-write.fixtures';
import { writesTo } from '../../common/testing/supabase-chain';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const DUELS = {
  pool: { count: 3, fightAll: true },
  bracket: { count: 3, fightAll: false },
  finals: { count: 3, fightAll: false },
};
const TEAM: Row = {
  ...ON_TF_1_0_0,
  entrant_kind: 'team',
  team_default_size: 3,
  max_waitlist: null,
};
const WITH_DUELS: Row = {
  ...TEAM,
  ruleset_config: { ...OWN, matchFormat: { ...OWN.matchFormat, teamDuels: DUELS } },
};

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('a team Tournament switched to individual', () => {
  it('is refused while its format holds duels (`duels_on_individual`), and nothing is written', async () => {
    const h = harness(WITH_DUELS);

    const error = await h.svc
      .updateTournament('t1', { entrantKind: 'individual' } as never, 'u1')
      .then(
        () => null,
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'duels_on_individual',
      message: 'A series of duels can only be used by a team Tournament.',
    });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('is switched as before when its format holds no duels', async () => {
    const h = harness(TEAM);

    await h.svc.updateTournament('t1', { entrantKind: 'individual' } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ entrant_kind: 'individual' });
  });

  it('keeps its duels on any save that does not change its kind', async () => {
    const h = harness(WITH_DUELS);

    await h.svc.updateTournament('t1', { entrantKind: 'team', name: 'Team Sabre' } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ name: 'Team Sabre' });
  });
});
