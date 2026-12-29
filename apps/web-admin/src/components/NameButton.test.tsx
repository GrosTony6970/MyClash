import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NameButton } from '@myclash/ui';

/** `packages/ui` has no DOM in its tests: its component is tested here. */
let root: Root;
let host: HTMLDivElement;
const NAME = 'Longsword';
const edit = vi.fn();
const card = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  edit.mockReset();
  card.mockReset();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const draw = (node: ReactNode) => act(() => root.render(node));

describe('NameButton', () => {
  it('does what Edit does', () => {
    draw(<NameButton onClick={edit}>{NAME}</NameButton>);
    act(() => host.querySelector('button')!.click());
    expect(edit).toHaveBeenCalledTimes(1);
  });

  it('is plain text where Edit is off: an archived Event', () => {
    draw(
      <NameButton onClick={edit} disabled>
        {NAME}
      </NameButton>,
    );
    expect(host.querySelector('button, [role="button"]')).toBeNull();
    act(() => host.querySelector('span')!.click());
    expect(edit).not.toHaveBeenCalled();
  });

  it('in a dragged card: no <button>, and neither the mouse nor the keys reach the card', () => {
    draw(
      // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- the card around the name
      <div draggable onClick={card}>
        <NameButton inDragged onClick={edit}>
          {NAME}
        </NameButton>
      </div>,
    );
    expect(host.querySelector('button')).toBeNull();
    const name = host.querySelector<HTMLElement>('[role="button"]')!;
    act(() => name.click());
    for (const key of ['Enter', ' ', 'x'])
      act(() => void name.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    expect(edit).toHaveBeenCalledTimes(3);
    expect(card).not.toHaveBeenCalled();
  });
});
