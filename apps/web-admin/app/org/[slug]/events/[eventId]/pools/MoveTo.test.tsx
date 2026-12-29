import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { MoveTo } from './MoveTo';

/** A seat moved without a drag (UX U29). */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const show = (pools: Array<{ id: string; name: string }>) => {
  const onMove = vi.fn();
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <MoveTo name="Ana" pools={pools} disabled={false} onMove={onMove} />
      </I18nProvider>,
    ),
  );
  return onMove;
};

describe('MoveTo', () => {
  it('names the Fighter, offers the other Pools, and moves to the one picked', () => {
    const onMove = show([
      { id: 'p2', name: 'Pool 2' },
      { id: 'p3', name: 'Pool 3' },
    ]);
    const open = container.querySelector('button')!;
    expect(open.getAttribute('aria-label')).toBe('Move Ana to another pool');
    act(() => open.click());
    // Opening moves nobody: a closed list did, on its first arrow key.
    expect(onMove).not.toHaveBeenCalled();
    const third = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Pool 3')!;
    act(() => third.click());
    expect(onMove.mock.calls).toEqual([['p3']]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('is not there when there is one Pool', () => {
    show([]);
    expect(container.querySelector('button')).toBeNull();
  });
});
