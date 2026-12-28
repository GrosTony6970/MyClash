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
    const onMove = show([{ id: 'p2', name: 'Pool 2' }]);
    const select = container.querySelector('select')!;
    expect(select.getAttribute('aria-label')).toBe('Move Ana to another pool');
    select.value = 'p2';
    act(() => void select.dispatchEvent(new Event('change', { bubbles: true })));
    expect(onMove).toHaveBeenCalledWith('p2');
  });

  it('is not there when there is one Pool', () => {
    show([]);
    expect(container.querySelector('select')).toBeNull();
  });
});
