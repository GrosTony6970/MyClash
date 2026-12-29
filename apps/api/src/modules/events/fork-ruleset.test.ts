/**
 * "Customise this format" forks the built-in ruleset a tournament uses into a
 * private, org-owned CODED fork (base_code) and re-points the tournament to it.
 *
 * The invariant under test is that the fork is SCORE-PRESERVING: it captures the
 * tournament's current ruleset_config as the fork's tf_config, reuses the coded
 * algorithm via base_code, and re-points WITHOUT touching ruleset_config or
 * scoring_config_json. So the operator's winBonus/target values survive the
 * fork untouched — the only thing that changes is who owns the format.
 *
 * The mock dispatches by TABLE NAME (the matches-mock lesson): an ordered queue
 * desyncs the moment a query is added.
 */
import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventsService } from './events.service';
import { buildCodedForkRow } from './ruleset-defaults';
import { forkSettingsOf } from './swap-rule';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { restampUnstartedMatches } from '../phases/match-ruleset';
import type * as MatchRuleset from '../phases/match-ruleset';

// The restamp of the bouts not yet started has its own tests
// (`match-ruleset.restamp.test.ts`). Here: which door calls it, and when.
vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));
/** The Tournaments whose bouts not yet started were stamped again, in order. */
const restamped = () => vi.mocked(restampUnstartedMatches).mock.calls.map((call) => call[1]);

const assertOrgRole = vi.fn();

interface Captured {
  forkInsert: Record<string, unknown> | null;
  repoint: Record<string, unknown> | null;
  audit: Record<string, unknown> | null;
}

const EVENT_ROW = { id: 'e1', organization_id: 'org-1' };

function eventsChain() {
  const chain: Record<string, unknown> = {};
  Object.assign(chain, {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    maybeSingle: vi.fn().mockResolvedValue({ data: EVENT_ROW, error: null }),
    single: vi.fn().mockResolvedValue({ data: EVENT_ROW, error: null }),
  });
  return chain;
}

function tournamentsChain(current: Record<string, unknown>, cap: Captured) {
  const chain: Record<string, unknown> = {};
  Object.assign(chain, {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    update: vi.fn((p: Record<string, unknown>) => {
      cap.repoint = p;
      return chain;
    }),
    maybeSingle: vi.fn().mockResolvedValue({ data: current, error: null }),
    single: vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve({ data: { ...current, ...(cap.repoint ?? {}) }, error: null }),
      ),
  });
  return chain;
}

function customRulesetsChain(systemName: string, cap: Captured) {
  const chain: Record<string, unknown> = {};
  Object.assign(chain, {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    insert: vi.fn((p: Record<string, unknown>) => {
      cap.forkInsert = p;
      return chain;
    }),
    maybeSingle: vi.fn().mockResolvedValue({ data: { name: systemName }, error: null }),
    single: vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve({ data: { id: 'fork-1', ...cap.forkInsert }, error: null }),
      ),
  });
  return chain;
}

function forkHarness(
  current: Record<string, unknown>,
  systemName = 'TF_v1',
  auditError: { code: string; message: string } | null = null,
) {
  const cap: Captured = { forkInsert: null, repoint: null, audit: null };
  const from = vi.fn().mockImplementation((table: string) => {
    if (table === 'events') return eventsChain();
    if (table === 'tournaments') return tournamentsChain(current, cap);
    if (table === 'custom_rulesets') return customRulesetsChain(systemName, cap);
    if (table === 'audit_log') {
      return {
        insert: vi.fn((p: Record<string, unknown>) => {
          cap.audit = p;
          return Promise.resolve({ error: auditError });
        }),
      };
    }
    return { select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn().mockResolvedValue({ data: null }) };
  });
  const svc = new EventsService(
    { service: { from } } as never,
    { assertOrgRole } as never,
    {} as never,
    createRulesetRegistry(),
  );
  return { svc, captured: cap };
}

const TF_TOURNAMENT = {
  id: 't1',
  event_id: 'e1',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.0.0',
  ruleset_config: { winBonus: 5, doublePenaltyFormula: 'n*(n-1)/3' },
  scoring_config_json: { afterblowMode: 'deductive', buttons: { clean: [], afterblow: [] } },
};

