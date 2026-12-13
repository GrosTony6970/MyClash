import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { type } from '../../../archived-page.fixtures';
import { button } from './page.fixtures';
import {
  alertText,
  control,
  hasSave,
  openTab,
  switchTo,
  type OpenedTab,
} from './page.rules.fixtures';

/**
 * Every rules tab shows no form and no Save before its rules are read, an error and a Retry (and
 * no Save) when they cannot be, and its form again once Retry reads them (operator ruling 46). Each
 * tab wires the gate itself (`RulesFormState`), so each is opened here.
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

const TABS = ['match-rules', 'scoring-pad', 'ruleset-values', 'locks'];
const retry = () =>
  [...document.body.querySelectorAll<HTMLButtonElement>('[role="alert"] button')].find(
    (b) => b.textContent === 'Retry',
  );

describe.each(TABS)('the %s tab', (tab) => {
  it('shows no Save before its rules are read, and its Save once they are', async () => {
    opened = await openTab('tournament');
    const read = opened.hold();
    await switchTo(opened.page, tab);
    expect(hasSave()).toBe(false);
    const statuses = [...document.body.querySelectorAll('[role="status"]')];
    expect(statuses.some((s) => s.textContent?.includes('Loading'))).toBe(true);

    await read.release();
    expect(hasSave()).toBe(true);
  });

  it('shows the error, a Retry and no Save when the read fails; Retry reads them again', async () => {
    opened = await openTab(tab, { read: 'failed' });
    expect(alertText()).toContain('Could not load the rules');
    expect(retry()).toBeDefined();
    expect(hasSave()).toBe(false);

    opened.heal();
    await act(async () => retry()!.click());
    await opened.page.settle();
    expect(alertText()).toBeNull();
    expect(hasSave()).toBe(true);
  });

  it('shows the error and no Save when the API cannot answer the rules in force', async () => {
    opened = await openTab(tab, { effectiveRules: null });
    expect(alertText()).toContain('Could not load the rules');
    expect(hasSave()).toBe(false);
  });
});

// A stored setting the engine refuses: the API answers the row and no rules in force. A move to
// another ruleset is the one way to repair it, so the Match rules tab keeps its pick.
describe('a Tournament whose rules cannot be read', () => {
  it('keeps its ruleset pick on Match rules, and its move is sent', async () => {
    opened = await openTab('match-rules', { effectiveRules: null });
    expect(alertText()).toContain('Pick another ruleset above to repair them.');
    expect(document.body.textContent).not.toContain('Penalty ruleset');

    await act(async () => type(control('Ruleset'), 'Generic_PointsCap:1.0.0'));
    await act(async () => button('Change ruleset').click());
    await opened.page.settle();
    expect(opened.saved).toEqual([{ rulesetCode: 'Generic_PointsCap', rulesetVersion: '1.0.0' }]);
  });
});
