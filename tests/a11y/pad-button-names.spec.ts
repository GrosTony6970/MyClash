/**
 * The name of a target on its button (ruling 2051): the pad needs no more room for it, and a long
 * name is cut inside its button, never the points.
 */
import { expect, test } from '@playwright/test';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '../../packages/types/src/scoring-config';
import { boxOf, column, openAt, overflow } from './pad-screen';

/** A club ruleset's pad: each button under the name of its target, one of them very long. */
const LONG_NAME = 'Upper arm, elbow and forearm of the hand';
const namedRules = (afterblowMode: 'full' | 'deductive') => {
  const targets = [
    { label: 'Head', value: 3 },
    { label: LONG_NAME, value: 1 },
  ];
  return {
    scoringConfig: {
      afterblowMode,
      buttons: {
        clean: targets.map((target) => ({ ...target, visible: true })),
        afterblow: targets.map(({ label, value }) => ({
          label,
          defenderLabel: 'Limb',
          attackerPts: value,
          defenderPts: 1,
          visible: true,
        })),
      },
      display: { sideColors: { red: 'red', blue: 'blue' }, quickPenalties: [] },
    },
    matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  };
};

test.describe('the names of the targets take no room of the bout', () => {
  for (const mode of ['full', 'deductive'] as const) {
    for (const { width, height, hit } of [
      { width: 1180, height: 820, hit: 96 },
      { width: 1024, height: 768, hit: 72 },
      { width: 1366, height: 650, hit: 56 },
      { width: 1920, height: 950, hit: 96 },
    ]) {
      test(`${mode} afterblow, ${width} x ${height}`, async ({ page }) => {
        await openAt(page, width, height, { rules: namedRules(mode) });
        const red = column(page, 'red');
        await expect(red.getByTestId('clean-hit-button').first()).toHaveText('Head+3');
        await expect(red.getByTestId('afterblow-button').first()).toContainText('Head');
        await expect(red.getByTestId('afterblow-button').first()).toContainText('Limb');

        expect(await overflow(page)).toEqual({ down: 0, right: 0 });
        for (const button of await red
          .locator('[data-testid="clean-hit-button"], [data-testid="afterblow-button"]')
          .all()) {
          expect((await boxOf(button)).height).toBeGreaterThanOrEqual(hit);
          // Its lines stand inside it: a long name is cut, never the points.
          // Measured on the boxes: `scrollWidth` rounds, and read 1px over a box that fits.
          const spill = await button.evaluate((el) => {
            const own = el.getBoundingClientRect();
            return [...el.querySelectorAll('span')]
              .map((line) => line.getBoundingClientRect())
              .filter(
                (box) =>
                  box.left < own.left ||
                  box.right > own.right ||
                  box.top < own.top ||
                  box.bottom > own.bottom,
              ).length;
          });
          expect(spill).toBe(0);
        }
      });
    }
  }
});
