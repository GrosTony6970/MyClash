import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduleChangeAnswer, ScheduleChangeSummary } from '@myclash/types';
import { useScheduleUndo, type ScheduleUndo } from './useScheduleUndo';

/**
 * The board's side of Undo (rulings 1860 to 1863), against a small server with a list: which change each
 * press names, and when it is sent. What the server does with it is the API's to test.
 */
const change = (id: string, over: Partial<ScheduleChangeSummary> = {}): ScheduleChangeSummary => ({
  id,
  kind: 'place',
  boutIds: ['m-1'],
  bouts: 'moved',
  bars: [],
  goesTo: { dayIndexes: [1], starts: [] },
  ...over,
});
const LUNCH_GONE = change('lunch', { kind: 'delete_bar', boutIds: [], bouts: null });

/** The server's two lists, the last change at the end, and the presses it got. */
let done: ScheduleChangeSummary[];
let undone: ScheduleChangeSummary[];
let presses: string[];
let answer: ScheduleChangeAnswer;
let listStatus: number;
let listSlow: Promise<void> | null;
const onMoved = vi.fn();
let history: ScheduleUndo;
let root: Root;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const server = vi.fn(async (input: RequestInfo | URL) => {
  const [, id, button] = /\/changes(?:\/([^/]+)\/(undo|redo))?$/.exec(String(input))!;
  if (!id) await listSlow;
  if (!id) return json({ undo: done.at(-1) ?? null, redo: undone.at(-1) ?? null }, listStatus);
  presses.push(`${button} ${id}`);
  const [from, to] = button === 'undo' ? [done, undone] : [undone, done];
  to.push(
    ...from.splice(
      from.findIndex((one) => one.id === id),
      1,
    ),
  );
  return json(answer);
});

/** The board's `commit`, as `useScheduleWrites` has it: it tells the history of each write. */
async function commit(run: () => Promise<unknown>): Promise<boolean> {
  const ended = history.started();
  try {
    await run();
    ended(true);
    return true;
  } catch {
    ended(false);
    return false;
  }
}

function Harness({ readOnly }: { readOnly: boolean }) {
  const latest = useScheduleUndo({ apiUrl: '', eventId: 'e-1', readOnly, commit, onMoved });
  useEffect(() => {
    history = latest;
  });
  return null;
}
const settled = () => act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
const mount = async (readOnly = false) => {
  await act(async () => root.render(<Harness readOnly={readOnly} />));
  await settled();
};

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  [done, undone, presses] = [[], [], []];
  answer = { answer: 'done', kept: [] };
  listStatus = 200;
  listSlow = null;
  onMoved.mockClear();
  vi.stubGlobal('fetch', server);
  root = createRoot(document.createElement('div'));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

/** One write of the board that the server records as `made`. */
const write = (made: ScheduleChangeSummary) => commit(async () => void done.push(made));

describe('the two buttons', () => {
  it('have the changes of a page opened again', async () => {
    done.push(LUNCH_GONE);
    undone.push(change('c-2'));
    await mount();
    expect([history.changes.undo?.id, history.changes.redo?.id]).toEqual(['lunch', 'c-2']);
    // Opening a page removes nothing: no message.
    expect(history.message).toBeNull();
  });

  it('send the id of the last change, then show the board where it went', async () => {
    done.push(change('c-1'), change('c-2'));
    await mount();
    await act(async () => history.press('undo'));
    await settled();
    expect(presses).toEqual(['undo c-2']);
    expect(onMoved.mock.calls).toEqual([[{ dayIndexes: [1], starts: [] }]]);
    expect([history.changes.undo?.id, history.changes.redo?.id]).toEqual(['c-1', 'c-2']);
    await act(async () => history.press('redo'));
    await settled();
    expect(presses).toEqual(['undo c-2', 'redo c-2']);
  });

  it('do nothing with nothing to undo', async () => {
    await mount();
    await act(async () => history.press('undo'));
    await settled();
    expect(presses).toEqual([]);
  });

  it('are off on an archived Event', async () => {
    done.push(change('c-1'));
    await mount(true);
    await act(async () => history.press('undo'));
    await settled();
    expect(presses).toEqual([]);
    expect(history.changes).toEqual({ undo: null, redo: null });
  });

  it('say nothing of a list not read on an archived Event: there is no Undo to miss', async () => {
    listStatus = 500;
    await mount(true);
    expect(history.message).toBeNull();
  });

  it('are off, and say so, when the list could not be read', async () => {
    listStatus = 500;
    done.push(change('c-1'));
    await mount();
    expect(history.changes.undo).toBeNull();
    expect(history.message).toEqual({ kind: 'unread' });
  });
});

