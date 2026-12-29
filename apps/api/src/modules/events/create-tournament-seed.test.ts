/**
 * createTournament seeds scoring_config_json from the ruleset's grammar.
 *
 * Before this, the column stayed NULL until a PATCH and `GET /match-config`
 * substituted DEFAULT_SCORING_CONFIG for NULL — so a federation scoring
 * head/torso/limb still got FFAMHE's +2/+1, 2-1/1-1 pad. createTournament had
 * no test at all; these are its first coverage.
 *
 * Its queries run in this order: events (getEventById), tournaments (slug
 * check), custom_rulesets (tf_config override lookup, inside
 * resolveRulesetConfigDefaults), tournaments (the INSERT), custom_rulesets
 * (freeze). resolveRulesetGrammar for a built-in reads the in-memory registry
 * and makes no query. The mock dispatches by TABLE NAME rather than an ordered
 * queue, which desyncs the moment a query is added — the matches mock lesson.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { EventsService } from './events.service';
import { buildSeededScoringConfig } from './ruleset-defaults';
import { validateTournamentRulesetConfig } from './tournament-config';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { assertOrgRole, makeChain, seedHarness } from './create-tournament.fixtures';

describe('createTournament — seeds scoring_config_json', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgRole.mockResolvedValue(undefined);
  });

  it('seeds the federal pad byte-for-byte for TF_v1', async () => {
    const { svc, seeded } = seedHarness();
    await svc.createTournament('e1', { slug: 's', name: 'T', rulesetCode: 'TF_v1' } as never, 'u1');

    const config = seeded();
    expect(config).toBeDefined();
    expect(config.afterblowMode).toBe('deductive');
    expect(config.buttons.clean.map((b) => b.label)).toEqual(['+2', '+1']);
    expect(config.buttons.afterblow.map((b) => b.label)).toEqual(['2-1', '1-1']);
    expect(config.display.sideColors).toEqual({ red: 'red', blue: 'blue' });
    expect(config.display.quickPenalties).toEqual([]);
  });

  it('seeds a custom ruleset from its own grammar, not FFAMHE defaults', async () => {
    // Head/torso/limb with weighted afterblow — before seeding this got +2/+1
    // and 2-1/1-1 no matter what it declared.
    const { svc, seeded } = seedHarness({
      customRow: {
        tf_config: null,
        is_system: false,
        targets: [
          { name: 'Head', value: 3 },
          { name: 'Limb', value: 1 },
        ],
        has_afterblow: true,
        afterblow_mode: 'deductive',
        afterblow_valuation: 'weighted',
        afterblow_fixed_value: null,
        match_format_defaults: null,
        double_penalty_formula: null,
      },
    });
    await svc.createTournament(
      'e1',
      { slug: 's', name: 'T', rulesetCode: 'custom_hema', rulesetVersion: '1.0.0' } as never,
      'u1',
    );

    const config = seeded();
    expect(config.buttons.clean.map((b) => b.label)).toEqual(['+3', '+1']);
    // weighted → the full attacker x defender grid
    expect(config.buttons.afterblow.map((b) => b.label)).toEqual(['3-3', '3-1', '1-3', '1-1']);
    expect(config.afterblowMode).toBe('deductive');
  });

  it('seeds an EMPTY afterblow list for a ruleset without afterblow', async () => {
    // Not a missing key: a missing key gets ensureButtonArray to inject
    // DEFAULT_SCORING_CONFIG's 2-1/1-1 on the next PATCH, handing afterblow
    // buttons to a ruleset that has none.
    const { svc, seeded } = seedHarness({
      customRow: {
        tf_config: null,
        is_system: false,
        targets: [{ name: 'Hit', value: 1 }],
        has_afterblow: false,
        afterblow_mode: null,
        afterblow_valuation: null,
        afterblow_fixed_value: null,
        match_format_defaults: null,
        double_penalty_formula: null,
      },
    });
    await svc.createTournament(
      'e1',
      { slug: 's', name: 'T', rulesetCode: 'custom_noab', rulesetVersion: '1.0.0' } as never,
      'u1',
    );

    const config = seeded();
    expect(config.buttons.afterblow).toEqual([]);
    expect(config.buttons.clean.map((b) => b.label)).toEqual(['+1']);
    expect(config.afterblowMode).toBe('full');
  });

  it('seeds a base_code fork from the base defaults + its tf_config overrides', async () => {
    // A coded fork of TF_v1 (base_code set) must inherit TF_v1's static
    // defaults and layer the fork's tf_config on top — otherwise a picked fork
    // would seed an empty config and lose winBonus / matchFormat. The grammar
    // still comes from the fork's own columns.
    const { svc, seeded, rulesetConfig } = seedHarness({
      customRow: {
        base_code: 'TF_v1',
        base_version: '1.0.0',
        tf_config: { winBonus: 5 },
        is_system: false,
        targets: [
          { name: 'Deep', value: 2 },
          { name: 'Shallow', value: 1 },
        ],
        has_afterblow: true,
        afterblow_mode: 'deductive',
        afterblow_valuation: 'fixed',
        afterblow_fixed_value: 1,
        match_format_defaults: null,
        double_penalty_formula: null,
      },
    });
    await svc.createTournament(
      'e1',
      { slug: 's', name: 'T', rulesetCode: 'custom_ffamhe_fork', rulesetVersion: '1.0.0' } as never,
      'u1',
    );

    // ruleset_config = TFv1DefaultConfig merged with the fork's override.
    const cfg = rulesetConfig();
    expect(cfg?.['winBonus']).toBe(5); // the override wins
    expect(cfg?.['doublePenaltyFormula']).toBe('n*(n-1)/3'); // base default survives
    // scoring pad seeded from the fork's own grammar (the federal pad here).
    const config = seeded();
    expect(config.buttons.clean.map((b) => b.label)).toEqual(['+2', '+1']);
    expect(config.afterblowMode).toBe('deductive');
  });

  /**
   * `rulesetConfig` was accepted by the create DTO and then thrown away —
   * createTournament overwrote it with the ruleset's defaults and never merged
   * the caller's value. A create pinning matchFormat.pointCap stored the
   * default instead, silently, exactly the bug its sibling `scoringConfig` was
   * fixed for. Surfaced by tests/e2e/09-double-elim.spec.ts, which set a point
   * cap on create and then watched every match run to the default cap.
   */
  it('lets an explicit rulesetConfig override win, merged onto the defaults', async () => {
    const { svc, rulesetConfig } = seedHarness();
    await svc.createTournament(
      'e1',
      {
        slug: 's',
        name: 'T',
        rulesetCode: 'TF_v1',
        rulesetConfig: { matchFormat: { pointCap: 7 } },
      } as never,
      'u1',
    );

    const cfg = rulesetConfig();
    const matchFormat = cfg?.['matchFormat'] as Record<string, unknown> | undefined;
    expect(matchFormat?.['pointCap']).toBe(7);
    // A MERGE, not a replace: sibling match-format defaults must survive, and
    // so must the rest of the ruleset config around it.
    expect(Object.keys(matchFormat ?? {}).length).toBeGreaterThan(1);
    expect(cfg?.['winBonus']).toBeDefined();
  });

  it('stores the ruleset defaults untouched when no rulesetConfig is sent', async () => {
    // The overwhelmingly common path, including the create wizard (which sends
    // rulesetConfig by PATCH in step 2, never on create). Guards against the
    // override merge changing anything for callers that send nothing.
    const { svc, rulesetConfig } = seedHarness();
    await svc.createTournament('e1', { slug: 's', name: 'T', rulesetCode: 'TF_v1' } as never, 'u1');

    const matchFormat = rulesetConfig()?.['matchFormat'] as Record<string, unknown> | undefined;
    expect(matchFormat?.['pointCap']).toBe(10);
  });

  it('lets an explicit scoringConfig override win, merged like a PATCH', async () => {
    const { svc, seeded } = seedHarness();
    await svc.createTournament(
      'e1',
      {
        slug: 's',
        name: 'T',
        rulesetCode: 'TF_v1',
        scoringConfig: { afterblowMode: 'deductive' },
      } as never,
      'u1',
    );

    const config = seeded();
    // The override lands...
    expect(config.afterblowMode).toBe('deductive');
    // ...but the seeded buttons survive the deep merge rather than being wiped
    // by the partial override.
    expect(config.buttons.clean.map((b) => b.label)).toEqual(['+2', '+1']);
  });

  it("seeds a formula club ruleset's own buttons when the create carries settings", async () => {
    // The override is validated, and a validated config always carries a target list (the
    // federal +2/+1): the seed read it and gave a head/limb formula the federal pad.
    const { svc, seeded } = seedHarness({
      customRow: {
        tf_config: null,
        is_system: false,
        base_code: null,
        targets: [
          { name: 'Head', value: 3 },
          { name: 'Limb', value: 1 },
        ],
        has_afterblow: false,
        afterblow_mode: null,
        afterblow_valuation: null,
        afterblow_fixed_value: null,
        match_format_defaults: null,
        double_penalty_formula: null,
      },
    });
    await svc.createTournament(
      'e1',
      {
        slug: 's',
        name: 'T',
        rulesetCode: 'custom_head',
        rulesetVersion: '1.0.0',
        rulesetConfig: { matchFormat: { pointCap: 7 } },
      } as never,
      'u1',
    );

    expect(seeded().buttons.clean.map((b) => b.label)).toEqual(['+3', '+1']);
  });

  it('stores only the settings sent on a formula club ruleset, none of TF_v1 (ruling 53)', async () => {
    const { svc, rulesetConfig } = seedHarness({
      customRow: {
        tf_config: null,
        is_system: false,
        base_code: null,
        match_format_defaults: { softClockLimitSeconds: 30 },
        double_penalty_formula: null,
      },
    });
    await svc.createTournament(
      'e1',
      {
        slug: 's',
        name: 'T',
        rulesetCode: 'custom_head',
        rulesetVersion: '1.0.0',
        rulesetConfig: { matchFormat: { pointCap: 7 } },
      } as never,
      'u1',
    );

    // Its own seed (soft clock 30) with the cap sent on top; no winBonus, no forfeit rule: a
    // formula has neither, and the parse would fill both.
    expect(rulesetConfig()).toEqual({
      matchFormat: normalizeMatchFormatConfig({ softClockLimitSeconds: 30, pointCap: 7 }),
    });
  });

  const OWN_BEST_OF = { pool: 3, bracket: 5 };
  it.each([
    ['a formula club ruleset', { match_format_defaults: { bestOf: OWN_BEST_OF } }],
    [
      'a TF_v1 copy',
      {
        base_code: 'TF_v1',
        base_version: '1.0.0',
        tf_config: { matchFormat: { bestOf: OWN_BEST_OF } },
      },
    ],
  ])('starts a Tournament on %s from its own best-of, which the engine keeps', async (_k, own) => {
    const { svc, rulesetConfig } = seedHarness({
      customRow: {
        is_system: false,
        base_code: null,
        tf_config: null,
        match_format_defaults: null,
        double_penalty_formula: null,
        targets: [{ name: 'Hit', value: 1 }],
        has_afterblow: false,
        afterblow_mode: null,
        afterblow_valuation: null,
        ...own,
      },
    });
    const dto = { slug: 's', name: 'T', rulesetCode: 'custom_bo', rulesetVersion: '1.0.0' };
    await svc.createTournament('e1', dto as never, 'u1');

    const stored = rulesetConfig() as { matchFormat: { bestOf: unknown } };
    expect(stored.matchFormat.bestOf).toMatchObject(OWN_BEST_OF);
    // The parse every read of the Tournament's settings runs: a strip would happen here.
    const parsed = validateTournamentRulesetConfig('custom_bo', stored);
    expect(parsed.matchFormat.bestOf).toMatchObject(OWN_BEST_OF);
  });

  // The wizard's create says its step; a script, the assistant and MCP do not.
  it.each([
    ['records the step the wizard sends', { wizardStep: 1 }, 1],
    ['records no step when the caller sends none', {}, null],
  ])('%s', async (_, sent, recorded) => {
    let payload: Record<string, unknown> | null = null;
    const from = vi.fn().mockImplementation((table: string) => {
      if (table === 'events') {
        return makeChain({
          data: { id: 'e1', organization_id: 'org-1', status: 'draft' },
          error: null,
        });
      }
      if (table === 'custom_rulesets') return makeChain({ data: null, error: null });
      const chain = {
        select: vi.fn(),
        eq: vi.fn(),
        insert: vi.fn(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        single: vi.fn().mockResolvedValue({ data: { id: 't1' }, error: null }),
      };
      chain.select.mockReturnValue(chain);
      chain.eq.mockReturnValue(chain);
      chain.insert.mockImplementation((p: Record<string, unknown>) => {
        payload = p;
        return chain;
      });
      return chain;
    });
    const svc = new EventsService(
      { service: { from } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
    );
    const dto = { slug: 's', name: 'T', rulesetCode: 'TF_v1', ...sent };
    await svc.createTournament('e1', dto as never, 'u1');
    expect((payload as Record<string, unknown> | null)?.['wizard_step']).toBe(recorded);
  });
});

