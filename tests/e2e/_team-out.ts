import { expect, type Locator, type Page } from '@playwright/test';
import type { Api } from './_api';
import { POINT_CAP, scoreMatch, seedOfRef } from './_bracket';
import { runContext } from './_context';
import { poll } from './_pool';
import {
  createTeamPoolTournament,
  lowerSeedColour,
  readTeamBracket,
  readTeamPoolBouts,
  type Team,
  type TeamBracketSlot,
  type TeamPoolBout,
  type TeamTournament,
} from './_team';
import { publishTournamentAndEvent } from './_tournament';

/**
 * A team out of its Tournament (slice 8; rulings 1337-1351, 1354, 1364-1367) on the real screens
 * and server, for `62-team-out.spec.ts`: the team Tournaments it builds, the PATCH by API, the
 * row's badge, a bout's state (`GET matches/:id`, `GET matches/:id/forfeit`) and the bracket's
 * seats. The team names are invented. Deliberately free of workspace-package imports, like its
 * siblings.
 */

export type OutStatus = 'withdrawn' | 'disqualified';

export interface TeamCup extends TeamTournament {
  /** A team by its name. */
  team: (name: string) => Team;
}

/**
 * A team Tournament of `names` (seeded 1..N in that order) in one Pool, nothing fought, published
 * with its Event (`createTeamPoolTournament`, then `publishTournamentAndEvent`).
 */
export async function aTeamCup(api: Api, eventId: string, names: string[]): Promise<TeamCup> {
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const cup = await createTeamPoolTournament(api, eventId, {
    name: `Team out ${token}`,
    slug: `team-out-${token}`,
    poolCount: 1,
    names,
  });
  await publishTournamentAndEvent(api, eventId, cup.id);
  const team = (name: string) => {
    const found = cup.teams.find((one) => one.name === name);
    if (!found) throw new Error(`no team ${name}`);
    return found;
  };
  return { ...cup, team };
}

/** The Pool bout of teams `a` and `b`. */
export async function boutOf(api: Api, cup: TeamCup, a: string, b: string): Promise<TeamPoolBout> {
  const ids = [cup.team(a).id, cup.team(b).id].sort();
  const bout = (await readTeamPoolBouts(api, cup.id)).find(
    (one) => [one.red_team_id, one.blue_team_id].sort().join() === ids.join(),
  );
  if (!bout) throw new Error(`no Pool bout ${a}–${b}`);
  return bout;
}

/** A Pool bout fought by API to the cap, `winner` winning, from exchange `sequence`. */
export async function fight(
  api: Api,
  cup: TeamCup,
  bout: TeamPoolBout,
  winner: string,
  sequence = 1,
): Promise<void> {
  const colour = bout.red_team_id === cup.team(winner).id ? 'red' : 'blue';
  await scoreMatch(api, bout.id, colour, POINT_CAP, sequence);
}

/**
 * Every Pool bout not over, settled by API, the lower seed winning: the higher seed forfeits it by
 * hand (one write, not a bout's ten: the API's write throttle is 120 a minute per route).
 */
export async function forfeitTheRest(api: Api, cup: TeamCup): Promise<void> {
  for (const bout of await readTeamPoolBouts(api, cup.id)) {
    if (bout.status === 'completed') continue;
    const winner = lowerSeedColour(cup, bout.red_team_id!, bout.blue_team_id!);
    const loser = winner === 'red' ? bout.blue_team_id : bout.red_team_id;
    await api.ok(
      await api.post(`matches/${bout.id}/forfeit`, {
        data: { forfeitingTeamId: loser, reason: 'injury' },
      }),
    );
  }
}

/** "Take out" or "Bring back" by API (`PATCH tournaments/:id/teams/:teamId/out`): the raw answer. */
export const setOut = (
  api: Api,
  cup: TeamCup,
  name: string,
  outStatus: OutStatus | null,
  expected: OutStatus | null,
) =>
  api.patch(`tournaments/${cup.id}/teams/${cup.team(name).id}/out`, {
    data: { outStatus, expected },
  });

/** A bout as `GET matches/:id` reads it: the fields the steps assert. */
export interface BoutState {
  status: string;
  end_reason: string | null;
  red_score: number;
  blue_score: number;
  winner_team_id: string | null;
}

export async function boutState(api: Api, matchId: string): Promise<BoutState> {
  const row = await api.json<BoutState>(await api.get(`matches/${matchId}`));
  const { status, end_reason, red_score, blue_score, winner_team_id } = row;
  return { status, end_reason, red_score, blue_score, winner_team_id };
}

/** The live forfeit record of a bout (`GET matches/:id/forfeit` answers a bare null when none). */
export interface ForfeitRecord {
  id: string;
  reason: string;
  auto_created: boolean;
  forfeiting_team_id: string | null;
  forfeiting_registration_id: string | null;
}