const POINTS_CAP_TOURNAMENT = { ...TF_TOURNAMENT, ruleset_code: 'Generic_PointsCap' };

describe('forkCodedRulesetForTournament', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgRole.mockResolvedValue(undefined);
  });

  it('creates a private coded fork carrying base_code + the tournament config', async () => {
    const { svc, captured } = forkHarness(TF_TOURNAMENT);
    await svc.forkCodedRulesetForTournament('t1', 'u1');

    const fork = captured.forkInsert!;
    expect(fork['base_code']).toBe('TF_v1');
    expect(fork['base_version']).toBe('1.0.0');
    expect(fork['is_system']).toBe(false);
    expect(fork['public_visibility']).toBe(false);
    expect(fork['owner_organization_id']).toBe('org-1');
    expect(fork['status']).toBe('published');
    expect(String(fork['code'])).toMatch(/^custom_tf_v1_fork_/);
    // The captured tournament config becomes the fork's tf_config unchanged —
    // the operator's winBonus override survives.
    expect(fork['tf_config']).toEqual({ winBonus: 5, doublePenaltyFormula: 'n*(n-1)/3' });
    // Coded fork: the AST fields are empty; the resolver reads the base engine.
    expect(fork['score_formula']).toEqual({});
    expect(fork['name']).toBe('TF_v1 (customised)');
  });

  it('re-points the tournament to the fork WITHOUT touching config or the pad', async () => {
    const { svc, captured } = forkHarness(TF_TOURNAMENT);
    await svc.forkCodedRulesetForTournament('t1', 'u1');

    const repoint = captured.repoint!;
    expect(repoint['ruleset_code']).toBe(captured.forkInsert!['code']);
    expect(repoint['ruleset_version']).toBe('1.0.0');
    // Score-preserving: the re-point never rewrites config or the scoring pad.
    expect(repoint).not.toHaveProperty('ruleset_config');
    expect(repoint).not.toHaveProperty('scoring_config_json');
  });

  it('writes a fork audit record', async () => {
    const { svc, captured } = forkHarness(TF_TOURNAMENT);
    await svc.forkCodedRulesetForTournament('t1', 'u1');

    const audit = captured.audit!;
    expect(audit['action']).toBe('tournament.ruleset.fork');
    expect(audit['entity_type']).toBe('tournament');
    expect(audit['entity_id']).toBe('t1');
    const payload = audit['payload_json'] as Record<string, unknown>;
    expect(payload['fromCode']).toBe('TF_v1');
    expect(payload['toCode']).toBe(captured.forkInsert!['code']);
  });

  it('refuses to fork a tournament that already uses a custom (non-system) ruleset', async () => {
    const { svc } = forkHarness({
      ...TF_TOURNAMENT,
      ruleset_code: 'custom_house',
      ruleset_version: '1.0.0',
    });
    await expect(svc.forkCodedRulesetForTournament('t1', 'u1')).rejects.toThrow(/built-in/i);
    expect(restamped()).toEqual([]);
  });

  it('refuses to fork a Points-cap tournament: a copy of Points cap is a formula ruleset', async () => {
    const { svc, captured } = forkHarness(POINTS_CAP_TOURNAMENT);

    const fork = svc.forkCodedRulesetForTournament('t1', 'u1');
    await expect(fork).rejects.toBeInstanceOf(BadRequestException);
    await expect(fork).rejects.toThrow(
      'Only TF v1 can be customised this way. Copy this format as a formula ruleset.',
    );
    expect(captured.forkInsert).toBeNull();
    expect(captured.repoint).toBeNull();
  });

  it('refuses a caller who is not an admin of the organisation before saying what it uses', async () => {
    // A Points-cap Tournament: a non-admin learns nothing from a 400 about its ruleset.
    assertOrgRole.mockRejectedValueOnce(new ForbiddenException('Not an admin'));
    const { svc, captured } = forkHarness(POINTS_CAP_TOURNAMENT);

    await expect(svc.forkCodedRulesetForTournament('t1', 'u1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(captured.forkInsert).toBeNull();
  });

  it('points the bouts not yet started at the fork too, once the Tournament points at it', async () => {
    // The organisation edits the fork from here on: a bout left on the built-in
    // would not follow (operator, 2026-10-11).
    const { svc, captured } = forkHarness(TF_TOURNAMENT);
    vi.mocked(restampUnstartedMatches).mockImplementationOnce(() => {
      expect(captured.repoint).not.toBeNull();
      // After the audit: a restamp that fails leaves no fork nobody logged.
      expect(captured.audit).not.toBeNull();
      return Promise.resolve();
    });

    await svc.forkCodedRulesetForTournament('t1', 'u1');

    expect(restamped()).toEqual(['t1']);
  });
});

