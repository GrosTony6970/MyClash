import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_FORMULA_CONSTANTS } from '@myclash/rulesets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  choose,
  labelled,
  openPenaltyPage,
  save,
  type OpenedPenaltyPage,
} from './penalty-page.fixtures';
import { RulesetForm, type RulesetFormValue } from './RulesetForm';
import { rulesetFormInitial } from './ruleset-form-initial';
import { VICTORIES } from './scoring-page.fixtures';

/**
 * A club ruleset's survivor rule (slice 3b, S4; rulings 1231, 1286): "Each team on its own", points
 * only. A club ruleset serves team Tournaments too, so the box refuses survivor with best-of above
 * 1, venues or a score counting down before it sends, as the server would (`swapRuleRefusal`). The
 * box keeps its point cap: an individual Tournament made from the ruleset plays it.
 */
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

type Submitted = Record<string, unknown>;

let page: OpenedPenaltyPage;
let submitted: Submitted[];
afterEach(() => page.unmount());

const SURVIVOR = { count: 'points', every: 5, who: 'own' } as const;

async function openForm(stored: Record<string, unknown> | null): Promise<void> {
  submitted = [];
  const initial = {
    name: 'House relay',
    description: '',
    version: '1.0.0',
    scoreFormula: VICTORIES,
    constants: DEFAULT_FORMULA_CONSTANTS,
    tiebreakers: [],
    ...rulesetFormInitial({
      code: 'custom_house',
      match_format_defaults: stored,
      double_penalty_formula: null,
    }),
  } as unknown as RulesetFormValue;
  page = await openPenaltyPage(
    <RulesetForm
      initial={initial}
      code="custom_house"
      baseCode={null}
      submitLabel="Save"
      onSubmit={(data) => submitted.push(data as unknown as Submitted)}
    />,
    {},
  );
}

const stored = () => submitted[0]?.['matchFormatDefaults'] as Record<string, unknown> | null;
const text = () => document.body.textContent ?? '';
const select = (label: string) => labelled(label) as unknown as HTMLSelectElement;

describe('the club ruleset’s survivor rule', () => {
  it('is offered with points only, keeps the cap, and is stored whole', async () => {
    await openForm(null);

    await choose(select('Who swaps'), 'own');
    expect([...select('Counted in').options].map((o) => o.value)).toEqual(['points']);
    expect(labelled('Point cap')).toBeTruthy();
    await save();

    expect(stored()).toEqual({ teamSwap: SURVIVOR });
  });

  it.each([
    ['best-of 3 in the finals', 'Finals best-of', '3', 'plays one round per bout'],
    ['venues', 'Score by', 'venues', 'counts the points each fighter takes'],
    ['a score counting down', 'Scoring direction', 'reverse_zero_loses', 'counts down'],
  ])('stored, then %s: the reason is shown and nothing is sent', async (_n, label, value, why) => {
    await openForm({ teamSwap: SURVIVOR });

    await choose(select(label), value);
    await save();

    expect(text()).toContain('This rule cannot be played: Each team on its own, 5 points');
    expect(text()).toContain(why);
    expect(submitted).toEqual([]);
  });

  it('stored with best-of 3 in the Swiss phase the box does not show: the reason is shown', async () => {
    await openForm({ teamSwap: SURVIVOR, bestOf: { swiss: 3 } });

    expect(text()).toContain('This rule cannot be played: Each team on its own, 5 points');
    expect(text()).toContain('plays one round per bout');
  });
});
