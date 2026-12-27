import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BLADE_MS,
  COMPARE_DELAYS,
  PAIR_DELAYS,
  PHOTO_MS,
  RISE_MS,
  SOLO_DELAYS,
  STRIKE_DELAY_MS,
  STRIKE_MS,
  TEAM_COMPARE_DELAYS,
  TEAM_SOLO_DELAYS,
  TRAVEL_MS,
} from '../presentation/timing';
import { ENTER_MS, GLIDE_MS, LEAVE_MS, STAMP_MS, TICK_MS } from './lengths';

/**
 * A length is written twice: in `motion.css`, which plays it, and in `lengths.ts`, whose timer takes
 * the class away. This holds the two equal.
 */
const css = readFileSync(join(__dirname, '..', 'motion.css'), 'utf8');

/** The one rule of this selector. */
function ruleOf(selector: string): string {
  const rules = css.split(`${selector} {`).slice(1);
  expect(rules).toHaveLength(1);
  return rules[0]!.slice(0, rules[0]!.indexOf('}'));
}

/** The milliseconds that the one rule of this selector plays. */
const played = (selector: string) =>
  Number(/(?:animation: [\w-]+|transition:) (\d+)ms/.exec(ruleOf(selector))?.[1]);

describe('the length of a class in motion.css is the length of its timer', () => {
  it.each([
    ['.motion-tick-up', TICK_MS],
    ['.motion-tick-up[data-from]::after', TICK_MS],
    ['.motion-tick-down', TICK_MS],
    ['.motion-tick-down[data-from]::after', TICK_MS],
    ['.motion-enter', ENTER_MS],
    ['.motion-leave', LEAVE_MS],
    ['.motion-slide-in', GLIDE_MS],
    ['.motion-stamp', STAMP_MS],
    ['.motion-present-left', PHOTO_MS],
    ['.motion-present-right', PHOTO_MS],
    ['.motion-present-rise', RISE_MS],
    ['.motion-present-blade-left', BLADE_MS],
    ['.motion-present-blade-right', BLADE_MS],
    ['.motion-present-strike', STRIKE_MS],
    ['.motion-present-travel', TRAVEL_MS],
  ])('%s', (selector, length) => {
    expect(played(selector)).toBe(length);
  });
});

/** The referee speaks over a still picture (ruling 1824). */
describe('a step of the presentation', () => {
  const TEN = Array.from({ length: 10 }, (_, at) => at);
  const lengths = [PHOTO_MS, RISE_MS, BLADE_MS, STRIKE_MS, TRAVEL_MS];

  it('has no movement longer than 420 ms', () => {
    expect(Math.max(...lengths)).toBeLessThanOrEqual(420);
  });

  it('strikes the VS after the delay that is written here', () => {
    expect(ruleOf('.motion-present-strike')).toContain(` ${STRIKE_DELAY_MS}ms both`);
    expect(STRIKE_DELAY_MS + STRIKE_MS).toBeLessThanOrEqual(1200);
  });

  // Four numbers, four lines of the comparison, ten Fighters: the last one has the longest delay.
  it.each([
    [
      'one Fighter',
      [SOLO_DELAYS.name, SOLO_DELAYS.school, SOLO_DELAYS.text, SOLO_DELAYS.number(3)],
    ],
    ['both', [PAIR_DELAYS.name, PAIR_DELAYS.school, PAIR_DELAYS.number(3), PAIR_DELAYS.met]],
    [
      'the comparison',
      [COMPARE_DELAYS.name, COMPARE_DELAYS.school, COMPARE_DELAYS.line(3), COMPARE_DELAYS.met],
    ],
    [
      'one team of ten',
      [TEAM_SOLO_DELAYS.name, TEAM_SOLO_DELAYS.boutsWon, ...TEN.map(TEAM_SOLO_DELAYS.member)],
    ],
    [
      'two teams of ten',
      [
        TEAM_COMPARE_DELAYS.name,
        TEAM_COMPARE_DELAYS.boutsWon,
        ...TEN.map(TEAM_COMPARE_DELAYS.member),
      ],
    ],
  ])('has settled within 1200 ms: %s, one line after the other', (_, delays) => {
    expect([...delays].sort((a, b) => a - b)).toEqual(delays);
    expect(delays.at(-1)! + RISE_MS).toBeLessThanOrEqual(1200);
  });
});
