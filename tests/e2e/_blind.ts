import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { nextExchangeSequence, POINT_CAP, scoreMatch } from './_bracket';
import { poll } from './_pool';
import {
  aScheduledTeamBout,
  createTeamPoolTournament,
  generateTeamBracket,
  lowerSeedColour,
  playTeamPools,
  readTeamBracket,
  type TeamBracketSlot,
  type TeamPoolBout,
  type TeamTournament,
} from './_team';
import * as lineUp from './_line-up';
import { bar, primary, staffBase } from './_swap';

/**
 * A blind line-up (slice 5, rulings 1252-1257 and 1306) on the real pad and server, for
 * `57-team-blind-lineup.spec.ts`: the bouts, the dialog's taps, and the server's reads. Lyon (Anna
 * 1, Ben 2, Chloé 3; Reserve Dan) is the red team, Paris (Xavier 1, Yann 2, Zoé 3) the blue one.
 * Deliberately free of workspace-package imports, like its siblings.
 */

/** The dialog's taps for one team: each name moved up once, in turn; a Reserve on a number. */
export interface OrderTaps {
  moves?: string[];
  reserve?: { position: number; name: string };
}
/** Lyon's captain: Chloé first, then Anna, then Dan as number 2. */
export const LYON_ORDER: OrderTaps = {
  moves: ['Chloé', 'Chloé'],
  reserve: { position: 2, name: 'Dan' },
};
/** Paris's captain: Zoé, Xavier, Yann. */
export const PARIS_ORDER: OrderTaps = { moves: ['Zoé', 'Zoé'] };
export const LYON_NAMES = ['Chloé', 'Anna', 'Dan'];
export const LYON_SEQUENCE = /Chloé.*Anna.*Dan/;

/** The Events of the test's own: never left published, whatever ends the test. */
const ownEventIds: string[] = [];

/** A `club` Event of the test's own, as `56` builds one; kept at once for the clean-up. */
export async function anOwnEvent(api: Api, key: string): Promise<{ id: string; slug: string }> {
  const token = Date.now().toString(36);
  const slug = `e2e-${key}-${token}`;
  const event = await api.json<{ id: string }>(
    await api.post(`organizations/${runContext().orgId}/events`, {
      data: {
        name: `E2E TEST (auto) ${key} — ${token}`,
        slug,
        startDate: '2099-08-01',
        endDate: '2099-08-02',
        city: 'Testville',
        country: 'FR',
        eventKind: 'club',
      },
    }),
  );
  ownEventIds.push(event.id);
  return { id: event.id, slug };
}

/** Each own Event back to `test` first, then deleted when `cleanup`: both steps only warn. */
export async function hideOwnEvents(request: APIRequestContext, cleanup: boolean): Promise<void> {
  const api = apiFor(request);
  for (const id of ownEventIds.splice(0)) {
    const hidden = await api.patch(`events/${id}`, { data: { eventKind: 'test' } });
    if (!hidden.ok()) console.warn(`[e2e] could not hide blind event ${id}: ${hidden.status()}`);
    if (!cleanup) continue;
    const res = await api.delete(`events/${id}?mode=hard`);
    if (!res.ok()) console.warn(`[e2e] could not delete blind event ${id}: ${res.status()}`);
  }
}

/** The public TV and the public bout page read a bout only once both are published. */
export async function publish(api: Api, eventId: string, tournamentId: string): Promise<void> {
  await api.ok(await api.post(`events/${eventId}/publish`, { data: {} }));
  await api.ok(await api.post(`tournaments/${tournamentId}/publish`, { data: {} }));
}

const blindLineUpOf = async (api: Api, tournamentId: string) =>
  (await api.json<{ blind_line_up?: boolean }>(await api.get(`tournaments/${tournamentId}`)))
    .blind_line_up;

async function setBlind(api: Api, tournamentId: string): Promise<void> {
  await api.ok(await api.patch(`tournaments/${tournamentId}`, { data: { blindLineUp: true } }));
  expect(await blindLineUpOf(api, tournamentId)).toBe(true);
}

