/**
 * A Fighter's page sends her medals, clubs and weapons back on every Save. Each list is replaced by one
 * call of the database (migration 0343), and the page is refused when one of them cannot be read: shown
 * empty, the next Save would delete it.
 */
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf, LOST } from '../../common/testing/failing-call';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import { FightersService } from './fighters.service';

describe("a Fighter's lists are kept when a save or a read fails", () => {
  const LISTS = ['fighter_manual_medals', 'fighter_clubs', 'fighter_weapons'];
  const CALLS = [
    'replace_fighter_manual_medals',
    'replace_fighter_clubs',
    'replace_fighter_weapons',
  ];
  const done = () => ({ data: null, error: null });

  afterEach(() => vi.restoreAllMocks());

  function lea(answers: Record<string, () => ChainResult> = {}) {
    const db = mockSupabase(
      {
        global_persons: {
          rows: [
            {
              id: 'gp-lea',
              slug: 'lea',
              claimed_by_user_id: 'u-lea',
              club_id: 'c-lyon',
              deleted_at: null,
              merged_into_id: null,
              account_deleted_at: null,
            },
          ],
        },
        clubs: {
          rows: [
            { id: 'c-lyon', name: 'Lyon' },
            { id: 'c-metz', name: 'Metz' },
          ],
        },
        weapon_catalog: { rows: [{ id: 'w-longsword' }, { id: 'w-rapier' }] },
        fighter_manual_medals: { rows: [] },
        fighter_clubs: { rows: [] },
        fighter_weapons: { rows: [] },
        persons: { rows: [] },
        registrations: { rows: [] },
        referee_assignments: { rows: [] },
      },
      { ...Object.fromEntries(CALLS.map((name) => [name, done])), ...answers },
    );
    const service = new FightersService(db as never, {} as never);
    const save = (lists: object) =>
      service.updateMyProfile('u-lea', { fighterId: 'gp-lea', ...lists } as never);
    return { db, service, save };
  }

  const MEDALS = [
    { competition: 'Swordfish', year: 2019, rank: 1, weapon: 'Longsword' },
    { competition: 'Fechtschule', year: 2021, rank: 3, weapon: 'Rapier' },
  ];
  const WEAPONS = [
    { weaponId: 'w-rapier', favorite: true, level: 'advanced', style: ' Bolognese ' },
    { weaponId: 'w-longsword' },
  ];

  it.each([
    [
      'medals',
      'replace_fighter_manual_medals',
      { medals: MEDALS },
      { p_global_person_id: 'gp-lea', p_medals: MEDALS },
    ],
    [
      'clubs',
      'replace_fighter_clubs',
      {
        mainClub: { clubId: 'c-lyon' },
        secondaryClubs: [{ clubId: 'c-metz' }, { clubId: 'c-nice' }],
        previousClubs: [{ clubId: 'c-lyon' }],
      },
      {
        p_global_person_id: 'gp-lea',
        p_clubs: [
          { club_id: 'c-lyon', role: 'main', sort_order: 0 },
          { club_id: 'c-metz', role: 'secondary', sort_order: 0 },
          { club_id: 'c-nice', role: 'secondary', sort_order: 1 },
          { club_id: 'c-lyon', role: 'previous', sort_order: 0 },
        ],
      },
    ],
    [
      'weapons',
      'replace_fighter_weapons',
      { weapons: WEAPONS },
      {
        p_global_person_id: 'gp-lea',
        p_weapons: [
          { weapon_id: 'w-rapier', favorite: true, level: 'advanced', style: 'Bolognese' },
          { weapon_id: 'w-longsword', favorite: false, level: null, style: null },
        ],
      },
    ],
  ])('saves the %s in one call, in order', async (_, name, lists, payload) => {
    const { db, save } = lea();
    await save(lists);
    expect(db.rpc.mock.calls).toEqual([[name, payload]]);
    expect(Object.keys(payload)).toEqual(lastFunctionParams(name));
    expect(LISTS.flatMap((table) => writesTo(db, table))).toEqual([]);
  });

  it('clears a list that is sent empty', async () => {
    const { db, save } = lea();
    await save({ medals: [], secondaryClubs: [], weapons: [] });
    expect(db.rpc.mock.calls).toEqual([
      ['replace_fighter_clubs', { p_global_person_id: 'gp-lea', p_clubs: [] }],
      ['replace_fighter_weapons', { p_global_person_id: 'gp-lea', p_weapons: [] }],
      ['replace_fighter_manual_medals', { p_global_person_id: 'gp-lea', p_medals: [] }],
    ]);
  });

  it.each([
    ['replace_fighter_manual_medals', { medals: MEDALS }],
    ['replace_fighter_clubs', { mainClub: { clubId: 'c-lyon' } }],
    ['replace_fighter_weapons', { weapons: WEAPONS }],
  ])('is no success when %s fails', async (name, lists) => {
    quietFailedCalls();
    const { save } = lea({ [name]: () => LOST });
    await expect(save(lists)).rejects.toThrow(lostOf(`the call of ${name}`));
  });

  it('replaces no list when a club typed by name cannot be made', async () => {
    quietFailedCalls();
    const { db, save } = lea();
    const asked = failCall(db.from, { table: 'clubs', verb: 'insert' });
    await expect(
      save({
        mainClub: { clubId: 'c-lyon' },
        previousClubs: [{ clubName: 'Nancy' }],
        weapons: WEAPONS,
        medals: MEDALS,
      }),
    ).rejects.toThrow(lostOf('the write of clubs'));
    expect(asked()).toBe(true);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(LISTS.flatMap((table) => writesTo(db, table))).toEqual([]);
  });

  const READS = [
    ['medals', 'fighter_manual_medals', 'competition, year, rank, weapon'],
    ['clubs', 'fighter_clubs', 'role, sort_order, clubs(id, slug, name, city, country_code)'],
    [
      'weapons',
      'fighter_weapons',
      'favorite, sort_order, level, style, weapon_catalog(id, slug, name)',
    ],
  ] as const;

  it.each(READS)(
    'her own page is refused when her %s cannot be read',
    async (_, table, columns) => {
      quietFailedCalls();
      const { db, service } = lea();
      const asked = failCall(db.from, { table, verb: 'select', columns });
      await expect(service.getMyProfile('u-lea')).rejects.toThrow(lostOf(`the read of ${table}`));
      expect(asked()).toBe(true);
      // No main club is made up from her profile's own club in place of the lost list.
      if (table === 'fighter_clubs') expect(queriedTables(db.from)).not.toContain('clubs');
    },
  );

  it.each(READS)(
    'her public page keeps an empty list when her %s cannot be read, and the log says so',
    async (field, table, columns) => {
      const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { db, service } = lea();
      const asked = failCall(db.from, { table, verb: 'select', columns });
      await expect(service.getBySlug('lea')).resolves.toMatchObject({ id: 'gp-lea', [field]: [] });
      expect(asked()).toBe(true);
      expect(logged.mock.calls.map(([line]) => line)).toEqual([
        `the read of ${table} failed: connection_failure (08006)`,
      ]);
    },
  );

  it('her referee statistics answer when a list they do not use cannot be read', async () => {
    quietFailedCalls();
    const { db, service } = lea();
    failCall(db.from, { table: 'fighter_manual_medals', verb: 'select' });
    await expect(service.getMyRefereeStats('u-lea')).resolves.toMatchObject({ totalMatches: 0 });
    expect(filtersFor(db.from, 'global_persons', 'eq')).toEqual([['claimed_by_user_id', 'u-lea']]);
    expect(filtersFor(db.from, 'referee_assignments', 'in')).toContainEqual([
      'person_id',
      ['gp-lea'],
    ]);
  });

  it('reads the three lists of the one Fighter', async () => {
    const { db, service } = lea();
    await service.getMyProfile('u-lea');
    for (const [, table, columns] of READS) {
      expect(selectsFor(db.from, table)).toEqual([columns]);
      expect(filtersFor(db.from, table, 'eq')).toEqual([['global_person_id', 'gp-lea']]);
    }
  });
});
