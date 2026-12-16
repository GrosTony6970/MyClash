import { test, expect, type Page } from '@playwright/test';
import { apiFor, type Api } from './_api';
import { ensurePersons } from './_bracket';
import { anOwnEvent, hideOwnEvents } from './_blind';
import { runContext } from './_context';

/**
 * The format cards, from the creation wizard to the phases (S3, Task 11; spec "The story"), on the
 * real screens and server (run with E2E_FORMAT_CARDS=1). For each of the six cards, Marie creates
 * a Tournament in the wizard and picks the card on the Format step. The stored format is the
 * card's; the phases the card runs are generated (a bracket sent no type gets the format's); one
 * phase the card does not run is refused 409 `phase_not_in_format`, and the page of that phase does
 * not offer the Tournament. The Event is the test's own (`club`), put back to `test` after.
 */
const FORMAT_CARDS = ['1', 'true', 'yes'].includes(
  (process.env.E2E_FORMAT_CARDS ?? '').toLowerCase(),
);
const title = FORMAT_CARDS ? 'format cards' : 'format cards (set E2E_FORMAT_CARDS=1 to run)';
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

type Door = 'pools' | 'swiss' | 'bracket';
interface Card {
  title: string;
  start: string;
  poolRounds: number;
  ending: string;
  /** The phases the card runs, generated in this order. */
  runs: Door[];
  /** One phase it does not run: refused. */
  refused: Door;
}
const CARDS: Card[] = [
  {
    title: 'Pools, then single elimination',
    start: 'pools',
    poolRounds: 1,
    ending: 'single_elim',
    runs: ['pools', 'bracket'],
    refused: 'swiss',
  },
  {
    title: 'Pools, then double elimination',
    start: 'pools',
    poolRounds: 1,
    ending: 'double_elim',
    runs: ['pools', 'bracket'],
    refused: 'swiss',
  },
  {
    title: 'Pools only',
    start: 'pools',
    poolRounds: 1,
    ending: 'none',
    runs: ['pools'],
    refused: 'bracket',
  },
  {
    title: 'Swiss, then single elimination',
    start: 'swiss',
    poolRounds: 1,
    ending: 'single_elim',
    runs: ['swiss'],
    refused: 'pools',
  },
  {
    title: 'Bracket only',
    start: 'none',
    poolRounds: 1,
    ending: 'single_elim',
    runs: ['bracket'],
    refused: 'pools',
  },
  {
    title: 'Two pool rounds, then single elimination',
    start: 'pools',
    poolRounds: 2,
    ending: 'single_elim',
    runs: ['pools'],
    refused: 'swiss',
  },
];

const DOOR: Record<Door, { path: string; body: Record<string, unknown> }> = {
  pools: {
    path: 'generate-pools',
    body: { poolCount: 2, enforceSchoolSeparation: false, enforceSkillBalance: false },
  },
  swiss: { path: 'generate-swiss', body: { roundCount: 3, seedingStrategy: 'random' } },
  // No type: the door builds the format's own bracket.
  bracket: { path: 'generate-bracket', body: { qualifyCount: 4 } },
};

test.describe(title, () => {
  test.skip(!FORMAT_CARDS, 'Makes six Tournaments in the wizard; opt in with E2E_FORMAT_CARDS=1.');

  let event: { id: string; slug: string };
  test.beforeAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    event = await anOwnEvent(apiFor(ctx), 'cards');
    await ctx.dispose();
  });

  // The Event goes back to `test` (deleted with E2E_CLEANUP=1), whatever ends the test.
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  for (const card of CARDS) {
    test(`${card.title}: picked in the wizard, its phases made, another refused`, async ({
      page,
      request,
    }) => {
      test.setTimeout(240_000);
      const api = apiFor(request);
      const id = await pickInWizard(page, event.id, card);

      const stored = await api.json<{ format_json: Record<string, unknown> }>(
        await api.get(`tournaments/${id}`),
      );
      // The default card changes nothing, so nothing is stored: none reads as that card.
      const DEFAULT = { start: 'pools', poolRounds: 1, ending: 'single_elim' };
      expect(stored.format_json ?? DEFAULT).toMatchObject({
        start: card.start,
        poolRounds: card.poolRounds,
        ending: card.ending,
      });

      await register(api, event.id, id);
      for (const door of card.runs) {
        const { path, body } = DOOR[door];
        await api.ok(await api.post(`tournaments/${id}/${path}`, { data: body }));
      }
      if (card.runs.includes('bracket')) {
        const bracket = await api.json<{ phaseType: string }>(
          await api.get(`tournaments/${id}/bracket`),
        );
        expect(bracket.phaseType).toBe(card.ending);
      }

      const { path, body } = DOOR[card.refused];
      const refused = await api.post(`tournaments/${id}/${path}`, { data: body });
      expect(refused.status()).toBe(409);
      expect(await refused.text()).toContain('phase_not_in_format');

      // Its page does not offer a Tournament without its phase (Task 10).
      await page.goto(`/org/${runContext().orgSlug}/events/${event.id}/${card.refused}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('button', { name: tournamentName(card) })).toHaveCount(0);
    });
  }
});

const tournamentName = (card: Card) => `Cards ${card.title}`;

/** The wizard: a name on step 1, the card on step 2, Finish on step 3; the Tournament's id. */
async function pickInWizard(page: Page, eventId: string, card: Card): Promise<string> {
  await page.goto(`/org/${runContext().orgSlug}/events/${eventId}/tournaments/new`, {
    waitUntil: 'networkidle',
  });
  await page.getByTestId('tournament-name').fill(tournamentName(card));
  await page.getByTestId('tournament-create').click();
  await expect(page).toHaveURL(/step=2/);
  await page.getByRole('radio', { name: new RegExp(`^${card.title}`) }).check();
  await page.getByRole('button', { name: /^Next/ }).click();
  await expect(page).toHaveURL(/step=3/);
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page).toHaveURL(/\/tournaments\/[0-9a-f-]+\/settings/);
  return /\/tournaments\/([0-9a-f-]+)\/settings/.exec(page.url())![1]!;
}

/** Eight Fighters of the Event, registered. */
async function register(api: Api, eventId: string, tournamentId: string): Promise<void> {
  for (const person of await ensurePersons(api, eventId, 8)) {
    await api.ok(
      await api.post(`tournaments/${tournamentId}/registrations`, {
        data: { personId: person.id },
      }),
    );
  }
}
