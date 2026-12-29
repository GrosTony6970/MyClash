/** What a new Tournament on a Wessex League ruleset starts from (`createTournament`). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wessexDefaultConfig } from '@myclash/rulesets';
import { WESSEX_RULESET_CODES } from '@myclash/types/effective-rules';
import { assertOrgRole, seedHarness } from './create-tournament.fixtures';

describe('createTournament on a Wessex League ruleset', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgRole.mockResolvedValue(undefined);
  });

  it.each(WESSEX_RULESET_CODES)('starts %s from its own settings', async (code) => {
    const tf = seedHarness();
    await tf.svc.createTournament('e1', { slug: 's', name: 'T' } as never, 'u1');
    const { svc, rulesetConfig, seeded, version } = seedHarness();
    await svc.createTournament('e1', { slug: 's', name: 'T', rulesetCode: code } as never, 'u1');

    expect(rulesetConfig()).toEqual(wessexDefaultConfig(code));
    expect(version()).toBe('1.0.0');
    // The same targets and afterblow as TF_v1, so the same buttons on the pad.
    expect(seeded()).toEqual(tf.seeded());
    expect(seeded().afterblowMode).toBe('deductive');
  });

  it('keeps only the settings the ruleset has when the create sends some', async () => {
    const { svc, rulesetConfig } = seedHarness();
    const sent = { matchFormat: { pointCap: 7 }, winBonus: 5 };
    const dto = { slug: 's', name: 'T', rulesetCode: 'Wessex_League', rulesetConfig: sent };
    await svc.createTournament('e1', dto as never, 'u1');

    const { matchFormat } = wessexDefaultConfig('Wessex_League');
    expect(rulesetConfig()).toEqual({ matchFormat: { ...matchFormat, pointCap: 7 } });
  });
});
