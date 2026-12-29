import { expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import type { Api } from './_api';
import { hit } from './_pad';
import { storedSwap } from './_swap';
import { aScheduledTeamBout, generateTeamBracket, TEAM_SIZE, type Team } from './_team';
import * as lineUp from './_line-up';
import { pressHit } from '../pad-press';

/**
 * Survivor (slice 3b, "each team on its own") on the real pad and server, for
 * `54-team-survivor.spec.ts`: the rule, a Pool bout and a bracket under it, the hits the API takes,
 * and the pad's numerals. Deliberately free of workspace-package imports, like its siblings.
 */

/** "Each team on its own, 5 points": a Fighter is used up after 5 points taken; teams of 3. */
export const SURVIVOR = { who: 'own', count: 'points', every: 5 } as const;

/** One bout as `GET /matches/:id` answers it (`select('*')`). */
export interface SurvivorBout {
  status: string;
  red_score: number | null;
  blue_score: number | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  winner_team_id: string | null;
  end_reason: string | null;
}

export const readBout = async (api: Api, matchId: string): Promise<SurvivorBout> =>
  api.json<SurvivorBout>(await api.get(`matches/${matchId}`));

/** The rule, set before any bout starts (the bouts take it), read back as stored. */
export async function setSurvivor(api: Api, tournamentId: string): Promise<void> {
  await api.ok(
    await api.patch(`tournaments/${tournamentId}`, {
      data: { rulesetConfig: { matchFormat: { teamSwap: SURVIVOR } } },
    }),
  );
  expect(await storedSwap(api, tournamentId)).toEqual(SURVIVOR);
}

/** A team Pool bout under survivor. `named`: the red team is Anna, Ben and Cara; blue is not named. */
export async function aSurvivorBout(api: Api, key: string, named: boolean) {
  const { eventId } = runContext();
  const { tournament, bout } = await aScheduledTeamBout(api, eventId, key);
  const where = { eventId, tournamentId: tournament.id, teamId: bout.red_team_id! };
  if (named) await lineUp.nameTeam(api, where, { seats: ['Anna', 'Ben', 'Cara'], reserves: [] });
  await setSurvivor(api, tournament.id);
  return { tournament, bout };
}

/**
 * A team Tournament of four teams with no names and no Pools, under survivor, and its single
 * elimination bracket of four seeded by the teams' seeds (`rankTeamsBySeed`).
 */
export async function aSurvivorBracket(api: Api, key: string) {
  const { eventId } = runContext();
  const token = `${key}-${Date.now().toString(36)}`;
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/tournaments`, {
      data: {
        name: `Team ${key} ${token}`,
        slug: `team-${token}`,
        weapon: 'longsword',
        color: 'red',
        entrantKind: 'team',
        teamDefaultSize: TEAM_SIZE,
      },
    }),
  );
  await setSurvivor(api, tournament.id);
  const teams: Team[] = [];
  for (const [index, name] of ['Lyon', 'Paris', 'Nantes', 'Lille'].entries()) {
    teams.push(
      await api.json<Team>(
        await api.post(`tournaments/${tournament.id}/teams`, { data: { name, seed: index + 1 } }),
      ),
    );
  }
  const slots = await generateTeamBracket(api, tournament.id, 4);
  return { tournamentId: tournament.id, teams, slots };
}

/** Clean hits through the API, as the pad sends them: `color` scores each value. */
export async function cleanHits(
  api: Api,
  matchId: string,
  color: 'red' | 'blue',
  values: number[],
): Promise<Array<{ id: string }>> {
  const rows = [];
  for (const value of values) {
    rows.push(
      await hit(api, matchId, { type: 'clean', firstStrikerColor: color, firstStrikeValue: value }),
    );
  }
  return rows;
}

/** A side's score numeral on the pad: the first line of its column. */
export const numeral = (page: Page, corner: lineUp.Corner) =>
  lineUp.scoringColumn(page, corner).locator('p').first();

/** The numeral is painted gold (`reachedCap`): the pad names that side the winner. */
export async function expectGold(page: Page, corner: lineUp.Corner, gold: boolean, why: string) {
  const style = expect(numeral(page, corner), why);
  if (gold) await style.toHaveAttribute('style', /--color-gold/);
  else await style.not.toHaveAttribute('style', /--color-gold/);
}

/** A clean hit of `value` for `corner`, tapped on the pad. */
export const tapHit = (page: Page, corner: lineUp.Corner, value: 1 | 2) =>
  pressHit(
    lineUp
      .scoringColumn(page, corner)
      .getByTestId('clean-hit-button')
      .filter({ hasText: `+${value}` }),
  );
