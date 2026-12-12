import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { type } from '../../../archived-page.fixtures';
import { TOURNAMENT_ROW } from './page.fixtures';
import {
  asked,
  badged,
  choose,
  field,
  leave,
  open,
  OWN,
  reset,
  rulesOf,
  save,
  sentForfeit,
  set,
  STORED,
  unfold,
} from './page.forfeit-rules.fixtures';
import { control } from './page.rules.fixtures';
import type { OpenedTab } from './page.rules.fixtures';

/**
 * The forfeit rules in the Match rules tab's ONE Save (rulings 65, 70; wizard plan, D18): it sends
 * what the form changed (`patchOf`), match rules, penalty ruleset and forfeit rules together, and
 * its one dirty report covers them. Every case holds a MARKER value no start value holds.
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

describe('the forfeit rules in the Match rules tab’s Save', () => {
  it('send no forfeit change with a Save of a match rule only, and keep the stored one', async () => {
    opened = await open();
    await act(async () => type(control('Point cap'), '7'));
    await save();

    expect(opened.saved.at(-1)).not.toHaveProperty('forfeitRules');
    expect(badged('voluntary-score')).toBe(true);
  });

  it('send an edit, and only it', async () => {
    opened = await open();
    await set('injury-score', '41');
    await save();

    expect(sentForfeit()).toEqual({ reasons: { injury: { opponentScore: 41 } } });
  });

  it('Reset a stored change: the ruleset’s value, a null sent, and the tab clean after Save', async () => {
    opened = await open();
    await reset('voluntary-score');

    expect(field('voluntary-score').value).toBe('6');
    expect(badged('voluntary-score')).toBe(false);
    await save();
    expect(sentForfeit()).toEqual({ reasons: { voluntary: { opponentScore: null } } });
    await leave();
    expect(asked()).toBe(false);
    expect(window.location.hash).toBe('#scoring-pad');
  });

  it('Reset an edit not saved: the ruleset’s value, and nothing to save', async () => {
    opened = await open();
    await set('injury-score', '41');
    await reset('injury-score');

    expect(field('injury-score').value).toBe('6');
    await leave();
    expect(asked()).toBe(false);
    expect(window.location.hash).toBe('#scoring-pad');
  });

  it('ask before a tab switch throws an edit of a forfeit field away', async () => {
    opened = await open();
    await set('injury-score', '41');
    await leave();

    expect(asked()).toBe(true);
  });

  it('send a card changed with its select', async () => {
    opened = await open(null);
    await unfold();
    await set('secondBlackCard', 'match');

    expect(badged('secondBlackCard')).toBe(true);
    await save();
    expect(sentForfeit()).toEqual({ secondBlackCard: 'match' });
  });

  it('show a card change and save it; its Reset shows the ruleset’s card', async () => {
    opened = await open({ secondBlackCard: 'none' });

    expect(field('secondBlackCard').value).toBe('none');
    expect(badged('secondBlackCard')).toBe(true);
    await reset('secondBlackCard');
    expect(field('secondBlackCard').value).toBe('tournament');
    await save();
    expect(sentForfeit()).toEqual({ secondBlackCard: null });
  });

  it('open the rules-change dialog once a bout has started (5c)', async () => {
    opened = await open();
    const read = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'PATCH'
        ? ({
            ok: false,
            kind: 'unauthenticated',
            status: 403,
            detail: 'This tournament has started: these rules need the audit.',
            code: 'rules_change_needs_audit',
            details: {
              changes: [
                {
                  path: 'forfeitRules.reasons.injury.opponentScore',
                  before: 6,
                  after: 41,
                  locked: true,
                },
              ],
              fighters: [],
            },
          } as Awaited<ReturnType<typeof ApiClient.apiRequest>>)
        : read(base, path, init),
    );
    await set('injury-score', '41');
    await save();

    expect(asked()).toBe(true);
    expect(document.body.textContent).not.toContain('these rules need the audit');
  });

  it('say the stored rules cannot be read, and Reset the stored change', async () => {
    const broken = { secondBlackCard: 'foo' };
    opened = await open(broken, {
      [OWN]: { ...rulesOf(), changes: broken, inForce: null, invalid: 'forfeit_rules_invalid' },
    });

    const CHANGES_BROKEN = 'The forfeit rules of this tournament cannot be read.';
    expect(document.body.textContent).toContain(CHANGES_BROKEN);
    const link = [...document.body.querySelectorAll('li button')].find(
      (b) => b.textContent === 'Reset',
    );
    expect(link).toBeDefined();
    await act(async () => (link as HTMLButtonElement).click());
    // Reset, not yet saved: still the Tournament's change that is broken, never the ruleset.
    expect(document.body.textContent).toContain(CHANGES_BROKEN);
    expect(document.body.textContent).not.toContain('Fix the penalty ruleset');
    const ownReads = () => vi.mocked(ApiClient.apiRequest).mock.calls.filter(([, p]) => p === OWN);
    const before = ownReads().length;
    await save();
    expect(sentForfeit()).toEqual({ secondBlackCard: null });
    // The Save changed what is stored: the block reads the rules again.
    expect(ownReads().length).toBeGreaterThan(before);
  });

  it('after a saved Reset, send no forfeit change with the next Save of a match rule only', async () => {
    opened = await open();
    await reset('voluntary-score');
    await save();
    await act(async () => type(control('Point cap'), '7'));
    await save();

    expect(opened.saved).toHaveLength(2);
    expect(opened.saved.at(-1)).not.toHaveProperty('forfeitRules');
  });

  it('after a saved Reset, an edit then its Reset leave nothing to save', async () => {
    opened = await open();
    await reset('voluntary-score');
    await save();
    await set('voluntary-score', '20');
    await reset('voluntary-score');
    await leave();

    expect(asked()).toBe(false);
    expect(window.location.hash).toBe('#scoring-pad');
  });

  // The server took the Reset: the row it answers stores no change. The form saved still holds
  // the null it sent, and an edit undone by its Reset now removes the leaf: nothing to send.
  it('after a saved Reset the server took, an edit then its Reset leave nothing to save', async () => {
    opened = await open();
    const read = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'PATCH'
        ? ({ ok: true, data: { ...TOURNAMENT_ROW, forfeit_rules: null } } as Awaited<
            ReturnType<typeof ApiClient.apiRequest>
          >)
        : read(base, path, init),
    );
    await reset('voluntary-score');
    await save();
    await set('voluntary-score', '20');
    await reset('voluntary-score');
    await leave();

    expect(asked()).toBe(false);
    expect(window.location.hash).toBe('#scoring-pad');
  });

  it('go with the penalty ruleset and a match rule in the one Save', async () => {
    opened = await open();
    await choose('pr-2');
    await set('injury-score', '41');
    await act(async () => type(control('Point cap'), '7'));
    await save();

    expect(opened.saved).toEqual([
      {
        rulesetConfig: { matchFormat: { pointCap: 7 } },
        penaltyRulesetId: 'pr-2',
        forfeitRules: { reasons: { injury: { opponentScore: 41 } } },
      },
    ]);
  });

  it('are not shown on a team Tournament, and its Save sends none', async () => {
    opened = await open(STORED, {}, { entrant_kind: 'team', team_default_size: 3 });
    expect(document.body.textContent).not.toContain('Forfeits and black cards');
    await act(async () => type(control('Point cap'), '7'));
    await save();

    expect(opened.saved.at(-1)).not.toHaveProperty('forfeitRules');
  });

  // A read that does not say whether its reader may edit: the block stays live, and a non-admin
  // learns from the Save's 403 (the server's own sentence).
  it('stay live on load, and say why a Save is refused for want of a role', async () => {
    opened = await open(STORED, {}, { viewer_may_edit: undefined });
    const read = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'PATCH'
        ? ({
            ok: false,
            kind: 'unauthenticated',
            status: 403,
            detail: 'Requires admin role or higher',
            code: null,
            details: null,
          } as Awaited<ReturnType<typeof ApiClient.apiRequest>>)
        : read(base, path, init),
    );

    expect(field('injury-score').matches(':disabled')).toBe(false);
    await set('injury-score', '41');
    await save();
    expect(document.body.textContent).toContain('Requires admin role or higher');
  });
});
