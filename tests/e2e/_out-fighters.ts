import { expect, type Page } from '@playwright/test';
import type { Api } from './_api';
import {
  createBracketTournament,
  FORMAT,
  ensureRoster,
  readBracket,
  seedMap,
  type Bracket,
  type E2EFormat,
  type Person,
} from './_bracket';
import { bracketPage } from './_bracket-seating';
import { runContext } from './_context';
import {
  createPoolTournament,
  lowerSeedColor,
  readPoolMatches,
  type PoolTournament,
} from './_pool';

/**
 * The Fighter half of `62-team-out.spec.ts` (slice 8, D5 and D6; rulings 1349, 1351, 1354, 1364,
 * 1365): six invented Fighters, Anna to Fay, seeded in that order; in a Pool the lower seed wins
 * every bout, so the Pool ranks them in that order. Deliberately free of workspace-package
 * imports, like its siblings.
 */

export const NAMES = ['Anna', 'Ben', 'Chloé', 'Dan', 'Eve', 'Fay'];

export interface FighterCup {
  id: string;
  /** A Fighter's Registration, by her given name. */
  reg: (name: string) => string;
  /** The R1 seats by given name: `{ Ben: 1, … }`. */
  seats: (bracket: Bracket) => Record<string, number>;
}

/** The six Fighters of an Event, a new family name per run so the roster rows are ours. */
export async function sixFighters(api: Api, eventId: string): Promise<Person[]> {
  const familyName = `Out${Date.now().toString(36)}`;
  return ensureRoster(
    api,
    eventId,
    NAMES.map((givenName) => ({ givenName, familyName })),
  );
}

function cupOf(id: string, regOf: Map<string, Person>): FighterCup {
  const byName = new Map([...regOf].map(([regId, person]) => [person.givenName, regId]));
  return {
    id,
    reg: (name) => {
      const found = byName.get(name);
      if (!found) throw new Error(`no Registration of ${name}`);
      return found;
    },
    seats: (bracket) => {
      const seats: Record<string, number> = {};
      for (const [regId, seed] of seedMap(bracket)) seats[regOf.get(regId)!.givenName] = seed;
      return seats;
    },
  };
}

/**
 * Every Pool bout settled by API, the lower seed winning: the result entered by the organiser (an
 * `admin_correction`, 5-0), one write per bout, where fighting it is ten (the write throttle is
 * 120 a minute per route). An override puts nobody out; a Fighter's forfeit could.
 */
async function settlePools(api: Api, tournament: PoolTournament): Promise<void> {
  for (const match of await readPoolMatches(api, tournament.id)) {
    const winner = lowerSeedColor(tournament, match);
    if (!winner || match.status === 'completed') continue;
    const loser = winner === 'red' ? match.blue_registration_id : match.red_registration_id;
    await api.ok(
      await api.post(`matches/${match.id}/forfeit`, {
        data: {
          forfeitingRegistrationId: loser,
          reason: 'admin_correction',
          explicitScores: { forfeitingScore: 0, opponentScore: 5 },
        },
      }),
    );
  }
}

/** An individual Tournament of `people` in one Pool, every Pool bout settled by API. */
/** `format`: Pools, then single elimination unless a spec asks another bracket of it (S3). */
export async function poolsFought(
  api: Api,
  eventId: string,
  people: Person[],
  key: string,
  format: E2EFormat = FORMAT.poolsSingle,
) {
  const token = `${key}-${Date.now().toString(36)}`;
  const tournament = await createPoolTournament(api, eventId, {
    name: `Out ${token}`,
    slug: `out-${token}`,
    fighters: people,
    poolCount: 1,
    format,
  });
  await settlePools(api, tournament);
  const regOf = new Map(
    [...tournament.registrationIdByPersonId].map(([personId, regId]) => [
      regId,
      people.find((person) => person.id === personId)!,
    ]),
  );
  return cupOf(tournament.id, regOf);
}

/** An individual Tournament of `people` with no Pool. */
export async function noPools(api: Api, eventId: string, people: Person[], key: string) {
  const token = `${key}-${Date.now().toString(36)}`;
  const tournament = await createBracketTournament(api, eventId, {
    name: `Out ${token}`,
    slug: `out-${token}`,
    fighters: people,
    format: FORMAT.poolsSingle,
  });
  return cupOf(tournament.id, tournament.personByRegistrationId);
}

/** The organiser's hand by API (`PATCH registrations/:id/status`). */
export async function withdraw(api: Api, registrationId: string): Promise<void> {
  await api.ok(
    await api.patch(`registrations/${registrationId}/status`, { data: { status: 'withdrawn' } }),
  );
}

/** "Withdraw" on the roster's tab of the Tournament, confirmed; the row then offers the undo. */
export async function withdrawOnRoster(page: Page, eventId: string, cup: FighterCup, name: string) {
  await page.goto(`/org/${runContext().orgSlug}/events/${eventId}/persons?tournamentId=${cup.id}`);
  const row = page.getByRole('row').filter({ hasText: name });
  await row.getByRole('button', { name: 'Withdraw', exact: true }).click({ timeout: 30_000 });
  await page.getByRole('dialog').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Undo withdrawal', exact: true })).toBeVisible({
    timeout: 30_000,
  });
}

/** The organiser's populate by API (the button's door: `'drop-out'`), then the seats. */
export async function populate(api: Api, cup: FighterCup): Promise<Record<string, number>> {
  await api.ok(await api.post(`tournaments/${cup.id}/populate-bracket`, { data: {} }));
  return cup.seats(await readBracket(api, cup.id));
}

/** "Re-seed Round 1" on the bracket page, by Pool rank, applied. */
export async function reseedByPoolRank(page: Page, eventId: string, cup: FighterCup) {
  await bracketPage(page, cup.id, eventId);
  await page.getByRole('button', { name: 'Re-seed Round 1', exact: true }).click({
    timeout: 30_000,
  });
  const dialog = page.getByRole('dialog', { name: 'Re-seed Round 1' });
  await dialog.getByRole('combobox').selectOption('by-pool-rank');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(page.getByText('Round 1 reseeded.')).toBeVisible({ timeout: 30_000 });
}

/** "Auto-populate bracket" on a bracket with no Pool: its "no pool data" question answered. */
export async function autoPopulateOnScreen(page: Page, eventId: string, cup: FighterCup) {
  await bracketPage(page, cup.id, eventId);
  const button = page.getByRole('button', { name: 'Auto-populate bracket', exact: true }).first();
  await button.click({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Seed in seed order', exact: true }).click();
}
