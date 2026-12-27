/**
 * A Fighter's own page saves every field it sends. `updateMyProfile` copied them by hand, and the two
 * directory choices were not in its list: the page said "Profile saved" and the Fighter stayed listed.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import {
  UpdateFighterDto,
  UpdateMyFighterProfileDto,
  type UpdateMyFighterProfileDto as Save,
} from './dto/fighters.dto';
import { FightersService } from './fighters.service';

const OWNER = 'u-eve';
const EVE = '00000000-0000-4000-8000-0000000000e1';
const LYON = '00000000-0000-4000-8000-0000000000c1';
const METZ = '00000000-0000-4000-8000-0000000000c2';

/** One value for every field of `updateFighterSchema`, and the columns they are written to. */
const FIELDS: Required<UpdateFighterDto> = {
  givenName: 'Eve',
  familyName: 'Blanc',
  displayName: 'Eve Blanc',
  clubId: LYON,
  countryCode: 'FR',
  hemaRatingsId: '990001',
  photoUrl: '/eve.jpg',
  bio: 'Longsword.',
  presentationText: 'Never late.',
  dateOfBirth: '1990-01-01',
  alias: 'Evie',
  websiteUrl: 'https://eve.test',
  instagramUrl: 'https://instagram.test/eve',
  youtubeUrl: 'https://youtube.test/eve',
  practicingSinceYear: 2015,
  genderCategory: 'woman',
  publicVisibility: { bio: false },
  listedInDirectory: true,
  searchIndexable: true,
};
const COLUMNS = {
  given_name: 'Eve',
  family_name: 'Blanc',
  display_name: 'Eve Blanc',
  club_id: LYON,
  country_code: 'FR',
  hema_ratings_id: '990001',
  photo_url: '/eve.jpg',
  bio: 'Longsword.',
  presentation_text: 'Never late.',
  date_of_birth: '1990-01-01',
  alias: 'Evie',
  website_url: 'https://eve.test',
  instagram_url: 'https://instagram.test/eve',
  youtube_url: 'https://youtube.test/eve',
  practicing_since_year: 2015,
  gender_category: 'woman',
  public_visibility: { bio: false },
  listed_in_directory: true,
  search_indexable: true,
  listing_changed_at: expect.any(String),
  updated_at: expect.any(String),
};

/** Saves as the route does: the body goes through its DTO. */
async function save(body: Omit<Save, 'fighterId'>) {
  const done = () => ({ data: null, error: null });
  const db = mockSupabase(
    {
      global_persons: { rows: [{ id: EVE, claimed_by_user_id: OWNER, club_id: LYON }] },
      clubs: { rows: [{ id: LYON }, { id: METZ }] },
      fighter_clubs: { rows: [] },
      fighter_weapons: { rows: [] },
      fighter_manual_medals: { rows: [] },
      persons: { rows: [] },
      weapon_catalog: { rows: [] },
    },
    {
      replace_fighter_clubs: done,
      replace_fighter_weapons: done,
      replace_fighter_manual_medals: done,
    },
  );
  const service = new FightersService(db as never, {} as never);
  const update = vi.spyOn(service, 'update');
  await service.updateMyProfile(
    OWNER,
    UpdateMyFighterProfileDto.schema.parse({ fighterId: EVE, ...body }) as Save,
  );
  expect(update).toHaveBeenCalledTimes(1);
  return {
    received: update.mock.calls[0]?.[1],
    written: writesTo(db, 'global_persons').map(({ row }) => row as Record<string, unknown>),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("what a Fighter's own page writes on their profile", () => {
  it('unticking the directory takes them out of it, and out of search', async () => {
    const { written } = await save({ listedInDirectory: false, searchIndexable: false });
    expect(written).toEqual([
      {
        listed_in_directory: false,
        search_indexable: false,
        listing_changed_at: expect.any(String),
        updated_at: expect.any(String),
      },
    ]);
  });

  it('ticking both writes both', async () => {
    const { written } = await save({ listedInDirectory: true, searchIndexable: true });
    expect(written).toEqual([
      expect.objectContaining({ listed_in_directory: true, search_indexable: true }),
    ]);
  });

  it('a save that sends neither leaves both, and records no choice', async () => {
    const { written } = await save({ bio: 'Longsword.' });
    expect(written).toEqual([{ bio: 'Longsword.', updated_at: expect.any(String) }]);
  });

  it('drops no field, and hands no list to the update of the profile', async () => {
    // A new field of the schema has to be named above, with its column.
    expect(Object.keys(FIELDS).sort()).toEqual(Object.keys(UpdateFighterDto.schema.shape).sort());

    // A key of the page's own schema is a field of the profile, or a list with its own write.
    const lists = {
      mainClub: undefined,
      secondaryClubs: [{ clubId: METZ }],
      previousClubs: [],
      weapons: [],
      medals: [],
    };
    expect(Object.keys(UpdateMyFighterProfileDto.schema.shape).sort()).toEqual(
      Object.keys({ ...FIELDS, ...lists, fighterId: EVE }).sort(),
    );

    const { received, written } = await save({ ...FIELDS, ...lists });
    expect(received).toStrictEqual(FIELDS);
    expect(written).toEqual([COLUMNS]);
  });

  it('the main club wins over the club sent beside it', async () => {
    const { received } = await save({ clubId: LYON, mainClub: { clubId: METZ } });
    expect(received).toEqual({ clubId: METZ });
  });

  it('a main club with no name leaves the club as it is', async () => {
    const { written } = await save({ mainClub: { clubName: ' ' } });
    expect(written[0]).not.toHaveProperty('club_id');
  });
});
