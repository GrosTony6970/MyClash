import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { hit } from './_pad';
import { readBout } from './_survivor';
import { clock, halt, openOnceOnline, primary, swapWindow } from './_swap';
import * as lineUp from './_line-up';
import { aLyonBout, LYON, readFormat } from './_multi-weapon';

/**
 * Lyon AMHE's multi-weapon team relay (rulings 1402, 1403; armoury plan, Task 1.2), played on the
 * real screens against the real server with the settings that exist (run with
 * E2E_TEAM_TOURNAMENT=1). Teams of 3, hit points counting down to zero, 3 minutes, both teams
 * changing every 30 seconds, afterblow in full. Nothing in this spec is new code: it proves the
 * format plays to each of its three ends.
 *
 *   - a team at zero has lost: on the tablet, two hits and an afterblow in full take blue from 6
 *     to 0 and red from 6 to 5; the server completes the bout with red's team as the winner;
 *   - at time, more points left wins: a 3-second limit, one hit for red, End at time;
 *   - at time, level in a Pool is a draw: a 3-second limit, no hit, End at time;
 *   - the swap cue comes at 30 seconds: both teams named, the cue asks at Resume, and each
 *     team's number 2 comes on.
 *
 * No test waits 3 minutes: the two time-up ends run on a 3-second limit, and the 180 seconds are
 * checked as the stored setting.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);

const THREE_SECONDS = { timeLimitsSeconds: { pool: 3, bracket: 3, finals: 3 } };

/**
 * The first button of `corner`'s column whose text holds `label`. In full mode an afterblow button
 * shows two pills, `+2` and `+1`, not its `2-1` label: `+2` picks it, as the other is `+1 +1`.
 */
const tap = (page: Page, corner: lineUp.Corner, testId: string, label: string) =>
  lineUp.scoringColumn(page, corner).getByTestId(testId).filter({ hasText: label }).first().click();

/**
 * Through the API, after `hit`'s own start and halt (`openForScoring`): run past the 3-second
 * limit, halt, End.
 */
async function endAtTime(api: Api, matchId: string): Promise<void> {
  const act = (action: string) => api.post(`matches/${matchId}/clock`, { data: { action } });
  await api.ok(await act('resume'));
  await new Promise((resolve) => setTimeout(resolve, 3_500));
  await api.ok(await act('halt'));
  const state = await api.json<{ totalActiveMs: number }>(
    await api.get(`matches/${matchId}/clock`),
  );
  expect(state.totalActiveMs, 'the clock ran past the 3-second limit').toBeGreaterThanOrEqual(
    3_000,
  );
  await api.ok(await act('end'));
}

test.describe('the multi-weapon team format', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to score a team bout');

  test('a team at zero has lost', async ({ page, request }) => {
    test.setTimeout(120_000);
    const api = apiFor(request);
    const { tournament, bout } = await aLyonBout(api, runContext().eventId, 'mw-zero', {
      pointCap: 6,
    });
    const stored = await readFormat(api, tournament.id);
    expect({
      pointCap: stored.ruleset_config?.matchFormat?.['pointCap'],
      direction: stored.ruleset_config?.matchFormat?.['scoringDirection'],
      limits: stored.ruleset_config?.matchFormat?.['timeLimitsSeconds'],
      afterblow: stored.scoring_config_json?.afterblowMode,
    }).toEqual({
      pointCap: 6,
      direction: 'reverse_zero_loses',
      limits: LYON.timeLimitsSeconds,
      afterblow: 'full',
    });

    // Neither team is named: the Start asks no "Who starts?".
    await openOnceOnline(page, bout.id);
    await primary(page).click();
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await halt(page);
    await tap(page, 'red', 'clean-hit-button', '+2');
    await tap(page, 'red', 'clean-hit-button', '+2');
    // Red strikes 2, blue answers 1, both in full: blue 2 → 0, red 6 → 5.
    await tap(page, 'red', 'afterblow-button', '+2');
    await page.getByTestId('clock-end-button').click();
    await expect(page.getByTestId('match-result-overlay')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('match-result-score')).toHaveText('5 – 0');

    await expect
      .poll(async () => (await readBout(api, bout.id)).status, { timeout: 30_000 })
      .toBe('completed');
    const ended = await readBout(api, bout.id);
    expect({
      red: ended.red_score,
      blue: ended.blue_score,
      winner: ended.winner_team_id,
    }).toEqual({ red: 5, blue: 0, winner: bout.red_team_id });
  });

  test('at time, more points left wins', async ({ request }) => {
    test.setTimeout(60_000);
    const api = apiFor(request);
    const { bout } = await aLyonBout(api, runContext().eventId, 'mw-time', THREE_SECONDS);
    // Stamped inside the 3-second limit: `hit`'s own stamp counts 5 s per hit of the run.
    await hit(api, bout.id, {
      type: 'clean',
      firstStrikerColor: 'red',
      firstStrikeValue: 1,
      clockTimeMs: 1_000,
    });
    await endAtTime(api, bout.id);

    const ended = await readBout(api, bout.id);
    expect({
      status: ended.status,
      red: ended.red_score,
      blue: ended.blue_score,
      endReason: ended.end_reason,
      winner: ended.winner_team_id,
    }).toEqual({
      status: 'completed',
      red: 20,
      blue: 19,
      endReason: 'time_limit',
      winner: bout.red_team_id,
    });
  });

  test('at time, level in a Pool is a draw', async ({ request }) => {
    test.setTimeout(60_000);
    const api = apiFor(request);
    const { bout } = await aLyonBout(api, runContext().eventId, 'mw-level', THREE_SECONDS);
    await api.ok(await api.post(`matches/${bout.id}/clock`, { data: { action: 'start' } }));
    await api.ok(await api.post(`matches/${bout.id}/clock`, { data: { action: 'halt' } }));
    await endAtTime(api, bout.id);

    const ended = await readBout(api, bout.id);
    expect({
      status: ended.status,
      red: ended.red_score,
      blue: ended.blue_score,
      winner: ended.winner_team_id,
    }).toEqual({ status: 'completed', red: 20, blue: 20, winner: null });
  });

  test('the swap cue comes at 30 seconds, and both teams bring on their number 2', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const api = apiFor(request);
    const { eventId } = runContext();
    const { tournament, bout } = await aLyonBout(api, eventId, 'mw-swap');
    const where = { eventId, tournamentId: tournament.id };
    await lineUp.nameTeam(
      api,
      { ...where, teamId: bout.red_team_id! },
      { seats: ['Anna', 'Ben', 'Cara'], reserves: [] },
    );
    await lineUp.nameTeam(
      api,
      { ...where, teamId: bout.blue_team_id! },
      { seats: ['Dora', 'Eve', 'Finn'], reserves: [] },
    );

    await openOnceOnline(page, bout.id);
    // Both teams are named: "Who starts?" asks both sides.
    await primary(page).click();
    await lineUp.answerPicker(page, { red: 'Anna', blue: 'Dora' });
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await halt(page);

    await primary(page).click();
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await page.waitForTimeout(30_500);
    await halt(page);

    // The pad lights the cue at the halt and asks at Resume (`swap-cue.ts`, spec 53's flow).
    await primary(page).click();
    await expect(swapWindow(page)).toBeVisible();
    await expect(lineUp.pickerSides(page), 'both teams are asked').toHaveCount(2);
    await swapWindow(page).getByTestId('swap-confirm').click();
    await expect(swapWindow(page)).toHaveCount(0);
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
    await expect(lineUp.onPisteLine(page, 'blue')).toContainText('Eve');
  });
});
