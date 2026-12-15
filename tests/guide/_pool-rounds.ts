import { expect, type Page } from '@playwright/test';
import { runContext } from '../e2e/_context';
import type { Api } from '../e2e/_api';
import type { Person } from '../e2e/_bracket';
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
        format: {
          poolRounds: 2,
          cuts: [{ goOn: 8, by: 'overall' }],
          ranking: 'last-round',
        },
      },
    }),
  );
  await api.ok(
    await api.post(`tournaments/${cup.id}/pool-rounds/2/prepare`, { data: { poolCount: 2 } }),
  );
  await playPoolPhase(api, cup);
  const at = `/org/${runContext().orgSlug}/events/${o.eventId}`;
  await page.goto(`${at}/pools?tournamentId=${cup.id}`, { waitUntil: 'domcontentloaded' });
  const rounds = page.getByRole('navigation', { name: 'Pool rounds' });
  await rounds.getByRole('button', { name: 'Round 2' }).click();
  const draw = page.getByRole('button', { name: 'Draw round 2' });
  await expect(draw).toBeEnabled();
  // The panel is taller than the screen: its button is what the guide's step 4 presses.
  await draw.scrollIntoViewIfNeeded();
  await o.shoot(`${o.out}/04b-pool-rounds.png`);
}
