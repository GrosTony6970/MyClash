import { expect, type Locator, type Page } from '@playwright/test';
import type { Api } from './_api';
import type { BlindBout } from './_blind';
import * as lineUp from './_line-up';

/**
 * A weapon label per seat (slice 7c, rulings 1225, 1317, 1334) on the real screens, for
 * `61-team-seat-weapons.spec.ts`: the Team rules tab's pickers, the stored list, the pad's labels,
 * the reload onto the tablet's copy and the TV corner's measure. The list: 1 Longsword, 2 Rapier,
 * 3 Sabre. Deliberately free of workspace-package imports, like its siblings.
 */

export const LABELS = ['Longsword', 'Rapier', 'Sabre'];

/** `tournaments.seat_weapons` as `GET /tournaments/:id` reads it. */
export async function storedSeatWeapons(api: Api, tournamentId: string): Promise<unknown> {
  const row = await api.json<{ seat_weapons?: unknown }>(
    await api.get(`tournaments/${tournamentId}`),
  );
  return row.seat_weapons;
}

/** The list by the settings save, as the tab sends a save of labels alone. */
export async function setSeatWeapons(api: Api, tournamentId: string, list = LABELS) {
  await api.ok(await api.patch(`tournaments/${tournamentId}`, { data: { seatWeapons: list } }));
  expect(await storedSeatWeapons(api, tournamentId)).toEqual(list);
}

/** The bout's two teams renamed "Lyon" and "Paris": the short names of ruling 1304's measure. */
export async function lyonAndParis(api: Api, b: BlindBout): Promise<BlindBout> {
  const rename = (teamId: string | null, name: string) =>
    api.patch(`tournaments/${b.tournament.id}/teams/${teamId}`, { data: { name } });
  await api.ok(await rename(b.bout.red_team_id, 'Lyon'));
  await api.ok(await rename(b.bout.blue_team_id, 'Paris'));
  return { ...b, lyon: 'Lyon', paris: 'Paris' };
}

/** What the page asks of the weapon list, and the bodies of the Tournament's saves. */
export function watchTab(page: Page, tournamentId: string) {
  const seen = { weaponReads: 0, saves: [] as Array<Record<string, unknown>> };
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'GET' && path.endsWith('/api/v1/weapons')) seen.weaponReads += 1;
    if (request.method() === 'PATCH' && path.endsWith(`/api/v1/tournaments/${tournamentId}`))
      seen.saves.push(JSON.parse(request.postData() ?? '{}') as Record<string, unknown>);
  });
  return seen;
}

/** The picker of number `n` on the Team rules tab; `''` is None. */
export const pickWeapon = (page: Page, n: number, name: string) =>
  page.getByRole('combobox', { name: `Fighter ${n}: weapon`, exact: true }).selectOption(name);

/** A pad entry's label, the one `WeaponMark` draws. */
export const padWeapon = (entry: Locator) => entry.getByTestId('pad-weapon');

/** A team's entry in the open picker, by a piece of its name. */
export const entryOf = (page: Page, corner: lineUp.Corner, who: string): Locator =>
  page
    .locator(`[data-testid="fighter-picker-side"][data-corner="${corner}"]`)
    .getByTestId('who-starts-entry')
    .filter({ hasText: who });

/** A Reserve's entry: "goes on as number `n`", and that number's label. */
export async function expectReserve(page: Page, who: string, n: number, label: string) {
  const entry = entryOf(page, 'red', who);
  await expect(entry, `${who} goes on as ${n}`).toContainText(`goes on as number ${n}`);
  await expect(padWeapon(entry), `${who}'s label is number ${n}'s`).toHaveText(label);
}

/**
 * The official reloads with no network: the bout opens from the tablet's copy, and says so (the
 * shape of `40`'s `reloadOntoTheCopy`).
 */
export async function reloadOntoTheCopy(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByTestId('bout-from-tablet')).toBeVisible({ timeout: 30_000 });
}

/** The bottom (px) of each element `testId` names on the TV, in its order. */
const bottomsOf = (tv: Page, testId: string) =>
  tv
    .getByTestId(testId)
    .evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().bottom)));

/**
 * The corner's measure at 1920×1080 (ruling 1304): the bottom of each on-piste line, label,
 * "next" and "out", and of each corner's last line (its cards row, `corner-cards`), the page at
 * its top.
 */
export async function cornerBottoms(tv: Page) {
  await tv.evaluate(() => window.scrollTo(0, 0));
  return {
    viewport: tv.viewportSize(),
    onPiste: await bottomsOf(tv, 'tv-on-piste'),
    weapon: await bottomsOf(tv, 'tv-seat-weapon'),
    next: await bottomsOf(tv, 'tv-next'),
    out: await bottomsOf(tv, 'tv-out'),
    lastLine: await bottomsOf(tv, 'corner-cards'),
  };
}

/** Every measured bottom is on a 1080-px screen, each corner's last line among them. */
export function expectFits(bottoms: Awaited<ReturnType<typeof cornerBottoms>>, why: string) {
  const all = [bottoms.weapon, bottoms.next, bottoms.out, bottoms.lastLine].flat();
  expect(bottoms.lastLine, `${why}: each corner's last line was measured`).toHaveLength(2);
  expect(Math.max(...all), `${why}: ${JSON.stringify(bottoms)}`).toBeLessThanOrEqual(1080);
}
