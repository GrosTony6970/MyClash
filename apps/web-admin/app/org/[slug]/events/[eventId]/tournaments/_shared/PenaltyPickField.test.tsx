import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { PenaltyPickField } from './PenaltyPickField';

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

/**
 * The penalty ruleset pick (wizard plan, C15 and decision 21). The card rules of a Tournament
 * with None come from the Event's penalty ruleset, else the built-in (`card-rules-pin.ts`): the
 * help says that chain whatever is picked, and no option is marked "Recommended".
 */
const OPTIONS = [
  { id: 'p-1', name: 'FFAMHE 2026' },
  { id: 'p-2', name: 'Club rules' },
];
const HELP =
  "Sets the cards and forfeits. None: the Event's penalty ruleset applies, or the built-in one if the Event has none.";

let page: OpenedPage;
afterEach(() => page.unmount());

const open = (value: string) =>
  openEventPage(
    <PenaltyPickField value={value} options={OPTIONS} onChange={() => undefined} />,
    {},
  );

describe('the penalty ruleset pick', () => {
  it.each([
    ['None', ''],
    ['a list', 'p-2'],
  ])('states the real chain as the select’s help with %s picked', async (_, value) => {
    page = await open(value);
    const select = document.body.querySelector('select')!;
    const help = document.getElementById(select.getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toBe(HELP);
  });

  // Shown as "None", it read as if no list was pinned, and the next save looked harmless.
  it('never shows a pinned list it cannot name as None', async () => {
    page = await open('p-of-another-day');
    const select = document.body.querySelector('select')!;
    expect(select.value).toBe('p-of-another-day');
    expect(select.selectedOptions[0]?.textContent).toContain('The one in use');
  });

  it('marks no choice as recommended: the label is the field name alone', async () => {
    page = await open('p-1');
    expect(document.body.querySelector('label > span')?.textContent).toBe('Penalty ruleset');
  });
});
