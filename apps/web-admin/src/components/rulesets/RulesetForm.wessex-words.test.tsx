import type * as ApiClient from '@myclash/api-client';
import { act } from 'react';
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
import { rulesetFormInitial, type RulesetRowLike } from './ruleset-form-initial';
import { VICTORIES } from './scoring-page.fixtures';

/**
 * What the club form gained to write a Wessex-style ruleset (operator, 2026-12-30): the doubles counted
 * bout by bout, a ruleset with no draws in its Pools, and the tie-breakers of the hits and the board. The
 * form is built from a stored row through the pages' own hydration.
 */
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let page: OpenedPenaltyPage;
let submitted: Record<string, unknown>[];
afterEach(() => page.unmount());

async function openForm(
  stored: Partial<RulesetRowLike>,
  tiebreakers: RulesetFormValue['tiebreakers'] = [],
): Promise<void> {
  submitted = [];
  const row = {
    code: 'custom_house',
    match_format_defaults: null,
    double_penalty_formula: null,
    ...stored,
  };
  const initial = {
    name: 'House pools',
    description: '',
    version: '1.0.0',
    scoreFormula: VICTORIES,
    constants: DEFAULT_FORMULA_CONSTANTS,
    tiebreakers,
    ...rulesetFormInitial(row),
  } as unknown as RulesetFormValue;
  page = await openPenaltyPage(
    <RulesetForm
      initial={initial}
      code={row.code}
      baseCode={row.base_code ?? null}
      submitLabel="Save"
      onSubmit={(data) => submitted.push(data as unknown as Record<string, unknown>)}
    />,
    {},
  );
}

const text = () => document.body.textContent ?? '';
const select = (words: string) => labelled(words) as unknown as HTMLSelectElement;
/** The select of a section with no label of its own, found by one of its options. */
const offering = (option: string) =>
  [...document.querySelectorAll('select')].find((each) =>
    [...each.options].some((o) => o.value === option),
  )!;

describe('the double-hit penalty of a club ruleset', () => {
  it('asks how the doubles are counted once a rule is chosen, and stores bout by bout', async () => {
    await openForm({});
    expect(text()).not.toContain('Count the doubles');

    await choose(offering('floor(n/2)'), 'floor(n/2)');
    expect(select('Count the doubles').value).toBe('pool');
    await save();
    await choose(select('Count the doubles'), 'bout');
    await save();
    await choose(offering('floor(n/2)'), 'n');
    await save();
    await choose(select('Count the doubles'), 'pool');
    await save();
    await choose(offering('floor(n/2)'), '__none__');
    await save();

    expect(submitted.map((each) => each['doublePenaltyFormula'])).toEqual([
      'floor(n/2)',
      { perBout: 'floor(n/2)' },
      { perBout: 'n' },
      'n',
      null,
    ]);
  });

  it('opens a stored one as it is, the rule in words', async () => {
    await openForm({ double_penalty_formula: { perBout: 'floor(n/2)' } });
    expect(select('Count the doubles').value).toBe('bout');
    expect(offering('floor(n/2)').selectedOptions[0]?.textContent).toBe(
      'floor(n/2): every second double costs 1',
    );
    await save();
    expect(submitted[0]?.['doublePenaltyFormula']).toEqual({ perBout: 'floor(n/2)' });
  });

  it('is not asked on a TF v1 copy, whose engine counts over the pool', async () => {
    await openForm({ base_code: 'TF_v1', tf_config: { doublePenaltyFormula: 'n' } });
    expect(offering('floor(n/2)')).toBeDefined();
    expect(text()).not.toContain('Count the doubles');
  });
});

describe('"Pool bouts can end in a draw"', () => {
  const box = () => labelled('Pool bouts can end in a draw');

  it('is ticked by default and stores the untick', async () => {
    await openForm({});
    expect(box().checked).toBe(true);
    await act(async () => box().click());
    await save();
    expect(submitted[0]?.['hasPoolDraws']).toBe(false);
  });

  it('opens unticked on a ruleset with none', async () => {
    await openForm({ has_pool_draws: false });
    expect(box().checked).toBe(false);
  });

  it('takes out the draws the form does not show, and leaves the rest', async () => {
    const sudden = [{ kind: 'sudden_death' }];
    const draw = [{ kind: 'draw' }];
    await openForm({
      match_format_defaults: {
        pointCap: 7,
        levelAtTime: { pool: draw, swiss: draw, bracket: sudden },
        maxDoubleHitOutcome: 'draw_zero_scores',
      },
    });
    await save();
    await act(async () => box().click());
    await save();
    expect(submitted[0]?.['matchFormatDefaults']).toHaveProperty('levelAtTime.pool', draw);
    expect(submitted[1]?.['matchFormatDefaults']).toEqual({
      pointCap: 7,
      levelAtTime: { bracket: sudden },
    });
  });

  it('keeps a pool chain with no draw, and stores nothing when only draws were set', async () => {
    const pool = [{ kind: 'extra_time', seconds: 30 }, { kind: 'sudden_death' }];
    const without = { has_pool_draws: false };
    await openForm({ ...without, match_format_defaults: { levelAtTime: { pool } } });
    await save();
    expect(submitted[0]?.['matchFormatDefaults']).toEqual({ levelAtTime: { pool } });
    page.unmount();
    const draws = { levelAtTime: { pool: [{ kind: 'draw' }] } };
    await openForm({ ...without, match_format_defaults: draws });
    await save();
    expect(submitted[0]?.['matchFormatDefaults']).toBeNull();
  });

  it('is not asked on a TF v1 copy', async () => {
    await openForm({ base_code: 'TF_v1', tf_config: {} });
    expect(text()).not.toContain('Pool bouts can end in a draw');
  });
});

it('the tie-breakers offer the hits and the points of the board, and store the one picked', async () => {
  await openForm({}, [{ variable: 'victories', direction: 'desc' }]);
  const tiebreaker = offering('hitDifference');
  const words = [...tiebreaker.options].map((option) => option.textContent);
  expect(words).toEqual(
    expect.arrayContaining([
      'Hits for',
      'Hits against',
      'Hit difference',
      'Points scored',
      'Points conceded',
      'Points difference',
      'Points from hits',
    ]),
  );
  await choose(tiebreaker, 'hitDifference');
  await save();
  expect(submitted[0]?.['tiebreakers']).toEqual([{ variable: 'hitDifference', direction: 'desc' }]);
});