/**
 * The fork writes a club ruleset, so it gets a club ruleset's check, every kind (slice 3 plan, call
 * 8). An individual Tournament may hold a points rule on venues: a TF_v1 team Tournament given the
 * rule, switched to individual before its first entrant (ruling 1101), then to venues. The rule is
 * left out of the fork, never refused, and the audit names it.
 */
describe('a fork of a Tournament holding a swap rule', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgRole.mockResolvedValue(undefined);
  });

  const holding = (format: Record<string, unknown>) => ({
    ...TF_TOURNAMENT,
    entrant_kind: 'individual',
    ruleset_config: { ...TF_TOURNAMENT.ruleset_config, matchFormat: { pointCap: 7, ...format } },
  });

  it('leaves out a points rule on venues, keeps the rest, and the audit names it', async () => {
    const points = { count: 'points', every: 5, who: 'together' };
    const { svc, captured } = forkHarness(holding({ scoringUnit: 'venues', teamSwap: points }));
    await expect(svc.forkCodedRulesetForTournament('t1', 'u1')).resolves.toBeDefined();

    expect(captured.forkInsert!['tf_config']).toEqual({
      winBonus: 5,
      doublePenaltyFormula: 'n*(n-1)/3',
      matchFormat: { pointCap: 7, scoringUnit: 'venues' },
    });
    const payload = captured.audit!['payload_json'] as Record<string, unknown>;
    expect(payload['swapRuleLeftOut']).toBe('swap_points_with_venues');
  });

  it('of an individual Tournament holding survivor with best-of 3 leaves it out (S4)', async () => {
    const own = { count: 'points', every: 5, who: 'own' };
    const { svc, captured } = forkHarness(holding({ bestOf: { finals: 3 }, teamSwap: own }));
    await expect(svc.forkCodedRulesetForTournament('t1', 'u1')).resolves.toBeDefined();

    const tfConfig = captured.forkInsert!['tf_config'] as { matchFormat: unknown };
    expect(tfConfig.matchFormat).toEqual({ pointCap: 7, bestOf: { finals: 3 } });
    const payload = captured.audit!['payload_json'] as Record<string, unknown>;
    expect(payload['swapRuleLeftOut']).toBe('survivor_with_best_of');
  });

  it('keeps a legal seconds rule, and the audit names nothing left out', async () => {
    const seconds = { count: 'seconds', every: 30, who: 'together' };
    const { svc, captured } = forkHarness(holding({ scoringUnit: 'venues', teamSwap: seconds }));
    await svc.forkCodedRulesetForTournament('t1', 'u1');

    const tfConfig = captured.forkInsert!['tf_config'] as { matchFormat: unknown };
    expect(tfConfig.matchFormat).toEqual({ pointCap: 7, scoringUnit: 'venues', teamSwap: seconds });
    expect(captured.audit!['payload_json']).not.toHaveProperty('swapRuleLeftOut');
  });

  it('logs a failed audit write with the Tournament and the rule left out: never silent', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const points = { count: 'points', every: 5, who: 'together' };
    const failed = { code: '42501', message: 'permission denied for table audit_log' };
    const { svc } = forkHarness(
      holding({ scoringUnit: 'venues', teamSwap: points }),
      'TF_v1',
      failed,
    );
    await expect(svc.forkCodedRulesetForTournament('t1', 'u1')).resolves.toBeDefined();

    const lines = warn.mock.calls.map(([line]) => String(line));
    const line = lines.find((text) => text.includes('fork audit'));
    expect(line).toContain('Tournament t1');
    expect(line).toContain('"swapRuleLeftOut":"swap_points_with_venues"');
    expect(line).not.toContain('permission denied');
    warn.mockRestore();
  });
});

