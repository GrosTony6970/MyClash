import { glideMoves, type GlideInput, type Point } from './glide';
import { GLIDE_MS } from './lengths';
import { wantsLessMotion } from './less-motion';

/** The page's half of the glide: reads the places, stops and plays the movements. No React. */

/** What one paint leaves for the next one. */
export interface GlidePaint {
  order: readonly string[];
  armed: boolean;
  places: ReadonlyMap<string, Point>;
}

export const NO_PAINT: GlidePaint = { order: [], armed: false, places: new Map() };

/** The last glide of each child. */
const glides = new WeakMap<Element, Animation>();

function childrenOf(container: HTMLElement | null): Map<string, HTMLElement> {
  const children = container?.querySelectorAll<HTMLElement>('[data-glide-id]') ?? [];
  return new Map([...children].map((child) => [child.dataset.glideId ?? '', child]));
}

/**
 * A child's layout place in the container: a running glide does not count in it. An offset counts
 * from the nearest positioned ancestor. Where that one is outside the container, both share it, and
 * the container's own offset comes off: what grows above a list is no move of its rows.
 */
function placeOf(container: HTMLElement, child: HTMLElement): Point {
  const outside = child.offsetParent === container.offsetParent;
  return {
    x: child.offsetLeft - (outside ? container.offsetLeft : 0),
    y: child.offsetTop - (outside ? container.offsetTop : 0),
  };
}

/**
 * In a box that is not displayed (the panel of a closed tab) every child reads 0,0, so there are no
 * places to record, and the first change after the box is shown again is drawn still.
 */
function placesOf(container: HTMLElement | null, children: ReadonlyMap<string, HTMLElement>) {
  if (!container || container.getClientRects().length === 0) return new Map<string, Point>();
  return new Map([...children].map(([id, child]) => [id, placeOf(container, child)]));
}

/** Stops the glides that still run, and says how far each child was from its place. */
function stopGlides(children: ReadonlyMap<string, HTMLElement>): Map<string, Point> {
  const running = [...children].filter(([, child]) => glides.get(child)?.playState === 'running');
  const inFlight = new Map(
    running.map(([id, child]) => {
      const { m41, m42 } = new DOMMatrixReadOnly(getComputedStyle(child).transform);
      return [id, { x: m41, y: m42 }];
    }),
  );
  for (const [, child] of running) glides.get(child)?.cancel();
  return inFlight;
}

function play(child: HTMLElement | undefined, { x, y }: Point) {
  if (typeof child?.animate !== 'function') return;
  const start = { transform: `translate(${x}px, ${y}px)` };
  glides.set(
    child,
    child.animate([start, { transform: 'none' }], { duration: GLIDE_MS, easing: 'ease-out' }),
  );
}

/** Asked at each change: a person can switch "less motion" on while the page is open. */
const mayMove = () => !document.hidden && !wantsLessMotion();

/**
 * Called after each commit. Only a new order moves something; any other commit (a line that wraps,
 * a row above) records the places and leaves a running glide alone.
 */
export function paintGlide(
  container: HTMLElement | null,
  last: GlidePaint,
  order: readonly string[],
  { armed, onSetChange }: Pick<GlideInput, 'armed' | 'onSetChange'>,
): GlidePaint {
  const children = childrenOf(container);
  const places = placesOf(container, children);
  const sameOrder =
    order.length === last.order.length && order.every((id, at) => id === last.order[at]);
  if (!sameOrder) {
    const inFlight = stopGlides(children);
    if (mayMove()) {
      const wasArmed = last.armed;
      const change = { armed, wasArmed, before: last.places, after: places, inFlight, onSetChange };
      glideMoves(change).forEach((move, id) => play(children.get(id), move));
    }
  }
  return { order, armed, places };
}
