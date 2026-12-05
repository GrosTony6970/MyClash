import { expect, type Page } from '@playwright/test';
import type { Api } from './_api';
import { putTeamMembers, TEAM_SIZE, type NamedTeam } from './_team';

/**
 * Who is on the piste in a team bout (slice 2b), as the offline specs and
 * `52-team-lineup.spec.ts` drive it on the real pad: the members a team is named with, the
 * pad's fighter picker ("Who starts?" at the Start, "Change fighter" at a halt), the queued
 * line-up rows, the page's own POSTs of them, and the server's line-ups and hits.
 *
 * A team of `_team.ts` has no members, so its bout asks nothing until it is named here, BEFORE
 * the pad opens the bout (the pad keeps the members from its first read). Deliberately free of
 * workspace-package imports, like its siblings.
 */

export type Corner = 'red' | 'blue';

/** One line-up row, as `GET /matches/:id/lineups` answers it (`LineupRow`, `@myclash/types/lineups`). */
export interface ServerLineup {
  id: string;
  teamId: string;
  turn: number;
  position: number;
  teamSlotId: string | null;
  name: string | null;
  voided: boolean;
}

/** One hit as `GET /matches/:id/exchanges` answers it: the raw row, with its slot stamps. */
export interface ServerHit {
  sequence: number;
  red_team_slot_id: string | null;
  red_position: number | null;
  blue_team_slot_id: string | null;
  blue_position: number | null;
}

/** A queued change of fighter, as the pad's outbox holds it. */
export interface QueuedLineup {
  clientUuid: string;
  lineup: { teamId: string; turn: number; position: number; teamSlotId: string | null };
}

/**
 * Names a team: a new Person of the Event for each given name, on the seats from 1, then the
 * Reserves. The family name carries a token, so a rerun names new Persons.
 */
export async function nameTeam(
  api: Api,
  where: { eventId: string; tournamentId: string; teamId: string },
  names: { seats: string[]; reserves: string[] },
): Promise<NamedTeam> {
  const familyName = `Lu${Date.now().toString(36)}`;
  const personOf = async (givenName: string) =>
    (
      await api.json<{ id: string }>(
        await api.post(`events/${where.eventId}/persons`, { data: { givenName, familyName } }),
      )
    ).id;
  const seats = [];
  for (const [index, given] of names.seats.entries()) {
    seats.push({ position: index + 1, personId: await personOf(given) });
  }
  const reserves = [];
  for (const given of names.reserves) reserves.push(await personOf(given));
  return api.json<NamedTeam>(
    await putTeamMembers(api, where.tournamentId, where.teamId, {
      size: TEAM_SIZE,
      seats,
      reserves,
      captainPersonId: null,
    }),
  );
}

export const scoringColumn = (page: Page, corner: Corner) =>
  page.locator(`[data-testid="scoring-column"][data-side="${corner}"]`);

/** The sides the open fighter picker asks, in its order (`data-corner`). */
export const pickerSides = (page: Page) => page.getByTestId('fighter-picker-side');

/** The line under a team's name: "On piste: Anna" (EN) or "En piste : Anna" (FR). */
export const onPisteLine = (page: Page, corner: Corner) =>
  scoringColumn(page, corner).getByTestId('on-piste-line');

/** Answers the open picker: for each corner, the entry that names `who`; then Confirm. */
export async function answerPicker(
  page: Page,
  picks: Partial<Record<Corner, string>>,
): Promise<void> {
  for (const [corner, who] of Object.entries(picks)) {
    await page
      .locator(`[data-testid="fighter-picker-side"][data-corner="${corner}"]`)
      .getByTestId('who-starts-entry')
      .filter({ hasText: who })
      .click();
  }
  await page.getByTestId('who-starts-confirm').click();
  await expect(pickerSides(page), 'the picker closes at Confirm').toHaveCount(0);
}

/** "Change fighter" on one team's on-piste line, at a halt: picks `who` and confirms. */
export async function changeFighter(page: Page, corner: Corner, who: string): Promise<void> {
  await scoringColumn(page, corner).getByTestId('change-fighter').click();
  await answerPicker(page, { [corner]: who });
}

/** Every row the tablet's queue holds, in its order, read from the store. */
export function queuedRows(page: Page): Promise<Array<QueuedLineup & { kind?: string }>> {
  return page.evaluate(
    () =>
      new Promise<Array<QueuedLineup & { kind?: string }>>((resolve) => {
        const open = indexedDB.open('myclash-staff');
        open.onerror = () => resolve([]);
        open.onsuccess = () => {
          const rows = open.result.transaction('outbox').objectStore('outbox').getAll();
          rows.onsuccess = () => {
            open.result.close();
            resolve(rows.result as Array<QueuedLineup & { kind?: string }>);
          };
        };
      }),
  );
}

