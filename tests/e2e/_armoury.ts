import { expect, type Page } from '@playwright/test';
import type { Api } from './_api';
import * as blind from './_blind';
import { runContext } from './_context';
import * as lineUp from './_line-up';
import { readTeamPoolBouts, type TeamPoolBout } from './_team';

/**
 * The Armoury call on the stack (`71-team-armoury.spec.ts`; spec "An Armoury call"). Deliberately
 * free of workspace-package imports, like its siblings: the wire shapes are restated here.
 */

/** 5 weapons for the 12 Fighters of two bouts of teams of 3. */
export const STOCK = [
  { name: 'Longsword', count: 2 },
  { name: 'Rapier', count: 2 },
  { name: 'Sabre', count: 1 },
];

/** One Fighter of a call, as `GET …/armoury/calls/:callId` sends her. */
export interface CallSeat {
  matchId: string;
  teamId: string;
  number: number;
  memberName: string | null;
  /** Her place in the call before any roll: "Fighter by Fighter" rolls the initiative in it. */
  order: number;
  initiative: number[];
  weapon: string | null;
}

export interface CallView {
  id: string;
  seen: number;
  seats: CallSeat[];
}

export interface ArmouryTournament {
  event: { id: string; slug: string };
  tournamentId: string;
  /** The two Pool bouts, each with its two teams, every Fighter named. */
  bouts: Pick<TeamPoolBout, 'id' | 'red_team_id' | 'blue_team_id'>[];
}

/**
 * An Event of the test's own, published, with a team Tournament of two Pools of two teams of 3
 * (one bout each), every Fighter named, and the stock saved.
 */
export async function anArmouryTournament(api: Api, key: string): Promise<ArmouryTournament> {
  const event = await blind.anOwnEvent(api, key);
  const b = await blind.aBlindBout(api, key, { eventId: event.id, blind: false });
  const tournamentId = b.tournament.id;
  const other = (await readTeamPoolBouts(api, tournamentId)).find(
    (bout) => bout.id !== b.bout.id && bout.red_team_id && bout.blue_team_id,
  );
  if (!other) throw new Error('the second Pool has no bout');
  const where = (teamId: string | null) => ({ eventId: event.id, tournamentId, teamId: teamId! });
  await lineUp.nameTeam(api, where(other.red_team_id), {
    seats: ['Gina', 'Hugo', 'Iris'],
    reserves: [],
  });
  await lineUp.nameTeam(api, where(other.blue_team_id), {
    seats: ['Jules', 'Karl', 'Léa'],
    reserves: [],
  });
  await api.ok(await api.patch(`tournaments/${tournamentId}`, { data: { armoury: STOCK } }));
  await blind.publish(api, event.id, tournamentId);
  return { event, tournamentId, bouts: [b.bout, other] };
}

/** The Armoury page of the Event. */
export async function openArmoury(page: Page, eventId: string): Promise<void> {
  const { baseURL, orgSlug } = runContext();
  await page.goto(`${baseURL}/org/${orgSlug}/events/${eventId}/armoury`);
}

/** The Tournament's newest call, as the server holds it. */
export async function readCall(api: Api, tournamentId: string): Promise<CallView> {
  const view = await api.json<{ calls: { id: string }[] }>(
    await api.get(`tournaments/${tournamentId}/armoury`),
  );
  const id = view.calls[0]?.id;
  if (!id) throw new Error('the Tournament has no call');
  return api.json<CallView>(await api.get(`tournaments/${tournamentId}/armoury/calls/${id}`));
}

export const rows = (page: Page) => page.getByTestId('call-row');

/** Each row of the board, in queue order, as its cells' text. */
export const rowTexts = (page: Page): Promise<string[][]> =>
  rows(page).evaluateAll((trs) =>
    trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? '')),
  );

/** The column of a row: 1 the Fighter, 2 the team, 3 the initiative, 5 the weapon. */
export const FIGHTER = 1;
export const TEAM = 2;
export const INITIATIVE = 3;
export const WEAPON = 5;

/** The rack's lines, "Longsword 0". */
export const rackLines = (page: Page) => page.getByTestId('rack').locator('li');

/** The colour of a seat's team in its bout. */
export function cornerOf(bouts: ArmouryTournament['bouts'], seat: CallSeat): 'red' | 'blue' {
  const bout = bouts.find((one) => one.id === seat.matchId);
  return bout?.red_team_id === seat.teamId ? 'red' : 'blue';
}

/** A row's correction, its dialog's choice (by its label), then "Save". */
export async function correct(page: Page, row: number, button: string, choice: string) {
  await rows(page).nth(row).getByRole('button', { name: button, exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('select').selectOption({ label: choice });
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toBeHidden();
}
