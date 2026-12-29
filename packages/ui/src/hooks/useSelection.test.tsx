// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useSelection, type UseSelectionResult } from './useSelection';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('ticking all the rows on screen keeps the tick of a row a filter hides', () => {
  let selection!: UseSelectionResult;
  function Probe() {
    selection = useSelection();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Probe />));
  const ticked = () => [...selection.selected].sort();

  act(() => selection.toggle('hidden'));
  act(() => selection.toggleAll(['a', 'b']));
  expect(ticked()).toEqual(['a', 'b', 'hidden']);
  act(() => selection.toggle('b'));
  act(() => selection.toggleAll(['a', 'b']));
  expect(ticked()).toEqual(['a', 'b', 'hidden']);
  act(() => selection.toggleAll(['a', 'b']));
  expect(ticked()).toEqual(['hidden']);
  act(() => selection.clear());
  expect(ticked()).toEqual([]);
  act(() => root.unmount());
});
