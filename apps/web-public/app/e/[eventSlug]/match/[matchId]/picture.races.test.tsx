// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asked, LIVE, seen, SHARE, shared } from './picture-page.fixtures';
import {
  HITS,
  ROW,
  SUMMARY,
  board,
  button,
  click,
  hit,
  open,
  page,
  play,
  settle,
  wait,
  world,
} from './replay-page.fixtures';

/**
 * The picture of a bout that ended while its page was open, and changes while its file is made, or after: an old
 * picture is never behind a button that can be pressed.
 */
vi.mock(
  '../../../../../src/lib/picture/card-picture',
  async () => (await import('./picture-page.fixtures')).drawing,
);
type Push = (payload: unknown) => void;
const wire = vi.hoisted(() => ({
  status: null as ((status: string) => void) | null,
  matches: null as Push | null,
}));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: { table: string }, handler: Push) => {
      if (spec.table === 'matches') wire.matches = handler;
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));

const read = vi.fn(async (url: string) => ({
  ok: true,
  status: 200,
  json: async () => {
    if (url.endsWith('/m-1')) return world.row;
    if (url.endsWith('/summary')) return SUMMARY;
    return url.endsWith('/exchanges') ? structuredClone(world.exchanges) : [];
  },
}));
beforeEach(() => {
  read.mockClear();
  vi.stubGlobal('fetch', read);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const push = (over: object) => {
  world.row = { ...ROW, ...over };
  return act(async () => wire.matches?.({ new: world.row }));
};
/** The channel drops, and the page reads the bout at once. It came back before, if it was down. */
const poll = async () => {
  await act(async () => wire.status?.('SUBSCRIBED'));
  const before = read.mock.calls.length;
  await act(async () => wire.status?.('CHANNEL_ERROR'));
  await act(async () => vi.advanceTimersByTimeAsync(0));
  expect(read.mock.calls.length).toBeGreaterThan(before);
};
const readIt = (over: object) => {
  world.row = { ...ROW, ...over };
  return poll();
};
/** From the end on, the page still reads the bout. */
const openLiveThenEnd = async () => {
  await open(LIVE);
  await act(async () => wire.status?.('SUBSCRIBED'));
  expect(asked).toEqual([]);
  await push({});
  await settle();
};
/** The last hit was worth 2: 4–2, and no longer 3–2. */
const correct = async () => {
  world.exchanges = [...HITS.slice(0, 4), { ...HITS[4]!, scoreDelta: 2 }];
  world.row = { ...ROW, red_score: 4 };
  await poll();
};

describe('a poll that brings the same bout in new lists', () => {
  it('makes nothing again, and the button stays on', async () => {
    await openLiveThenEnd();
    await asked[0]!.comes();
    await poll();
    await wait(60_000);
    expect(seen(SHARE)!.disabled).toBe(false);
    expect(asked).toHaveLength(1);
  });
});

describe('a corrected bout', () => {
  it('puts the button off in the paint that brings the new score, and the press sends the new picture', async () => {
    await openLiveThenEnd();
    await asked[0]!.comes();
    /** At every change of the page: the score, and whether the button can be pressed. */
    const states = new Set<string>();
    const look = () => states.add(`${board()} ${seen(SHARE)?.disabled === false ? 'on' : 'off'}`);
    const watch = new MutationObserver(look);
    watch.observe(page(), {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    await correct();
    watch.disconnect();
    expect(states).toContain('4–2 off');
    expect(states).not.toContain('4–2 on');
    await asked[1]!.comes();
    await click(seen(SHARE)!);
    expect(shared.mock.calls).toEqual([[{ files: [asked[1]!.file] }]]);
    expect(asked[1]!.alt).toContain('4–2');
  });

  it('in the middle of the making: the old file comes late, before or after the new one, and is thrown away', async () => {
    await openLiveThenEnd();
    await correct();
    expect(asked.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    await asked[0]!.comes();
    expect(seen(SHARE)!.disabled).toBe(true);
    await asked[1]!.comes();
    await click(seen(SHARE)!);
    expect(shared.mock.calls).toEqual([[{ files: [asked[1]!.file] }]]);
  });

  it('ends a replay that stood still, and the keyboard goes from the way back to Play', async () => {
    await openLiveThenEnd();
    await play();
    await click(button('Pause')!);
    seen('Back to the result')!.focus();
    await correct();
    expect(seen('Back to the result')).toBeUndefined();
    expect(document.activeElement).toBe(button('Play'));
  });

  it('whose old picture could not be made has its button again', async () => {
    await openLiveThenEnd();
    await asked[0]!.comes({ failed: 'canvas' });
    expect(seen(SHARE)).toBeUndefined();
    await correct();
    await asked[1]!.comes();
    expect(seen(SHARE)!.disabled).toBe(false);
  });
});

describe.each([
  ['reopened', LIVE, push],
  // The channel never says it: only the read of a member of its club does, and the page reads when it polls.
  ['hidden', { hiddenFromPublic: true }, readIt],
])('a bout that is %s in the middle of the making', (_, over, comes) => {
  it('has no button, its file comes too late, and finished again it has the new one', async () => {
    await openLiveThenEnd();
    await comes(over);
    expect(button(SHARE)).toBeUndefined();
    expect(asked[0]!.signal.aborted).toBe(true);
    await asked[0]!.comes();
    expect(button(SHARE)).toBeUndefined();

    world.exchanges = [...HITS, hit(6, 'red')];
    world.row = { ...ROW, red_score: 4 };
    await poll();
    await settle();
    expect(seen(SHARE)!.disabled).toBe(true);
    expect(asked.at(-1)!.alt).toContain('4–2');
    await asked.at(-1)!.comes();
    expect(seen(SHARE)!.disabled).toBe(false);
  });
});

describe('the first picture', () => {
  /** The browser's own watch: the test says when the button comes on the screen. */
  class Watch {
    static all: Watch[] = [];
    on: Element | null = null;
    constructor(private readonly tell: (entries: { isIntersecting: boolean }[]) => void) {
      Watch.all.push(this);
    }
    observe(element: Element) {
      this.on = element;
    }
    disconnect() {
      this.on = null;
    }
    say(isIntersecting: boolean) {
      return act(async () => {
        if (this.on) this.tell([{ isIntersecting }]);
        await vi.advanceTimersByTimeAsync(0);
      });
    }
  }

  it('waits until the button is on the screen; the next one does not', async () => {
    Watch.all = [];
    vi.stubGlobal('IntersectionObserver', Watch);
    await openLiveThenEnd();
    const mine = Watch.all.find(({ on }) => on === button(SHARE))!;
    await mine.say(false);
    expect(asked).toEqual([]);
    await mine.say(true);
    expect(asked).toHaveLength(1);
    expect(mine.on).toBeNull();
    await asked[0]!.comes();
    await correct();
    expect(asked).toHaveLength(2);
  });
});
