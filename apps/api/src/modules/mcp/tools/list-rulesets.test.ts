import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { listRulesets } from './list-rulesets';
import { expectNoRawIds } from './no-raw-ids.test-helper';

const caller = { userId: 'user-1', email: 'a@b.c', clientId: 'c' };
const EVENT_ID = '00000001-aaaa-4bbb-8ccc-000000000001';
const ORG_ID = '00000003-aaaa-4bbb-8ccc-000000000003';

const EVENT_COLUMNS =
  'id, name, slug, start_date, end_date, status, timezone, city, country, organization_id, event_kind';

const eventRow = (status = 'published') => ({
  id: EVENT_ID,
  name: 'Lyon Open',
  slug: 'lyon-open',
  start_date: '2027-02-13',
  end_date: '2027-02-14',
  status,
  timezone: 'Europe/Paris',
  city: 'Lyon',
  country: 'FR',
  organization_id: ORG_ID,
  event_kind: 'real',
});

/** A summary as the pickers' service answers it: more fields than a tool shows. */
const summary = (code: string, custom: boolean) => ({
  code,
  version: '1.0.0',
  label: `${code} label`,
  rankingChain: ['wins'],
  standingsColumns: [{ key: 'wins', label: 'W' }],
  metadata: { hasAfterblow: true, scoreFormula: 'hits - doubles' },
  custom,
});

/** Every read of `events` answers `row`; each call's table, select and filters are kept. */
function depsFor(row: unknown, { admin = true } = {}) {
  const reads: { table: string; select: string; eq: unknown[][] }[] = [];
  const from = (table: string) => {
    const read = { table, select: '', eq: [] as unknown[][] };
    reads.push(read);
    const chain = {
      select: (columns: string) => ((read.select = columns), chain),
      eq: (...args: unknown[]) => (read.eq.push(args), chain),
      maybeSingle: () => Promise.resolve({ data: row, error: null }),
    };
    return chain;
  };
  // A member of the club (the hidden Event's gate passes); an admin only when `admin`.
  const assertOrgRole = vi.fn((_org: string, _user: string, role: string) =>
    role === 'admin' && !admin
      ? Promise.reject(new ForbiddenException('Requires admin role or higher'))
      : Promise.resolve(),
  );
  const rulesets = {
    builtIns: vi.fn(() => [summary('TF_v1', false)]),
    draftsOfferedTo: vi.fn().mockResolvedValue(false),
    listForOrganization: vi
      .fn()
      .mockResolvedValue([summary('TF_v1', false), summary('LYON_v2', true)]),
  };
  const deps = {
    supabase: { service: { from } },
    orgs: { assertOrgRole },
    rulesets,
    domain: 'myclash.fr',
  } as never;
  return { deps, reads, assertOrgRole, rulesets };
}

const GUIDE = {
  en: 'https://myclash.fr/en/guide/rulesets',
  fr: 'https://myclash.fr/guide/rulesets',
};

describe('list_rulesets', () => {
  it('lists the built-ins without an Event, reading nothing, with the guide page', async () => {
    const d = depsFor(null);
    const result = await listRulesets(undefined, caller, d.deps);
    expect(result).toEqual({
      rulesets: [{ code: 'TF_v1', version: '1.0.0', label: 'TF_v1 label', custom: false }],
      guide: GUIDE,
    });
    expect(d.reads).toEqual([]);
    expect(d.rulesets.listForOrganization).not.toHaveBeenCalled();
  });

  it("lists the club's rulesets to its admin, as the Event's picker does, with no id", async () => {
    const d = depsFor(eventRow());
    const result = await listRulesets('lyon-open', caller, d.deps);
    expect(result).toEqual({
      rulesets: [
        { code: 'TF_v1', version: '1.0.0', label: 'TF_v1 label', custom: false },
        { code: 'LYON_v2', version: '1.0.0', label: 'LYON_v2 label', custom: true },
      ],
      guide: GUIDE,
    });
    expectNoRawIds(result);
    // The Event by slug through the public gate, then its club for the admin bar.
    expect(d.reads).toEqual([
      { table: 'events', select: EVENT_COLUMNS, eq: [['slug', 'lyon-open']] },
      { table: 'events', select: 'organization_id', eq: [['id', EVENT_ID]] },
    ]);
    expect(d.assertOrgRole).toHaveBeenCalledWith(ORG_ID, 'user-1', 'admin');
    expect(d.rulesets.draftsOfferedTo).toHaveBeenCalledWith('user-1');
    expect(d.rulesets.listForOrganization).toHaveBeenCalledWith(ORG_ID, { withDrafts: false });
  });

  it('offers the platform drafts when the route offers them to the caller', async () => {
    const d = depsFor(eventRow());
    d.rulesets.draftsOfferedTo.mockResolvedValue(true);
    await listRulesets('lyon-open', caller, d.deps);
    expect(d.rulesets.listForOrganization).toHaveBeenCalledWith(ORG_ID, { withDrafts: true });
  });

  it("refuses below the club's admins, in words, before the list", async () => {
    const d = depsFor(eventRow(), { admin: false });
    expect(await listRulesets('lyon-open', caller, d.deps)).toEqual({
      refusal: "Only the organisation's admins can see the rulesets of Lyon Open.",
    });
    expect(d.rulesets.listForOrganization).not.toHaveBeenCalled();
  });

  it('answers a hidden Event like an unknown one', async () => {
    const d = depsFor(eventRow('draft'));
    d.assertOrgRole.mockRejectedValue(new ForbiddenException('You are not a member'));
    expect(await listRulesets('lyon-open', caller, d.deps)).toEqual({
      refusal: 'No Event "lyon-open" that you can see.',
    });
    expect(d.reads).toHaveLength(1);
    expect(d.rulesets.listForOrganization).not.toHaveBeenCalled();
  });

  it('lets a failed bar read through as a failure, never a refusal', async () => {
    const d = depsFor(eventRow());
    d.assertOrgRole.mockRejectedValue(new Error('membership read failed'));
    await expect(listRulesets('lyon-open', caller, d.deps)).rejects.toThrow(
      'membership read failed',
    );
  });
});