export async function liveForfeit(api: Api, matchId: string): Promise<ForfeitRecord | null> {
  const body = (await (await api.ok(await api.get(`matches/${matchId}/forfeit`))).text()).trim();
  if (!body || body === 'null') return null;
  const row = JSON.parse(body) as ForfeitRecord;
  const { id, reason, auto_created, forfeiting_team_id, forfeiting_registration_id } = row;
  return { id, reason, auto_created, forfeiting_team_id, forfeiting_registration_id };
}

/** The Teams screen of one team Tournament, once its rows are read. */
export async function openTeamsOf(page: Page, eventId: string, cup: TeamCup): Promise<void> {
  await page.goto(`/org/${runContext().orgSlug}/events/${eventId}/teams?tournamentId=${cup.id}`);
  await expect(nameRow(page, cup.teams[0]!.name)).toBeVisible({ timeout: 30_000 });
}

/** The words of ruling 1341, as the badges draw them. */
export const WORD: Record<OutStatus, string> = {
  withdrawn: 'Withdrawn',
  disqualified: 'Disqualified',
};

/** A name cell of the Teams table: the team's name, then its badge when it is out. */
const nameCell = (scope: Page | Locator, name: string): Locator =>
  scope.getByRole('cell').filter({ hasText: new RegExp(`^${name} ?(Withdrawn|Disqualified)?$`) });

/** A team's row on the Teams screen, by its name cell with or without a badge. */
export const nameRow = (page: Page, name: string): Locator =>
  page.getByTestId('team-row').filter({ has: nameCell(page, name) });

/** A team's name cell on the Teams screen. */
export const nameCellOf = (page: Page, name: string): Locator =>
  nameCell(nameRow(page, name), name);

/** "Take out" on a team's row, the word picked, confirmed. */
export async function takeOutOnScreen(page: Page, name: string, status: OutStatus) {
  await nameRow(page, name)
    .getByRole('button', { name: 'Take out', exact: true })
    .click({ timeout: 30_000 });
  const dialog = page.getByRole('dialog', { name: `Take ${name} out of the tournament?` });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: WORD[status], exact: true }).check();
  await dialog.getByRole('button', { name: 'Take out', exact: true }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

/** "Bring back" on a team's row (not asked first, Call 86). */
export const bringBackOnScreen = (page: Page, name: string) =>
  nameRow(page, name)
    .getByRole('button', { name: 'Bring back', exact: true })
    .click({ timeout: 30_000 });

/** The R1 seats of a bracket: the seed of each team that holds a seeded side. */
export function seatsOf(slots: TeamBracketSlot[]): Map<string, number> {
  const seats = new Map<string, number>();
  for (const slot of slots.filter((one) => one.round <= 1)) {
    const a = seedOfRef(slot.source_a_ref);
    const b = seedOfRef(slot.source_b_ref);
    if (a !== null && slot.redSideId) seats.set(slot.redSideId, a);
    if (b !== null && slot.blueSideId) seats.set(slot.blueSideId, b);
  }
  return seats;
}

/** The seats by team name, for a readable assertion: `{ Paris: 1, Nice: 2, … }`. */
export function seatsByName(cup: TeamCup, slots: TeamBracketSlot[]): Record<string, number> {
  const named: Record<string, number> = {};
  for (const [sideId, seed] of seatsOf(slots)) {
    named[cup.teams.find((team) => team.id === sideId)?.name ?? sideId] = seed;
  }
  return named;
}

/** The R1 bouts that lack a side: none, once every seat is filled. */
export const oneSided = (slots: TeamBracketSlot[]) =>
  slots.filter((slot) => slot.round === 1 && (!slot.redSideId || !slot.blueSideId));

/** The bracket, read until its R1 seats name `count` teams (the automatic fill runs on its own). */
export const filledBracket = (api: Api, cup: TeamCup, count: number, what: string) =>
  poll(
    () => readTeamBracket(api, cup.id),
    (slots) => seatsOf(slots).size === count,
    what,
    40,
  );

/** The bracket page, read: no drift banner, or the one in `state` (`data-drift-state`). */
export async function expectBracketBanner(
  page: Page,
  eventId: string,
  tournamentId: string,
  state: 'none' | 'pending' | 'stale',
): Promise<void> {
  await page.goto(
    `/org/${runContext().orgSlug}/events/${eventId}/bracket?tournamentId=${tournamentId}`,
  );
  // The banner sits in the card of the populate button: once the button shows, the card is read.
  await expect(
    page.getByRole('button', { name: 'Auto-populate bracket', exact: true }).first(),
  ).toBeVisible({ timeout: 30_000 });
  const banner = page.getByTestId('seeding-drift');
  if (state === 'none') {
    await expect(banner, 'no "out of date" banner').toHaveCount(0);
    return;
  }
  await expect(banner).toHaveAttribute('data-drift-state', state);
}
