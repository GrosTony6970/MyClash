import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChoiceCards, type ChoiceCard } from './ChoiceCards';

/**
 * Choice cards (DESIGN.md, Components): one radio group drawn as cards. A pick reports its value;
 * a card that cannot be picked stays shown, closed, and its reason is read with it.
 */
type Way = 'relay' | 'survivor' | 'duels';
const OPTIONS: ReadonlyArray<ChoiceCard<Way>> = [
  { value: 'relay', title: 'Relay', description: 'Fighters take turns.' },
  { value: 'survivor', title: 'Survivor', description: 'Stay on until you lose.' },
  {
    value: 'duels',
    title: 'Series of duels',
    description: 'One duel per seat.',
    disabledWhy: 'Set best-of to 1 first.',
  },
];

let root: Root;
let container: HTMLDivElement;
let picks: Way[];

function Group() {
  const [value, setValue] = useState<Way>('relay');
  return (
    <ChoiceCards
      legend="How a team bout runs"
      value={value}
      options={OPTIONS}
      onChange={(next) => {
        picks.push(next);
        setValue(next);
      }}
    />
  );
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  picks = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<Group />));
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const radio = (value: Way) =>
  container.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
const describedBy = (input: HTMLInputElement) =>
  document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent;

describe('ChoiceCards', () => {
  it('is one named radio group, the value checked', () => {
    expect(container.querySelector('legend')?.textContent).toBe('How a team bout runs');
    const names = new Set(OPTIONS.map((o) => radio(o.value).name));
    expect(names.size).toBe(1);
    expect(OPTIONS.map((o) => radio(o.value).checked)).toEqual([true, false, false]);
  });

  it('reports a pick, and checks it', async () => {
    await act(async () => radio('survivor').click());
    expect(picks).toEqual(['survivor']);
    expect(radio('survivor').checked).toBe(true);
  });

  it('keeps a card it cannot take shown and closed, its reason read with it', async () => {
    expect(radio('duels').disabled).toBe(true);
    expect(describedBy(radio('duels'))).toBe('One duel per seat.Set best-of to 1 first.');
    await act(async () => radio('duels').click());
    expect(picks).toEqual([]);
  });

  it('dims a closed card, but never its reason: the warning keeps its contrast', () => {
    const reason = [...container.querySelectorAll('span')].find(
      (span) => span.textContent === 'Set best-of to 1 first.',
    )!;
    const dimmed = (node: Element | null): boolean =>
      node !== null && (node.classList.contains('opacity-60') || dimmed(node.parentElement));
    expect(dimmed(reason)).toBe(false);
    expect(dimmed(radio('duels'))).toBe(true);
    expect(dimmed(radio('relay'))).toBe(false);
  });
});
