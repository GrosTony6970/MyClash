import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Api } from './_api';
import { runContext } from './_context';
import type { Team } from './_team';

/**
 * Team rules (slice 7a) on the real organiser screens, for `59-team-rules.spec.ts`: the Persons
 * of four Clubs, the team dialog, the "Team rules" tab, the Teams screen's verdicts, the
 * readiness panel. Every name, Club and HEMA Ratings id is invented. Deliberately free of
 * workspace-package imports, like its siblings.
 *
 * The HEMA Ratings ids are the ones the seeder writes in its invented snapshot
 * (`scripts/e2e-hema-59.mjs`; the e2e README's "Team rules, from the tab to the pad" section):
 * longsword 1250, 1050 and 900, last competed 30 days before the seed, so never older than the
 * two years after which a rating counts as unrated.
 */

/** The four Clubs of the story. A Club named twice is found by name, not made twice. */
export const CLUBS = {
  lyon: 'Lyon AMHE',
  paris: 'Paris Escrime',
  nantes: 'Nantes HEMA',
  lille: 'Lille AMHE',
} as const;

/** The invented snapshot's ids, by Fighter, and the longsword rating each holds there. */
export const RATED = {
  anna: { hemaRatingsId: '9905901', rating: 1250 },
  chloe: { hemaRatingsId: '9905902', rating: 1050 },
  david: { hemaRatingsId: '9905903', rating: 900 },
} as const;

export interface ClubPerson {
  id: string;
  /** "Given Family", as the dialog and the team list name a member. */
  name: string;
}

/**
 * A Person of the Event in `club` (made by name the first time), with a HEMA Ratings id or none,
 * and a gender or none (slice 7b). The family name carries the run's token: a rerun matches no
 * earlier profile by name.
 */
export async function aClubPerson(
  api: Api,
  eventId: string,
  person: {
    givenName: string;
    familyName: string;
    club: string;
    hemaRatingsId?: string;
    genderCategory?: 'woman' | 'man' | 'other';
  },
): Promise<ClubPerson> {
  const made = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/persons`, {
      data: {
        givenName: person.givenName,
        familyName: person.familyName,
        newClubName: person.club,
        hemaRatingsId: person.hemaRatingsId ?? null,
        ...(person.genderCategory ? { genderCategory: person.genderCategory } : {}),
      },
    }),
  );
  return { id: made.id, name: `${person.givenName} ${person.familyName}` };
}

/**
 * Ruling 1329 on the Participants page: Marc adds `person` and types `club` in the add dialog's
 * Club field, then picks "+ Create new club". Answers the roster's Club name for the new Person.
 * The field offers no create row when a Club of that very name exists (a rerun on the same stack,
 * or production after its first run): the Person then takes that Club, and the run's annotations
 * say the create row was not offered (the API's unit case is the proof of the create path).
 */
export async function aPersonInANewClub(
  page: Page,
  api: Api,
  eventId: string,
  person: { givenName: string; familyName: string },
  club: string,
): Promise<string | null> {
  const { orgSlug } = runContext();
  // `networkidle`, then a count of one: just after navigation the page holds a streamed copy
  // and a client copy of the "Add participant" button, and a click in that window finds two
  // (the same wait as specs `01`, `02` and `03`). Not `.first()`: it would hide a real second
  // button.
  await page.goto(`/org/${orgSlug}/events/${eventId}/persons`, { waitUntil: 'networkidle' });
  const add = page.getByTestId('persons-add');
  await expect(add).toHaveCount(1, { timeout: 30_000 });
  await add.click();
  const dialog = page.getByRole('dialog', { name: 'Add participant' });
  await dialog.getByTestId('person-given-name').fill(person.givenName);
  await dialog.getByTestId('person-family-name').fill(person.familyName);
  const searched = page.waitForResponse(
    (res) => res.url().includes('/api/v1/clubs?q=') && res.url().includes(encodeURIComponent(club)),
  );
  await dialog.getByRole('searchbox', { name: /^Search by name or abbreviation/ }).fill(club);
  const offered = (await (await searched).json()) as { name: string }[];
  const fold = (name: string) => name.trim().toLowerCase();
  if (offered.some((found) => fold(found.name) === fold(club))) {
    test.info().annotations.push({
      type: 'skip',
      description: `ruling 1329: a Club named "${club}" exists, so the field offers it, not "+ Create new club"`,
    });
    // An existing Club's row is named by its name, then its abbreviation if it has one.
    const literal = club.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await dialog.getByRole('button', { name: new RegExp(`^${literal}( |$)`) }).click();
  } else {
    await dialog.getByTestId('new-club-create-row').click();
    await expect(dialog.getByTestId('new-club-chip')).toContainText(club);
  }
  const saved = page.waitForResponse(
    (res) => res.request().method() === 'POST' && res.url().endsWith(`/events/${eventId}/persons`),
  );
  await dialog.getByTestId('persons-add-submit').click();
  const made = (await (await saved).json()) as { id: string };
  await expect(dialog).toHaveCount(0);
  const rows = await api.json<{ id: string; clubLabel: string | null }[]>(
    await api.get(`events/${eventId}/persons`),
  );
  return rows.find((row) => row.id === made.id)?.clubLabel ?? null;
}

/** Marc's team Tournament of the Event: longsword, default size 3, no Pools yet. */
export async function aTeamTournament(
  api: Api,
  eventId: string,
  teamNames: string[],
): Promise<{ id: string; teams: Team[] }> {
  const token = Date.now().toString(36);
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/tournaments`, {
      data: {
        name: 'Team Longsword',
        slug: `team-longsword-${token}`,
        weapon: 'longsword',
        color: 'red',
        entrantKind: 'team',
        teamDefaultSize: 3,
      },
    }),
  );
  const teams: Team[] = [];
  for (const [index, name] of teamNames.entries()) {
    teams.push(
      await api.json<Team>(
        await api.post(`tournaments/${tournament.id}/teams`, { data: { name, seed: index + 1 } }),
      ),
    );
  }
  return { id: tournament.id, teams };
}

