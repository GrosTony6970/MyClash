import { describe, expect, it } from 'vitest';
import { CreateEventDto, UpdateEventDto } from '../modules/events/dto/events.dto';
import {
  CreateFighterDto,
  UpdateFighterDto,
  UpdateMyFighterProfileDto,
} from '../modules/fighters/dto/fighters.dto';

/**
 * A country is stored as two letters (ISO 3166-1 alpha-2) and every screen turns it into a name.
 * A Fighter used to be able to save `F`, and an Event `1!`: the name lookup threw on them, on every
 * page that showed that Fighter or Event (old-code review finding G2).
 */
const FIGHTER = '00000000-0000-4000-8000-000000000000';
const event = {
  name: 'Fosse aux Lions',
  slug: 'fal-2027',
  startDate: '2027-03-13',
  endDate: '2027-03-14',
};

/** Each door that takes a country, as the parse of one body with that country in it. */
const doors = {
  'create a Fighter': (code: unknown) =>
    CreateFighterDto.schema.safeParse({
      givenName: 'Léa',
      familyName: 'Martin',
      displayName: 'Léa Martin',
      countryCode: code,
    }),
  'update a Fighter': (code: unknown) => UpdateFighterDto.schema.safeParse({ countryCode: code }),
  'update my profile': (code: unknown) =>
    UpdateMyFighterProfileDto.schema.safeParse({ fighterId: FIGHTER, countryCode: code }),
  'create an Event': (code: unknown) =>
    CreateEventDto.schema.safeParse({ ...event, country: code }),
  'update an Event': (code: unknown) => UpdateEventDto.schema.safeParse({ country: code }),
};

const stored = (parsed: { success: boolean; data?: unknown }) => {
  const data = parsed.data as { countryCode?: unknown; country?: unknown } | undefined;
  return data?.countryCode ?? data?.country;
};

describe('a country is two letters, stored in capitals', () => {
  for (const [door, parse] of Object.entries(doors)) {
    it(`${door}: refuses anything but two letters`, () => {
      for (const code of ['F', 'FRA', '1!', 'F1', 'é1', '', ' FR', 42]) {
        expect(parse(code).success, JSON.stringify(code)).toBe(false);
      }
    });

    it(`${door}: takes two letters and stores them in capitals`, () => {
      expect(stored(parse('fr'))).toBe('FR');
      expect(stored(parse('DE'))).toBe('DE');
    });
  }

  it('a Fighter and an Event can clear their country', () => {
    expect(doors['update a Fighter'](null).success).toBe(true);
    expect(doors['update my profile'](null).success).toBe(true);
    expect(doors['create an Event'](null).success).toBe(true);
    expect(doors['update an Event'](null).success).toBe(true);
  });
});
