/**
 * What a club ruleset stores since the form can write a Wessex-style one (design of 2026-12-30): a
 * double-hit penalty counted bout by bout, and "no draws in the Pools", at every write of the row.
 */
import { describe, expect, it, vi } from 'vitest';
import { createRulesetRegistry } from '../../rulesets/ruleset-registry';
import { CustomRulesetsService, validateDoublePenaltyFormula } from './custom-rulesets.service';

const DTO = {
  name: 'House rules',
  scoreFormula: { type: 'var', name: 'victories' },
  constants: { pointsPerVictory: 3, pointsPerTie: 1, pointsPerLoss: 0, doublePenalty: 0 },
  tiebreakers: [{ variable: 'hitDifference', direction: 'desc' }],
  targets: [{ name: 'Hit', value: 1 }],
};
const POOL_DRAW = { levelAtTime: { pool: [{ kind: 'draw' }] } };

const row = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  code: 'custom_x',
  version: '1.0.0',
  name: 'House',
  description: null,
  status: 'draft',
  is_system: false,
  base_code: null,
  owner_organization_id: 'org-1',
  score_formula: DTO.scoreFormula,
  constants: DTO.constants,
  tiebreakers: DTO.tiebreakers,
  match_format_defaults: null,
  double_penalty_formula: { perBout: 'floor(n/2)' },
  targets: DTO.targets,
  has_afterblow: false,
  afterblow_mode: null,
  afterblow_valuation: null,
  afterblow_fixed_value: null,
  has_pool_draws: false,
  decision_edition: '2026-10',
  ...over,
});

/** A service whose every read answers `stored`, and the rows it writes, by table. */
function serviceOver(stored: Record<string, unknown> = row()) {
  const writes: Array<{ table: string; written: Record<string, unknown> }> = [];
  const from = vi.fn((table: string) => {
    const answer =
      table === 'tournaments' ? { count: 0, error: null } : { data: stored, error: null };
    const keep = (written: Record<string, unknown>) => {
      if (table !== 'audit_log') writes.push({ table, written });
      return chain;
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      eq: () => chain,
      insert: keep,
      update: keep,
      maybeSingle: () => Promise.resolve(answer),
      single: () => Promise.resolve(answer),
      then: (done: (value: unknown) => unknown) => Promise.resolve(answer).then(done),
    };
    return chain;
  });
  const rpc = vi.fn(() => Promise.resolve({ data: false, error: null }));
  const service = new CustomRulesetsService(
    { service: { from, rpc } } as never,
    createRulesetRegistry(),
  );
  const last = (table: string) => writes.filter((write) => write.table === table).at(-1)?.written;
  return { service, writes, last };
}

const refused = { status: 400, response: { code: 'level_pool_draw' } };

describe('a double-hit penalty counted bout by bout', () => {
  it('is stored as written, its rule checked as a plain one is', () => {
    const own = { perBout: { type: 'var', name: 'doubleHits' } };
    expect(validateDoublePenaltyFormula({ perBout: 'floor(n/2)' })).toEqual({
      perBout: 'floor(n/2)',
    });
    expect(validateDoublePenaltyFormula(own)).toEqual(own);
  });

  it.each([
    ['an unknown rule', { perBout: 'n*2' }],
    ['no rule', { perBout: null }],
    ['another key', { perBout: 'n', extra: true }],
    ['a rule inside a rule', { perBout: { perBout: 'n' } }],
  ])('is refused with %s', (_what, raw) => {
    expect(() => validateDoublePenaltyFormula(raw)).toThrow(/formula/);
  });
});

describe('a club ruleset with no draws in its Pools', () => {
  it('is stored by a create, and has them when nothing says otherwise', async () => {
    const without = serviceOver();
    await without.service.createForOrg('org-1', { ...DTO, hasPoolDraws: false } as never, 'u1');
    expect(without.last('custom_rulesets')).toHaveProperty('has_pool_draws', false);
    const silent = serviceOver();
    await silent.service.createForOrg('org-1', DTO as never, 'u1');
    expect(silent.last('custom_rulesets')).not.toHaveProperty('has_pool_draws');
  });

  it.each(['create', 'createForOrg'] as const)(
    'is refused by %s with a match format that records one',
    async (door) => {
      const { service, writes } = serviceOver();
      const dto = { ...DTO, hasPoolDraws: false, matchFormatDefaults: POOL_DRAW } as never;
      const write =
        door === 'create' ? service.create(dto, 'u1') : service.createForOrg('org-1', dto, 'u1');
      await expect(write).rejects.toMatchObject(refused);
      expect(writes).toEqual([]);
    },
  );

  it.each([
    ['the box, over a stored draw', { match_format_defaults: POOL_DRAW }, { hasPoolDraws: false }],
    ['a draw, on a ruleset with none', {}, { matchFormatDefaults: POOL_DRAW }],
  ])('is refused by an edit of %s', async (_what, stored, dto) => {
    const { service, writes } = serviceOver(
      row({ has_pool_draws: 'hasPoolDraws' in dto, ...stored }),
    );
    await expect(service.update('r1', dto as never, 'u1')).rejects.toMatchObject(refused);
    expect(writes).toEqual([]);
  });

  it.each([
    ['a built-in', { is_system: true }],
    ['a fork of TF v1', { base_code: 'TF_v1' }],
  ])('is no setting of %s, whose engine has its own draws', async (_what, stored) => {
    const { service, writes } = serviceOver(row({ has_pool_draws: true, ...stored }));
    const edit = (dto: object) => service.update('r1', dto as never, 'u1');
    await expect(edit({ hasPoolDraws: false })).rejects.toMatchObject({ status: 400 });
    expect(writes).toEqual([]);
    await expect(edit({ name: 'Renamed' })).resolves.toBeDefined();
  });

  it('goes to the published version, back from it, and to a clone', async () => {
    const published = serviceOver();
    await published.service.publish('r1', 'u1');
    expect(published.last('custom_ruleset_versions')).toMatchObject({
      has_pool_draws: false,
      double_penalty_formula: { perBout: 'floor(n/2)' },
    });
    const restored = serviceOver();
    await restored.service.rollback('r1', 'v1', 'u1');
    expect(restored.last('custom_rulesets')).toHaveProperty('has_pool_draws', false);
    const cloned = serviceOver();
    await cloned.service.clone('r1', 'u1');
    expect(cloned.last('custom_rulesets')).toHaveProperty('has_pool_draws', false);
  });

  it('goes out in a file and comes back in; a file made before says nothing', async () => {
    const { service } = serviceOver();
    const file = await service.exportForOrg('r1', 'org-1');
    const spy = vi.spyOn(service, 'createForOrg').mockResolvedValue(row() as never);
    await service.importForOrg('org-1', file, 'u1');
    expect(spy.mock.calls[0]?.[1]).toMatchObject({
      hasPoolDraws: false,
      doublePenaltyFormula: { perBout: 'floor(n/2)' },
    });
    const { hasPoolDraws: _none, ...before } = file.definition as Record<string, unknown>;
    await service.importForOrg('org-1', { ...file, definition: before }, 'u1');
    expect((spy.mock.calls[1]?.[1] as { hasPoolDraws?: boolean }).hasPoolDraws).toBeUndefined();
  });
});
