import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { pisteHeadId, useAskedPiste } from './asked-piste';

function Board({ pistes }: { pistes: Array<{ id: string }> }) {
  useAskedPiste('b', pistes);
  return pistes.map(({ id }) => <div key={id} id={pisteHeadId(id)} />);
}

it('shows the piste asked for once it is drawn, and never pulls the organiser back to it', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const seen: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    seen.push(this.id);
  };
  const box = document.createElement('div');
  document.body.append(box);
  const root = createRoot(box);
  const draw = (...ids: string[]) =>
    act(() => root.render(<Board pistes={ids.map((id) => ({ id }))} />));
  draw();
  expect(seen).toEqual([]);
  draw('a', 'b');
  // A piste is added: the board draws its headings again.
  draw('a', 'b', 'c');
  expect(seen).toEqual(['piste-head-b']);
  act(() => root.unmount());
  box.remove();
});
