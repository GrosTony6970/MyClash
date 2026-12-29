/**
 * An Event page whose list could not be read (review of 2026-12-25). It said "there is none": no
 * participants, no Tournaments, no bracket yet, 0 exchanges, and offered to make what may well
 * exist. So each screen of the two test files opens on a failed read: it says the failure, never `lies`, and keeps the
 * buttons of `closed` shut. Then Retry brings the true list.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FAILED_READ, openEventPage, type OpenedPage } from './archived-page.fixtures';

export interface Screen {
  name: string;
  page: ReactNode;
  /** The read that fails, and its true answer. */
  read: string;
  answer: unknown;
  others?: Record<string, unknown>;
  /** The answer that holds nothing, when the page has words for it: then it says `lies[0]`. */
  empty?: unknown;
  /** The tab of the page, as its address holds it. */
  hash?: string;
  /** The buttons to press before the list shows. */
  opens?: string[];
  /** What the failed page may not say. */
  lies: string[];
  /** The buttons that would act on "there is none": absent, or shut. */
  closed?: string[];
  /** What the page says once the list is read. */
  truth: string;
}

export const EV = '/api/v1/events/ev1';
export const T1 = '/api/v1/tournaments/t1';
export const EVENT = { id: 'ev1', name: 'Open', status: 'published', start_date: '2027-01-09' };
export const LONGSWORD = { id: 't1', slug: 'longsword', name: 'Longsword', status: 'draft' };
export const LIST = { [`${EV}/tournaments`]: [LONGSWORD] };

let opened: OpenedPage | null = null;
afterEach(() => {
  opened?.unmount();
  opened = null;
});

const text = () => document.body.textContent!;
const buttons = (label: string) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label);
async function press(button: HTMLButtonElement | undefined) {
  await act(async () => button!.click());
  await opened!.settle();
}
async function open({ page, others, hash, opens = [] }: Screen, reads: Record<string, unknown>) {
  window.location.hash = hash ?? '';
  opened = await openEventPage(page, { ...others, ...reads });
  for (const label of opens) {
    await press(
      [...document.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label)),
    );
  }
}

/** The cases of each screen. The test file owns its `vi.mock` calls, as `archived-page.fixtures` says. */
export function describeUnread(screens: Screen[]) {
  describe.each(screens)('$name, not read', (screen) => {
    const { read, answer, lies, closed = [], truth } = screen;

    it('says so, and never that there is none', async () => {
      await open(screen, { [read]: FAILED_READ });
      expect(document.querySelector('[role="alert"]')).not.toBeNull();
      expect(lies.filter((lie) => text().includes(lie))).toEqual([]);
      expect(text()).not.toContain(truth);
      expect(closed.flatMap(buttons).filter((button) => !button.disabled)).toEqual([]);
    });

    it('shows the list once Retry reads it', async () => {
      let down = true;
      await open(screen, { [read]: () => (down ? FAILED_READ : answer) });
      down = false;
      await press(buttons('Retry')[0]);
      expect(text()).toContain(truth);
      expect(buttons('Retry')).toEqual([]);
    });
  });

  // The words above are the page's own: a sentence that changed would leave the first case blind.
  describe.each(screens.filter((screen) => 'empty' in screen))('$name, read', (screen) => {
    it('says that there is none when there is none', async () => {
      await open(screen, { [screen.read]: screen.empty });
      expect(text()).toContain(screen.lies[0]);
      expect(buttons('Retry')).toEqual([]);
    });
  });
}
