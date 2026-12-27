import type { GenderCategory } from '@myclash/types/gender';
import type { ClubValue } from '@myclash/ui';
import type { WeaponLevel } from '@/lib/profile-weapons';

interface ClubLink {
  role?: string;
  clubs?: { id?: string | null; name?: string | null } | null;
}

interface WeaponLink {
  favorite?: boolean;
  level?: string | null;
  style?: string | null;
  weapon_catalog?: { id?: string; name?: string | null } | null;
}

/** A manually imported podium from a tournament not run in the app. */
interface FighterMedal {
  competition: string;
  year: number;
  rank: number;
  weapon: string;
}

export interface FighterProfile {
  id: string;
  slug?: string;
  display_name?: string;
  given_name?: string;
  family_name?: string;
  country_code?: string | null;
  dateOfBirth?: string | null;
  gender_category?: GenderCategory | null;
  bio?: string | null;
  presentationText?: string | null;
  alias?: string | null;
  website_url?: string | null;
  instagram_url?: string | null;
  youtube_url?: string | null;
  practicing_since_year?: number | null;
  hema_ratings_id?: string | null;
  public_visibility?: Record<string, boolean> | null;
  listed_in_directory?: boolean | null;
  search_indexable?: boolean | null;
  photo_url?: string | null;
  clubs?: ClubLink[];
  weapons?: WeaponLink[];
  medals?: FighterMedal[];
}

/** An editable imported-medal row. `year` is kept as a string for the input;
 *  it is parsed to a number on save. */
export interface MedalFormRow {
  competition: string;
  year: string;
  rank: 1 | 2 | 3;
  weapon: string;
}

export interface FormState {
  displayName: string;
  givenName: string;
  familyName: string;
  nationality: string;
  dateOfBirth: string;
  gender: GenderCategory | '';
  bio: string;
  presentationText: string;
  alias: string;
  websiteUrl: string;
  instagramUrl: string;
  youtubeUrl: string;
  practicingSince: string;
  hemaRatingsId: string;
  visibility: Record<string, boolean>;
  listedInDirectory: boolean;
  searchIndexable: boolean;
  photoUrl: string;
  mainClub: ClubValue | null;
  secondaryClubs: ClubValue[];
  previousClubs: ClubValue[];
  selectedWeapons: Record<
    string,
    { name: string; favorite: boolean; level: WeaponLevel | null; style: string }
  >;
  medals: MedalFormRow[];
}

/** Build the ClubCombobox values for a given role from the profile club links,
 *  carrying the club id so an existing club re-saves by id (never duplicated). */
function clubValuesByRole(clubs: ClubLink[] | undefined, role: string): ClubValue[] {
  return (clubs ?? [])
    .filter((club) => club.role === role && club.clubs?.name)
    .map((club) => ({ clubId: club.clubs?.id ?? null, clubName: club.clubs?.name ?? '' }));
}

/** The form a loaded profile fills. Every save sends every field back, so a
 *  field this drops is cleared at the next save. */
export function formFromProfile(
  profile: FighterProfile,
  formatDob: (iso: string) => string,
): FormState {
  const selectedWeapons: FormState['selectedWeapons'] = {};
  for (const weapon of profile.weapons ?? []) {
    const id = weapon.weapon_catalog?.id;
    const name = weapon.weapon_catalog?.name;
    if (!id || !name) continue;
    selectedWeapons[id] = {
      name,
      favorite: Boolean(weapon.favorite),
      level: (weapon.level as WeaponLevel | null) ?? null,
      style: weapon.style ?? '',
    };
  }

  const mainClubs = clubValuesByRole(profile.clubs, 'main');
  return {
    displayName: profile.display_name ?? '',
    givenName: profile.given_name ?? '',
    familyName: profile.family_name ?? '',
    nationality: profile.country_code ?? '',
    dateOfBirth: formatDob(profile.dateOfBirth ?? ''),
    gender: profile.gender_category ?? '',
    bio: profile.bio ?? '',
    presentationText: profile.presentationText ?? '',
    alias: profile.alias ?? '',
    websiteUrl: profile.website_url ?? '',
    instagramUrl: profile.instagram_url ?? '',
    youtubeUrl: profile.youtube_url ?? '',
    practicingSince: profile.practicing_since_year ? String(profile.practicing_since_year) : '',
    hemaRatingsId: profile.hema_ratings_id ?? '',
    visibility: profile.public_visibility ?? {},
    listedInDirectory: profile.listed_in_directory ?? true,
    searchIndexable: profile.search_indexable ?? false,
    photoUrl: profile.photo_url ?? '',
    mainClub: mainClubs[0] ?? null,
    secondaryClubs: clubValuesByRole(profile.clubs, 'secondary'),
    previousClubs: clubValuesByRole(profile.clubs, 'previous'),
    selectedWeapons,
    medals: (profile.medals ?? []).map((medal) => ({
      competition: medal.competition,
      year: String(medal.year),
      rank: (medal.rank === 2 || medal.rank === 3 ? medal.rank : 1) as 1 | 2 | 3,
      weapon: medal.weapon,
    })),
  };
}
