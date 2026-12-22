import * as React from 'react';

export interface ConnectorEdge {
  /** Source card slot id (parent). */
  from: string;
  /** Target card slot id (child / next round). */
  to: string;
  /** Style of the line. `bronze` renders dashed amber, else solid grey. */
  kind?: 'winner' | 'bronze';
}

export interface BracketConnectorsProps {
  /** All slot DOM elements keyed by slot id. */
  cardRefs: Map<string, HTMLDivElement | null>;
  /** Edges to draw. */
  edges: ConnectorEdge[];
  /** The container element that wraps every card; used to compute relative coords. */
  containerRef: React.RefObject<HTMLDivElement | null>;
}

interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/**
 * Absolutely-positioned SVG overlay that draws connector lines between
 * match cards. Re-measures on container resize and on each render — the
 * parent component is expected to re-render when the slot list changes.
 */
export function BracketConnectors({ cardRefs, edges, containerRef }: BracketConnectorsProps) {
  const [, force] = React.useReducer((x: number) => x + 1, 0);

  // Snapshot of the slot IDs that own a card in this bracket. Used
  // as a stable dep for the ResizeObserver effect so the observer
  // re-subscribes the moment a new card mounts (the cardRefs Map is
  // mutated in place and on its own wouldn't trigger a re-run).
  const slotIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const e of edges) {
      ids.add(e.from);
      ids.add(e.to);
    }
    return Array.from(ids).sort().join(',');
  }, [edges]);

  React.useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => force());
    observer.observe(container);
    for (const el of cardRefs.values()) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cardRefs, containerRef, slotIds]);

  // First-paint after mount: cardRefs are populated by the children's
  // callback refs during commit, but this component has already
  // computed its (empty) paths array using the still-empty Map.
  // Force one additional render on the next animation frame so the
  // paths are recomputed against the now-populated refs. Web-admin's
  // tree happened to re-render this subtree on its own initial state
  // updates; web-public's SSR-hydrated tree did not, so the bracket
  // shipped without lines until the user resized the window.
  React.useEffect(() => {
    const id = requestAnimationFrame(() => force());
    return () => cancelAnimationFrame(id);
  }, []);

  // Defensive second pass on the next macrotask. Catches the case
  // where the RAF above fires before every callback ref has
  // resolved — happens on lazy-mounting tab panels, nested
  // overflow-x-auto containers, and post-hydration scroll
  // restoration. Cheap no-op when the first pass already produced
  // paths; the recomputed map matches and React skips the update.
  React.useEffect(() => {
    const id = window.setTimeout(() => force(), 0);
    return () => window.clearTimeout(id);
  }, []);

  // Re-measure when the bracket becomes VISIBLE. The public tournament tabs
  // mount every panel up-front and hide the inactive ones with `display:none`
  // (the `hidden` attribute); a bracket mounted hidden measures a 0-size
  // container, and ResizeObserver doesn't reliably recover on un-hide. The
  // IntersectionObserver fires the moment the container is shown + on screen,
  // so the paths are recomputed against laid-out cards. No-op once drawn.
  React.useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) force();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, [containerRef]);

  const container = containerRef.current;
  if (!container) {
    return <svg className="pointer-events-none absolute inset-0" />;
  }
  const containerRect = container.getBoundingClientRect();

  const paths: Array<{ d: string; kind: 'winner' | 'bronze'; key: string }> = [];
  for (const edge of edges) {
    const fromEl = cardRefs.get(edge.from);
    const toEl = cardRefs.get(edge.to);
    if (!fromEl || !toEl) continue;
    const fromRect = relativeRect(fromEl.getBoundingClientRect(), containerRect);
    const toRect = relativeRect(toEl.getBoundingClientRect(), containerRect);
    paths.push({
      d: buildPath(fromRect, toRect),
      kind: edge.kind ?? 'winner',
      key: `${edge.from}->${edge.to}`,
    });
  }

  return (
    // The layer is as wide as the box that holds the columns, and on a phone the columns overflow
    // that box: a line past its right edge was clipped (finding G5). It draws past it instead. Each
    // line runs between two cards, inside the columns' extent, so no scroll width is added.
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      aria-hidden="true"
    >
      {paths.map((p) => (
        <path
          key={p.key}
          d={p.d}
          fill="none"
          // Winner lines in the muted ink at 2px, bronze dashed in the warning ink: theme tokens,
          // so a dark page draws them in its own inks (finding G10: raw hex made for a light page).
          className={p.kind === 'bronze' ? 'stroke-warning' : 'stroke-muted'}
          strokeWidth={2}
          strokeDasharray={p.kind === 'bronze' ? '3,3' : undefined}
        />
      ))}
    </svg>
  );
}

function relativeRect(r: DOMRect, base: DOMRect): Rect {
  return {
    left: r.left - base.left,
    top: r.top - base.top,
    right: r.right - base.left,
    bottom: r.bottom - base.top,
    width: r.width,
    height: r.height,
  };
}

function buildPath(from: Rect, to: Rect): string {
  const x1 = from.right;
  const y1 = from.top + from.height / 2;
  const x2 = to.left;
  const y2 = to.top + to.height / 2;
  const midX = x1 + (x2 - x1) / 2;
  const r = 6;
  const dirY = y2 >= y1 ? 1 : -1;

  if (Math.abs(y2 - y1) < 1) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }

  const elbow1Y = y1 + dirY * r;
  const elbow2Y = y2 - dirY * r;

  return [
    `M ${x1} ${y1}`,
    `L ${midX - r} ${y1}`,
    `Q ${midX} ${y1} ${midX} ${elbow1Y}`,
    `L ${midX} ${elbow2Y}`,
    `Q ${midX} ${y2} ${midX + r} ${y2}`,
    `L ${x2} ${y2}`,
  ].join(' ');
}