/** A team Tournament's stored rules, as `GET /tournaments/:id` answers them. */
export async function storedRules(api: Api, tournamentId: string): Promise<unknown> {
  const row = await api.json<{ team_rules: unknown }>(await api.get(`tournaments/${tournamentId}`));
  return row.team_rules;
}

/** One team as the Teams screen reads it: its verdict and findings (`TeamComposition`). */
export interface JudgedTeam {
  id: string;
  name: string;
  composition: {
    verdict: string;
    findings: Array<{ kind: string; status: string; numbers: Record<string, number> }>;
  } | null;
}

export async function judgedTeam(api: Api, tournamentId: string, name: string) {
  const teams = await api.json<JudgedTeam[]>(await api.get(`tournaments/${tournamentId}/teams`));
  const team = teams.find((row) => row.name === name);
  if (!team) throw new Error(`no team ${name}`);
  return team;
}

// ── The "Team rules" tab ─────────────────────────────────────────────────────────────────────

/** The tab of the Tournament's settings, read and ready. */
export async function openTeamRulesTab(page: Page, eventId: string, tournamentId: string) {
  const { orgSlug } = runContext();
  await page.goto(
    `/org/${orgSlug}/events/${eventId}/tournaments/${tournamentId}/settings#team-rules`,
  );
  await expect(page.getByRole('heading', { name: 'Team rules', level: 2 })).toBeVisible({
    timeout: 30_000,
  });
}

/** A rule's switch on, by its title ("Team size", "Reserves, at most", ...). */
export async function ruleOn(page: Page, title: string): Promise<void> {
  const toggle = page.getByRole('switch', { name: title, exact: true });
  if ((await toggle.getAttribute('aria-checked')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
}

/** A rule's number, by its title and its label ("At least", "At most", ...). */
export const ruleNumber = (page: Page, title: string, label: string) =>
  page.getByLabel(`${title}: ${label}`, { exact: true });

/** The tab's Save; the toast says it was taken. */
export async function saveTeamRules(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
}

// ── The Teams screen ─────────────────────────────────────────────────────────────────────────

/** The Teams screen of the Event (its one team Tournament), once its list is read. */
export async function openTeams(page: Page, eventId: string, firstTeam: string): Promise<void> {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${eventId}/teams`);
  await expect(teamRow(page, firstTeam)).toBeVisible({ timeout: 30_000 });
}

/** A team's row on the Teams screen, by its name cell. */
export const teamRow = (page: Page, name: string): Locator =>
  page.getByTestId('team-row').filter({ has: page.getByRole('cell', { name, exact: true }) });

/** The five verdict chips' words (`VERDICT_WORD` in web-admin): each "Team rules" cell opens with one. */
const VERDICT =
  /^(Meets the rules|Not complete|Breaks a rule|Missing data|Accepted by the organiser)/;

/**
 * A team's verdict chip and its lines: the cell of its row that opens with a verdict, never a
 * column number (a column added before it would move the cell).
 */
export const rulesCellOf = (page: Page, name: string): Locator =>
  teamRow(page, name).getByRole('cell').filter({ hasText: VERDICT });

/** "Edit" on a team's row: its dialog, open. */
export async function editTeam(page: Page, name: string): Promise<Locator> {
  await teamRow(page, name).getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: `Edit ${name}` });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The dialog's person picker, open: `who` searched for and picked. */
async function pick(dialog: Locator, who: ClubPerson): Promise<void> {
  const picker = dialog.getByTestId('team-person-picker');
  await picker.getByTestId('team-person-search').fill(who.name);
  await picker.getByRole('button').filter({ hasText: who.name }).click();
  await expect(picker).toHaveCount(0);
}

/** "Add a member to Fighter n", then `who`. */
export async function seat(dialog: Locator, n: number, who: ClubPerson): Promise<void> {
  await dialog.getByRole('button', { name: `Add a member to Fighter ${n}`, exact: true }).click();
  await pick(dialog, who);
}

/** "Add a reserve", then `who`. */
export async function reserve(dialog: Locator, who: ClubPerson): Promise<void> {
  await dialog.getByRole('button', { name: 'Add a reserve', exact: true }).click();
  await pick(dialog, who);
}

/** "Remove {name} from Fighter n". */
export async function unseat(dialog: Locator, n: number, who: ClubPerson): Promise<void> {
  await dialog
    .getByRole('button', { name: `Remove ${who.name} from Fighter ${n}`, exact: true })
    .click();
}

/** The dialog's Save (not "Save and accept"). */
export const dialogSave = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Save', exact: true });

export const saveAndAccept = (dialog: Locator) =>
  dialog.getByRole('button', { name: 'Save and accept', exact: true });

// ── The readiness panel ──────────────────────────────────────────────────────────────────────

/** The Event's overview, its readiness panel unfolded: the row of `label` in `tournament`'s group. */
export async function readinessRow(
  page: Page,
  eventId: string,
  tournament: string,
  label: string,
): Promise<Locator> {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${eventId}`);
  const header = page.getByRole('button', { name: /Readiness/ });
  await expect(header).toBeVisible({ timeout: 30_000 });
  await header.click();
  // The Tournament's group: its heading, and the list beside it in the heading's own box.
  const heading = page.getByRole('heading', { name: tournament, level: 3, exact: true });
  return heading.locator('..').getByRole('listitem').filter({ hasText: label });
}
