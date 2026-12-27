import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BinaryOperator, FormulaNode } from '@myclash/rulesets';
import { tfV1AsFormula } from '@myclash/rulesets';
import { I18nProvider } from '@/i18n/I18nProvider';
import { FormulaEditor } from './FormulaEditor';

/**
 * A stored formula is taken apart into words, and put together again at the next change. A club's
 * `wins - (losses - draws)` lost its brackets on the way: opened and saved, it was another formula.
 */
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const word = (name: 'victories' | 'losses' | 'ties'): FormulaNode => ({ type: 'var', name });
const node = (op: BinaryOperator, left: FormulaNode, right: FormulaNode): FormulaNode => ({
  type: 'binop',
  op,
  left,
  right,
});

/** The formula after an operator is added and taken away again: read back from the words alone. */
async function readBack(value: FormulaNode): Promise<FormulaNode | null> {
  const onChange = vi.fn();
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <FormulaEditor value={value} onChange={onChange} />
      </I18nProvider>,
    ),
  );
  const words = () =>
    [...container.querySelectorAll('button[title="Remove token"]')] as HTMLElement[];
  const plus = [...container.querySelectorAll('button')].find(
    (b) => !b.title && b.textContent === '+',
  )!;
  await act(async () => plus.click());
  await act(async () => words().at(-1)!.click());
  return onChange.mock.lastCall![0] as FormulaNode | null;
}

describe('a formula opened in the editor', () => {
  it.each([
    ['a - (b - c)', node('-', word('victories'), node('-', word('losses'), word('ties')))],
    ['a / (b / c)', node('/', word('victories'), node('/', word('losses'), word('ties')))],
    ['(a + b) * c', node('*', node('+', word('victories'), word('losses')), word('ties'))],
    ['(a max b) + c', node('+', node('max', word('victories'), word('losses')), word('ties'))],
    ['TF_v1 as a formula', tfV1AsFormula().formula.scoreFormula],
  ])('is the same one read back: %s', async (_what, formula) => {
    expect(await readBack(formula)).toEqual(formula);
  });

  it('says "at least" for the floor, and shows it as max( , ) in the preview', async () => {
    await readBack(tfV1AsFormula().formula.scoreFormula);
    expect(container.textContent).toContain('at least');
    expect(container.querySelector('code')!.textContent).toMatch(/ \/ max\(.+, 1\)$/);
  });
});
