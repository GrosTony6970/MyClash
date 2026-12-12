import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { FORBIDDEN_READ } from '../../../archived-page.fixtures';
import {
  badged,
  boxOf,
  choose,
  field,
  LEAS,
  NONE,
  open,
  OWN,
  PICK_2,
  rulesOf,
  STORED,
  unfold,
} from './page.forfeit-rules.fixtures';
import type { OpenedTab } from './page.rules.fixtures';

/**
 * The Match rules tab shows the forfeit rules the Tournament plays (rulings 65, 70; wizard plan,
 * D18): its penalty ruleset's, read for the pick on screen, with the Tournament's own changes laid
 * over them, each badged with a Reset, in a fold that opens by itself when the Tournament stores
 * changes. What the tab's Save sends is `page.forfeit-rules.save.test.tsx`. Every case holds a
 * MARKER value no start value holds.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', tournamentId: 't-1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/t-1/settings',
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

let opened: OpenedTab;
afterEach(() => opened.page.unmount());

describe('the forfeit rules on the Match rules tab', () => {
  it('show the ruleset’s rules under the Tournament’s change, badged', async () => {
    opened = await open();

    expect(field('voluntary-score').value).toBe('37');
    expect(badged('voluntary-score')).toBe(true);
    expect(field('injury-score').value).toBe('6');
    expect(badged('injury-score')).toBe(false);
    // It waited for the row: no read was made for the pick the tab showed before it.
    const paths = vi.mocked(ApiClient.apiRequest).mock.calls.map(([, path]) => path);
    expect(paths).not.toContain(NONE);
  });

  it('open by themselves when the Tournament stores a change, else stay folded', async () => {
    opened = await open();
    expect(field('voluntary-score').value).toBe('37');
    opened.page.unmount();

    opened = await open(null);
    expect(document.body.querySelector('[data-testid="forfeit-injury-score"]')).toBeNull();
    await unfold();
    expect(field('injury-score').value).toBe('6');
  });

  it('keep the changes when the pick changes, over the picked ruleset’s rules', async () => {
    opened = await open();
    await choose('pr-2');

    expect(field('disqualify-after').value).toBe('7');
    expect(field('voluntary-score').value).toBe('37');
    expect(badged('voluntary-score')).toBe(true);
  });

  it('show the Event’s rules for None, not the pin’s (13b)', async () => {
    opened = await open(STORED, { [NONE]: rulesOf({ disqualifyAfter: 9 }) });
    await choose('');

    expect(field('disqualify-after').value).toBe('9');
    // An admin's: the rules stay live.
    expect(field('disqualify-after').matches(':disabled')).toBe(false);
  });

  it('show a non-admin the Event’s rules for None, read-only (13c, ruling 90)', async () => {
    opened = await open(STORED, { [NONE]: rulesOf({ disqualifyAfter: 9 }) }, LEAS);

    expect(field('voluntary-score').matches(':disabled')).toBe(true);
    expect(boxOf('voluntary-score').textContent).not.toContain('Reset');
    const before = vi.mocked(ApiClient.apiRequest).mock.calls.length;
    await choose('');

    // The rules shown are the None read's, made for this pick.
    const after = vi.mocked(ApiClient.apiRequest).mock.calls.slice(before);
    expect(after.map(([, path]) => path)).toContain(NONE);
    expect(field('disqualify-after').value).toBe('9');
    expect(field('disqualify-after').matches(':disabled')).toBe(true);
  });

  it('show a non-admin the pinned rules, read-only, when the pick’s read is refused', async () => {
    opened = await open(STORED, { [PICK_2]: FORBIDDEN_READ });
    await choose('pr-2');

    expect(field('disqualify-after').value).toBe('2');
    expect(field('injury-score').matches(':disabled')).toBe(true);
    expect(document.body.textContent).toContain('these are the pinned ruleset’s');
    // The positive twin: the pinned pick's own read leaves the block live.
    await choose('pr-1');
    expect(field('injury-score').matches(':disabled')).toBe(false);
  });

  it('drop an answer made for a pick no longer on screen', async () => {
    opened = await open();
    let release!: () => void;
    const late = new Promise<void>((resolve) => (release = resolve));
    const read = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) => {
      if (path === PICK_2) await late;
      return read(base, path, init);
    });
    await choose('pr-2');
    // The pick on screen has no answer yet: the block shows no rules, not the last pick's.
    expect(document.body.querySelector('[data-testid="forfeit-disqualify-after"]')).toBeNull();
    await choose('pr-1');
    await act(async () => release());
    await opened.page.settle();

    expect(field('disqualify-after').value).toBe('2');
  });

  it('say the penalty ruleset’s own rules cannot be read, which no Reset here fixes', async () => {
    opened = await open(STORED, {
      [OWN]: { ruleset: null, changes: STORED, inForce: null, invalid: 'forfeit_rules_invalid' },
    });

    expect(document.body.textContent).toContain('Fix the penalty ruleset.');
  });

  it('show no badge on a Tournament that stores no change (a saved Reset, read again)', async () => {
    opened = await open(null);
    await unfold();

    expect(badged('voluntary-score')).toBe(false);
    expect(field('voluntary-score').value).toBe('6');
  });
});
