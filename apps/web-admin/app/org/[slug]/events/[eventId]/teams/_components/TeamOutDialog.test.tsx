import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { TeamOutDialog } from './TeamOutDialog';

/**
 * "Take out" asked first (slice 8, D9; Calls 84, 85; ruling 1341): the title names the team, the
 * body says what happens to its Matches, Withdrawn is checked first, and the word picked is the
 * one sent. One press at a time.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/teams',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let page: OpenedPage;
afterEach(() => page.unmount());

const onCancel = vi.fn();
const onConfirm = vi.fn();

async function open(busy = false, locale: 'en' | 'fr' = 'en') {
  onCancel.mockReset();
  onConfirm.mockReset();
  page = await openEventPage(
    <TeamOutDialog name="Lyon Blades" busy={busy} onCancel={onCancel} onConfirm={onConfirm} />,
    {},
    {},
    { locale },
  );
}
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const button = (label: string) =>
  [...dialog().querySelectorAll('button')].find((b) => b.textContent === label)!;
const radios = () => [...dialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')];
const click = (element: HTMLElement) => act(async () => element.click());

describe('the Take out dialog', () => {
  it('names the team, says what happens, and offers the two words, Withdrawn checked', async () => {
    await open();
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    expect(dialog().textContent).toContain('Take Lyon Blades out of the tournament?');
    // Closing reviews 8-5 I2, D14 C2: no "its opponents win them" (a draw rule, 1345) and no
    // "stays on every list" (1347, 1367); the screen word is "bout".
    expect(dialog().textContent).toContain(
      "Its Pool bouts not yet fought are forfeited at once, under the forfeit rule of the tournament's ruleset. A bracket bout is not forfeited: forfeit it on the bracket page if needed. The team stays on the Teams tab and on its page, marked. It leaves the counts and the participants.",
    );
    expect(dialog().querySelector('legend')?.textContent).toBe('Show the team as');
    expect(radios().map((radio) => [radio.parentElement!.textContent, radio.checked])).toEqual([
      ['Withdrawn', true],
      ['Disqualified', false],
    ]);
  });

  it('sends the word picked: Withdrawn as it opens, Disqualified once picked', async () => {
    await open();
    await click(button('Take out'));
    expect(onConfirm).toHaveBeenLastCalledWith('withdrawn');
    await click(radios()[1]!);
    await click(button('Take out'));
    expect(onConfirm).toHaveBeenLastCalledWith('disqualified');
  });

  it('Cancel sends nothing', async () => {
    await open();
    await click(button('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('while a press is sent: one press at a time, both buttons off', async () => {
    await open(true);
    expect(button('Take out').disabled).toBe(true);
    expect(button('Cancel').disabled).toBe(true);
  });

  it('in French, a team is feminine', async () => {
    await open(false, 'fr');
    expect(dialog().textContent).toContain('Sortir Lyon Blades du tournoi ?');
    expect(radios().map((radio) => radio.parentElement!.textContent)).toEqual([
      'Retirée',
      'Disqualifiée',
    ]);
    expect(button('Sortir')).toBeDefined();
  });
});
