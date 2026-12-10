import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { OwnWordsError } from '../../common/log-reason';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  catalogWeaponName,
  catalogWeaponNames,
  resolveCatalogWeapon,
  type CatalogWeaponClient,
} from './weapon-catalog.util';

/**
 * Build a stub Supabase client whose `weapon_catalog` select/eq resolves to the
 * given active rows (mirroring `.from().select('name').eq('active', true)`).
 */
function clientWith(
  rows: Array<{ name: string }> | null,
  error: { message: string } | null = null,
): CatalogWeaponClient {
  return {
    from: () => ({
      select: () => ({
        eq: () => Promise.resolve({ data: rows, error }),
      }),
    }),
  };
}

describe('resolveCatalogWeapon', () => {
  it('returns the canonical catalog name for an exact match', async () => {
    const client = clientWith([{ name: 'Longsword' }, { name: 'Sabre' }]);
    await expect(resolveCatalogWeapon(client, 'Longsword')).resolves.toBe('Longsword');
  });

  it('matches case-insensitively and trims, returning canonical casing', async () => {
    const client = clientWith([{ name: 'Sword & Buckler' }]);
    await expect(resolveCatalogWeapon(client, '  sword & buckler ')).resolves.toBe(
      'Sword & Buckler',
    );
  });

  it('throws BadRequestException when the weapon is not in the active catalog', async () => {
    const client = clientWith([{ name: 'Longsword' }]);
    await expect(resolveCatalogWeapon(client, 'Katana')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a weapon that is absent because it is inactive (empty active set)', async () => {
    // eq('active', true) would filter a deactivated weapon out entirely.
    const client = clientWith([]);
    await expect(resolveCatalogWeapon(client, 'Ringen')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('answers a failed read as a fault in our words, not as an unknown weapon', async () => {
    quietFailedCalls();
    const client = clientWith(null, { message: 'boom' });
    const answer = await resolveCatalogWeapon(client, 'Longsword').catch((e: unknown) => e);
    expect(answer).toBeInstanceOf(OwnWordsError);
    expect((answer as Error).message).toBe('the read of weapon_catalog: no code');
  });
});

/** The weapon list as `weapon_catalog` holds it: Messer was deactivated. */
const CATALOG = {
  weapon_catalog: {
    rows: [
      { name: 'Longsword', active: true },
      { name: 'Rapier', active: true },
      { name: 'Messer', active: false },
    ],
  },
};

describe('catalogWeaponNames: the one match of many names (slice 7c, Call 61)', () => {
  it('answers each name by its position, the catalog spelling or null, in ONE read', async () => {
    const db = mockSupabase(CATALOG);
    const names = await catalogWeaponNames(db.service, ['rapier', 'Lightsaber', ' LONGSWORD ']);
    expect(names).toEqual(['Rapier', null, 'Longsword']);
    expect(db.from).toHaveBeenCalledTimes(1);
    expect(selectsFor(db.from, 'weapon_catalog')).toEqual(['name']);
    expect(filtersFor(db.from, 'weapon_catalog', 'eq')).toEqual([['active', true]]);
  });

  it('an empty list answers [] without reading the catalog', async () => {
    const db = mockSupabase(CATALOG);
    expect(await catalogWeaponNames(db.service, [])).toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('a deactivated weapon is not in the list', async () => {
    const db = mockSupabase(CATALOG);
    expect(await catalogWeaponNames(db.service, ['Messer'])).toEqual([null]);
  });

  it('catalogWeaponName asks it for one name', async () => {
    const db = mockSupabase(CATALOG);
    expect(await catalogWeaponName(db.service, 'longsword')).toBe('Longsword');
    expect(await catalogWeaponName(db.service, 'Katana')).toBeNull();
  });

  it('a failed read is a fault in our words', async () => {
    quietFailedCalls();
    const client = clientWith(null, { message: 'boom' });
    const answer = await catalogWeaponNames(client, ['Rapier']).catch((e: unknown) => e);
    expect(answer).toBeInstanceOf(OwnWordsError);
    expect((answer as Error).message).toBe('the read of weapon_catalog: no code');
  });
});
