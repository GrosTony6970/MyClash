import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ORIGIN,
  online,
  publicWorker,
  wholePage,
  type PublicWorker,
} from './public-worker.fixtures';

/**
 * A tap inside the app on wifi that hangs (ruling 1762). Next asks for the page's data, with no limit of its
 * own, and loads the address as a page when that request fails.
 */
const HOME = '/e/fal/home';
let worker: PublicWorker;
beforeEach(async () => {
  worker = publicWorker();
  online(worker);
  worker.network.set(HOME, wholePage('the home'));
  await worker.install();
  await (await worker.ask(HOME)!).text();
  await worker.settled();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const RSC = { rsc: '1' };
const DATA = `${HOME}?_rsc=1x2y`;
const tap = (
  path = DATA,
  { from = '/e/fal/tournaments', headers = RSC as Record<string, string> } = {},
) => worker.ask(path, { mode: 'cors', headers, referrer: ORIGIN + from });
/** What came of a request, without waiting for it: '' while nothing did. */
function follow(answer: Promise<Response> | undefined) {
  const seen = { came: '' };
  void answer!.then(
    async (response) => (seen.came = response.type === 'error' ? 'failed' : await response.text()),
    () => (seen.came = 'failed'),
  );
  return seen;
}
/** Headers at once, a body that ends when the test says so. */
function stalled(path: string) {
  let end: (rest: string) => void = () => undefined;
  const body = new ReadableStream({
    start(controller) {
      const write = (text: string) => controller.enqueue(new TextEncoder().encode(text));
      write('first,');
      end = (rest) => {
        write(rest);
        controller.close();
      };
    },
  });
  worker.network.set(
    path,
    () => new Response(body, { headers: { 'content-type': 'text/x-component' } }),
  );
  return (rest: string) => end(rest);
}

describe('a tap on a page the phone holds', () => {
  it('fails after 5 seconds when its answer has not all come, and the load that follows gives the copy at once', async () => {
    stalled(DATA);
    const seen = follow(tap());
    await vi.advanceTimersByTimeAsync(4_999);
    expect(seen.came).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(seen.came).toBe('failed');

    worker.network.set(HOME, () => new Promise<Response>(() => undefined));
    const load = follow(worker.ask(HOME));
    await vi.advanceTimersByTimeAsync(0);
    expect(load.came).toContain('data-kept-at');
    // One time only: the next load waits its 5 seconds.
    const next = follow(worker.ask(HOME));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(next.came).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(next.came).toContain('data-kept-at');
  });

  describe('from which he turned away meanwhile: a failure would load its page over the one he is on', () => {
    const TEAM = '/e/fal/t/l/team/lyon';
    const goesOn = async (seen: { came: string }) => {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(seen.came).toBe('');
    };
    beforeEach(async () => {
      worker.network.set(TEAM, wholePage('the team'));
      worker.network.set('/?tab=leagues', wholePage('the leagues'));
      vi.useRealTimers();
      for (const path of [TEAM, '/?tab=leagues']) {
        await (await worker.ask(path)!).text();
        await worker.settled();
      }
      vi.useFakeTimers();
    });

    it('its address was on screen, and he went Back', async () => {
      const end = stalled(DATA);
      const seen = follow(tap());
      await worker.tell({ type: 'here', path: HOME });
      await vi.advanceTimersByTimeAsync(1_500);
      await worker.tell({ type: 'here', path: '/e/fal/tournaments' });
      await goesOn(seen);
      end('last');
      await vi.advanceTimersByTimeAsync(0);
      expect(seen.came).toBe('first,last');
    });

    it('its address never was, and he went Back from the page he was on', async () => {
      stalled(`${TEAM}?_rsc=1`);
      const seen = follow(tap(`${TEAM}?_rsc=1`, { from: '/e/fal/t/l' }));
      await vi.advanceTimersByTimeAsync(1_000);
      await worker.tell({ type: 'here', path: HOME });
      await goesOn(seen);
    });

    it('he tapped on another page, or on another tab of the list of Events', async () => {
      stalled('/?tab=leagues&_rsc=1');
      stalled('/?tab=fighters&_rsc=1');
      const seen = follow(tap('/?tab=leagues&_rsc=1', { from: '/' }));
      await vi.advanceTimersByTimeAsync(1_000);
      follow(tap('/?tab=fighters&_rsc=1', { from: '/' }));
      await goesOn(seen);
    });

    it('but not once he is there again, nor for a second tap on the same link', async () => {
      stalled(DATA);
      const seen = follow(tap());
      await worker.tell({ type: 'here', path: '/e/fal/tournaments' });
      await worker.tell({ type: 'here', path: HOME });
      stalled(DATA);
      const again = follow(tap());
      await vi.advanceTimersByTimeAsync(5_000);
      expect([seen.came, again.came]).toEqual(['failed', 'failed']);
    });

    it('and another browser tab says nothing of this one', async () => {
      stalled(DATA);
      const seen = follow(tap());
      await worker.tell({ type: 'here', path: '/e/fal/tournaments' }, 'tab-2');
      follow(worker.ask(`${TEAM}?_rsc=1`, { mode: 'cors', headers: RSC, tab: 'tab-2' }));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(seen.came).toBe('failed');
    });

    it('a tap on an Event`s own address is wanted on its home', async () => {
      stalled('/e/fal?_rsc=1');
      const seen = follow(tap('/e/fal?_rsc=1', { from: '/fighters/anna' }));
      await worker.tell({ type: 'here', path: '/e/fal' });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(seen.came).toBe('failed');
    });

    it('a tap on a tab of the list of Events is wanted on that page: a page does not tell its tab', async () => {
      stalled('/?tab=leagues&_rsc=1');
      const seen = follow(tap('/?tab=leagues&_rsc=1', { from: '/fighters' }));
      await worker.tell({ type: 'here', path: '/' });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(seen.came).toBe('failed');
    });

    it('a page told before any tap is no fault', async () => {
      await expect(worker.tell({ type: 'here', path: HOME })).resolves.toBeUndefined();
    });
  });

  it('given up, with no load at once after it: a Retry on a network that is back waits for its page', async () => {
    stalled(DATA);
    follow(tap());
    await vi.advanceTimersByTimeAsync(7_000);
    let come: (answer: Response) => void = () => undefined;
    worker.network.set(HOME, () => new Promise<Response>((done) => (come = done)));
    const retry = follow(worker.ask(HOME));
    await vi.advanceTimersByTimeAsync(300);
    expect(retry.came).toBe('');
    come(wholePage('the home of now')());
    await vi.advanceTimersByTimeAsync(0);
    expect(retry.came).toContain('the home of now');
  });

  it('on an Event`s own address counts for its home, and so does the load after it', async () => {
    stalled('/e/fal?_rsc=1');
    const seen = follow(tap('/e/fal?_rsc=1', { from: '/fighters/anna' }));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(seen.came).toBe('failed');
    expect((await worker.ask('/e/fal')!).headers.get('location')).toBe(ORIGIN + HOME);
    worker.network.set(HOME, () => new Promise<Response>(() => undefined));
    const load = follow(worker.ask(HOME));
    await vi.advanceTimersByTimeAsync(0);
    expect(load.came).toContain('data-kept-at');
  });

  it('passes as it came when it is whole in time', async () => {
    const end = stalled(DATA);
    const seen = follow(tap());
    await vi.advanceTimersByTimeAsync(4_900);
    end('last');
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.came).toBe('first,last');
  });

  it('fails at once with no network, as the browser`s own request would', async () => {
    worker.network.clear();
    const seen = follow(tap());
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.came).toBe('failed');
  });

  it('has no limit when the phone holds no copy: nothing better to show', async () => {
    const path = '/e/fal/tournaments?_rsc=1';
    const end = stalled(path);
    const seen = follow(tap(path, { from: HOME }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(seen.came).toBe('');
    end('last');
    await vi.advanceTimersByTimeAsync(0);
    expect(seen.came).toBe('first,last');
  });
});

describe('what is no tap is left to the browser', () => {
  it.each<[string, string, { from?: string; headers?: Record<string, string> }]>([
    ['a page read ahead', DATA, { headers: { ...RSC, 'next-router-prefetch': '1' } }],
    ['the page on screen drawn again', DATA, { from: HOME }],
    ['the same page, reached with another query', DATA, { from: `${HOME}?utm=mail` }],
    ['a page that is not on the list', '/e/fal/live?_rsc=1', {}],
    ['any other request to a kept address', HOME, { headers: {} }],
  ])('%s', (_what, path, how) => {
    expect(tap(path, how)).toBeUndefined();
  });

  it('but from one tab of the list of Events to the other is one', () => {
    worker.network.set('/?tab=leagues&_rsc=1', () => new Response('x'));
    expect(tap('/?tab=leagues&_rsc=1', { from: '/' })).toBeDefined();
  });

  it('a browser that sends no referrer: a tap', () => {
    worker.network.set(DATA, () => new Response('x'));
    expect(worker.ask(DATA, { mode: 'cors', headers: RSC })).toBeDefined();
  });
});
