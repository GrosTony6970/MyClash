import { expect } from '@playwright/test';
import type { Api } from './_api';
import { storedSwap } from './_swap';
import { aScheduledTeamBout, type TeamPoolBout, type TeamTournament } from './_team';

/**
 * Lyon AMHE's multi-weapon team relay on today's settings (rulings 1402, 1403), for
 * `70-team-multi-weapon-format.spec.ts`: teams of 3, 20 hit points counting down, zero loses,
 * 3 minutes, both teams changing every 30 seconds, afterblow in full. The engine's tests hold the
 * same values: this constant in `packages/types/src/team-swap.multi-weapon.test.ts`, a factory in
 * `packages/rules/src/multi-weapon-format.test.ts`. Deliberately free of workspace-package
 * imports, like its siblings.
 */
export const LYON = {
  pointCap: 20,
  scoringDirection: 'reverse_zero_loses',
  timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
  teamSwap: { who: 'together', count: 'seconds', every: 30 },
} as const;

/** The Tournament as `GET /tournaments/:id` stores the two settings this format reads. */
export interface StoredFormat {
  ruleset_config: { matchFormat?: Record<string, unknown> } | null;
  scoring_config_json: { afterblowMode?: string } | null;
}

/**
 * One team Pool bout nobody started, in a team Tournament of 3-Fighter teams set to the Lyon
 * format; `overrides` replace parts of it (a lower cap, a 3-second limit). The settings are saved
 * before the bout starts, so the bout takes them.
 */
export async function aLyonBout(
  api: Api,
  eventId: string,
  key: string,
  overrides: Record<string, unknown> = {},
): Promise<{ tournament: TeamTournament; bout: TeamPoolBout }> {
  const { tournament, bout } = await aScheduledTeamBout(api, eventId, key);
  await api.ok(
    await api.patch(`tournaments/${tournament.id}`, {
      data: {
        rulesetConfig: { matchFormat: { ...LYON, ...overrides } },
        scoringConfig: { afterblowMode: 'full' },
      },
    }),
  );
  expect(await storedSwap(api, tournament.id)).toEqual(LYON.teamSwap);
  return { tournament, bout };
}

export const readFormat = async (api: Api, tournamentId: string): Promise<StoredFormat> =>
  api.json<StoredFormat>(await api.get(`tournaments/${tournamentId}`));
