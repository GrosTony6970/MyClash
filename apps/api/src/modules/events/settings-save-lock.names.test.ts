/**
 * The name of a scoring button is no rule (ruling "Button values"): after the first bout the
 * organiser still renames "Head" to "Mask", while its points stay locked. A taken save gives the
 * bouts not yet started the new copy, so the new name reaches their pads; a bout started keeps its
 * own (the database's stamp, proven by `scripts/lib/match-rules-probe.mjs`).
 *
 * Over the REAL `updateTournament`, the real fingerprint and seeded tables (`rules-write.fixtures`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restampUnstartedMatches } from '../phases/match-ruleset';
import type * as MatchRuleset from '../phases/match-ruleset';
import { assertOrgRole, harness, ON_TF_1_0_0, refusal, type Row } from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

const STARTED = {
  phases: { rows: [{ id: 'p1', type: 'pool', tournament_id: 't1' }] },
  matches: { rows: [{ id: 'm1', phase_id: 'p1', status: 'completed', match_number_label: null }] },
};
const button = (label: string, value: number) => ({ label, value, visible: true });
const NAMED: Row = {
  ...ON_TF_1_0_0,
  scoring_config_json: {
    buttons: { clean: [button('Head', 3), button('Limb', 1)], afterblow: [] },
  },
};
const save = (clean: ReturnType<typeof button>[]) =>
  ({ scoringConfig: { buttons: { clean } } }) as never;

describe('the buttons of a Tournament whose bouts have started', () => {
  it('takes a new name, and gives it to the bouts not started', async () => {
    const h = harness(NAMED, {}, STARTED);
    await h.svc.updateTournament('t1', save([button('Mask', 3), button('Limb', 1)]), 'u1');
    expect(h.scoring()?.buttons.clean.map((b) => b.label)).toEqual(['Mask', 'Limb']);
    expect(vi.mocked(restampUnstartedMatches).mock.calls.map((call) => call[1])).toEqual(['t1']);
  });

  it('refuses new points without the audit', async () => {
    const h = harness(NAMED, {}, STARTED);
    const refused = await refusal(
      h.svc.updateTournament('t1', save([button('Head', 2), button('Limb', 1)]), 'u1'),
    );
    expect(refused.body['code']).toBe('rules_change_needs_audit');
    expect(restampUnstartedMatches).not.toHaveBeenCalled();
  });
});
