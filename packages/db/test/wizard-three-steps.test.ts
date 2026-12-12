/**
 * The Tournament creation wizard has three steps (migration 0310). 0144 wrote its check without a
 * name, so Postgres named it `tournaments_wizard_step_check`. A drop by another name would do
 * nothing and say nothing, and the old check would stay beside the new one: the name is pinned here,
 * and was read back on a Postgres 17 replay. The rows past the last step move first, or the new
 * check could not be added.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { flat } from './migration-sql';

const own = readFileSync(
  join(__dirname, '..', 'migrations', '0310_tournament_wizard_three_steps.sql'),
  'utf8',
);
const ownText = flat(own.replace(/--[^\n]*/g, ''));

describe('tournaments.wizard_step (0310)', () => {
  it('moves the old last step, then replaces the check by its own name', () => {
    const steps = [
      'update public.tournaments set wizard_step = 3 where wizard_step > 3',
      'drop constraint if exists tournaments_wizard_step_check',
      'add constraint tournaments_wizard_step_check check (wizard_step is null or wizard_step between 1 and 3)',
    ];
    const at = steps.map((step) => ownText.indexOf(step));
    for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});
