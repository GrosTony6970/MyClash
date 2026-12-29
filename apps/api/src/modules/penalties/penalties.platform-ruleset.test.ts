import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { CreatePenaltyRulesetDto, ImportPenaltyRulesetCsvDto } from './dto/penalties.dto';
import { PenaltiesService } from './penalties.service';

/**
 * A penalty ruleset of the platform (ruling of 2026-12-25): it belongs to no club, is there for every
 * club, and a super admin alone makes or changes it. The console sent an all-zero club, and the
 * database refused it every time.
 */
const PLATFORM = {
  id: 'pr-platform',
  code: 'federation',
  version: '1.0.0',
  name: 'Federation cards',
  description: null,
  owner_organization_id: null,
  built_in: false,
  public_visibility: true,
  accumulation_scope: 'tournament',
  penalty_ruleset_entries: [],
};

function penalties(role: string | null, ruleset: Record<string, unknown> = PLATFORM) {
  const db = mockSupabase(
    {
      platform_roles: { rows: role ? [{ user_id: 'user-1', role }] : [] },
      penalty_rulesets: { rows: [ruleset], single: { data: ruleset, error: null } },
      penalty_ruleset_entries: { rows: [] },
      penalty_ruleset_versions: { rows: [] },
      tournaments: { rows: [] },
      events: { rows: [] },
      match_rules: { rows: [] },
      organizations: { rows: [] },
    } as never,
    { replace_penalty_ruleset_entries: () => ({ data: true, error: null }) },
  );
  const assertOrgRole = vi.fn(async () => undefined);
  const service = new PenaltiesService(
    db as never,
    { assertOrgRole } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    fighterStatusDouble(),
  );
  return { db, service, assertOrgRole };
}

const CREATE = {
  ownerOrganizationId: null,
  code: 'federation',
  version: '1.0.0',
  name: 'Federation cards',
  accumulationScope: 'tournament' as const,
  publicVisibility: true,
  entries: [],
};
const CSV = {
  ownerOrganizationId: null,
  code: 'federation',
  version: '1',
  name: 'Federation cards',
  accumulationScope: 'tournament' as const,
  csv: 'group;ref;short_name;description;card\n1;1;Late;Late to the piste;yellow',
};

const inserted = (db: ReturnType<typeof penalties>['db']) =>
  writesTo(db, 'penalty_rulesets')
    .filter((write) => write.op === 'insert')
    .map((write) => write.row);

describe('a penalty ruleset of the platform', () => {
  it('is taken by the two doors of the console', () => {
    expect(CreatePenaltyRulesetDto.schema.safeParse(CREATE).success).toBe(true);
    expect(ImportPenaltyRulesetCsvDto.schema.safeParse(CSV).success).toBe(true);
  });

  it('is made by a super admin, with no club', async () => {
    const { db, service } = penalties('super_admin');
    await service.createRuleset(CREATE, 'user-1');
    expect(inserted(db)).toEqual([
      expect.objectContaining({ owner_organization_id: null, built_in: false }),
    ]);
  });

  it('is refused to a platform admin and to an organiser, who asks no club for it', async () => {
    for (const role of ['platform_admin', null]) {
      const { db, service, assertOrgRole } = penalties(role);
      await expect(service.createRuleset(CREATE, 'user-1')).rejects.toThrow('Only a super admin');
      expect(inserted(db)).toEqual([]);
      expect(assertOrgRole).not.toHaveBeenCalled();
    }
  });

  it.each<[string, (service: PenaltiesService) => Promise<unknown>]>([
    ['edit', (service) => service.updateRuleset('pr-platform', { name: 'X' } as never, 'user-1')],
    ['delete', (service) => service.deleteRuleset('pr-platform', 'user-1')],
    ['publish', (service) => service.publishRuleset('pr-platform', 'user-1')],
    ['roll back', (service) => service.rollbackRuleset('pr-platform', 'v-1', 'user-1')],
  ])('refuses a platform admin who wants to %s it', async (_what, act) => {
    const { db, service } = penalties('platform_admin');
    await expect(act(service)).rejects.toThrow('Only a super admin');
    expect(writesTo(db, 'penalty_rulesets')).toEqual([]);
  });

  it('comes from a CSV file shared with every club', async () => {
    const { db, service } = penalties('super_admin');
    await service.importRulesetCsv(CSV, 'user-1');
    expect(inserted(db)).toEqual([
      expect.objectContaining({ owner_organization_id: null, public_visibility: true }),
    ]);
  });

  it('still asks whose the file is when nobody says', async () => {
    const { service } = penalties('super_admin');
    const { ownerOrganizationId: _none, ...unsaid } = CSV;
    await expect(service.importRulesetCsv(unsaid, 'user-1')).rejects.toThrow(
      'ownerOrganizationId or eventId is required',
    );
  });

  it('is not read by an organiser while the super admin keeps it unshared', async () => {
    const { service, assertOrgRole } = penalties(null, { ...PLATFORM, public_visibility: false });
    await expect(service.getRulesetFor('pr-platform', 'user-1')).rejects.toThrow(
      'belongs to the platform',
    );
    expect(assertOrgRole).not.toHaveBeenCalled();
  });
});