describe('Ctrl+Z while a write is still out', () => {
  it('waits for it, and undoes that one, never the change before it', async () => {
    done.push(change('before'));
    await mount();
    let land = () => {};
    const out = commit(async () => {
      await new Promise<void>((resolve) => (land = resolve));
      done.push(change('mine'));
    });
    await act(async () => history.press('undo'));
    await settled();
    expect(presses).toEqual([]);
    land();
    await act(async () => void (await out));
    await settled();
    expect(presses).toEqual(['undo mine']);
  });

  // Another piste and another start: two requests of one gesture, with a read of the board between them.
  it('waits for the whole gesture, not for the first of its requests', async () => {
    done.push(change('before'));
    await mount();
    const ended = history.started();
    await act(async () => void (await write(change('first half'))));
    await act(async () => history.press('undo'));
    await settled();
    expect(presses).toEqual([]);
    done.splice(-1, 1, change('whole'));
    await act(async () => ended(true));
    await settled();
    expect(presses).toEqual(['undo whole']);
  });

  it('waits for the list too, which is read after the answer', async () => {
    done.push(change('before'));
    await mount();
    let show = () => {};
    listSlow = new Promise<void>((resolve) => (show = resolve));
    await act(async () => void (await write(change('mine'))));
    await act(async () => history.press('undo'));
    await settled();
    expect(presses).toEqual([]);
    show();
    await settled();
    await settled();
    expect(presses).toEqual(['undo mine']);
  });

  it('goes with the write when that one is refused', async () => {
    done.push(change('before'));
    await mount();
    let refuse = () => {};
    const out = commit(() => new Promise((_, reject) => (refuse = () => reject(new Error('no')))));
    await act(async () => history.press('undo'));
    refuse();
    await act(async () => void (await out));
    await settled();
    expect(presses).toEqual([]);
  });

  // Kept, a press that is left would undo by itself the Pool she places a minute later.
  it('pressed more often than there are changes, leaves the next changes alone', async () => {
    done.push(change('c-1'));
    await mount();
    await act(async () => {
      for (let i = 0; i < 4; i++) history.press('undo');
    });
    await settled();
    await settled();
    expect(presses).toEqual(['undo c-1']);
    await act(async () => void (await write(change('later'))));
    await settled();
    await act(async () => void (await write(change('and later'))));
    await settled();
    expect(presses).toEqual(['undo c-1']);
    expect(history.changes.undo?.id).toBe('and later');
  });

  it('is dropped with a board that is drawn again', async () => {
    done.push(change('before'));
    await mount();
    let land = () => {};
    const out = commit(() => new Promise<void>((resolve) => (land = resolve)));
    await act(async () => history.press('undo'));
    await act(async () => root.unmount());
    land();
    await out;
    await settled();
    expect(presses).toEqual([]);
    root = createRoot(document.createElement('div'));
  });

  it('pressed three times quickly, goes back three changes, one after the other', async () => {
    done.push(change('c-1'), change('c-2'), change('c-3'));
    await mount();
    await act(async () => {
      history.press('undo');
      history.press('undo');
      history.press('undo');
    });
    await settled();
    await settled();
    await settled();
    expect(presses).toEqual(['undo c-3', 'undo c-2', 'undo c-1']);
  });
});

describe('the message at the bottom', () => {
  it('offers to undo a removal, and its button undoes what it names', async () => {
    await mount();
    await act(async () => void (await write(LUNCH_GONE)));
    await settled();
    expect(history.message).toEqual({ kind: 'removed', change: LUNCH_GONE });
    await act(async () => void (await write(change('later'))));
    await settled();
    await act(async () => history.pressMessage());
    await settled();
    expect(presses).toEqual(['undo lunch']);
  });

  it('is not shown for a bout that was moved: the board shows it', async () => {
    await mount();
    await act(async () => void (await write(change('c-1'))));
    await settled();
    expect(history.message).toBeNull();
  });

  it('is shown for bouts taken off, and not again when Undo goes back to them', async () => {
    await mount();
    await act(async () => void (await write(change('off', { bouts: 'taken_off' }))));
    await settled();
    expect(history.message?.kind).toBe('removed');
    await act(async () => void (await write(change('c-2'))));
    await settled();
    await act(async () => history.press('undo'));
    await settled();
    expect(history.changes.undo?.id).toBe('off');
    expect(history.message).toBeNull();
  });

  it.each<ScheduleChangeAnswer>([
    { answer: 'done', kept: ['m-1'] },
    { answer: 'changed', bars: [], bouts: ['m-1'] },
    { answer: 'gone' },
    { answer: 'none' },
  ])('says when the button did not do all it says: $answer', async (said) => {
    done.push(change('c-1'));
    await mount();
    answer = said;
    await act(async () => history.press('undo'));
    await settled();
    expect(history.message).toEqual({ kind: 'answer', change: change('c-1'), answer: said });
    // The board reads itself again in each case: somebody else changed it, or some of it moved.
    expect(onMoved).toHaveBeenCalledOnce();
  });
});
