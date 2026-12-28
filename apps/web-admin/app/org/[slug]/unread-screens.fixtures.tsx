/**
 * Screens that said "there is none" over a read that failed (review of 2026-12-25): the pages of a
 * club, its leagues, and the tool pages of an Event. The test file owns its `vi.mock` calls, as
 * `archived-page.fixtures` says.
 */
import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  FAILED_READ,
  openEventPage,
  type OpenedPage,
} from './events/[eventId]/archived-page.fixtures';

export interface UnreadScreen {
  name: string;
  page: ReactNode;
  /** The read that fails. */
  read: string;
  /** Its answer when there is none, and the sentence the screen says then. */
  empty: unknown;
  none: string;
  /** Its answer when there is something, and a word only that answer shows. */
  answer: unknown;
  shows: string;
  others?: Record<string, unknown>;
  /** The buttons that lead to the list, pressed one after the other. */
  open?: string[];
  /** A button the person must not be able to press before the read has come. */
  closed?: string;
}

export const text = () => document.body.textContent ?? '';
export const buttons = (label: string) =>
  [...document.querySelectorAll('button')].filter((b) => b.textContent?.trim().startsWith(label));

let opened: OpenedPage | null = null;
function closeScreen(): void {
  opened?.unmount();
  opened = null;
}
afterEach(closeScreen);

/** Lets the screen last opened take the answers it waits for. */
export const settle = () => opened!.settle();

/** Presses the first button whose words start with `label`, on the screen last opened. */
export async function press(label: string): Promise<void> {
  const button = buttons(label)[0];
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
  await settle();
}

/** Opens the screen (the one before is closed), then presses the buttons that lead to its list. */
export async function openScreen(
  { page, others, open = [] }: Pick<UnreadScreen, 'page' | 'others' | 'open'>,
  reads: Record<string, unknown>,
): Promise<void> {
  closeScreen();
  opened = await openEventPage(page, { ...others, ...reads });
  for (const label of open) await press(label);
}

export function describeUnread(screens: UnreadScreen[]): void {
  describe.each(screens)('$name', (screen) => {
    const { read, empty, none, answer, shows, closed } = screen;

    it('not read: it says so, and never that there is none', async () => {
      await openScreen(screen, { [read]: FAILED_READ });
      expect(text()).not.toContain(none);
      expect(document.querySelector('[role="alert"]')).not.toBeNull();
      expect(buttons('Retry').length).toBeGreaterThan(0);
      if (closed) expect(buttons(closed).filter((b) => !b.disabled)).toEqual([]);
    });

    it('shows what there is once Retry reads it', async () => {
      let down = true;
      await openScreen(screen, { [read]: () => (down ? FAILED_READ : answer) });
      expect(text()).not.toContain(shows);
      down = false;
      await press('Retry');
      expect(text()).toContain(shows);
      expect(buttons('Retry')).toEqual([]);
      if (closed) expect(buttons(closed).some((b) => !b.disabled)).toBe(true);
    });

    it('read, and empty: it says there is none', async () => {
      await openScreen(screen, { [read]: empty });
      expect(text()).toContain(none);
      expect(buttons('Retry')).toEqual([]);
    });
  });
}
