import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { apiFor, type Api } from './_api';
import { runContext } from './_context';
import { publicBase, type Fighter } from './_fighters';
import type { ClubPerson } from './_team-rules';

/**
 * The women rule (slice 7b) on the real screens, for `60-team-women.spec.ts`: Fighter A's own
 * profile (read, its gender cleared and shown by default, put back), her entry and her namesake,
 * the gender on the Participants page and on her profile page, the anonymous read of her public
 * profile, Fighter B as a `read_only` member. Every other name is invented. Deliberately free of
 * workspace-package imports, like its siblings.
 */

type Gender = 'woman' | 'man' | 'other';

/** Fighter A's own values: step 0 reads them, `afterAll` puts the gender and the map back. */
export interface OwnProfile {
  id: string;
  slug: string;
  givenName: string;
  familyName: string;
  /** The Club the resolver's name-and-Club tier reads (`global_persons.club_id`). */
  clubId: string | null;
  gender: Gender | null;
  visibility: Record<string, boolean>;
}

/** Where Fighter A's sign-in is kept, so `afterAll` needs no second password login. */
export const FIGHTER_A_STATE = 'tests/e2e/.auth/fighter-a-60.json';

/** Fighter A's sign-in, written again after each step that used it (a renewal moves it). */
export const keepSignIn = (fighter: Fighter) =>
  fighter.context.storageState({ path: FIGHTER_A_STATE });

export async function ownProfile(api: Api): Promise<OwnProfile> {
  const row = await api.json<{
    id: string;
    slug: string;
    given_name: string;
    family_name: string;
    club_id: string | null;
    gender_category: Gender | null;
    public_visibility: Record<string, boolean>;
  }>(await api.get('fighters/me/profile'));
  return {
    id: row.id,
    slug: row.slug,
    givenName: row.given_name,
    familyName: row.family_name,
    clubId: row.club_id,
    gender: row.gender_category,
    visibility: row.public_visibility,
  };
}

/**
 * Step 0, in ONE save: the gender not said, and the map without its `gender` key, so step 7 reads
 * the default (an explicit boolean wins over it, `isFieldPublic`).
 */
export async function clearGender(api: Api, profile: OwnProfile): Promise<void> {
  const visibility = Object.fromEntries(
    Object.entries(profile.visibility).filter(([key]) => key !== 'gender'),
  );
  await api.ok(
    await api.patch('fighters/me/profile', {
      data: { fighterId: profile.id, genderCategory: null, publicVisibility: visibility },
    }),
  );
}

/** `afterAll`: Fighter A's gender and map as step 0 found them, with her kept sign-in. */
export async function putProfileBack(
  request: APIRequestContext,
  profile: OwnProfile,
): Promise<void> {
  await apiFor(request).ok(
    await request.patch('/api/v1/fighters/me/profile', {
      data: {
        fighterId: profile.id,
        genderCategory: profile.gender,
        publicVisibility: profile.visibility,
      },
    }),
  );
}

interface RosterRow {
  id: string;
  globalPersonId: string | null;
  claimedByUserId: string | null;
}

const rosterRow = async (api: Api, eventId: string, id: string) => {
  const rows = await api.json<RosterRow[]>(await api.get(`events/${eventId}/persons`));
  const row = rows.find((person) => person.id === id);
  if (!row) throw new Error(`no Person ${id} on the roster`);
  return row;
};

const nameOf = (profile: OwnProfile) => `${profile.givenName} ${profile.familyName}`;

/**
 * Fighter A's entry ("Zoé" of the story), added by Marc with her address and her profile, no
 * gender: the save claims it for her account (`savedRow` → `syncRowsOfClaimedProfile`).
 */
