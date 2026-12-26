// @vitest-environment jsdom
import { act, StrictMode, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArrivals, useLinger, useTick } from './hooks';
import { ENTER_MS, GLIDE_MS, LEAVE_MS, TICK_MS } from './lengths';

/**
 * The three hooks that keep a memory and a timer. The rules are in the pure modules and tested
 * there; here: the paint that carries a change, the timer that ends it, and a part that goes away
 * while it moves (no timer is left behind). StrictMode runs each effect twice, as `next dev` does.
 */
let root: Root;
let host: HTMLDivElement;
let lessMotion: boolean;
let queries: EventTarget;

/** The person changes the setting of their device while the page is open. */
const askForLessMotion = (wanted: boolean) =>
  act(() => {
    lessMotion = wanted;
    queries.dispatchEvent(new Event('change'));
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  lessMotion = false;
  queries = new EventTarget();
  // jsdom has no `matchMedia`.
  vi.stubGlobal('matchMedia', () => Object.assign(queries, { matches: lessMotion }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const show = (part: ReactNode) => act(() => root.render(<StrictMode>{part}</StrictMode>));
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function Numeral({ value, bout = 'bout-1' }: { value: number; bout?: string }) {
  const { direction, from, value: drawn } = useTick({ identity: bout, value, armed: true });
  return `${drawn} ${direction ?? 'still'} ${from ?? '-'}`;
}

function Rows({ ids, lengthMs }: { ids: string[]; lengthMs?: number }) {
  const fresh = useArrivals({ identity: 'bout-1', ids, armed: true }, lengthMs);
  return ids.map((id) => (fresh.has(id) ? `${id}*` : id)).join(' ');
}

interface Card {
  id: string;
}
const [a, b, c]: [Card, Card, Card] = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

function Cards({ items }: { items: Card[] }) {
  const shown = useLinger(items, (item) => item.id, true);
  return shown.map(({ item, leaving }) => (leaving ? `${item.id}-` : item.id)).join(' ');
}

describe('the first render', () => {
  it('is still, on the server too', () => {
    expect(renderToStaticMarkup(<Numeral value={3} />)).toBe('3 still -');
    expect(renderToStaticMarkup(<Rows ids={['a', 'b']} />)).toBe('a b');
    expect(renderToStaticMarkup(<Cards items={[a, b]} />)).toBe('a b');
    show(<Numeral value={3} />);
    expect(host.textContent).toBe('3 still -');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('useTick', () => {
  it('ticks with the paint of the new number, and is still again after its length', () => {
    show(<Numeral value={3} />);
    show(<Numeral value={4} />);
    expect(host.textContent).toBe('4 up 3');

    wait(TICK_MS - 1);
    expect(host.textContent).toBe('4 up 3');
    wait(1);
    expect(host.textContent).toBe('4 still -');
  });

  it('gives a second tick its whole length', () => {
    show(<Numeral value={3} />);
    show(<Numeral value={4} />);
    wait(TICK_MS - 40);
    show(<Numeral value={5} />);
    wait(TICK_MS - 1);
    expect(host.textContent).toBe('5 up 4');
    wait(1);
    expect(host.textContent).toBe('5 still -');
  });

  it('draws another bout still', () => {
    show(<Numeral value={5} />);
    show(<Numeral value={0} bout="bout-2" />);

    expect(host.textContent).toBe('0 still -');
  });
});

describe('useArrivals', () => {
  it('marks a new row for the length of the entrance', () => {
    show(<Rows ids={['a']} />);
    show(<Rows ids={['b', 'a']} />);
    expect(host.textContent).toBe('b* a');

    wait(ENTER_MS - 1);
    expect(host.textContent).toBe('b* a');
    wait(1);
    expect(host.textContent).toBe('b a');
  });

  it('takes a longer length', () => {
    show(<Rows ids={['a']} lengthMs={GLIDE_MS} />);
    show(<Rows ids={['b', 'a']} lengthMs={GLIDE_MS} />);

    wait(GLIDE_MS - 1);
    expect(host.textContent).toBe('b* a');
    wait(1);
    expect(host.textContent).toBe('b a');
  });
});

describe('useLinger', () => {
  it('keeps a card that left for the length of the exit, then drops it', () => {
    show(<Cards items={[a, b]} />);
    show(<Cards items={[a]} />);
    expect(host.textContent).toBe('a b-');

    wait(LEAVE_MS - 1);
    expect(host.textContent).toBe('a b-');
    wait(1);
    expect(host.textContent).toBe('a');
  });

  it('keeps a card that comes back while it leaves', () => {
    show(<Cards items={[a, b]} />);
    show(<Cards items={[a]} />);
    wait(LEAVE_MS - 40);
    show(<Cards items={[a, b]} />);
    wait(LEAVE_MS);

    expect(host.textContent).toBe('a b');
  });

  it('draws the same id twice once, with no loop', () => {
    show(<Cards items={[a, a, b]} />);
    show(<Cards items={[a, a, b, c, c]} />);

    expect(host.textContent).toBe('a b c');
  });

  it('holds its caller to the contract: items built at each render loop', () => {
    function Careless() {
      return useLinger([{ id: 'a' }], (item) => item.id, true).length;
    }

    act(() => root.render(<Careless />));
    expect(() => act(() => root.render(<Careless />))).toThrow(/Too many re-renders/);
  });
});

describe('useLinger, for a person who asked for less motion', () => {
  it('drops a card that left at the same paint', () => {
    askForLessMotion(true);
    show(<Cards items={[a, b]} />);
    show(<Cards items={[a]} />);

    expect(host.textContent).toBe('a');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drops a card that is leaving when the setting is switched on', () => {
    show(<Cards items={[a, b]} />);
    show(<Cards items={[a]} />);
    expect(host.textContent).toBe('a b-');
    askForLessMotion(true);

    expect(host.textContent).toBe('a');
  });

  it('brings no old card back when it is switched off, and the next one lingers', () => {
    show(<Cards items={[a, b, c]} />);
    askForLessMotion(true);
    show(<Cards items={[a, b]} />);
    askForLessMotion(false);
    expect(host.textContent).toBe('a b');

    show(<Cards items={[a]} />);
    expect(host.textContent).toBe('a b-');
  });
});

describe('a part that goes away while it moves', () => {
  it('leaves no timer behind', () => {
    const parts = (value: number, ids: string[], items: Card[]) => (
      <>
        <Numeral value={value} />
        <Rows ids={ids} />
        <Cards items={items} />
      </>
    );
    show(parts(3, ['a'], [a, b]));
    show(parts(4, ['b', 'a'], [a]));
    expect(vi.getTimerCount()).toBe(3);

    show(null);
    expect(vi.getTimerCount()).toBe(0);
  });
});