/** The organiser turns "Blind line-up" on, on the Tournament's settings, and saves. */
export async function switchOn(page: Page, api: Api, eventId: string, tournamentId: string) {
  const { orgSlug, baseURL } = runContext();
  await page.goto(
    `${baseURL}/org/${orgSlug}/events/${eventId}/tournaments/${tournamentId}/settings`,
  );
  await page.getByTestId('blind-line-up').check({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => blindLineUpOf(api, tournamentId), { timeout: 20_000 }).toBe(true);
}

export interface BlindBout {
  tournament: Pick<TeamTournament, 'id' | 'teams'>;
  bout: Pick<TeamPoolBout, 'id' | 'red_team_id' | 'blue_team_id'>;
  /** The two teams' names, red's first. */
  lyon: string;
  paris: string;
}

/** Lyon and Paris named on a bout's two teams (Paris left with no names when `parisNamed` is false). */
async function nameBoth(
  api: Api,
  where: { eventId: string; tournament: BlindBout['tournament']; bout: BlindBout['bout'] },
  parisNamed = true,
): Promise<BlindBout> {
  const { eventId, tournament, bout } = where;
  const team = (teamId: string) => ({ eventId, tournamentId: tournament.id, teamId });
  await lineUp.nameTeam(api, team(bout.red_team_id!), {
    seats: ['Anna', 'Ben', 'Chloé'],
    reserves: ['Dan'],
  });
  if (parisNamed)
    await lineUp.nameTeam(api, team(bout.blue_team_id!), {
      seats: ['Xavier', 'Yann', 'Zoé'],
      reserves: [],
    });
  const nameOf = (id: string | null) => tournament.teams.find((one) => one.id === id)?.name ?? '';
  return { tournament, bout, lyon: nameOf(bout.red_team_id), paris: nameOf(bout.blue_team_id) };
}

/** A team Pool bout, Lyon and Paris named, the switch on unless `blind` is false. */
export async function aBlindBout(
  api: Api,
  key: string,
  opts: { eventId?: string; blind?: boolean; parisNamed?: boolean; bestOf?: number } = {},
): Promise<BlindBout> {
  const eventId = opts.eventId ?? runContext().eventId;
  const { tournament, bout } = await aScheduledTeamBout(api, eventId, key);
  if (opts.bestOf) {
    const n = opts.bestOf;
    const bestOf = { pool: n, bracket: n, finals: n };
    await api.ok(
      await api.patch(`tournaments/${tournament.id}`, {
        data: { rulesetConfig: { matchFormat: { pointCap: POINT_CAP, bestOf } } },
      }),
    );
  }
  if (opts.blind !== false) await setBlind(api, tournament.id);
  return nameBoth(api, { eventId, tournament, bout }, opts.parisNamed);
}

/**
 * A team bracket of four whose final waits with both teams on it, Lyon (red) and Paris (blue)
 * named, the switch on, in a published Event. `retake()`: the organiser takes back the semi-final
 * that put Lyon there (its reset clears Lyon's side) and enters it again with the same winner
 * (Lyon fills the side again), as `36` undoes a result.
 */
export async function aWaitingFinal(api: Api, eventId: string) {
  const token = Date.now().toString(36);
  const tournament = await createTeamPoolTournament(api, eventId, {
    name: `Team blind refill ${token}`,
    slug: `team-blind-refill-${token}`,
    poolCount: 2,
  });
  await playTeamPools(api, tournament);
  const semis = (await generateTeamBracket(api, tournament.id, 4)).filter(
    (slot) => slot.round === 1 && slot.matchId && slot.redSideId && slot.blueSideId,
  );
  expect(semis).toHaveLength(2);
  const colourOf = (slot: TeamBracketSlot) =>
    lowerSeedColour(tournament, slot.redSideId!, slot.blueSideId!);
  const winnerOf = (slot: TeamBracketSlot) =>
    colourOf(slot) === 'red' ? slot.redSideId : slot.blueSideId;
  for (const semi of semis) await scoreMatch(api, semi.matchId!, colourOf(semi));
  const winners = semis.map(winnerOf);
  const isFinal = (slot: TeamBracketSlot) =>
    slot.round === 2 && winners.includes(slot.redSideId) && winners.includes(slot.blueSideId);
  const final = (
    await poll(
      () => readTeamBracket(api, tournament.id),
      (slots) => slots.some(isFinal),
      'the final holds both winners',
    )
  ).find(isFinal)!;
  const bout = { id: final.matchId!, red_team_id: final.redSideId, blue_team_id: final.blueSideId };
  const named = await nameBoth(api, { eventId, tournament, bout });
  await setBlind(api, tournament.id);
  await publish(api, eventId, tournament.id);

  const lyonSide = async () =>
    (await readTeamBracket(api, tournament.id)).find((slot) => slot.id === final.id)?.redSideId;
  const feeder = semis.find((semi) => winnerOf(semi) === final.redSideId)!;
  const retake = async () => {
    await api.ok(
      await api.post(`matches/${feeder.matchId}/reset`, {
        data: { confirmation: 'RESET MATCH', reason: 'e2e: a result taken back' },
      }),
    );
    await poll(lyonSide, (side) => side === null, 'Lyon’s side of the final is cleared');
    const sequence = await nextExchangeSequence(api, feeder.matchId!);
    await scoreMatch(api, feeder.matchId!, colourOf(feeder), undefined, sequence);
    await poll(lyonSide, (side) => side === final.redSideId, 'Lyon fills it again');
  };
  return { ...named, retake };
}

/** The member rows (`team_slots.id`) of the red team that hold these given names. */
export async function redSlotIds(api: Api, matchId: string, names: string[]): Promise<string[]> {
  const summary = await api.json<{ redTeam: { members: { teamSlotId: string; name: string }[] } }>(
    await api.get(`matches/${matchId}/summary`),
  );
  return names.map((given) => {
    const member = summary.redTeam.members.find((one) => one.name.startsWith(`${given} `));
    if (!member) throw new Error(`no red member named ${given}`);
    return member.teamSlotId;
  });
}

/** The bout's live pair, as `GET matches/:id/orders` answers it; null with none. */
export interface ServerPair {
  clientUuid: string;
  teams: { teamId: string; places: { position: number; name: string | null }[] }[];
}
export const serverOrders = async (api: Api, matchId: string): Promise<ServerPair | null> =>
  (await api.json<{ orders: ServerPair | null }>(await api.get(`matches/${matchId}/orders`)))
    .orders;

/** A team's Order in a pair, in the declared sequence: each place's number and given name. */
export function placesOf(pair: ServerPair | null, teamId: string | null): string[] | null {
  const team = pair?.teams.find((one) => one.teamId === teamId);
  return team?.places.map((place) => `${place.position} ${place.name?.split(' ')[0]}`) ?? null;
}

/** The organiser's mark (`orders_skipped_at`) and the bout's status, as `GET matches/:id` reads. */
export const markOf = async (api: Api, matchId: string) =>
  api.json<{ orders_skipped_at: string | null; status: string }>(
    await api.get(`matches/${matchId}`),
  );

/** Who is on the piste now: place 1 of each Order, Chloé (3) and Zoé (3), by the line-ups. */
export async function expectPlaceOne(api: Api, b: BlindBout, why: string): Promise<void> {
  const rows = await lineUp.serverLineups(api, b.bout.id);
  const now = Object.fromEntries(
    rows.map((row) => [row.teamId, [row.position, row.name?.split(' ')[0]]]),
  );
  expect(now, why).toEqual({
    [b.bout.red_team_id!]: [3, 'Chloé'],
    [b.bout.blue_team_id!]: [3, 'Zoé'],
  });
}

/** The bout opened on the pad with a network. */
export async function openPad(page: Page, matchId: string): Promise<void> {
  await page.goto(`${staffBase()}/matches/${matchId}`);
  await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
  await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
}

export const drained = (page: Page) =>
  expect.poll(async () => (await lineUp.queuedRows(page)).length, { timeout: 30_000 }).toBe(0);

export const redTitle = (b: BlindBout) => `Red: ${b.lyon}'s order`;
export const hiddenWords = (b: BlindBout) =>
  `The first order is entered. Give the tablet to ${b.paris}'s captain.`;

/** The reveal shows both declared Orders, each under its team. */
export async function expectReveal(page: Page, b: BlindBout, why?: string) {
  const reveal = page.getByRole('dialog', { name: 'Declared orders' });
  await expect(reveal.getByRole('region', { name: b.lyon }), why).toContainText(LYON_SEQUENCE);
  await expect(reveal.getByRole('region', { name: b.paris }), why).toContainText(
    /Zoé.*Xavier.*Yann/,
  );
}

/**
 * A step's button, once it takes a tap: every button of a step but Close ignores a tap for 500 ms
 * after its step appears (`useStepGuard`). The tap is the caller's.
 */
export async function armed(page: Page, testId: string): Promise<Locator> {
  const button = page.getByTestId(testId);
  await expect(button).toBeEnabled();
  await page.waitForTimeout(600);
  return button;
}

/** `armed`, then the tap. */
export async function tapArmed(page: Page, testId: string): Promise<void> {
  await (await armed(page, testId)).click();
}

/** One team's list, as its captain says it; Confirm is the caller's (`tapArmed`). */
export async function fillOrder(page: Page, title: string, taps: OrderTaps): Promise<void> {
  const dialog = page.getByRole('dialog', { name: title });
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  for (const name of taps.moves ?? []) {
    await dialog.getByRole('button', { name: new RegExp(`^Move ${name}\\s.*up$`) }).click();
  }
  if (taps.reserve) {
    const { position, name } = taps.reserve;
    const select = dialog.getByRole('combobox', { name: `Who fights as number ${position}` });
    const value = await select.locator('option', { hasText: name }).getAttribute('value');
    await select.selectOption(value!);
  }
}

/** Paris's list, from the hidden step: "Next", the list, Confirm; the reveal follows. */
export async function fillParis(page: Page, b: BlindBout, taps: OrderTaps): Promise<void> {
  await tapArmed(page, 'blind-next');
  await fillOrder(page, `Blue: ${b.paris}'s order`, taps);
}

/** Both Orders from the open dialog's first step, to the reveal. */
export async function enterPair(page: Page, b: BlindBout, red: OrderTaps, blue: OrderTaps) {
  await fillOrder(page, redTitle(b), red);
  await tapArmed(page, 'blind-confirm');
  await expect(page.getByRole('dialog')).toContainText(hiddenWords(b));
  await fillParis(page, b, blue);
  await tapArmed(page, 'blind-confirm');
  await expect(page.getByRole('dialog', { name: 'Declared orders' })).toBeVisible();
}

/** The pad's Reset (it needs the network), as `52` taps it; the clock is idle after. */
export async function resetOnPad(page: Page): Promise<void> {
  await page.getByTestId('open-corrections').click();
  await page.getByTestId('reset-phrase').fill('reset match');
  await page.getByTestId('reset-match').click();
  await expect(page.getByTestId('clock-status')).toHaveAttribute('data-status', 'idle', {
    timeout: 15_000,
  });
  await page.keyboard.press('Escape');
}
