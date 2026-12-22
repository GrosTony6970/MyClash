// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BracketConnectors } from './BracketConnectors';

/**
 * A spectator opens a 16-entrant bracket on a phone and scrolls right: round 1 had lines, later
 * rounds had none (finding G5). The line layer is as wide as the box that holds the columns, and
 * on a phone the columns overflow that box; an SVG clips what it draws past its own edge. The
 * layer now draws past it, and the scrolling parent clips it where the bracket ends. (Sizing the
 * box to its columns instead put a 2 px scrollbar on a 1440 px screen.)
 *
 * The lines were raw hex made for a light page (finding G10); they now take the theme's tokens.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const container = document.createElement('div');
  document.body.append(container);
  const card = (id: string) => {
    const el = document.createElement('div');
    el.id = id;
    container.append(el);
    return el;
  };
  const cardRefs = new Map([
    ['a', card('a')],
    ['f', card('f')],
    ['bronze', card('bronze')],
  ]);
  host = document.createElement('div');
  container.append(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      <BracketConnectors
        cardRefs={cardRefs}
        containerRef={{ current: container }}
        edges={[
          { from: 'a', to: 'f' },
          { from: 'a', to: 'bronze', kind: 'bronze' },
        ]}
      />,
    ),
  );
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('the bracket lines', () => {
  it('draw past the edge of their layer, so a column scrolled to keeps its lines', () => {
    const svg = host.querySelector('svg')!;
    expect(svg.classList.contains('overflow-visible')).toBe(true);
  });

  it('draw a winner line in the muted ink and a bronze line in the warning ink, no raw colour', () => {
    const paths = [...host.querySelectorAll('path')];
    expect(paths.map((p) => p.getAttribute('class'))).toEqual(['stroke-muted', 'stroke-warning']);
    expect(paths.every((p) => !p.hasAttribute('stroke'))).toBe(true);
  });
});
