import { expect, type Page } from '@playwright/test';
import { runContext } from '../e2e/_context';
import type { Api } from '../e2e/_api';
import { withPoolRounds, type Person } from '../e2e/_bracket';
import { createPoolTournament, playPoolPhase } from '../e2e/_pool';

/**
 * The guide's "Two or three pool rounds" picture (`04b-pool-rounds.png`): a Tournament of twelve, 8 go
 * on; round 1 fought, round 2 prepared in two Pools and waiting to be drawn. The Pools page shows
 * round 2's panel.
 */
export async function shootPoolRounds(
  page: Page,
  api: Api,
  o: { eventId: string; people: Person[]; out: string; shoot: (path: string) => Promise<void> },
): Promise<void> {
  const cup = await createPoolTournament(api, o.eventId, {
    name: 'Two Rounds Cup',
    slug: `two-rounds-${Date.now().toString(36)}`,
    fighters: o.people.slice(0, 12),
    poolCount: 2,
  });
  await api.ok(
    await api.patch(`tournaments/${cup.id}`, {
      data: {
        // The whole format (S3): a save sends every field.
        format: withPoolRounds({
          poolRounds: 2,
          cuts: [{ goOn: 8, by: 'overall', tiers: null }],
          ranking: 'last-round',
        }),
      },
    }),
  );
  await api.ok(
    await api.post(`tournaments/${cup.id}/pool-rounds/2/prepare`, { data: { poolCount: 2 } }),
  );
  await playPoolPhase(api, cup);
  const at = `/org/${runContext().orgSlug}/events/${o.eventId}`;
  await page.goto(`${at}/pools?tournamentId=${cup.id}#configure`, {
    waitUntil: 'domcontentloaded',
  });
  const rounds = page.getByRole('navigation', { name: 'Pool rounds' });
  await rounds.getByRole('button', { name: 'Round 2' }).click();
  const draw = page.getByRole('button', { name: 'Draw round 2' });
  await expect(draw).toBeEnabled();
  // The panel is taller than the screen: its button is what the guide's step 4 presses.
  await draw.scrollIntoViewIfNeeded();
  await o.shoot(`${o.out}/04b-pool-rounds.png`);
  await shootPoolLevels(page, api, o);
}

/**
 * The guide's "Levels" picture (`04c-pool-levels.png`, S2 part 3): twelve, 6 in the Upper level
 * and 6 in the Lower, 2 bracket seats for the Lower Pools; round 1 fought, round 2 prepared in 2
 * Upper Pools and 2 Lower, listed under each level, waiting to be drawn.
 */
async function shootPoolLevels(
  page: Page,
  api: Api,
  o: { eventId: string; people: Person[]; out: string; shoot: (path: string) => Promise<void> },
): Promise<void> {
  const cup = await createPoolTournament(api, o.eventId, {
    name: 'Levels Cup',
    slug: `levels-${Date.now().toString(36)}`,
    fighters: o.people.slice(0, 12),
    poolCount: 2,
  });
  const tiers = { lower: 6, back: { way: 'seats', seats: 2 } };
  const format = withPoolRounds({
    poolRounds: 2,
    cuts: [{ goOn: 6, by: 'overall', tiers }],
    ranking: 'last-round',
  });
  await api.ok(await api.patch(`tournaments/${cup.id}`, { data: { format } }));
  await api.ok(
    await api.post(`tournaments/${cup.id}/pool-rounds/2/prepare`, {
      data: { poolCount: 2, lower: { poolCount: 2 } },
    }),
  );
  await playPoolPhase(api, cup);
  const at = `/org/${runContext().orgSlug}/events/${o.eventId}`;
  await page.goto(`${at}/pools?tournamentId=${cup.id}#configure`, {
    waitUntil: 'domcontentloaded',
  });
  await page
    .getByRole('navigation', { name: 'Pool rounds' })
    .getByRole('button', { name: 'Round 2' })
    .click();
  await expect(page.getByText('Lower level', { exact: true })).toBeVisible();
  await page.getByText('Upper level', { exact: true }).scrollIntoViewIfNeeded();
  await o.shoot(`${o.out}/04c-pool-levels.png`);
}
