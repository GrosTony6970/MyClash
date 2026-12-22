import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

/**
 * Finding F1, ruled "each message stays and rings". The organiser sends two "alert" messages ten
 * minutes apart. The phone's worker tagged each notification with its severity, so the second took
 * the first one's place, and with no `renotify` the phone stayed silent. A notification with no
 * tag is a notification of its own: each stays in the tray, and each rings.
 *
 * `public/sw.js` is a plain script with no module and no build, so it runs here in a context of
 * its own, as the staff app's worker tests run theirs.
 */
const SOURCE = readFileSync(join(__dirname, '..', '..', 'public', 'sw.js'), 'utf8');

interface Shown {
  title: string;
  options: { tag?: string; body: string; data: { url: string; severity: string } };
}

/** Runs the worker, delivers each payload as a push, and returns what it showed. */
async function deliver(...payloads: object[]): Promise<Shown[]> {
  const handlers = new Map<string, (event: unknown) => void>();
  const shown: Shown[] = [];
  const self = {
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
    registration: {
      // As a browser's tray does: a notification with the tag of one shown takes its place.
      showNotification: (title: string, options: Shown['options']) => {
        const same = shown.findIndex((s) => options.tag && s.options.tag === options.tag);
        if (same >= 0) shown.splice(same, 1);
        shown.push({ title, options });
        return Promise.resolve();
      },
    },
  };
  runInNewContext(SOURCE, { self });
  for (const payload of payloads) {
    const work: Promise<unknown>[] = [];
    handlers.get('push')!({
      data: { json: () => payload, text: () => JSON.stringify(payload) },
      waitUntil: (p: Promise<unknown>) => work.push(p),
    });
    await Promise.all(work);
  }
  return shown;
}

describe("the phone's worker", () => {
  it('shows two alert messages as two notifications, neither replacing the other', async () => {
    const shown = await deliver(
      { title: 'Ring 2 delayed', body: 'Twenty minutes late', url: '/e/open', severity: 'alert' },
      { title: 'Ring 2 moved', body: 'Now in hall B', url: '/e/open', severity: 'alert' },
    );
    expect(shown.map((s) => s.title)).toEqual(['Ring 2 delayed', 'Ring 2 moved']);
    expect(shown.every((s) => s.options.tag === undefined)).toBe(true);
  });

  it('keeps the address and the severity a click and the page read', async () => {
    const [shown] = await deliver({ title: 'T', body: 'B', url: '/e/open', severity: 'warning' });
    expect(shown?.options.data).toEqual({ url: '/e/open', severity: 'warning' });
  });
});
