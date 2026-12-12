/**
 * The harness of the forfeit rules tests on the Match rules tab (rulings 65, 70; wizard plan, D18):
 * the tab opened over a row whose forfeit changes the test chooses, and the block's fields, badges
 * and Resets, by the test ids `ForfeitRulesFields` draws. The helpers act on the tab `open` opened
 * last. The test file owns its `vi.mock` calls, as `archived-page.fixtures.tsx` says.
 */
import { act } from 'react';
import { expect } from 'vitest';
import { FFAMHE_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { type } from '../../../archived-page.fixtures';
import { button } from './page.fixtures';
import { control, openTab, type OpenedTab } from './page.rules.fixtures';

export const OWN = '/api/v1/tournaments/t-1/forfeit-rules';
export const PICK_2 = `${OWN}?penaltyRulesetId=pr-2`;
export const NONE = '/api/v1/events/ev1/forfeit-rules';

/** A read's answer: the built-in's rules and cards, with `over` laid on. */
export const rulesOf = (over: Record<string, unknown> = {}) => {
  const ruleset = {
    ...FFAMHE_FORFEIT_RULES,
    firstBlackCard: 'match',
    secondBlackCard: 'tournament',
    ...over,
  };
  return { ruleset, changes: null, inForce: ruleset };
};
/** The Tournament's MARKER change: a voluntary withdrawal is a loss to 37. */
export const STORED = { reasons: { voluntary: { opponentScore: 37 } } };
/** Léa's read of the Tournament: she scores for the club and is not its admin. */
export const LEAS = { viewer_may_edit: false };

let current: OpenedTab;

/** Opens the Match rules tab over a row that stores `stored`, `reads` and `row` laid over. */
export async function open(
  stored: unknown = STORED,
  reads: Record<string, unknown> = {},
  row: Record<string, unknown> = {},
): Promise<OpenedTab> {
  current = await openTab('match-rules', {
    row: { forfeit_rules: stored, ...row },
    reads: { [PICK_2]: rulesOf({ disqualifyAfter: 7 }), ...reads },
  });
  return current;
}

export function field(id: string) {
  const found = document.body.querySelector<HTMLInputElement & HTMLSelectElement>(
    `[data-testid="forfeit-${id}"]`,
  );
  expect(found, `no forfeit field ${id}`).not.toBeNull();
  return found!;
}
/** The field's own box: its badge and its Reset are there. */
export const boxOf = (id: string) => field(id).closest('label')!.parentElement!;
export const badged = (id: string) => boxOf(id).textContent?.includes('modified') ?? false;
const pick = () => control('Penalty ruleset') as HTMLSelectElement;
export const sentForfeit = () => (current.saved.at(-1) as Record<string, unknown>)['forfeitRules'];
export const asked = () => document.body.querySelector('[role="dialog"]') !== null;
/** Taps the Scoring pad tab, as the organiser leaves Match rules: the page asks first if it is dirty. */
export async function leave() {
  await act(async () => button('Scoring pad').click());
  await current.page.settle();
}

export async function set(id: string, value: string) {
  await act(async () => type(field(id), value));
  await current.page.settle();
}
export async function choose(id: string) {
  await act(async () => type(pick(), id));
  await current.page.settle();
}
export async function reset(id: string) {
  const link = [...boxOf(id).querySelectorAll('button')].find((b) => b.textContent === 'Reset');
  expect(link, `no Reset by ${id}`).toBeDefined();
  await act(async () => link!.click());
}
/** Opens the forfeit fold, closed when the Tournament stores no change. */
export async function unfold() {
  const toggle = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Forfeits and black cards',
  );
  expect(toggle, 'no forfeit fold').toBeDefined();
  await act(async () => toggle!.click());
}
export async function save() {
  await act(async () => button('Save changes').click());
  await current.page.settle();
}
