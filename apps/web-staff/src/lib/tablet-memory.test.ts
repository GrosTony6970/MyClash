/**
 * What a tablet keeps between two screens and two tabs: the Event it signed into, and a drill that runs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DRILL = 'myclash.staff.offlineDrill.v1';
let stored: Map<string, string>;
let heard: Array<(event: { key: string | null }) => void>;

function tablet(localStorage: Partial<Storage>) {
  heard = [];
  const addEventListener = (kind: string, listener: (event: { key: string | null }) => void) => {
    if (kind === 'storage') heard.push(listener);
  };
  vi.stubGlobal('window', { localStorage, addEventListener, removeEventListener: () => undefined });
}

beforeEach(() => {
  vi.resetModules();
  stored = new Map();
  tablet({
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => void stored.set(key, value),
    removeItem: (key) => void stored.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('a drill started in another tab', () => {
  // The listener was told, and read the value this tab held before: the hits of this tab were sent.
  it('runs in this one, and ends with it', async () => {
    const drill = await import('../offline/drill');
    expect(drill.isDrillActive()).toBe(false);

    stored.set(DRILL, String(Date.now() + 60_000));
    for (const listener of heard) listener({ key: DRILL });
    expect(drill.isDrillActive()).toBe(true);

    stored.delete(DRILL);
    for (const listener of heard) listener({ key: DRILL });
    expect(drill.isDrillActive()).toBe(false);
  });
});

describe('the Event the tablet remembers', () => {
  it('is none, and no broken page, when the browser refuses its storage', async () => {
    const refuse = () => {
      throw new Error('denied');
    };
    tablet({ getItem: refuse, setItem: refuse });
    const { useRememberedEvent } = await import('./last-event');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const Shown = () => createElement('p', null, useRememberedEvent()?.name ?? 'none');
    expect(renderToStaticMarkup(createElement(Shown))).toBe('<p>none</p>');
    const { rememberEvent } = await import('./last-event');
    expect(() => rememberEvent({ id: 'e', slug: 's', name: 'n' })).not.toThrow();
  });

  it('is the one the server signed into, also when a code was typed', () => {
    const source = readFileSync(join(__dirname, '../../app/login/useStaffPinLogin.ts'), 'utf8');
    expect(source).toContain('const event = me.account?.events;');
    expect(source).not.toMatch(/if \(selected\) rememberEvent/);
  });
});
