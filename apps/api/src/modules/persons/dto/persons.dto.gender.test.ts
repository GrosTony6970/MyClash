import { describe, expect, it } from 'vitest';
import { CreateFighterDto, ImportDecisionDto } from '../../fighters/dto/fighters.dto';
import { CreatePersonDto, UpdatePersonDto } from './persons.dto';

/**
 * Every door that writes a gender takes one of the three values (Call 47). The column refuses any
 * other since 0305: a DTO that took "F" would turn a typo into a 500 (a failed write) where the
 * organiser should read a 400 naming the field. A spelling is read only where free text enters,
 * the CSV cell (`genderCategoryOf`).
 */
const DOORS = [
  ['the add of a Person', CreatePersonDto, { givenName: 'Zoé', familyName: 'Exemple' }],
  ['the edit of a Person', UpdatePersonDto, {}],
  [
    "the super admin's create of a profile",
    CreateFighterDto,
    { givenName: 'Zoé', familyName: 'Exemple', displayName: 'Zoé Exemple' },
  ],
  [
    'a decision of the Global Profiles import',
    ImportDecisionDto,
    {
      index: 0,
      action: 'create_new',
      givenName: 'Zoé',
      familyName: 'Exemple',
      isFighter: true,
      isReferee: false,
      isWorkshopParticipant: false,
    },
  ],
] as const;

describe.each(DOORS)('the gender of %s', (_, dto, base) => {
  const parse = (genderCategory: unknown) => dto.schema.safeParse({ ...base, genderCategory });

  it('refuses a spelling: "F" is not one of the three values', () => {
    expect(parse('F').success).toBe(false);
  });

  it.each(['woman', 'man', 'other'])('takes %s', (value) => {
    expect(parse(value)).toMatchObject({ success: true, data: { genderCategory: value } });
  });
});

describe.each(DOORS.slice(0, 2))('not said, on %s', (_, dto, base) => {
  it('takes null: the form clears the field', () => {
    const result = dto.schema.safeParse({ ...base, genderCategory: null });
    expect(result).toMatchObject({ success: true, data: { genderCategory: null } });
  });
});
