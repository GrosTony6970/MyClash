import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENTER_MS, GLIDE_MS, LEAVE_MS, STAMP_MS, TICK_MS } from './lengths';

/**
 * A length is written twice: in `motion.css`, which plays it, and in `lengths.ts`, whose timer takes
 * the class away. This holds the two equal.
 */
const css = readFileSync(join(__dirname, '..', 'motion.css'), 'utf8');

/** The milliseconds that the one rule of this selector plays. */
function played(selector: string): number {
  const rules = css.split(`${selector} {`).slice(1);
  expect(rules).toHaveLength(1);
  const body = rules[0]!.slice(0, rules[0]!.indexOf('}'));
  return Number(/animation: [\w-]+ (\d+)ms/.exec(body)?.[1]);
}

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
  ])('%s', (selector, length) => {
    expect(played(selector)).toBe(length);
  });
});