/** The changes of fighter the tablet's queue holds, in its order. */
export const queuedLineups = async (page: Page): Promise<QueuedLineup[]> =>
  (await queuedRows(page)).filter((row) => row.kind === 'lineup');

/**
 * The page's own POSTs of the bout's line-up rows, with their answers. Page-level on purpose: the
 * pad's service worker answers every `/api/` request itself and fetches it again (`sw.js`), so
 * one POST shows here once, and the worker's own fetch never does. With no network the worker
 * answers 503 itself: an offline try is a page POST with a 503.
 */
export function watchLineupPosts(page: Page, matchId: string) {
  const posts: Array<{ clientUuid: string; status: number }> = [];
  page.on('response', (response) => {
    const request = response.request();
    if (request.method() !== 'POST') return;
    if (!new URL(request.url()).pathname.endsWith(`/matches/${matchId}/lineups`)) return;
    const body = request.postDataJSON() as Record<string, unknown>;
    posts.push({ clientUuid: String(body['clientUuid']), status: response.status() });
  });
  return {
    /** The POSTs that carried this tap and were taken (2xx). */
    taken: (clientUuid: string) =>
      posts.filter((post) => post.clientUuid === clientUuid && post.status < 300),
  };
}

/** One POST of a bout's declared orders (slice 5): a pair, or "Start without orders". */
export interface OrdersPost {
  clientUuid: string;
  skip: boolean;
  /** The pair's two teams, in the body's order; none for a skip. */
  teamIds: string[];
  status: number;
}

/**
 * The page's own POSTs of the bout's declared orders, with their answers, as `watchLineupPosts`
 * watches the line-ups (and for the same reason page-level: one POST shows here once).
 */
export function watchOrdersPosts(page: Page, matchId: string): OrdersPost[] {
  const posts: OrdersPost[] = [];
  page.on('response', (response) => {
    const request = response.request();
    if (request.method() !== 'POST') return;
    if (!new URL(request.url()).pathname.endsWith(`/matches/${matchId}/orders`)) return;
    const body = request.postDataJSON() as {
      clientUuid?: unknown;
      skip?: unknown;
      teams?: Array<{ teamId?: unknown }> | null;
    };
    posts.push({
      clientUuid: String(body.clientUuid),
      skip: body.skip === true,
      teamIds: (body.teams ?? []).map((team) => String(team.teamId)),
      status: response.status(),
    });
  });
  return posts;
}

/**
 * The bout's line-ups the server holds, voided ones left out, in the API's order: by turn, then
 * by `occurred_at` (`lineups.service.ts`), not by team.
 */
export async function serverLineups(api: Api, matchId: string): Promise<ServerLineup[]> {
  const rows = await api.json<ServerLineup[]>(await api.get(`matches/${matchId}/lineups`));
  return rows.filter((row) => !row.voided);
}

/**
 * The bout's one stored line-up is this queued tap's. Its `clientUuid` is sent again with ANOTHER
 * pick (another number, no member) placed now, after the tap. An id the server saved is answered
 * with its row unchanged (`lineups.service.ts` looks the id up first): the tap's own pick. An id it
 * never saved goes on to the write, which keeps one row per turn and lets the later tap win
 * (`record_match_lineup`, 0296): the answer would then name the resend's pick. Neither a row count
 * nor the answer's id can tell the two apart.
 */
export async function expectStoredTap(
  api: Api,
  matchId: string,
  tap: QueuedLineup,
): Promise<ServerLineup> {
  const now = new Date().toISOString();
  const again = await api.json<ServerLineup>(
    await api.post(`matches/${matchId}/lineups`, {
      data: {
        clientUuid: tap.clientUuid,
        teamId: tap.lineup.teamId,
        turn: tap.lineup.turn,
        position: tap.lineup.position === 1 ? 2 : 1,
        teamSlotId: null,
        occurredAt: now,
        sentAt: now,
        rewrites: null,
      },
    }),
  );
  expect(
    { position: again.position, teamSlotId: again.teamSlotId },
    'the stored row names the queued tap’s pick, not the resend’s',
  ).toEqual({ position: tap.lineup.position, teamSlotId: tap.lineup.teamSlotId });
  const rows = await serverLineups(api, matchId);
  expect(
    rows.map((row) => row.id),
    'one row, the queued tap’s',
  ).toEqual([again.id]);
  return again;
}

/** The bout's hits the server holds, in their order. */
export async function serverHits(api: Api, matchId: string): Promise<ServerHit[]> {
  return api.json<ServerHit[]>(await api.get(`matches/${matchId}/exchanges`));
}

/** The member row (`team_slots.id`) a server line-up names for `name`'s Fighter. */
export function slotOf(rows: ServerLineup[], name: string): string | null {
  return rows.find((row) => row.name?.includes(name))?.teamSlotId ?? null;
}