export async function herEntry(
  api: Api,
  eventId: string,
  profile: OwnProfile,
  email: string,
): Promise<ClubPerson> {
  const made = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/persons`, {
      data: {
        givenName: profile.givenName,
        familyName: profile.familyName,
        email,
        globalPersonId: profile.id,
      },
    }),
  );
  const row = await rosterRow(api, eventId, made.id);
  expect(row.globalPersonId, 'her entry is linked to her profile').toBe(profile.id);
  expect(row.claimedByUserId, 'the save claimed her entry for her account').not.toBeNull();
  return { id: made.id, name: nameOf(profile) };
}

/**
 * Her namesake: her name and her profile's Club, no address, no profile picked. The only door to
 * her profile is the resolver's name-and-Club tier; nobody claims the row.
 */
export async function herNamesake(
  api: Api,
  eventId: string,
  profile: OwnProfile & { clubId: string },
): Promise<ClubPerson> {
  const made = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/persons`, {
      data: {
        givenName: profile.givenName,
        familyName: profile.familyName,
        clubId: profile.clubId,
        allowDuplicateName: true,
      },
    }),
  );
  const row = await rosterRow(api, eventId, made.id);
  expect(row.globalPersonId, 'the namesake is linked to her profile by name and Club').toBe(
    profile.id,
  );
  expect(row.claimedByUserId, 'nobody claimed the namesake').toBeNull();
  return { id: made.id, name: nameOf(profile) };
}

/** "Edit" on a Participants row, "Gender" set to `word`, "Save changes". */
export async function genderOnParticipants(
  page: Page,
  eventId: string,
  person: { givenName: string; familyName: string },
  word: string,
): Promise<void> {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${eventId}/persons`);
  const row = page
    .getByRole('row')
    .filter({ hasText: `${person.familyName.toUpperCase()} ${person.givenName}` });
  await row.getByRole('button', { name: 'Edit', exact: true }).click({ timeout: 30_000 });
  const dialog = page.getByRole('dialog', { name: 'Edit participant' });
  await dialog.getByLabel('Gender', { exact: true }).selectOption({ label: word });
  await dialog.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

/** Fighter A on her own profile page: "Gender category" set to `word`, saved. */
export async function genderOnProfile(fighter: Fighter, word: string): Promise<void> {
  const page = await fighter.context.newPage();
  await page.goto(`${publicBase}/profile/fighter`);
  // A combobox: the visibility switch of the same field carries the same name. Its name is the
  // label word alone (its `aria-label`); the hint is its description.
  const field = page.getByRole('combobox', { name: 'Gender category', exact: true });
  await expect(field).toBeVisible({ timeout: 30_000 });
  await field.selectOption({ label: word });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Profile saved.', { exact: true })).toBeVisible();
  await page.close();
}

/** The dialog's picker: `who`, among the Persons it offers that no other team holds. */
export async function seatFree(dialog: Locator, n: number, who: ClubPerson): Promise<void> {
  await dialog.getByRole('button', { name: `Add a member to Fighter ${n}`, exact: true }).click();
  const picker = dialog.getByTestId('team-person-picker');
  await picker.getByTestId('team-person-search').fill(who.name);
  await picker.locator('button:not([aria-disabled])').filter({ hasText: who.name }).click();
  await expect(picker).toHaveCount(0);
}

/** Her public profile as an anonymous visitor reads it: no cookie at all. */
export async function anonymousProfile(
  request: APIRequestContext,
  slug: string,
): Promise<Record<string, unknown>> {
  const res = await request.get(`${publicBase}/api/v1/fighters/${slug}`);
  expect(res.status(), 'her public profile answers').toBe(200);
  return (await res.json()) as Record<string, unknown>;
}

/**
 * The owner makes Fighter B a `read_only` member of the E2E club, by his address. The add is an
 * upsert (`addMember`): were he a member already, it would demote him, and `afterAll` would then
 * remove a membership that is not the spec's. So a member already listed fails the step, and
 * nothing is added.
 */
export async function addReadOnly(api: Api, email: string, userId: string): Promise<void> {
  const { orgId } = runContext();
  const members = await api.json<{ userId: string }[]>(
    await api.get(`organizations/${orgId}/members`),
  );
  if (members.some((member) => member.userId === userId)) {
    throw new Error(
      'Fighter B is already a member of the E2E organisation: step 8 adds no membership and removes none (see _fighters.ts: neither account is a member)',
    );
  }
  await api.ok(
    await api.post(`organizations/${orgId}/members`, { data: { email, role: 'read_only' } }),
  );
}

/** `afterAll`: the owner removes him; a 404 says he was not a member. */
export async function removeMember(request: APIRequestContext, userId: string): Promise<void> {
  const res = await request.delete(`/api/v1/organizations/${runContext().orgId}/members/${userId}`);
  if (!res.ok() && res.status() !== 404) {
    throw new Error(`the membership of ${userId} was not removed: ${res.status()}`);
  }
}