describe('buildSeededScoringConfig (pure)', () => {
  const tfGrammar = {
    targets: [
      { name: 'Deep', value: 2 },
      { name: 'Shallow', value: 1 },
    ],
    hasAfterblow: true,
    afterblowValuation: 'fixed' as const,
    afterblowFixedValue: 1,
    defaultAfterblowMode: 'deductive' as const,
    ...{ hasMaxDoubles: true, hasVenues: true, hasPoolDraws: true, hasPerBout: false },
  };
  const RETARGETED = {
    targets: [
      { name: 'Deep', value: 4 },
      { name: 'Shallow', value: 2 },
    ],
  };

  it('produces the federal pad from the grammar alone', () => {
    const seed = buildSeededScoringConfig(tfGrammar, {}, 'coded') as {
      buttons: { clean: Array<{ label: string }>; afterblow: Array<{ label: string }> };
      afterblowMode: string;
    };
    expect(seed.buttons.clean.map((b) => b.label)).toEqual(['+2', '+1']);
    expect(seed.buttons.afterblow.map((b) => b.label)).toEqual(['2-1', '1-1']);
    expect(seed.afterblowMode).toBe('deductive');
  });

  it("prefers the resolved config's targets (super-admin tf_config override) over grammar metadata", () => {
    // For TF_v1 the static grammar is the federal 2/1, but a super-admin may
    // have retargeted it; the merged rulesetConfig carries the override.
    const seed = buildSeededScoringConfig(tfGrammar, RETARGETED, 'coded') as {
      buttons: { clean: Array<{ label: string }> };
    };
    expect(seed.buttons.clean.map((b) => b.label)).toEqual(['+4', '+2']);
  });

  it('seeds a formula\'s own targets, whatever targets its settings carry (ruling "Formula targets")', () => {
    // A formula scores its OWN targets; every validated Tournament config carries a target list.
    const seed = buildSeededScoringConfig(tfGrammar, RETARGETED, 'formula') as {
      buttons: { clean: Array<{ label: string }> };
    };
    expect(seed.buttons.clean.map((b) => b.label)).toEqual(['+2', '+1']);
  });

  it('ignores an empty config targets array and falls back to the grammar', () => {
    const seed = buildSeededScoringConfig(tfGrammar, { targets: [] }, 'coded') as {
      buttons: { clean: Array<{ label: string }> };
    };
    expect(seed.buttons.clean.map((b) => b.label)).toEqual(['+2', '+1']);
  });
});
