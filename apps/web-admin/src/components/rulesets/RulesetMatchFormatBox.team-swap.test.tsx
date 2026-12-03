import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_FORMULA_CONSTANTS } from '@myclash/rulesets';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  choose,
  labelled,
  openPenaltyPage,
  save,
  typeInto,
  type OpenedPenaltyPage,
} from './penalty-page.fixtures';
import { RulesetForm, type RulesetFormValue } from './RulesetForm';
import { rulesetFormInitial } from './ruleset-form-initial';
import { VICTORIES } from './scoring-page.fixtures';

/**
 * A club ruleset's swap rule (slice 3a, calls 3 and 8; ruling 1288): one control, "No swap rule"
 * or a rule, labelled "team Tournaments only" (a club ruleset serves both kinds). A ruleset saves
 * its format whole, so "No swap rule" is the key left out, and a rule is stored whole. With
 * venues, a points rule shows the reason and the Save sends nothing, as the server would refuse it.
 */
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

type Submitted = Record<string, unknown>;

let page: OpenedPenaltyPage;
let submitted: Submitted[];
afterEach(() => page.unmount());

const POINTS_5 = { who: 'together', count: 'points', every: 5 } as const;

async function openForm(stored: Record<string, unknown> | null): Promise<void> {
  submitted = [];
  const initial = {
    name: 'House pools',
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

describe('the club ruleset’s swap rule', () => {
  it('says it serves team Tournaments only', async () => {
    await openForm(null);

    expect(text()).toContain('Team Tournaments only: an individual Tournament ignores it.');
  });

  it('"No swap rule" stores no key', async () => {
    await openForm({ pointCap: 7, teamSwap: POINTS_5 });

    await choose(labelled('Who swaps') as unknown as HTMLSelectElement, 'none');
    await save();

    expect(stored()).toEqual({ pointCap: 7 });
  });

  it('a rule is stored whole', async () => {
    await openForm(null);

    await choose(labelled('Who swaps') as unknown as HTMLSelectElement, 'alternating');
    await choose(labelled('Counted in') as unknown as HTMLSelectElement, 'exchanges');
    await save();

    expect(stored()).toEqual({ teamSwap: { who: 'alternating', count: 'exchanges', every: 3 } });
  });

  it('keeps a rule while "Every" is typed, and saves it only once it fits', async () => {
    await openForm(null);
    await choose(labelled('Who swaps') as unknown as HTMLSelectElement, 'together');

    // An empty box breaks no `min`: only the swap check holds this Save.
    await typeInto(labelled('Every'), '');
    expect(labelled('Every').value).toBe('');
    await save();
    expect(submitted).toEqual([]);
    await typeInto(labelled('Every'), '4');
    expect(labelled('Every').value).toBe('4');
    await save();
    expect(submitted).toEqual([]);

    await typeInto(labelled('Every'), '45');
    await save();
    expect(stored()).toEqual({ teamSwap: { who: 'together', count: 'seconds', every: 45 } });
  });

  it('a stored one team at a time on points is never sent', async () => {
    // The read keeps any three known keys; the schema refuses this pair on every write.
    await openForm({ teamSwap: { who: 'alternating', count: 'points', every: 5 } });

    await typeInto(labelled('Every'), '6');
    await save();

    expect(submitted).toEqual([]);
  });

  it('points with venues: the reason is shown and nothing is sent', async () => {
    await openForm({ teamSwap: POINTS_5 });

    await choose(labelled('Score by') as unknown as HTMLSelectElement, 'venues');
    await save();

    expect(text()).toContain('cannot be played on a bout scored in venues');
    expect(submitted).toEqual([]);
  });
});
