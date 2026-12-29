import { describe, expect, it, vi } from 'vitest';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { PenaltiesService } from './penalties.service';
import { assertEntriesSavable, replaceRulesetEntries, storedGroupNames } from './ruleset-entries';

/**
 * Anna edits her club's 28 penalties and gives two of them the same Ref. The list was deleted, the new one
 * refused, and the ruleset had no penalty left.
 */
const REPLACE = 'replace_penalty_ruleset_entries';
const entry = (refNumber: string, groupNumber = 1) => ({
  groupNumber,
  refNumber,
  shortName: `Penalty ${refNumber}`,
  description: 'In full',
  sanctions: ['yellow', 'red'] as Array<'yellow' | 'red' | 'black'>,
});

const RULESET = {
  id: 'pr-1',
  version: '1.0.0',
  name: 'House cards',
  description: null,
  owner_organization_id: 'org-1',
  built_in: false,
  public_visibility: false,
  accumulation_scope: 'match',
  group_names: { '2': 'Safety' },
  penalty_ruleset_entries: [],
};

function club() {
  const db = mockSupabase(
    {
      penalty_rulesets: { rows: [RULESET], returning: { id: 'pr-1' } },
      penalty_ruleset_versions: {
        rows: [{ ...RULESET, id: 'ver-1', penalty_ruleset_id: 'pr-1', entries: [] }],
      },
      tournaments: { rows: [] },
      events: { rows: [] },
      platform_roles: { rows: [] },
    },
    {
      card_ruleset_held_by_a_bout: () => ({ data: false, error: null }),
      [REPLACE]: () => ({ data: true, error: null }),
    },
  );
  const service = new PenaltiesService(
    db as never,
    { assertOrgRole: vi.fn(async () => undefined) } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    fighterStatusDouble(),
  );
  const replaced = () => db.rpc.mock.calls.filter(([name]) => name === REPLACE);
  return { db, service, replaced };
}

const CREATE = {
  ownerOrganizationId: 'org-1',
  code: 'house',
  version: '1.0.0',
  name: 'House cards',
  accumulationScope: 'match' as const,
  publicVisibility: false,
  entries: [entry('1')],
};

describe('replaceRulesetEntries', () => {
  it('replaces the penalties of this ruleset in one call, by the names the function takes', async () => {
    const db = mockSupabase({}, { [REPLACE]: () => ({ data: true, error: null }) });
    await replaceRulesetEntries(db.service as never, 'pr-1', [entry(' R7a '), entry('2', 3)]);
    expect(db.rpc.mock.calls).toEqual([
      [
        REPLACE,
        {
          p_ruleset_id: 'pr-1',
          p_entries: [
            {
              group_number: 1,
              ref_number: 'R7a',
              short_name: 'Penalty  R7a ',
              description: 'In full',
              sanctions: ['yellow', 'red'],
              sort_order: 1,
            },
            expect.objectContaining({ group_number: 3, ref_number: '2', sort_order: 2 }),
          ],
        },
      ],
    ]);
    expect(Object.keys(db.rpc.mock.calls[0]![1]!)).toEqual(lastFunctionParams(REPLACE));
    expect(db.from).not.toHaveBeenCalled();
  });

  it('says that the ruleset is gone, or that the database refused the list', async () => {
    const gone = mockSupabase({}, { [REPLACE]: () => ({ data: false, error: null }) });
    await expect(replaceRulesetEntries(gone.service as never, 'pr-1', [])).rejects.toThrow(
      'not found',
    );
    const refused = { data: null, error: { code: '23505', message: 'duplicate key' } };
    const no = mockSupabase({}, { [REPLACE]: () => refused });
    await expect(replaceRulesetEntries(no.service as never, 'pr-1', [])).rejects.toThrow();
  });
});

describe('assertEntriesSavable', () => {
  it.each([
    ['a Ref with a space', [entry('R 7')], 'Invalid penalty REF "R 7"'],
    ['one Ref twice', [entry('1'), entry('2'), entry(' 1 ')], 'REF "1" is used twice'],
    ['a group 0', [entry('1', 0)], 'its group must be a number from 1'],
    ['half a group', [entry('1', 1.5)], 'its group must be a number from 1'],
  ])('refuses %s, and names the penalty', (_what, entries, words) => {
    expect(() => assertEntriesSavable(entries)).toThrow(words);
  });

  it('takes a real list', () => {
    expect(() =>
      assertEntriesSavable([entry('1'), entry('R7a', 2), entry('B-12', 2)]),
    ).not.toThrow();
  });
});

describe('a list that cannot be saved changes nothing', () => {
  const twice = [entry('1'), entry('1')];

  it('an edit: neither the penalties nor the name', async () => {
    const { db, service, replaced } = club();
    const edit = { name: 'Renamed', entries: twice } as never;
    await expect(service.updateRuleset('pr-1', edit, 'user-1')).rejects.toThrow('used twice');
    expect(writesTo(db, 'penalty_rulesets')).toEqual([]);
    expect(replaced()).toEqual([]);
  });

  it('a creation: no empty ruleset is left with its code taken', async () => {
    const { db, service } = club();
    await expect(service.createRuleset({ ...CREATE, entries: twice }, 'user-1')).rejects.toThrow(
      'used twice',
    );
    expect(writesTo(db, 'penalty_rulesets')).toEqual([]);
  });
});

describe('the names of the groups', () => {
  const written = (db: ReturnType<typeof club>['db']) =>
    writesTo(db, 'penalty_rulesets')[0]?.row as Record<string, unknown>;

  it('are stored trimmed, and a blank one is not', () => {
    expect(storedGroupNames({ '1': '  ', '2': ' Safety ' })).toEqual({ '2': 'Safety' });
  });

  it('are written by a creation and by an edit, and left alone by an edit that sends none', async () => {
    const made = club();
    await made.service.createRuleset({ ...CREATE, groupNames: { '1': 'Conduct' } }, 'user-1');
    expect(written(made.db)).toMatchObject({ group_names: { '1': 'Conduct' } });

    const edited = club();
    await edited.service.updateRuleset('pr-1', { groupNames: { '2': '' } } as never, 'user-1');
    expect(written(edited.db)).toMatchObject({ group_names: {} });

    const other = club();
    await other.service.updateRuleset('pr-1', { name: 'New name' } as never, 'user-1');
    expect(written(other.db)).not.toHaveProperty('group_names');
  });

  it('go with an export, an import and a rollback', async () => {
    const file = await club().service.exportRulesetJson('pr-1', 'user-1');
    expect(file.definition).toMatchObject({ groupNames: { '2': 'Safety' } });

    const into = club();
    await into.service.importRulesetJson('org-1', file, 'user-1');
    expect(written(into.db)).toMatchObject({ group_names: { '2': 'Safety' } });

    const back = club();
    await back.service.rollbackRuleset('pr-1', 'ver-1', 'user-1');
    expect(written(back.db)).toMatchObject({ group_names: { '2': 'Safety' } });
  });
});