/**
 * Duels are the Tournament's, never a club ruleset's (slice 6 plan, call 21). The fork stores a club
 * ruleset, so it leaves them out, never refuses "Customise this format", and the audit says so.
 */
describe('a fork of a Tournament holding duels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgRole.mockResolvedValue(undefined);
  });

  const teamDuels = { pool: { count: 3 }, bracket: { count: 3 }, finals: { count: 3 } };
  const holding = (format: Record<string, unknown>) => ({
    ...TF_TOURNAMENT,
    entrant_kind: 'team',
    ruleset_config: { ...TF_TOURNAMENT.ruleset_config, matchFormat: { pointCap: 7, ...format } },
  });

  it('leaves the duels out, keeps the rest, and the audit names it', async () => {
    const { svc, captured } = forkHarness(holding({ teamDuels }));
    await expect(svc.forkCodedRulesetForTournament('t1', 'u1')).resolves.toBeDefined();

    expect(captured.forkInsert!['tf_config']).toEqual({
      winBonus: 5,
      doublePenaltyFormula: 'n*(n-1)/3',
      matchFormat: { pointCap: 7 },
    });
    const payload = captured.audit!['payload_json'] as Record<string, unknown>;
    expect(payload['duelsLeftOut']).toBe(true);
    expect(payload).not.toHaveProperty('swapRuleLeftOut');
  });

  it('without duels, copies the format as it is, and the audit names nothing left out', async () => {
    const { svc, captured } = forkHarness(holding({ bestOf: { finals: 3 } }));
    await svc.forkCodedRulesetForTournament('t1', 'u1');

    const tfConfig = captured.forkInsert!['tf_config'] as { matchFormat: unknown };
    expect(tfConfig.matchFormat).toEqual({ pointCap: 7, bestOf: { finals: 3 } });
    expect(captured.audit!['payload_json']).not.toHaveProperty('duelsLeftOut');
  });

  it('answers whether it left duels out (forkSettingsOf, pure)', () => {
    const without = holding({ bestOf: { finals: 3 } }).ruleset_config;
    expect(forkSettingsOf(without)).toEqual({
      tfConfig: without,
      swapRuleLeftOut: null,
      duelsLeftOut: false,
    });
    const withDuels = holding({ teamDuels }).ruleset_config;
    expect(forkSettingsOf(withDuels).duelsLeftOut).toBe(true);
  });
});

describe('buildCodedForkRow (pure)', () => {
  const grammar = {
    targets: [
      { name: 'Deep', value: 2 },
      { name: 'Shallow', value: 1 },
    ],
    hasAfterblow: true,
    afterblowValuation: 'fixed' as const,
    afterblowFixedValue: 1,
    defaultAfterblowMode: 'deductive' as const,
    hasMaxDoubles: true,
    hasVenues: true,
    hasPoolDraws: true,
    hasPerBout: false,
  };

  it('maps grammar to columns and marks the row private + published', () => {
    const row = buildCodedForkRow({
      code: 'custom_tf_v1_fork_x',
      baseCode: 'TF_v1',
      baseVersion: '1.0.0',
      name: 'TF v1 (customised)',
      ownerOrganizationId: 'org-9',
      actorUserId: 'u2',
      tfConfig: { winBonus: 4 },
      grammar,
    });
    expect(row['base_code']).toBe('TF_v1');
    expect(row['has_afterblow']).toBe(true);
    expect(row['afterblow_mode']).toBe('deductive');
    expect(row['afterblow_valuation']).toBe('fixed');
    expect(row['targets']).toEqual(grammar.targets);
    expect(row['tf_config']).toEqual({ winBonus: 4 });
    expect(row['is_system']).toBe(false);
    expect(row['public_visibility']).toBe(false);
    expect(row['status']).toBe('published');
  });
});
