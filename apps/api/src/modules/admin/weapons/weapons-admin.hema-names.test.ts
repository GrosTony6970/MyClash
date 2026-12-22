import { ConflictException } from '@nestjs/common';
import { ZodValidationPipe } from 'nestjs-zod';
import { describe, expect, it } from 'vitest';
import {
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
} from '../../../common/testing/supabase-chain';
import { CreateWeaponDto, UpdateWeaponDto } from './dto/weapons-admin.dto';
import { WeaponsAdminService } from './weapons-admin.service';

/**
 * A super admin links a weapon to the names HEMA Ratings writes it by. One spelling leads to one
 * weapon: a name and a link are checked against every other weapon's name and links.
 */
const RAPIER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SABRE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function setup() {
  const row = (id: string, name: string, names: string[]) => ({
    id,
    slug: name.toLowerCase(),
    name,
    active: true,
    hema_ratings_names: names,
  });
  const db = mockSupabase({
    weapon_catalog: {
      rows: [row(RAPIER, 'Rapier', ['Single Rapier']), row(SABRE, 'Sabre', ['Sabre'])],
      returning: { id: 'new-weapon' },
    },
    audit_log: { data: null, error: null },
  });
  return { db, service: new WeaponsAdminService(db as never) };
}

const refusal = async (save: Promise<unknown>) => {
  const error = await save.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).message;
};

describe("a weapon's HEMA Ratings names", () => {
  it('are written on that weapon, its own name and its own links allowed', async () => {
    const { db, service } = setup();
    const names = ['Rapier', 'Single Rapier', 'Rapier Alone'];

    await service.update(RAPIER, { hemaRatingsNames: names }, 'actor');

    const [write] = writesTo(db, 'weapon_catalog');
    expect(write?.row).toEqual({
      updated_at: expect.any(String),
      hema_ratings_names: names,
    });
    expect(scopedTo(write, 'id')).toBe(RAPIER);
    expect(selectsFor(db.from, 'weapon_catalog')).toContain('id, name, hema_ratings_names');
  });

  it('are in the audit log of their save, the old list and the new one', async () => {
    const { db, service } = setup();
    const payloadOf = (call: number) =>
      (writesTo(db, 'audit_log')[call]?.row as { payload_json: Record<string, unknown> })
        .payload_json;

    await service.update(RAPIER, { hemaRatingsNames: ['Rapier Alone'] }, 'actor');
    await service.update(RAPIER, { active: false }, 'actor');

    expect(payloadOf(0)).toMatchObject({
      from_hema_ratings_names: ['Single Rapier'],
      hema_ratings_names: ['Rapier Alone'],
    });
    expect(Object.keys(payloadOf(1)).filter((key) => key.includes('hema'))).toEqual([]);
  });

  it('can be emptied', async () => {
    const { db, service } = setup();

    await service.update(RAPIER, { hemaRatingsNames: [] }, 'actor');

    expect(writesTo(db, 'weapon_catalog')[0]?.row).toMatchObject({ hema_ratings_names: [] });
  });

  it('are left alone by a save that does not name them', async () => {
    const { db, service } = setup();

    await service.update(RAPIER, { active: false }, 'actor');

    expect(writesTo(db, 'weapon_catalog')[0]?.row).toEqual({
      updated_at: expect.any(String),
      active: false,
    });
  });

  // The readers drop accents, case and punctuation: such spellings are one.
  it.each(['Rapier', 'single rapier', 'Single-Rapier', 'Single Rapiér'])(
    'cannot take %j, which leads to another weapon',
    async (name) => {
      const { db, service } = setup();

      expect(await refusal(service.update(SABRE, { hemaRatingsNames: ['Sabre', name] }, 'a'))).toBe(
        `"${name}" is already a name of the weapon "Rapier"`,
      );
      expect(writesTo(db, 'weapon_catalog')).toEqual([]);
    },
  );
});

describe("a weapon's own name", () => {
  it.each(['Single Rapier', 'rapier'])(
    'cannot be %j, on a new weapon or a renamed one',
    async (name) => {
      const { db, service } = setup();
      const says = `"${name}" is already a name of the weapon "Rapier"`;

      expect(await refusal(service.create({ name }, 'actor'))).toBe(says);
      expect(await refusal(service.update(SABRE, { name }, 'actor'))).toBe(says);
      expect(writesTo(db, 'weapon_catalog')).toEqual([]);
    },
  );

  it('can become one of its own links', async () => {
    const { db, service } = setup();

    await service.update(RAPIER, { name: 'Single Rapier' }, 'actor');

    expect(writesTo(db, 'weapon_catalog')[0]?.row).toMatchObject({ name: 'Single Rapier' });
  });
});

describe('the body of a weapon save', () => {
  const parse = (hemaRatingsNames: unknown) =>
    UpdateWeaponDto.schema.safeParse({ hemaRatingsNames });

  it('trims each name, and takes an empty list or none', () => {
    expect(parse([' Single Rapier ']).data).toEqual({ hemaRatingsNames: ['Single Rapier'] });
    expect(parse([]).data).toEqual({ hemaRatingsNames: [] });
    expect(parse(undefined).success).toBe(true);
  });

  it('refuses a blank name, one of 101 characters, and a list of 21', () => {
    expect(parse(['  ']).success).toBe(false);
    expect(parse(['x'.repeat(101)]).success).toBe(false);
    expect(parse(Array.from({ length: 21 }, (_, i) => `Name ${i}`)).success).toBe(false);
  });

  // Such a name has no letter to compare: every one of them would be the same spelling.
  it('refuses a name of symbols only, with a 400', () => {
    const send = () =>
      new ZodValidationPipe().transform(
        { hemaRatingsNames: ['Sabre', '&-&'] },
        { type: 'body', metatype: UpdateWeaponDto },
      );
    expect(send).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('takes no links on a new weapon', () => {
    expect(CreateWeaponDto.schema.safeParse({ name: 'X', hemaRatingsNames: [] }).success).toBe(
      false,
    );
  });
});
