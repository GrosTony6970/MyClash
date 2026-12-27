/**
 * The Fighter's own short text for the big screen (rulings 1825, 1842): written on her profile, read
 * back there, and in no public answer. The organiser's side is `presentation-texts.service.test.ts`.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { UpdateMyFighterProfileDto } from './dto/fighters.dto';
import { FightersService } from './fighters.service';

const OWNER = 'u-anna';
const ANNA = '00000000-0000-4000-8000-0000000000a1';
const TEXT = 'Never late.';

const PROFILE = {
  id: ANNA,
  slug: 'anna-verdier',
  display_name: 'Anna Verdier',
  given_name: 'Anna',
  family_name: 'Verdier',
  claimed_by_user_id: OWNER,
  club_id: null,
  bio: 'Longsword since 2015.',
  presentation_text: TEXT,
  public_visibility: {},
  is_fighter: true,
  listed_in_directory: true,
  merged_into_id: null,
  deleted_at: null,
  account_deleted_at: null,
};

function world() {
  const none = { rows: [] };
  const db = mockSupabase(
    {
      global_persons: { rows: [PROFILE] },
      persons: none,
      registrations: none,
      fighter_clubs: none,
      fighter_weapons: none,
      fighter_manual_medals: none,
      event_referees: none,
      event_instructors: none,
    },
    {
      lookup_global_persons: () => ({ data: [{ id: ANNA }], error: null }),
      search_public_fighters: () => ({ data: [{ id: ANNA, total: 1 }], error: null }),
    },
  );
  return { db, service: new FightersService(db as never, {} as never) };
}

/** Saves as the route does: the body goes through the route's own check. */
async function save(presentationText: unknown) {
  const { db, service } = world();
  const dto = await new ZodOrClassValidationPipe().transform(
    { fighterId: ANNA, presentationText },
    { type: 'body', metatype: UpdateMyFighterProfileDto },
  );
  const answer = await service.updateMyProfile(OWNER, dto as unknown as UpdateMyFighterProfileDto);
  return { answer, written: writesTo(db, 'global_persons').map(({ row }) => row) };
}

describe("the text on the Fighter's own page", () => {
  it.each([
    ['as it was typed', 'Never late.', 'Never late.'],
    ['80 characters', 'a'.repeat(80), 'a'.repeat(80)],
    ['with no space at its ends', '  Never late. ', 'Never late.'],
    ["'' clears it", '', null],
    ['spaces alone clear it', '   ', null],
    ['null clears it', null, null],
    ['invisible marks alone clear it', '\u200b\u2060', null],
    ['half an emoji is dropped', 'Never late.\ud83d', 'Never late.'],
  ])('is stored: %s', async (_name, typed, stored) => {
    const { written } = await save(typed);
    expect(written).toEqual([{ presentation_text: stored, updated_at: expect.any(String) }]);
  });

  it.each([
    ['81 characters', 'a'.repeat(81)],
    ['a line break', 'Never\nlate.'],
  ])('is refused, %s: a 400', async (_name, typed) => {
    await expect(save(typed)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('comes back in the answer to her', async () => {
    const { service } = world();
    await expect(service.getMyProfile(OWNER)).resolves.toMatchObject({ presentationText: TEXT });
    expect((await save('Never late.')).answer).toMatchObject({ presentationText: TEXT });
  });
});

describe('the text is in no public answer (ruling 1842)', () => {
  const READS: Array<[string, (service: FightersService) => Promise<unknown>]> = [
    ['her public profile', (s) => s.getBySlug('anna-verdier')],
    ['the list of fighters', (s) => s.list({} as never, { everyProfile: true })],
    ['the search', (s) => s.list({ q: 'verdier' } as never, { everyProfile: true })],
    ['the public directory', (s) => s.listPublicDirectory({} as never)],
  ];

  it.each(READS)('%s', async (_name, read) => {
    const { db, service } = world();
    const answer = JSON.stringify(await read(service));
    // The answer is hers, so the row was read: an empty one would hide nothing.
    expect(answer).toContain('Verdier');
    expect(answer).not.toContain(TEXT);
    expect(answer).not.toMatch(/presentation_?text/i);

    const selects = selectsFor(db.from, 'global_persons');
    expect(selects.length).toBeGreaterThan(0);
    for (const select of selects) {
      expect(select).not.toContain('presentation');
      expect(select).not.toContain('*');
    }
  });

  // It hands its rows on as they were read, so its select alone says what it answers.
  it.each([{}, { includeContactPii: true }])(
    'nor does the picker of profiles read it: %j',
    async (opts) => {
      const { db, service } = world();
      await service.listGlobalPersons({} as never, opts);
      const [select] = selectsFor(db.from, 'global_persons');
      expect(select).toContain('display_name');
      expect(select).not.toMatch(/presentation|\*/);
    },
  );
});
